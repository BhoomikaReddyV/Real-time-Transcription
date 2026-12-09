import asyncio
from contextlib import asynccontextmanager
import json

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from database import Base, engine, get_db
from models import Transcription
from schemas import (
    TranscriptionCreate,
    TranscriptionResponse,
    TranscriptionUpdate,
    TTSRequest,
)
from stt import GeminiLiveSession, WhisperStreamSession, get_stt_provider
from tts import resolve_tts_voice, synthesize_mp3_stream


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(title="Real-Time Transcription API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health_check():
    return {"status": "ok"}


@app.get("/api/transcriptions", response_model=list[TranscriptionResponse])
def list_transcriptions(db: Session = Depends(get_db)):
    return (
        db.query(Transcription)
        .order_by(Transcription.created_at.desc(), Transcription.id.desc())
        .all()
    )


@app.post(
    "/api/transcriptions",
    response_model=TranscriptionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_transcription(
    payload: TranscriptionCreate, db: Session = Depends(get_db)
):
    transcription = Transcription(
        title=payload.title,
        content=payload.content,
        language_mode=payload.language_mode,
    )
    db.add(transcription)
    db.commit()
    db.refresh(transcription)
    return transcription


@app.put("/api/transcriptions/{transcription_id}", response_model=TranscriptionResponse)
def update_transcription(
    transcription_id: int,
    payload: TranscriptionUpdate,
    db: Session = Depends(get_db),
):
    transcription = (
        db.query(Transcription)
        .filter(Transcription.id == transcription_id)
        .first()
    )
    if transcription is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transcription not found",
        )

    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(transcription, field, value)

    db.commit()
    db.refresh(transcription)
    return transcription


@app.delete("/api/transcriptions/{transcription_id}")
def delete_transcription(transcription_id: int, db: Session = Depends(get_db)):
    transcription = (
        db.query(Transcription)
        .filter(Transcription.id == transcription_id)
        .first()
    )
    if transcription is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transcription not found",
        )

    db.delete(transcription)
    db.commit()
    return {"detail": "Transcription deleted", "id": transcription_id}


@app.post("/api/tts")
async def text_to_speech(payload: TTSRequest, db: Session = Depends(get_db)):
    resolved_text = (payload.text or "").strip()
    language_mode = payload.language_mode

    if not resolved_text and payload.transcription_id is not None:
        transcription = (
            db.query(Transcription)
            .filter(Transcription.id == payload.transcription_id)
            .first()
        )
        if transcription is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Transcription not found",
            )
        resolved_text = (transcription.content or "").strip()
        language_mode = language_mode or transcription.language_mode

    if not resolved_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Text is required for text-to-speech synthesis",
        )

    voice = resolve_tts_voice(
        text=resolved_text,
        voice=payload.voice,
        language_mode=language_mode,
    )

    try:
        first_chunk, remaining_chunks = await synthesize_mp3_stream(
            text=resolved_text,
            voice=voice,
            rate=payload.rate,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Text-to-speech synthesis failed: {exc}",
        ) from exc

    async def mp3_generator():
        yield first_chunk
        async for chunk in remaining_chunks:
            yield chunk

    return StreamingResponse(
        mp3_generator(),
        media_type="audio/mpeg",
        headers={
            "Content-Disposition": 'inline; filename="transcription.mp3"',
            "X-TTS-Voice": voice,
        },
    )


async def _run_stt_session(websocket: WebSocket, session) -> None:
    while True:
        message = await websocket.receive()
        if message.get("type") == "websocket.disconnect":
            await session.flush()
            break

        audio_bytes = message.get("bytes")
        if audio_bytes:
            await session.process_audio(audio_bytes)
            continue

        text_payload = message.get("text")
        if not text_payload:
            continue

        try:
            control = json.loads(text_payload)
        except json.JSONDecodeError:
            continue

        msg_type = str(control.get("type", "")).lower()
        if msg_type == "config":
            session.configure(
                language_mode=control.get("language_mode"),
                encoding=control.get("encoding"),
                sample_rate=control.get("sample_rate"),
            )
        elif msg_type in {"flush", "end"}:
            await session.flush()
            if msg_type == "end":
                break


@app.websocket("/ws/transcribe")
async def websocket_transcribe(
    websocket: WebSocket,
    language_mode: str = "Hindi-English",
    encoding: str = "pcm16",
    sample_rate: int = 16000,
):
    await websocket.accept()
    send_lock = asyncio.Lock()

    async def emit(payload: dict) -> None:
        async with send_lock:
            await websocket.send_json(payload)

    try:
        provider = get_stt_provider()
    except ValueError as exc:
        await emit({"type": "error", "detail": str(exc)})
        await websocket.close(code=1008)
        return

    try:
        if provider == "gemini":
            async with GeminiLiveSession(
                emit=emit,
                language_mode=language_mode,
                encoding=encoding,
                sample_rate=sample_rate,
            ) as session:
                await _run_stt_session(websocket, session)
        else:
            session = WhisperStreamSession(
                emit=emit,
                language_mode=language_mode,
                encoding=encoding,
                sample_rate=sample_rate,
            )
            await _run_stt_session(websocket, session)
        try:
            await websocket.close()
        except Exception:
            pass
    except WebSocketDisconnect:
        pass
    except ValueError as exc:
        try:
            await emit({"type": "error", "detail": str(exc)})
            await websocket.close(code=1008)
        except Exception:
            pass
    except Exception as exc:
        try:
            await emit({"type": "error", "detail": str(exc)})
            await websocket.close(code=1011)
        except Exception:
            pass
