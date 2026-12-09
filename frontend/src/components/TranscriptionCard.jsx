import { useState } from 'react'

const LANGUAGE_MODES = ['Hindi-English', 'Hindi', 'English']

function formatTimestamp(isoString) {
  if (!isoString) return ''
  const hasTimezone = /([zZ]|[+-]\d{2}:\d{2})$/.test(isoString)
  const date = new Date(hasTimezone ? isoString : `${isoString}Z`)
  if (Number.isNaN(date.getTime())) return isoString
  return date.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function TranscriptionCard({
  item,
  ttsState,
  onToggleListen,
  onUpdate,
  onDelete,
}) {
  const [isEditing, setIsEditing] = useState(false)
  const [editTitle, setEditTitle] = useState(item.title)
  const [editContent, setEditContent] = useState(item.content)
  const [editMode, setEditMode] = useState(item.language_mode || 'Hindi-English')
  const [isSaving, setIsSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [cardError, setCardError] = useState('')

  const isLoadingAudio = ttsState?.id === item.id && ttsState?.status === 'loading'
  const isPlayingAudio = ttsState?.id === item.id && ttsState?.status === 'playing'
  const usedBrowserFallback = isPlayingAudio && ttsState?.source === 'browser'

  const startEdit = () => {
    setEditTitle(item.title)
    setEditContent(item.content)
    setEditMode(item.language_mode || 'Hindi-English')
    setCardError('')
    setConfirmDelete(false)
    setIsEditing(true)
  }

  const cancelEdit = () => {
    setIsEditing(false)
    setCardError('')
  }

  const handleSaveEdit = async () => {
    const trimmedTitle = editTitle.trim()
    if (!trimmedTitle) {
      setCardError('Title cannot be empty.')
      return
    }

    setIsSaving(true)
    setCardError('')
    try {
      await onUpdate(item.id, {
        title: trimmedTitle,
        content: editContent,
        language_mode: editMode,
      })
      setIsEditing(false)
    } catch (err) {
      setCardError(err?.message || 'Failed to update transcription.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleConfirmDelete = async () => {
    setIsDeleting(true)
    setCardError('')
    try {
      await onDelete(item.id)
    } catch (err) {
      setCardError(err?.message || 'Failed to delete transcription.')
      setIsDeleting(false)
      setConfirmDelete(false)
    }
  }

  const wasEdited =
    item.updated_at &&
    item.created_at &&
    Math.abs(new Date(item.updated_at) - new Date(item.created_at)) > 2000

  return (
    <article className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-4 sm:p-5 transition hover:border-slate-700/90">
      {isEditing ? (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              maxLength={255}
              aria-label="Edit title"
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm font-medium text-white focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <select
              value={editMode}
              onChange={(e) => setEditMode(e.target.value)}
              aria-label="Edit language mode"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            >
              {LANGUAGE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </div>

          <textarea
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            rows={4}
            aria-label="Edit transcript content"
            className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 p-3.5 text-sm leading-relaxed text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />

          {cardError && (
            <p className="text-xs font-medium text-rose-300">{cardError}</p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={cancelEdit}
              disabled={isSaving}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveEdit}
              disabled={isSaving}
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-white truncate">
                  {item.title}
                </h3>
                <span className="inline-flex items-center rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300 border border-slate-700/80">
                  {item.language_mode || 'Hindi-English'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                {formatTimestamp(item.created_at)}
                {wasEdited && (
                  <span className="ml-2 text-slate-500">
                    (Edited {formatTimestamp(item.updated_at)})
                  </span>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onToggleListen(item)}
                disabled={!item.content?.trim() || isLoadingAudio}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  isPlayingAudio
                    ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30'
                    : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700'
                }`}
              >
                {isLoadingAudio ? (
                  <>
                    <span className="h-3 w-3 rounded-full border-2 border-slate-400 border-t-white animate-spin" />
                    Loading...
                  </>
                ) : isPlayingAudio ? (
                  <>
                    <span className="h-2 w-2 rounded-xs bg-emerald-400" />
                    Stop{usedBrowserFallback ? ' (Browser TTS)' : ''}
                  </>
                ) : (
                  <>
                    <svg
                      className="h-3.5 w-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    </svg>
                    Listen
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={startEdit}
                className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
              >
                Edit
              </button>

              {confirmDelete ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleConfirmDelete}
                    disabled={isDeleting}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    {isDeleting ? 'Deleting...' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={isDeleting}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-950/60"
                >
                  Delete
                </button>
              )}
            </div>
          </div>

          <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-slate-200">
            {item.content || <span className="italic text-slate-500">No content</span>}
          </p>

          {cardError && (
            <p className="mt-2 text-xs font-medium text-rose-300">{cardError}</p>
          )}
        </>
      )}
    </article>
  )
}
