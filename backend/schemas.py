from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class TranscriptionBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    content: str = Field(default="")
    language_mode: str = Field(default="Hindi-English", min_length=1, max_length=50)


class TranscriptionCreate(TranscriptionBase):
    pass


class TranscriptionUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    content: Optional[str] = None
    language_mode: Optional[str] = Field(default=None, min_length=1, max_length=50)


class TranscriptionResponse(TranscriptionBase):
    id: int
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TTSRequest(BaseModel):
    text: Optional[str] = None
    transcription_id: Optional[int] = None
    voice: Optional[str] = None
    language_mode: Optional[str] = None
    rate: str = Field(default="+0%")
