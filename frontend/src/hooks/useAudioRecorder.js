import { useCallback, useEffect, useRef, useState } from 'react'
import { getTranscribeWsUrl } from '../utils/api'

const TARGET_SAMPLE_RATE = 16000
const CHUNK_SAMPLE_TARGET = 4000 // ~250ms at 16 kHz

const WORKLET_PROCESSOR_CODE = `
class PcmStreamProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(new Float32Array(input[0]));
    }
    return true;
  }
}
registerProcessor('pcm-stream-processor', PcmStreamProcessor);
`

function downsampleTo16kPcm16(float32Samples, inputSampleRate) {
  if (!float32Samples || float32Samples.length === 0) {
    return new Int16Array(0)
  }

  let resampled
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    resampled = float32Samples
  } else {
    const ratio = inputSampleRate / TARGET_SAMPLE_RATE
    const outputLength = Math.max(1, Math.floor(float32Samples.length / ratio))
    resampled = new Float32Array(outputLength)
    for (let i = 0; i < outputLength; i++) {
      const srcPos = i * ratio
      const leftIdx = Math.floor(srcPos)
      const rightIdx = Math.min(leftIdx + 1, float32Samples.length - 1)
      const frac = srcPos - leftIdx
      resampled[i] =
        float32Samples[leftIdx] * (1 - frac) + float32Samples[rightIdx] * frac
    }
  }

  const pcm16 = new Int16Array(resampled.length)
  for (let i = 0; i < resampled.length; i++) {
    const clamped = Math.max(-1, Math.min(1, resampled[i]))
    pcm16[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767)
  }
  return pcm16
}

function formatMicError(err) {
  const name = err?.name || ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission denied. Please allow microphone access in your browser and try again.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone detected. Connect a microphone and try again.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is busy or unavailable. Close other apps using it and retry.'
  }
  return err?.message || 'Unable to access microphone.'
}

