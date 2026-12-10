# Real-time-Transcription

## Real-Time Multilingual Transcription (Hindi + English)

A full-stack real-time Speech-to-Text (STT) and Text-to-Speech (TTS) studio built with **FastAPI**, **React (Vite + Tailwind CSS)**, **WebSockets**, **faster-whisper / Gemini Live API**, **edge-tts**, and **PostgreSQL / SQLite**.
## Live Deployment
- **Frontend (Vercel):** https://real-time-transcription1-imel.vercel.app/
- **Backend API (Render):** https://real-time-transcription-avj0.onrender.com
- **Interactive API Docs (Swagger):** https://real-time-transcription-avj0.onrender.com/docs

---


## Environment Variables

### Frontend (`frontend/.env`)
- `VITE_API_URL` – Base HTTPS URL of the FastAPI backend (e.g., `https://real-time-transcription-avj0.onrender.com`)
- `VITE_WS_URL` – Base WSS URL for real-time transcription streaming (e.g., `wss://real-time-transcription-avj0.onrender.com`)

### Backend (`backend/.env`)
- `DATABASE_URL` – PostgreSQL connection string (Neon / local Postgres)
- `GEMINI_API_KEY` – API key for multilingual speech-to-text transcription
## Key Features

- **Real-Time Multilingual Streaming (Hindi + English Code-Switching):** Streams 16 kHz mono PCM16 microphone audio over WebSocket (`/ws/transcribe`) and renders partial and finalized transcripts live as you speak.
- **Configurable Dual STT Backend (`STT_PROVIDER`):**
  - `whisper` (default): Local `faster-whisper` (`small` or `base`) with Silero VAD filtering and automatic Hindi/English language detection.
  - `gemini`: Streams audio to the Gemini Multimodal Live API (`google-genai`) via `GEMINI_API_KEY`.
- **Live Audio Waveform & Studio Controls:** Real-time `AnalyserNode` frequency visualizer, `Hindi-English` / `Hindi` / `English` mode selector, editable transcript area, copy-to-clipboard, and mic/WebSocket error handling.
- **Transcription History Dashboard (Full CRUD):** Searchable archive backed by PostgreSQL (with automatic local SQLite fallback) supporting inline editing, deletion with confirmation, and timestamps.
- **Multilingual Audio Playback (`POST /api/tts`):** Converts saved transcripts into MP3 audio streams via `edge-tts` (`hi-IN-SwaraNeural` / `en-IN-NeerjaNeural`) with automatic fallback to browser `window.speechSynthesis`.

---
## API & WebSocket Endpoints
- `WS /ws/transcribe` – Bidirectional WebSocket stream for live Hindi/English speech-to-text transcription
- `GET /api/transcriptions` – Retrieve saved transcription history (supports search filtering)
- `POST /api/transcriptions` – Save a new transcription record to PostgreSQL
- `PUT /api/transcriptions/{id}` – Update an existing transcription text
- `DELETE /api/transcriptions/{id}` – Delete a transcription record
## System Architecture

1. **Audio Capture (Frontend):** React + Vite captures microphone audio chunks via the browser MediaRecorder / Web Audio API.
2. **Real-Time Streaming:** Audio frames stream over a secure WebSocket (`wss://`) connection to the FastAPI `/ws/transcribe` endpoint.
3. **Multilingual STT Engine:** The backend processes Hindi and English speech streams and emits partial and final transcript events in real time.
4. **Persistence & Playback:** Finalized transcripts are stored in Neon PostgreSQL via SQLAlchemy with full CRUD support and browser Text-to-Speech (TTS) playback.
```text
+-------------------------------------------------------------------+
|                     React + Vite + Tailwind UI                    |
|  Live Studio (AudioContext 16kHz PCM16 + AnalyserNode Waveform)   |
|  History Dashboard (Search, Edit, Delete, MP3 / SpeechSynthesis)  |
+---------------------------+-----------------------+---------------+
                            | WS /ws/transcribe     | REST /api/*
                            v                       v
+-------------------------------------------------------------------+
|                        FastAPI Backend                            |
|                                                                   |
|  WebSocket STT Router (stt.py)       REST & TTS Endpoints         |
|  ├── STT_PROVIDER=whisper            ├── GET/POST/PUT/DELETE      |
|  │   (faster-whisper + Silero VAD)   │   /api/transcriptions      |
|  └── STT_PROVIDER=gemini             └── POST /api/tts            |
|      (Gemini Multimodal Live API)        (edge-tts MP3 stream)    |
+---------------------------------------------------+---------------+
                                                    | SQLAlchemy ORM
                                                    v
                                    +-------------------------------+
                                    |  PostgreSQL (DATABASE_URL)    |
                                    |  or local SQLite fallback     |
                                    +-------------------------------+
```

