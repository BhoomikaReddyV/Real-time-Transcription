from pathlib import Path
import os
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

DEFAULT_SQLITE_URL = "sqlite:///./transcriptions.db"

raw_database_url = (os.getenv("DATABASE_URL") or "").strip().strip("\"'").strip()
DATABASE_URL = raw_database_url or DEFAULT_SQLITE_URL

if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+psycopg2://", 1)
elif DATABASE_URL.startswith("postgresql+psycopg://"):
    DATABASE_URL = DATABASE_URL.replace(
        "postgresql+psycopg://", "postgresql+psycopg2://", 1
    )

if DATABASE_URL.startswith("postgresql"):
    parsed_url = urlsplit(DATABASE_URL)
    query_params = parse_qsl(parsed_url.query, keep_blank_values=True)
    filtered_query = [
        (key, value)
        for key, value in query_params
        if (key, value) != ("channel_binding", "require")
    ]
    DATABASE_URL = urlunsplit(parsed_url._replace(query=urlencode(filtered_query)))

engine_kwargs = {}
if DATABASE_URL.startswith("sqlite"):
    engine_kwargs["connect_args"] = {"check_same_thread": False}

engine = create_engine(DATABASE_URL, **engine_kwargs)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    """Yield a SQLAlchemy database session and close it after the request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