export function useAudioRecorder({ languageMode = 'Hindi-English' } = {}) {
  const [status, setStatus] = useState('idle') // 'idle' | 'connecting' | 'recording' | 'finalizing'
  const [finalText, setFinalText] = useState('')
  const [partialText, setPartialText] = useState('')
  const [error, setError] = useState('')
  const [connectionMessage, setConnectionMessage] = useState('')

  const wsRef = useRef(null)
  const recognitionRef = useRef(null)
  const audioCtxRef = useRef(null)
  const streamRef = useRef(null)
  const analyserRef = useRef(null)
  const processorNodeRef = useRef(null)
  const sourceNodeRef = useRef(null)
  const silenceGainRef = useRef(null)
  const workletUrlRef = useRef(null)
  const pcmQueueRef = useRef([])
  const queuedSamplesRef = useRef(0)
  const manualStopRef = useRef(false)
  const finalizeTimerRef = useRef(null)

  const flushPcmQueue = useCallback(() => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN || queuedSamplesRef.current === 0) {
      pcmQueueRef.current = []
      queuedSamplesRef.current = 0
      return
    }

    const merged = new Int16Array(queuedSamplesRef.current)
    let offset = 0
    for (const chunk of pcmQueueRef.current) {
      merged.set(chunk, offset)
      offset += chunk.length
    }
    pcmQueueRef.current = []
    queuedSamplesRef.current = 0
    ws.send(merged.buffer)
  }, [])

  const enqueueAudioSamples = useCallback(
    (float32Samples, inputSampleRate) => {
      const pcm16 = downsampleTo16kPcm16(float32Samples, inputSampleRate)
      if (pcm16.length === 0) return

      pcmQueueRef.current.push(pcm16)
      queuedSamplesRef.current += pcm16.length
      if (queuedSamplesRef.current >= CHUNK_SAMPLE_TARGET) {
        flushPcmQueue()
      }
    },
    [flushPcmQueue]
  )

  const cleanupAudioPipeline = useCallback(() => {
    if (processorNodeRef.current) {
      try {
        processorNodeRef.current.disconnect()
        if (processorNodeRef.current.port) {
          processorNodeRef.current.port.onmessage = null
        }
        processorNodeRef.current.onaudioprocess = null
      } catch {
        // Ignore disconnect errors
      }
      processorNodeRef.current = null
    }

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect()
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null
    }

    if (silenceGainRef.current) {
      try {
        silenceGainRef.current.disconnect()
      } catch {
        // Ignore
      }
      silenceGainRef.current = null
    }

    analyserRef.current = null

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }

    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }

    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current)
      workletUrlRef.current = null
    }
  }, [])

  const startBrowserRecognition = useCallback((reason) => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) {
      setStatus('idle')
      setConnectionMessage('Backend and browser speech recognition are unavailable. Type in the transcript instead.')
      setError((previous) => previous || `${reason} Browser speech recognition is unavailable.`)
      return false
    }

    cleanupAudioPipeline()
    const recognition = new SpeechRecognition()
    recognition.lang = languageMode === 'English' ? 'en-IN' : 'hi-IN'
    recognition.continuous = true
    recognition.interimResults = true
    recognitionRef.current = recognition
    manualStopRef.current = false
    setError((previous) => previous || reason)
    setConnectionMessage(`Backend unavailable. Using browser speech recognition (${recognition.lang}).`)

    recognition.onresult = (event) => {
      let interim = ''
      let committed = ''
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const text = result[0]?.transcript?.trim()
        if (!text) continue
        if (result.isFinal) committed += `${committed ? ' ' : ''}${text}`
        else interim += `${interim ? ' ' : ''}${text}`
      }
      if (committed) {
        setFinalText((previous) => (previous.trim() ? `${previous.trim()} ${committed}` : committed))
      }
      setPartialText(interim)
    }

    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || manualStopRef.current) return
      manualStopRef.current = true
      recognitionRef.current = null
      setStatus('idle')
      setConnectionMessage('Browser speech recognition is unavailable. Type in the transcript or restore the backend connection.')
      const browserError = `Browser speech recognition failed: ${event.error || 'unknown error'}.`
      setError((previous) => previous ? `${previous} ${browserError}` : browserError)
    }

    recognition.onend = () => {
      if (manualStopRef.current || recognitionRef.current !== recognition) return
      try {
        recognition.start()
      } catch {
        recognitionRef.current = null
        setStatus('idle')
        setConnectionMessage('Browser speech recognition stopped. Type in the transcript or restore the backend connection.')
        setError('Browser speech recognition stopped. You can type in the transcript instead.')
      }
    }

    try {
      recognition.start()
      setStatus('recording')
      return true
    } catch {
      recognitionRef.current = null
      setStatus('idle')
      setConnectionMessage('Browser speech recognition could not start. Type in the transcript instead.')
      setError((previous) => previous || `${reason} Browser speech recognition could not start.`)
      return false
    }
  }, [cleanupAudioPipeline, languageMode])

  const forceCloseSocket = useCallback(() => {
    if (finalizeTimerRef.current) {
      clearTimeout(finalizeTimerRef.current)
      finalizeTimerRef.current = null
    }
    if (wsRef.current) {
      const ws = wsRef.current
      wsRef.current = null
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close()
      }
    }
  }, [])

  const stopRecording = useCallback(() => {
    manualStopRef.current = true
    if (recognitionRef.current) {
      const recognition = recognitionRef.current
      recognitionRef.current = null
      try {
        recognition.stop()
      } catch {
        // Recognition may already have stopped.
      }
      setPartialText('')
      setStatus('idle')
      setConnectionMessage('Recording stopped.')
      return
    }
    flushPcmQueue()
    cleanupAudioPipeline()

    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      setStatus('finalizing')
      try {
        ws.send(JSON.stringify({ type: 'end' }))
      } catch {
        forceCloseSocket()
        setStatus('idle')
        return
      }

      finalizeTimerRef.current = setTimeout(() => {
        forceCloseSocket()
        setPartialText('')
        setStatus('idle')
      }, 3500)
    } else {
      forceCloseSocket()
      setPartialText('')
      setStatus('idle')
      setConnectionMessage('Recording stopped.')
    }
  }, [cleanupAudioPipeline, flushPcmQueue, forceCloseSocket])

  const startRecording = useCallback(async () => {
    if (status !== 'idle') return

    setError('')
    setConnectionMessage('Requesting microphone and connecting to transcription server...')
    manualStopRef.current = false
    pcmQueueRef.current = []
    queuedSamplesRef.current = 0

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setConnectionMessage('')
      setError('Microphone capture is not supported in this browser or requires HTTPS/localhost.')
      return
    }

    setStatus('connecting')

    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch (err) {
      setStatus('idle')
      setConnectionMessage('')
      setError(formatMicError(err))
      return
    }

    streamRef.current = stream

    const wsUrl = getTranscribeWsUrl({
      languageMode,
      encoding: 'pcm16',
      sampleRate: TARGET_SAMPLE_RATE,
    })

    let ws
    try {
      ws = await new Promise((resolve, reject) => {
        const socket = new WebSocket(wsUrl)
        socket.binaryType = 'arraybuffer'

        const timeoutId = setTimeout(() => {
          socket.close()
          reject(new Error('Timed out connecting to transcription WebSocket server.'))
        }, 8000)

        socket.onopen = () => {
          clearTimeout(timeoutId)
          resolve(socket)
        }
        socket.onerror = () => {
          clearTimeout(timeoutId)
          reject(new Error('Unable to connect to the live transcription WebSocket server.'))
        }
      })
    } catch (err) {
      cleanupAudioPipeline()
      const reason = err.message || 'WebSocket connection failed.'
      startBrowserRecognition(reason)
      return
    }

    wsRef.current = ws

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data)
        if (payload.type === 'partial') {
          setPartialText(payload.text || '')
        } else if (payload.type === 'final') {
          const committed = (payload.text || '').trim()
          if (committed) {
            setFinalText((prev) => (prev.trim() ? `${prev.trim()} ${committed}` : committed))
          }
          setPartialText('')
        } else if (payload.type === 'error') {
          manualStopRef.current = true
          cleanupAudioPipeline()
          ws.onclose = null
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close()
          }
          wsRef.current = null
          forceCloseSocket()
          startBrowserRecognition(payload.detail || 'Transcription server failed.')
        }
      } catch {
        // Ignore malformed server messages
      }
    }

    ws.onerror = () => {
      if (!manualStopRef.current) {
        setError((previous) => previous || 'WebSocket transport error. Check that the backend is listening at ws://localhost:8000/ws/transcribe.')
      }
    }

    ws.onclose = (event) => {
      if (finalizeTimerRef.current) {
        clearTimeout(finalizeTimerRef.current)
        finalizeTimerRef.current = null
      }
      wsRef.current = null
      cleanupAudioPipeline()
      setPartialText('')
      if (!manualStopRef.current) {
        const closeDetail = event.reason
          ? `WebSocket closed unexpectedly (code ${event.code}: ${event.reason}).`
          : `WebSocket closed unexpectedly (code ${event.code}).`
        setError((previous) => previous ? `${previous} ${closeDetail}` : closeDetail)
        startBrowserRecognition(closeDetail)
      } else {
        setStatus('idle')
        setConnectionMessage('Recording stopped.')
      }
    }

    setConnectionMessage('Connected to transcription server.')

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      const audioCtx = new AudioCtx()
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume()
      }
      audioCtxRef.current = audioCtx

      const source = audioCtx.createMediaStreamSource(stream)
      sourceNodeRef.current = source

      const analyser = audioCtx.createAnalyser()
      analyser.fftSize = 128
      analyser.smoothingTimeConstant = 0.78
      analyserRef.current = analyser

      const silenceGain = audioCtx.createGain()
      silenceGain.gain.value = 0
      silenceGainRef.current = silenceGain

      source.connect(analyser)

      if (audioCtx.audioWorklet) {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript',
        })
        const workletUrl = URL.createObjectURL(blob)
        workletUrlRef.current = workletUrl
        await audioCtx.audioWorklet.addModule(workletUrl)

        const workletNode = new AudioWorkletNode(audioCtx, 'pcm-stream-processor')
        workletNode.port.onmessage = (e) => {
          enqueueAudioSamples(e.data, audioCtx.sampleRate)
        }
        processorNodeRef.current = workletNode
        analyser.connect(workletNode)
        workletNode.connect(silenceGain)
        silenceGain.connect(audioCtx.destination)
      } else {
        const scriptNode = audioCtx.createScriptProcessor(4096, 1, 1)
        scriptNode.onaudioprocess = (e) => {
          const inputData = e.inputBuffer.getChannelData(0)
          enqueueAudioSamples(inputData, audioCtx.sampleRate)
        }
        processorNodeRef.current = scriptNode
        analyser.connect(scriptNode)
        scriptNode.connect(silenceGain)
        silenceGain.connect(audioCtx.destination)
      }

      setStatus('recording')
    } catch (err) {
      manualStopRef.current = true
      cleanupAudioPipeline()
      const reason = err?.message || 'Failed to initialize browser audio capture.'
      ws.onclose = null
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close()
      }
      wsRef.current = null
      forceCloseSocket()
      startBrowserRecognition(reason)
    }
  }, [
    cleanupAudioPipeline,
    enqueueAudioSamples,
    forceCloseSocket,
    languageMode,
    startBrowserRecognition,
    status,
  ])

  const clearTranscript = useCallback(() => {
    setFinalText('')
    setPartialText('')
    setError('')
  }, [])

  // Notify active WebSocket if language mode changes mid-session
  useEffect(() => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'config', language_mode: languageMode }))
    }
  }, [languageMode])

  useEffect(() => {
    return () => {
      manualStopRef.current = true
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop()
        } catch {
          // Ignore teardown errors.
        }
        recognitionRef.current = null
      }
      cleanupAudioPipeline()
      forceCloseSocket()
    }
  }, [cleanupAudioPipeline, forceCloseSocket])

  return {
    status,
    isRecording: status === 'recording',
    isConnecting: status === 'connecting',
    isFinalizing: status === 'finalizing',
    finalText,
    setFinalText,
    partialText,
    setPartialText,
    error,
    connectionMessage,
    setError,
    analyserRef,
    startRecording,
    stopRecording,
    clearTranscript,
  }
}
