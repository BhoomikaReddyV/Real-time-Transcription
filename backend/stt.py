import asyncio
import io
import os
import threading
from pathlib import Path
from typing import Awaitable, Callable

import av
import numpy as np
from dotenv import load_dotenv
from faster_whisper import WhisperModel
from google import genai
from google.genai import types

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

TARGET_SAMPLE_RATE = 16000
SPEECH_RMS_THRESHOLD = 0.01
PARTIAL_MIN_SECONDS = 0.8
PARTIAL_STEP_SECONDS = 0.6
SILENCE_FLUSH_SECONDS = 0.85
MAX_UTTERANCE_SECONDS = 15.0
PRE_SPEECH_BUFFER_SECONDS = 0.5

EmitCallback = Callable[[dict], Awaitable[None]]

_whisper_model: WhisperModel | None = None
_whisper_model_name: str | None = None
_whisper_lock = threading.Lock()


def get_stt_provider() -> str:
    provider = os.getenv("STT_PROVIDER", "whisper").strip().lower()
    if provider not in {"whisper", "gemini"}:
        raise ValueError(
            f"Unsupported STT_PROVIDER '{provider}'. Expected 'whisper' or 'gemini'."
        )
    return provider


def get_whisper_model() -> WhisperModel:
    """Lazily initialize and cache the faster-whisper model."""
    global _whisper_model, _whisper_model_name

    model_name = os.getenv("WHISPER_MODEL", "small").strip() or "small"
    device = os.getenv("WHISPER_DEVICE", "auto").strip() or "auto"
    compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "int8").strip() or "int8"

    with _whisper_lock:
        if _whisper_model is not None and _whisper_model_name == model_name:
            return _whisper_model

        try:
            _whisper_model = WhisperModel(
                model_name,
                device=device,
                compute_type=compute_type,
            )
        except Exception:
            if device != "cpu":
                _whisper_model = WhisperModel(
                    model_name,
                    device="cpu",
                    compute_type="int8",
                )
            else:
                raise

        _whisper_model_name = model_name
        return _whisper_model


def _is_container_audio(data: bytes) -> bool:
    if len(data) < 4:
        return False
    return (
        data.startswith(b"RIFF")
        or data.startswith(b"OggS")
        or data.startswith(b"\x1a\x45\xdf\xa3")
        or data.startswith(b"ID3")
        or data.startswith(b"fLaC")
    )


def _resample_linear(samples: np.ndarray, src_rate: int, dst_rate: int) -> np.ndarray:
    if src_rate == dst_rate or len(samples) == 0:
        return samples
    duration = len(samples) / float(src_rate)
    target_len = max(1, int(round(duration * dst_rate)))
    src_positions = np.linspace(0.0, len(samples) - 1, num=len(samples))
    dst_positions = np.linspace(0.0, len(samples) - 1, num=target_len)
    return np.interp(dst_positions, src_positions, samples).astype(np.float32)


def decode_audio_to_float32_16k(
    data: bytes,
    encoding: str = "pcm16",
    sample_rate: int = TARGET_SAMPLE_RATE,
) -> np.ndarray:
    """Decode incoming PCM16 or container audio bytes into 16 kHz mono float32."""
    if not data:
        return np.empty(0, dtype=np.float32)

    normalized_encoding = encoding.strip().lower()
    if normalized_encoding == "pcm16" and not _is_container_audio(data):
        usable_len = len(data) - (len(data) % 2)
        if usable_len <= 0:
            return np.empty(0, dtype=np.float32)
        samples = np.frombuffer(data[:usable_len], dtype="<i2").astype(np.float32) / 32768.0
        return _resample_linear(samples, sample_rate, TARGET_SAMPLE_RATE)

    chunks: list[np.ndarray] = []
    resampler = av.AudioResampler(
        format="flt",
        layout="mono",
        rate=TARGET_SAMPLE_RATE,
    )
    with av.open(io.BytesIO(data)) as container:
        for frame in container.decode(audio=0):
            for resampled in resampler.resample(frame):
                arr = resampled.to_ndarray().reshape(-1).astype(np.float32)
                if len(arr):
                    chunks.append(arr)
        for resampled in resampler.resample(None):
            arr = resampled.to_ndarray().reshape(-1).astype(np.float32)
            if len(arr):
                chunks.append(arr)

    if not chunks:
        return np.empty(0, dtype=np.float32)
    return np.concatenate(chunks)


def float32_to_pcm16_bytes(samples: np.ndarray) -> bytes:
    if len(samples) == 0:
        return b""
    clipped = np.clip(samples, -1.0, 1.0)
    int16_samples = (clipped * 32767.0).astype("<i2")
    return int16_samples.tobytes()


def _resolve_whisper_language_args(language_mode: str) -> dict:
    mode = language_mode.strip().lower()
    if mode == "hindi":
        return {"language": "hi", "multilingual": False}
    if mode == "english":
        return {"language": "en", "multilingual": False}
    return {"language": None, "multilingual": True}


