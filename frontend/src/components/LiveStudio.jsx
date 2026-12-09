import { useState } from 'react'
import { useAudioRecorder } from '../hooks/useAudioRecorder'
import { WaveformVisualizer } from './WaveformVisualizer'

const LANGUAGE_MODES = ['Hindi-English', 'Hindi', 'English']

export function LiveStudio({ onSaveTranscription }) {
  const [languageMode, setLanguageMode] = useState('Hindi-English')
  const [title, setTitle] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [saveFeedback, setSaveFeedback] = useState('')
  const [saveError, setSaveError] = useState('')
  const [copied, setCopied] = useState(false)

  const {
    status,
    isRecording,
    isConnecting,
    isFinalizing,
    finalText,
    setFinalText,
    partialText,
    setPartialText,
    connectionMessage,
    error: recorderError,
    setError: setRecorderError,
    analyserRef,
    startRecording,
    stopRecording,
    clearTranscript,
  } = useAudioRecorder({ languageMode })

  const combinedText = [finalText.trim(), partialText.trim()].filter(Boolean).join(' ')
  const wordCount = combinedText ? combinedText.split(/\s+/).length : 0

  const handleToggleRecording = () => {
    setSaveFeedback('')
    setSaveError('')
    if (isRecording) {
      stopRecording()
    } else if (status === 'idle') {
      startRecording()
    }
  }

  const handleClear = () => {
    clearTranscript()
    setTitle('')
    setSaveFeedback('')
    setSaveError('')
  }

  const handleCopy = async () => {
    if (!combinedText) return
    try {
      await navigator.clipboard.writeText(combinedText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard unavailable
    }
  }

  const handleSave = async () => {
    const contentToSave = combinedText.trim()
    if (!contentToSave || isSaving) return

    setIsSaving(true)
    setSaveError('')
    setSaveFeedback('')

    const fallbackTitle = `Transcript · ${new Date().toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })}`

    try {
      await onSaveTranscription({
        title: title.trim() || fallbackTitle,
        content: contentToSave,
        language_mode: languageMode,
      })
      setSaveFeedback('Saved to history')
      setTimeout(() => setSaveFeedback(''), 2500)
    } catch (err) {
      setSaveError(err?.message || 'Failed to save transcription.')
    } finally {
      setIsSaving(false)
    }
  }

  const activeError = recorderError || saveError

  return (
    <section
      aria-label="Live Transcription Studio"
      className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6 shadow-2xl shadow-black/30 backdrop-blur"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg sm:text-xl font-semibold text-white">
              Live Transcription Studio
            </h2>
            <span className="inline-flex items-center rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300 ring-1 ring-inset ring-indigo-500/30">
              {languageMode}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Speak naturally in Hindi, English, or Hinglish code-switching.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <span>Mode</span>
            <select
              value={languageMode}
              onChange={(e) => setLanguageMode(e.target.value)}
              disabled={isConnecting || isFinalizing}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-60"
            >
              {LANGUAGE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handleToggleRecording}
            disabled={isConnecting || isFinalizing}
            className={`inline-flex items-center gap-2.5 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-lg transition focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-70 ${
              isRecording
                ? 'bg-rose-600 text-white hover:bg-rose-500 focus:ring-rose-500 shadow-rose-950/50'
                : 'bg-indigo-600 text-white hover:bg-indigo-500 focus:ring-indigo-500 shadow-indigo-950/50'
            }`}
          >
            {isRecording ? (
              <>
                <span className="h-2.5 w-2.5 rounded-sm bg-white" />
                Stop Recording
              </>
            ) : isConnecting ? (
              <>
                <span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                Connecting...
              </>
            ) : isFinalizing ? (
              <>
                <span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                Finalizing...
              </>
            ) : (
              <>
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" x2="12" y1="19" y2="22" />
                </svg>
                Start Recording
              </>
            )}
          </button>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        <WaveformVisualizer
          analyserRef={analyserRef}
          isRecording={isRecording}
          isConnecting={isConnecting}
          isFinalizing={isFinalizing}
        />
        {connectionMessage && (
          <p role="status" className="text-xs text-slate-400">
            {connectionMessage}
          </p>
        )}

        {activeError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200"
          >
            <span>{activeError}</span>
            <button
              type="button"
              onClick={() => {
                setRecorderError('')
                setSaveError('')
              }}
              className="shrink-0 text-xs font-medium text-rose-300 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs text-slate-400">
            <span>Live Transcript</span>
            <div className="flex items-center gap-3">
              <span>{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
              {combinedText && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="font-medium text-indigo-300 hover:text-indigo-200"
                >
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              )}
            </div>
          </div>

          <textarea
            value={combinedText}
            onChange={(e) => {
              setFinalText(e.target.value)
              setPartialText('')
            }}
            rows={6}
            placeholder="Click 'Start Recording' and begin speaking in Hindi, English, or Hinglish... You can also type or edit text here before saving."
            className={`w-full resize-y rounded-xl border bg-slate-950/90 p-4 text-base leading-relaxed text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-1 ${isRecording ? 'border-indigo-500/40 focus:border-indigo-500 focus:ring-indigo-500' : 'border-slate-800 focus:border-indigo-500 focus:ring-indigo-500'}`}
          />
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Optional title (e.g., Client Sync, Lecture Notes)"
            maxLength={255}
            className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />

          <div className="flex items-center justify-end gap-2.5">
            {saveFeedback && (
              <span className="text-xs font-medium text-emerald-400">
                {saveFeedback}
              </span>
            )}

            <button
              type="button"
              onClick={handleClear}
              disabled={!combinedText && !title && !activeError}
              className="rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Clear
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={!combinedText.trim() || isSaving}
              title="Save transcript to history"
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-950/40 transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSaving ? 'Saving...' : 'Save to History'}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
