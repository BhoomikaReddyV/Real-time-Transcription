import os
import re
from typing import AsyncIterator

import edge_tts

DEFAULT_HINDI_ENGLISH_VOICE = os.getenv("TTS_VOICE", "hi-IN-SwaraNeural")
DEFAULT_ENGLISH_VOICE = "en-IN-NeerjaNeural"
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")


def resolve_tts_voice(
    text: str,
    voice: str | None = None,
    language_mode: str | None = None,
) -> str:
    """Choose an Indian neural voice matching the text or language mode."""
    if voice and voice.strip():
        return voice.strip()

    if language_mode and language_mode.strip().lower() == "english":
        if not DEVANAGARI_RE.search(text):
            return DEFAULT_ENGLISH_VOICE

    return DEFAULT_HINDI_ENGLISH_VOICE


async def synthesize_mp3_stream(
    text: str,
    voice: str,
    rate: str = "+0%",
) -> tuple[bytes, AsyncIterator[bytes]]:
    """
    Start edge-tts synthesis, eagerly fetch the first MP3 audio chunk so
    connection/voice errors surface before streaming HTTP 200, and return
    (first_chunk, remaining_chunks_async_iter).
    """
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    stream = communicate.stream()

    first_chunk: bytes | None = None
    async for chunk in stream:
        if chunk.get("type") == "audio" and chunk.get("data"):
            first_chunk = chunk["data"]
            break

    if first_chunk is None:
        raise RuntimeError("edge-tts produced no audio output")

    async def remaining_chunks() -> AsyncIterator[bytes]:
        async for chunk in stream:
            if chunk.get("type") == "audio" and chunk.get("data"):
                yield chunk["data"]

    return first_chunk, remaining_chunks()