### API Endpoints

| Method / Protocol | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Health check (`{"status": "ok"}`) |
| `GET` | `/api/transcriptions` | List saved transcriptions ordered newest first |
| `POST` | `/api/transcriptions` | Create a new transcription (`title`, `content`, `language_mode`) |
| `PUT` | `/api/transcriptions/{id}` | Update an existing transcription |
| `DELETE` | `/api/transcriptions/{id}` | Delete a transcription |
| `POST` | `/api/tts` | Stream MP3 audio via `edge-tts` (`text` or `transcription_id`) |
| `WS` | `/ws/transcribe` | Stream microphone audio and receive `{"type": "partial" \| "final", "text": "..."}` |

---

## Tech Stack & Folder Structure

- **Backend:** Python, FastAPI, Uvicorn, SQLAlchemy, Pydantic v2, `faster-whisper`, `google-genai`, `edge-tts`, `av`, `numpy`, `psycopg2-binary`
- **Frontend:** React 19, Vite, Tailwind CSS v4, Web Audio API (`AudioContext` / `AudioWorkletNode` / `AnalyserNode`), WebSockets
- **Database:** PostgreSQL (production) / SQLite (`transcriptions.db` automatic local fallback)

```text
real-time-transcription/
├── .gitignore
├── README.md
├── render.yaml                  # Render Blueprint (PostgreSQL + Docker backend)
├── backend/
│   ├── .dockerignore
│   ├── .env.example
│   ├── Dockerfile               # Pre-downloads faster-whisper base model
│   ├── database.py              # SQLAlchemy engine (PostgreSQL + SQLite fallback)
│   ├── main.py                  # FastAPI app, REST CRUD, /api/tts, /ws/transcribe
│   ├── models.py                # Transcription SQLAlchemy model
│   ├── requirements.txt
│   ├── schemas.py               # Pydantic request/response schemas
│   ├── stt.py                   # WhisperStreamSession & GeminiLiveSession
│   └── tts.py                   # edge-tts voice selection & MP3 streaming
└── frontend/
    ├── .env.example
    ├── index.html
    ├── package.json
    ├── vercel.json              # Vercel Vite SPA configuration
    ├── vite.config.js
    └── src/
        ├── App.jsx
        ├── index.css
        ├── main.jsx
        ├── components/
        │   ├── HistoryDashboard.jsx
        │   ├── LiveStudio.jsx
        │   ├── TranscriptionCard.jsx
        │   └── WaveformVisualizer.jsx
        ├── hooks/
        │   └── useAudioRecorder.js
        └── utils/
            └── api.js
```

---

## Local Setup

### 1. Backend (`real-time-transcription/backend`)

```bash
cd real-time-transcription/backend

python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
```

- Leave `DATABASE_URL` empty in `.env` to use automatic local SQLite (`transcriptions.db`), or set a PostgreSQL connection string.
- Set `STT_PROVIDER=whisper` (default, runs locally) or `STT_PROVIDER=gemini` with `GEMINI_API_KEY`.

Start the API server:

```bash
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

### 2. Frontend (`real-time-transcription/frontend`)

```bash
cd real-time-transcription/frontend

npm install
cp .env.example .env
npm run dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`).

---

## Cloud Deployment

### Option A: Backend + PostgreSQL on Render (`render.yaml`)

1. Push the repository containing `real-time-transcription/` to GitHub.
2. In the Render dashboard, choose **New + -> Blueprint** and select the repository (using `real-time-transcription/render.yaml`).
3. Render provisions:
   - `transcription-db` (managed PostgreSQL database)
   - `real-time-transcription-api` (Docker service with `rootDir: real-time-transcription/backend`, pre-warming the `faster-whisper` `base` model during image build)
4. Optional: Set `STT_PROVIDER=gemini` and `GEMINI_API_KEY` in Render environment variables if you want Gemini Multimodal Live STT instead of local Whisper.

### Option B: Backend on Railway or Hugging Face Spaces (`Dockerfile`)

- Set the service root directory to `real-time-transcription/backend` and deploy using `Dockerfile`.
- Configure `DATABASE_URL` (PostgreSQL), `STT_PROVIDER` (`whisper` or `gemini`), and `GEMINI_API_KEY` (if using Gemini). The container binds to `0.0.0.0:${PORT:-8000}`.

### Option C: Frontend on Vercel (`frontend/vercel.json`)

1. Import the GitHub repository in Vercel and set **Root Directory** to `real-time-transcription/frontend`.
2. Add environment variables in Vercel:
   - `VITE_API_URL=https://real-time-transcription1-imel.vercel.app/`
   - `VITE_WS_URL=wss://real-time-transcription1-imel.vercel.app/'
3. Deploy — `vercel.json` handles Vite builds and SPA routing cleanly.