def _transcribe_buffer_sync(
    audio: np.ndarray,
    language_mode: str,
    beam_size: int,
) -> str:
    model = get_whisper_model()
    lang_args = _resolve_whisper_language_args(language_mode)
    segments, _ = model.transcribe(
        audio,
        task="transcribe",
        beam_size=beam_size,
        vad_filter=True,
        condition_on_previous_text=True,
        **lang_args,
    )
    text_parts = [seg.text.strip() for seg in segments if seg.text and seg.text.strip()]
    return " ".join(text_parts).strip()


class WhisperStreamSession:
    """Buffers incoming mic chunks and emits partial + final transcripts."""

    def __init__(
        self,
        emit: EmitCallback,
        language_mode: str = "Hindi-English",
        encoding: str = "pcm16",
        sample_rate: int = TARGET_SAMPLE_RATE,
    ) -> None:
        self.emit = emit
        self.language_mode = language_mode
        self.encoding = encoding
        self.sample_rate = sample_rate

        self._buffer = np.empty(0, dtype=np.float32)
        self._pcm_carry = b""
        self._container_buffer = bytearray()
        self._speech_active = False
        self._trailing_silence_samples = 0
        self._samples_since_partial = 0
        self._last_partial = ""
        self._infer_lock = asyncio.Lock()

    def configure(
        self,
        language_mode: str | None = None,
        encoding: str | None = None,
        sample_rate: int | None = None,
    ) -> None:
        if language_mode:
            self.language_mode = language_mode
        if encoding:
            self.encoding = encoding
        if sample_rate and sample_rate > 0:
            self.sample_rate = sample_rate

    def _reset_utterance(self) -> None:
        self._buffer = np.empty(0, dtype=np.float32)
        self._speech_active = False
        self._trailing_silence_samples = 0
        self._samples_since_partial = 0
        self._last_partial = ""

    async def process_audio(self, data: bytes) -> None:
        if self.encoding.strip().lower() != "pcm16" or self._container_buffer or _is_container_audio(data):
            self._container_buffer.extend(data)
            return

        data = self._pcm_carry + data
        if len(data) % 2:
            self._pcm_carry = data[-1:]
            data = data[:-1]
        else:
            self._pcm_carry = b""

        samples = decode_audio_to_float32_16k(
            data,
            encoding=self.encoding,
            sample_rate=self.sample_rate,
        )
        if len(samples) == 0:
            return

        rms = float(np.sqrt(np.mean(np.square(samples))))
        if rms >= SPEECH_RMS_THRESHOLD:
            self._speech_active = True
            self._trailing_silence_samples = 0
        elif self._speech_active:
            self._trailing_silence_samples += len(samples)

        self._buffer = np.concatenate((self._buffer, samples))
        if not self._speech_active:
            max_pre = int(PRE_SPEECH_BUFFER_SECONDS * TARGET_SAMPLE_RATE)
            if len(self._buffer) > max_pre:
                self._buffer = self._buffer[-max_pre:]
            return

        self._samples_since_partial += len(samples)

        silence_limit = int(SILENCE_FLUSH_SECONDS * TARGET_SAMPLE_RATE)
        max_utterance = int(MAX_UTTERANCE_SECONDS * TARGET_SAMPLE_RATE)
        if (
            self._trailing_silence_samples >= silence_limit
            or len(self._buffer) >= max_utterance
        ):
            await self.flush()
            return

        min_partial = int(PARTIAL_MIN_SECONDS * TARGET_SAMPLE_RATE)
        step_partial = int(PARTIAL_STEP_SECONDS * TARGET_SAMPLE_RATE)
        if (
            len(self._buffer) >= min_partial
            and self._samples_since_partial >= step_partial
        ):
            self._samples_since_partial = 0
            audio_snapshot = self._buffer.copy()
            async with self._infer_lock:
                text = await asyncio.to_thread(
                    _transcribe_buffer_sync,
                    audio_snapshot,
                    self.language_mode,
                    1,
                )
            if text and text != self._last_partial:
                self._last_partial = text
                await self.emit({"type": "partial", "text": text})

    async def flush(self) -> None:
        if self._container_buffer:
            data = bytes(self._container_buffer)
            self._container_buffer.clear()
            try:
                samples = decode_audio_to_float32_16k(
                    data,
                    encoding=self.encoding,
                    sample_rate=self.sample_rate,
                )
            except Exception as exc:
                await self.emit({
                    "type": "error",
                    "detail": f"Unable to decode the complete audio stream: {exc}",
                })
                return
            if len(samples) == 0:
                return
            audio_snapshot = samples.copy()
            async with self._infer_lock:
                text = await asyncio.to_thread(
                    _transcribe_buffer_sync,
                    audio_snapshot,
                    self.language_mode,
                    2,
                )
            if text:
                await self.emit({"type": "final", "text": text})
            return

        if not self._speech_active or len(self._buffer) < int(0.2 * TARGET_SAMPLE_RATE):
            self._reset_utterance()
            return

        audio_snapshot = self._buffer.copy()
        self._reset_utterance()
        async with self._infer_lock:
            text = await asyncio.to_thread(
                _transcribe_buffer_sync,
                audio_snapshot,
                self.language_mode,
                2,
            )
        if text:
            await self.emit({"type": "final", "text": text})


