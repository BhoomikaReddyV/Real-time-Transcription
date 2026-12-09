import { useEffect, useRef } from 'react'

const BAR_COUNT = 28

export function WaveformVisualizer({ analyserRef, isRecording, isConnecting, isFinalizing }) {
  const barsRef = useRef([])

  useEffect(() => {
    if (!isRecording) {
      barsRef.current.forEach((bar) => {
        if (bar) {
          bar.style.height = '6px'
          bar.style.opacity = '0.35'
        }
      })
      return
    }

    let rafId = null
    const analyser = analyserRef.current
    const dataArray = analyser ? new Uint8Array(analyser.frequencyBinCount) : null

    const renderFrame = () => {
      if (analyser && dataArray) {
        analyser.getByteFrequencyData(dataArray)
        const step = Math.max(1, Math.floor(dataArray.length / BAR_COUNT))
        for (let i = 0; i < BAR_COUNT; i++) {
          const bar = barsRef.current[i]
          if (!bar) continue
          const value = dataArray[Math.min(i * step, dataArray.length - 1)] || 0
          const normalized = value / 255
          const heightPx = Math.max(6, Math.round(6 + normalized * 34))
          bar.style.height = `${heightPx}px`
          bar.style.opacity = String(0.45 + normalized * 0.55)
        }
      }
      rafId = requestAnimationFrame(renderFrame)
    }

    rafId = requestAnimationFrame(renderFrame)
    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
      }
    }
  }, [analyserRef, isRecording])

  let badgeLabel = 'Ready to capture'
  let dotClass = 'bg-slate-500'
  if (isConnecting) {
    badgeLabel = 'Connecting...'
    dotClass = 'bg-amber-400 animate-pulse'
  } else if (isRecording) {
    badgeLabel = 'Listening live'
    dotClass = 'bg-rose-500 animate-ping'
  } else if (isFinalizing) {
    badgeLabel = 'Finalizing...'
    dotClass = 'bg-indigo-400 animate-pulse'
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-800/90 bg-slate-950/70 px-4 py-3">
      <div className="flex items-center gap-2.5 shrink-0">
        <span className="relative flex h-2.5 w-2.5">
          {isRecording && (
            <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping" />
          )}
          <span
            className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
              isRecording ? 'bg-rose-500' : dotClass
            }`}
          />
        </span>
        <span className="text-xs font-medium uppercase tracking-wider text-slate-300">
          {badgeLabel}
        </span>
      </div>

      <div
        className="flex items-center justify-center sm:justify-end gap-1 h-10 flex-1 overflow-hidden"
        aria-hidden="true"
      >
        {Array.from({ length: BAR_COUNT }).map((_, index) => (
          <span
            key={index}
            ref={(el) => {
              barsRef.current[index] = el
            }}
            style={{ height: '6px', opacity: 0.35 }}
            className={`w-1 rounded-full transition-[height] duration-75 ${
              isRecording
                ? 'bg-gradient-to-t from-indigo-500 via-violet-400 to-rose-400'
                : 'bg-slate-700'
            }`}
          />
        ))}
      </div>
    </div>
  )
}
