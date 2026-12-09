import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchTtsAudioBlob } from '../utils/api'
import { TranscriptionCard } from './TranscriptionCard'

const DEVANAGARI_RE = /[\u0900-\u097F]/

export function HistoryDashboard({
  transcriptions,
  isLoading,
  error,
  onRefresh,
  onUpdate,
  onDelete,
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [ttsState, setTtsState] = useState(null) // { id, status: 'loading' | 'playing', source: 'api' | 'browser' }
  const [ttsNotice, setTtsNotice] = useState('')

  const audioRef = useRef(null)
  const audioUrlRef = useRef(null)
  const activeTtsIdRef = useRef(null)

  const stopPlayback = useCallback(() => {
    activeTtsIdRef.current = null
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.onended = null
      audioRef.current.onerror = null
      audioRef.current = null
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setTtsState(null)
  }, [])

  useEffect(() => {
    return () => {
      stopPlayback()
    }
  }, [stopPlayback])

  const speakWithBrowserFallback = useCallback(
    (item) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setTtsNotice('Audio playback failed and browser speechSynthesis is unavailable.')
        setTtsState(null)
        return
      }

      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(item.content)
      const hasDevanagari = DEVANAGARI_RE.test(item.content || '')
      if (hasDevanagari || item.language_mode === 'Hindi') {
        utterance.lang = 'hi-IN'
      } else {
        utterance.lang = 'en-IN'
      }

      utterance.onend = () => {
        if (activeTtsIdRef.current === item.id) {
          activeTtsIdRef.current = null
          setTtsState(null)
        }
      }
      utterance.onerror = () => {
        if (activeTtsIdRef.current === item.id) {
          activeTtsIdRef.current = null
          setTtsState(null)
        }
      }

      activeTtsIdRef.current = item.id
      setTtsState({ id: item.id, status: 'playing', source: 'browser' })
      setTtsNotice('Backend TTS unavailable — playing with browser speechSynthesis fallback.')
      window.speechSynthesis.speak(utterance)
    },
    []
  )

  const handleToggleListen = useCallback(
    async (item) => {
      setTtsNotice('')
      const isSameActive = ttsState?.id === item.id
      stopPlayback()
      if (isSameActive) {
        return
      }

      activeTtsIdRef.current = item.id
      setTtsState({ id: item.id, status: 'loading', source: 'api' })

      try {
        const blob = await fetchTtsAudioBlob({
          transcriptionId: item.id,
          text: item.content,
          languageMode: item.language_mode,
        })

        // Guard against user stopping/switching while fetch was in flight
        if (activeTtsIdRef.current !== item.id) {
          return
        }

        const url = URL.createObjectURL(blob)
        audioUrlRef.current = url
        const audio = new Audio(url)
        audioRef.current = audio

        audio.onended = () => {
          if (activeTtsIdRef.current === item.id) {
            stopPlayback()
          }
        }
        audio.onerror = () => {
          if (activeTtsIdRef.current === item.id) {
            stopPlayback()
            speakWithBrowserFallback(item)
          }
        }

        setTtsState({ id: item.id, status: 'playing', source: 'api' })
        await audio.play()
      } catch {
        if (activeTtsIdRef.current === item.id) {
          speakWithBrowserFallback(item)
        }
      }
    },
    [speakWithBrowserFallback, stopPlayback, ttsState?.id]
  )

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return transcriptions
    return transcriptions.filter(
      (item) =>
        (item.title || '').toLowerCase().includes(q) ||
        (item.content || '').toLowerCase().includes(q) ||
        (item.language_mode || '').toLowerCase().includes(q)
    )
  }, [searchQuery, transcriptions])

  const handleDelete = async (id) => {
    if (ttsState?.id === id) {
      stopPlayback()
    }
    await onDelete(id)
  }

  return (
    <section
      aria-label="Transcription History Dashboard"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-6 shadow-xl shadow-black/20"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg sm:text-xl font-semibold text-white">
              Transcription History
            </h2>
            <span className="inline-flex items-center rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-300">
              {searchQuery.trim()
                ? `${filtered.length} of ${transcriptions.length}`
                : transcriptions.length}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Search, edit, delete, or play back saved transcripts.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 sm:w-72">
            <svg
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search transcripts..."
              aria-label="Search saved transcriptions"
              className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="rounded-xl border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {ttsNotice && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-200">
          <span>{ttsNotice}</span>
          <button
            type="button"
            onClick={() => setTtsNotice('')}
            className="text-amber-300 hover:text-white font-medium"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-lg bg-rose-600/30 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-600/50"
          >
            Retry
          </button>
        </div>
      )}

      <div className="mt-5 space-y-3">
        {isLoading && transcriptions.length === 0 ? (
          <div className="space-y-3">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-28 rounded-2xl border border-slate-800 bg-slate-900/50 animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/40 p-8 text-center">
            <p className="text-sm font-medium text-slate-300">
              {searchQuery.trim()
                ? 'No transcriptions match your search.'
                : 'No saved transcriptions yet.'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {searchQuery.trim()
                ? 'Try clearing or adjusting your search query.'
                : 'Record or type a transcript above and click "Save to History".'}
            </p>
          </div>
        ) : (
          filtered.map((item) => (
            <TranscriptionCard
              key={item.id}
              item={item}
              ttsState={ttsState}
              onToggleListen={handleToggleListen}
              onUpdate={onUpdate}
              onDelete={handleDelete}
            />
          ))
        )}
      </div>
    </section>
  )
}
