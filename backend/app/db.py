"""Tables. Transcript and note text is encrypted at rest when ENCRYPTION_KEY is set."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Optional

from cryptography.fernet import Fernet
from sqlalchemy import JSON, Boolean, Float, ForeignKey, Integer, String, Text, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.types import TypeDecorator

from .config import settings


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


_fernet = Fernet(settings.encryption_key.encode()) if settings.encryption_key else None
_PREFIX = "enc:"


class EncryptedText(TypeDecorator[str]):
    impl = Text
    cache_ok = True

    def process_bind_param(self, value: Optional[str], dialect: Any) -> Optional[str]:
        if value is None or _fernet is None:
            return value
        return _PREFIX + _fernet.encrypt(value.encode()).decode()

    def process_result_value(self, value: Optional[str], dialect: Any) -> Optional[str]:
        if value is None or not value.startswith(_PREFIX):
            return value
        if _fernet is None:
            return "[encrypted: ENCRYPTION_KEY is not set]"
        return _fernet.decrypt(value[len(_PREFIX):].encode()).decode()


class Base(DeclarativeBase):
    pass


class CallSession(Base):
    __tablename__ = "calls"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    created_by: Mapped[str] = mapped_column(String(60), index=True)
    status: Mapped[str] = mapped_column(String(20), default="awaiting_consent")
    language: Mapped[str] = mapped_column(String(5), default="hi")
    channel: Mapped[str] = mapped_column(String(20), default="browser")
    consent: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    consent_at: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    started_at: Mapped[str] = mapped_column(String(30), default=now_iso)
    ended_at: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    incident_id: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, index=True)


class Utterance(Base):
    __tablename__ = "utterances"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    call_id: Mapped[str] = mapped_column(ForeignKey("calls.id"), index=True)
    seq: Mapped[int] = mapped_column(Integer)
    source: Mapped[str] = mapped_column(String(20), default="speech")
    text: Mapped[str] = mapped_column(EncryptedText)
    confidence: Mapped[float] = mapped_column(Float, default=0.8)
    start_ms: Mapped[int] = mapped_column(Integer, default=0)
    end_ms: Mapped[int] = mapped_column(Integer, default=0)
    flagged: Mapped[bool] = mapped_column(Boolean, default=False)
    flag_reason: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    created_at: Mapped[str] = mapped_column(String(30), default=now_iso)


class Incident(Base):
    __tablename__ = "incidents"
    id: Mapped[str] = mapped_column(String(20), primary_key=True)
    number: Mapped[int] = mapped_column(Integer, unique=True)
    call_id: Mapped[str] = mapped_column(ForeignKey("calls.id"), index=True)
    level: Mapped[Optional[str]] = mapped_column(String(10), nullable=True, index=True)
    system_level: Mapped[Optional[str]] = mapped_column(String(10), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    assessment: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    extraction: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    repairs: Mapped[list[Any]] = mapped_column(JSON, default=list)
    override: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    village: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    landmark: Mapped[Optional[str]] = mapped_column(String(160), nullable=True)
    lat: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    lng: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    location_locked: Mapped[bool] = mapped_column(Boolean, default=False)
    asha_id: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, index=True)
    facility_id: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    ambulance_id: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    time_to_red_ms: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    outcome: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    closure: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[str] = mapped_column(String(30), default=now_iso)
    updated_at: Mapped[str] = mapped_column(String(30), default=now_iso)
    closed_at: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)


class TimelineEvent(Base):
    __tablename__ = "timeline"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id"), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    detail: Mapped[str] = mapped_column(EncryptedText)
    actor: Mapped[str] = mapped_column(String(60))
    ts: Mapped[str] = mapped_column(String(30), default=now_iso)


class Note(Base):
    __tablename__ = "notes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id"), index=True)
    author: Mapped[str] = mapped_column(String(60))
    role: Mapped[str] = mapped_column(String(20))
    kind: Mapped[str] = mapped_column(String(20), default="note")
    text: Mapped[str] = mapped_column(EncryptedText)
    ts: Mapped[str] = mapped_column(String(30), default=now_iso)


class Feedback(Base):
    __tablename__ = "feedback"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    incident_id: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, index=True)
    text: Mapped[str] = mapped_column(EncryptedText)
    system_level: Mapped[Optional[str]] = mapped_column(String(10), nullable=True)
    corrected_level: Mapped[str] = mapped_column(String(10))
    reason: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    rule_id: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    model_version: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    created_by: Mapped[str] = mapped_column(String(60))
    used_in: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    ts: Mapped[str] = mapped_column(String(30), default=now_iso)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    incident_id: Mapped[str] = mapped_column(String(20), index=True)
    asha_id: Mapped[str] = mapped_column(String(20), index=True)
    to_name: Mapped[str] = mapped_column(String(80))
    channel: Mapped[str] = mapped_column(String(30))
    status: Mapped[str] = mapped_column(String(30))
    message: Mapped[str] = mapped_column(EncryptedText)
    ts: Mapped[str] = mapped_column(String(30), default=now_iso)


class ModelVersion(Base):
    __tablename__ = "model_versions"
    id: Mapped[str] = mapped_column(String(20), primary_key=True)
    number: Mapped[int] = mapped_column(Integer, unique=True)
    active: Mapped[bool] = mapped_column(Boolean, default=False)
    path: Mapped[str] = mapped_column(String(400))
    metrics: Mapped[dict[str, Any]] = mapped_column(JSON)
    training: Mapped[dict[str, Any]] = mapped_column(JSON)
    trained_by: Mapped[str] = mapped_column(String(60))
    trained_at: Mapped[str] = mapped_column(String(30), default=now_iso)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ts: Mapped[str] = mapped_column(String(30), default=now_iso, index=True)
    actor: Mapped[str] = mapped_column(String(60))
    role: Mapped[str] = mapped_column(String(20))
    action: Mapped[str] = mapped_column(String(40))
    incident_id: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, index=True)
    detail: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    ip_hash: Mapped[str] = mapped_column(String(32))


def _refuse(mapper: Any, connection: Any, target: Any) -> None:
    raise RuntimeError("The audit log is append-only")


event.listen(AuditLog, "before_update", _refuse)
event.listen(AuditLog, "before_delete", _refuse)

_sqlite = settings.database_url.startswith("sqlite")
db_engine = create_engine(settings.database_url, pool_pre_ping=True,
                          connect_args={"check_same_thread": False, "timeout": 15} if _sqlite else {})
if _sqlite:
    @event.listens_for(db_engine, "connect")
    def _pragmas(conn: Any, _: Any) -> None:
        cur = conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

SessionLocal = sessionmaker(db_engine, expire_on_commit=False)
_AUDIT_TRIGGERS = [
    "CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log "
    "BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END",
    "CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log "
    "BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END",
]


def init_db() -> None:
    Base.metadata.create_all(db_engine)
    if _sqlite:  # The database refuses too, not only the ORM.
        with db_engine.begin() as conn:
            for ddl in _AUDIT_TRIGGERS:
                conn.exec_driver_sql(ddl)


def get_db() -> Iterator[Session]:
    with SessionLocal() as s:
        yield s


@contextmanager
def session_scope() -> Iterator[Session]:
    with SessionLocal() as s:
        yield s
