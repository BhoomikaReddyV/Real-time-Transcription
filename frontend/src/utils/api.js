const RAW_API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:8000')
  .trim()
  .replace(/\/+$/, '')

const RAW_WS_URL = (import.meta.env.VITE_WS_URL || 'ws://localhost:8000')
  .trim()
  .replace(/\/+$/, '')

export function getApiUrl(path) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${RAW_API_URL}${normalizedPath}`
}

export function getTranscribeWsUrl({
  languageMode = 'Hindi-English',
  encoding = 'pcm16',
  sampleRate = 16000,
} = {}) {
  const baseEndpoint = RAW_WS_URL.endsWith('/ws/transcribe')
    ? RAW_WS_URL
    : `${RAW_WS_URL}/ws/transcribe`

  const params = new URLSearchParams({
    language_mode: languageMode,
    encoding,
    sample_rate: String(sampleRate),
  })
  return `${baseEndpoint}?${params.toString()}`
}

async function parseErrorDetail(response, fallbackMessage) {
  try {
    const data = await response.json()
    if (data && typeof data.detail === 'string' && data.detail.trim()) {
      return data.detail
    }
  } catch {
    // Ignore non-JSON error payloads
  }
  return `${fallbackMessage} (HTTP ${response.status})`
}

export async function fetchTranscriptions() {
  const response = await fetch(getApiUrl('/api/transcriptions'))
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Failed to load transcriptions'))
  }
  return response.json()
}

export async function createTranscription({ title, content, language_mode = 'Hindi-English' }) {
  const response = await fetch(getApiUrl('/api/transcriptions'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, content, language_mode }),
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Failed to save transcription'))
  }
  return response.json()
}

export async function updateTranscription(id, payload) {
  const response = await fetch(getApiUrl(`/api/transcriptions/${id}`), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Failed to update transcription'))
  }
  return response.json()
}

export async function deleteTranscription(id) {
  const response = await fetch(getApiUrl(`/api/transcriptions/${id}`), {
    method: 'DELETE',
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Failed to delete transcription'))
  }
  return response.json()
}

export async function fetchTtsAudioBlob({ transcriptionId, text, languageMode, voice }) {
  const response = await fetch(getApiUrl('/api/tts'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      transcription_id: transcriptionId ?? null,
      text,
      language_mode: languageMode,
      voice: voice || null,
    }),
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Text-to-speech request failed'))
  }
  return response.blob()
}
