import { useCallback, useEffect, useState } from 'react'
import { HistoryDashboard } from './components/HistoryDashboard'
import { LiveStudio } from './components/LiveStudio'
import {
  createTranscription,
  deleteTranscription,
  fetchTranscriptions,
  updateTranscription,
} from './utils/api'

function App() {
  const [transcriptions, setTranscriptions] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [historyError, setHistoryError] = useState('')

  const loadTranscriptions = useCallback(async () => {
    setIsLoading(true)
    setHistoryError('')
    try {
      const data = await fetchTranscriptions()
      setTranscriptions(Array.isArray(data) ? data : [])
    } catch (err) {
      setHistoryError(
        err?.message || 'Unable to load saved transcriptions from the backend.'
      )
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    fetchTranscriptions()
      .then((data) => {
        if (active) {
          setTranscriptions(Array.isArray(data) ? data : [])
        }
      })
      .catch((err) => {
        if (active) {
          setHistoryError(
            err?.message || 'Unable to load saved transcriptions from the backend.'
          )
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [])

  const handleSaveTranscription = async (payload) => {
    const created = await createTranscription(payload)
    setTranscriptions((prev) => [created, ...prev])
    return created
  }

  const handleUpdateTranscription = async (id, payload) => {
    const updated = await updateTranscription(id, payload)
    setTranscriptions((prev) =>
      prev.map((item) => (item.id === id ? updated : item))
    )
    return updated
  }

  const handleDeleteTranscription = async (id) => {
    await deleteTranscription(id)
    setTranscriptions((prev) => prev.filter((item) => item.id !== id))
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(99,102,241,0.14),_transparent_55%)]" />

      <div className="relative mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Real-Time Transcription
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Multilingual Hindi + English Speech-to-Text studio and audio archive.
            </p>
          </div>
          <span className="self-start sm:self-auto inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Hindi-English Ready
          </span>
        </header>

        <LiveStudio onSaveTranscription={handleSaveTranscription} />

        <HistoryDashboard
          transcriptions={transcriptions}
          isLoading={isLoading}
          error={historyError}
          onRefresh={loadTranscriptions}
          onUpdate={handleUpdateTranscription}
          onDelete={handleDeleteTranscription}
        />
      </div>
    </div>
  )
}

export default App