class GeminiLiveSession:
    """Streams microphone audio to the Gemini Multimodal Live API."""

    def __init__(
        self,
        emit: EmitCallback,
        language_mode: str = "Hindi-English",
        encoding: str = "pcm16",
        sample_rate: int = TARGET_SAMPLE_RATE,
    ) -> None:
        self.emit = emit
        self.language_mode = language_mode
        self.encoding = encoding
        self.sample_rate = sample_rate
        self.api_key = os.getenv("GEMINI_API_KEY", "").strip()
        self.model = (
            os.getenv("GEMINI_LIVE_MODEL", "gemini-2.0-flash-live-001").strip()
            or "gemini-2.0-flash-live-001"
        )
        self._client: genai.Client | None = None
        self._session_cm = None
        self._session = None
        self._recv_task: asyncio.Task | None = None

    def configure(
        self,
        language_mode: str | None = None,
        encoding: str | None = None,
        sample_rate: int | None = None,
    ) -> None:
        if language_mode:
            self.language_mode = language_mode
        if encoding:
            self.encoding = encoding
        if sample_rate and sample_rate > 0:
            self.sample_rate = sample_rate

    async def __aenter__(self) -> "GeminiLiveSession":
        if not self.api_key:
            raise ValueError("GEMINI_API_KEY is required when STT_PROVIDER=gemini")

        self._client = genai.Client(api_key=self.api_key)
        config = types.LiveConnectConfig(
            response_modalities=[types.Modality.TEXT],
            input_audio_transcription=types.AudioTranscriptionConfig(),
            system_instruction=(
                "You are a verbatim multilingual speech-to-text transcriber for "
                f"{self.language_mode} speech. Listen to the user's audio and "
                "transcribe Hindi and English code-switching accurately without "
                "answering questions or adding commentary."
            ),
        )
        self._session_cm = self._client.aio.live.connect(
            model=self.model,
            config=config,
        )
        self._session = await self._session_cm.__aenter__()
        self._recv_task = asyncio.create_task(self._receive_loop())
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        if self._recv_task is not None:
            self._recv_task.cancel()
            try:
                await self._recv_task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass
        if self._session_cm is not None:
            await self._session_cm.__aexit__(exc_type, exc, tb)

    async def _receive_loop(self) -> None:
        if self._session is None:
            return

        input_buffer = ""
        model_buffer = ""
        saw_input_transcription = False

        async for message in self._session.receive():
            sc = getattr(message, "server_content", None)
            if sc is None:
                continue

            interim = getattr(sc, "interim_input_transcription", None)
            if interim and getattr(interim, "text", None):
                saw_input_transcription = True
                text = interim.text.strip()
                if text:
                    await self.emit({"type": "partial", "text": text})

            final_in = getattr(sc, "input_transcription", None)
            if final_in and getattr(final_in, "text", None):
                saw_input_transcription = True
                chunk_text = final_in.text
                input_buffer += chunk_text
                cleaned = input_buffer.strip()
                if getattr(final_in, "finished", False):
                    if cleaned:
                        await self.emit({"type": "final", "text": cleaned})
                    input_buffer = ""
                elif cleaned:
                    await self.emit({"type": "partial", "text": cleaned})

            model_turn = getattr(sc, "model_turn", None)
            if model_turn and not saw_input_transcription:
                for part in getattr(model_turn, "parts", []) or []:
                    part_text = getattr(part, "text", None)
                    if part_text:
                        model_buffer += part_text
                if model_buffer.strip():
                    await self.emit({"type": "partial", "text": model_buffer.strip()})

            if getattr(sc, "turn_complete", False):
                if input_buffer.strip():
                    await self.emit({"type": "final", "text": input_buffer.strip()})
                    input_buffer = ""
                elif model_buffer.strip() and not saw_input_transcription:
                    await self.emit({"type": "final", "text": model_buffer.strip()})
                model_buffer = ""
                saw_input_transcription = False

    async def process_audio(self, data: bytes) -> None:
        if self._session is None:
            return

        if self.encoding.strip().lower() == "pcm16" and self.sample_rate == TARGET_SAMPLE_RATE and not _is_container_audio(data):
            usable_len = len(data) - (len(data) % 2)
            if usable_len <= 0:
                return
            pcm_bytes = data[:usable_len]
        else:
            samples = decode_audio_to_float32_16k(
                data,
                encoding=self.encoding,
                sample_rate=self.sample_rate,
            )
            pcm_bytes = float32_to_pcm16_bytes(samples)

        if not pcm_bytes:
            return

        await self._session.send_realtime_input(
            audio=types.Blob(
                data=pcm_bytes,
                mime_type=f"audio/pcm;rate={TARGET_SAMPLE_RATE}",
            )
        )

    async def flush(self) -> None:
        if self._session is not None:
            await self._session.send_realtime_input(audio_stream_end=True)
