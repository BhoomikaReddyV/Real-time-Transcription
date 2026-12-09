from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, Integer, String, Text, func

from database import Base


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Transcription(Base):
    """SQLAlchemy model for stored real-time transcriptions."""

    __tablename__ = "transcriptions"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    content = Column(Text, nullable=False, default="")
    language_mode = Column(
        String(50),
        nullable=False,
        default="Hindi-English",
        server_default="Hindi-English",
    )
    created_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=_utc_now,
        server_default=func.now(),
    )
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=_utc_now,
        onupdate=_utc_now,
        server_default=func.now(),
    )
