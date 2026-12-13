"""Triage, scripts, feedback, models, stats, audit, security, health."""
from __future__ import annotations

import json
import statistics
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..asr import whisper_enabled
from ..config import BACKEND_DIR, DEFAULT_DEMO_PASSWORD, settings
from ..db import AuditLog, CallSession, Feedback, Incident, ModelVersion, get_db, now_iso
from ..extraction import extract
from ..ml import dataset, registry
from ..redaction import redact
from ..security import PERMISSIONS, ROLES, User, audit, require, user_from_token, visible_incident
from ..service import DEMO, RED_FLAGS, SAFETY_LINE, SCRIPTS, add_feedback, mask, raw_audio_files
from ..state import hub, store
from ..triage import engine, load_json

router = APIRouter()
REPORTS = BACKEND_DIR / "security" / "reports"


class Line(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    start_ms: int = Field(default=0, ge=0)
    end_ms: int = Field(default=0, ge=0)
    confidence: float = Field(default=0.9, ge=0, le=1)


class Evaluate(BaseModel):
    text: Optional[str] = Field(default=None, max_length=4000)
    chunks: list[Line] = Field(default_factory=list, max_length=100)
    final: bool = False


class FeedbackIn(BaseModel):
    incident_id: str = Field(max_length=20)
    corrected_level: Literal["RED", "AMBER", "GREEN"]
    reason: Optional[str] = Field(default=None, max_length=500)


class Preview(BaseModel):
    text: str = Field(max_length=2000)


@router.post("/triage/evaluate", tags=["triage"])
def evaluate(body: Evaluate, user: User = Depends(require("triage.evaluate"))) -> dict[str, Any]:
    chunks = [c.model_dump() for c in body.chunks]
    if not chunks and body.text:
        chunks = [{"text": body.text, "start_ms": 0, "end_ms": 0, "confidence": 0.9}]
    if not chunks:
        raise HTTPException(422, "Send text or chunks")
    chunks = [{**c, "text": redact(c["text"])} for c in chunks]
    model = registry.active_model()
    a = engine.evaluate(chunks, model.predict if model else None, model.version if model else None, body.final)
    return {"assessment": a, "extraction": extract(chunks, a, RED_FLAGS)}


@router.get("/triage/rules", tags=["triage"])
def rules(user: User = Depends(require("security.view"))) -> dict[str, Any]:
    lex = load_json("lexicon.json")
    return {"rules": engine.rules, "lexicon": {"version": lex["version"], "negation_words": lex["negation_words"],
                                               "signals": {k: len(v["phrases"]) for k, v in lex["signals"].items()}}}


@router.get("/scripts", tags=["triage"])
def scripts() -> dict[str, Any]:
    return SCRIPTS


@router.get("/demo/scripts", tags=["demo"])
def demo_scripts() -> dict[str, Any]:
    return DEMO


@router.post("/feedback", status_code=201, tags=["models"])
def post_feedback(body: FeedbackIn, request: Request, user: User = Depends(require("feedback.write")),
                  db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(body.incident_id, user, db)
    row = add_feedback(db, inc, body.corrected_level, body.reason, user)
    audit(db, user, "feedback", request, inc.id, body.corrected_level)
    db.commit()
    hub.publish("events", {"type": "feedback", "id": row.id})
    return {"id": row.id}


@router.get("/feedback", tags=["models"])
def get_feedback(user: User = Depends(require("feedback.view")), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    out = []
    for f in db.scalars(select(Feedback).order_by(Feedback.id.desc()).limit(200)).all():
        inc = db.get(Incident, f.incident_id) if f.incident_id else None
        out.append({"id": f.id, "incident_id": f.incident_id, "text": mask(f.text, inc, user) if inc else f.text,
                    "system_level": f.system_level, "corrected_level": f.corrected_level, "reason": f.reason,
                    "rule_id": f.rule_id, "model_version": f.model_version, "created_by": f.created_by, "used_in": f.used_in, "ts": f.ts})
    return out


def version_view(m: ModelVersion) -> dict[str, Any]:
    return {"id": m.id, "number": m.number, "active": m.active, "metrics": m.metrics, "training": m.training,
            "trained_by": m.trained_by, "trained_at": m.trained_at}


@router.get("/models", tags=["models"])
def models(user: User = Depends(require("models.view")), db: Session = Depends(get_db)) -> dict[str, Any]:
    rows = db.scalars(select(ModelVersion).order_by(ModelVersion.number)).all()
    return {"versions": [version_view(m) for m in rows], "dataset": dataset.stats(), "synthetic": True}


@router.post("/models/retrain", status_code=201, tags=["models"])
def retrain(request: Request, user: User = Depends(require("models.manage")), db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        row = registry.retrain(db, user.username)
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc
    audit(db, user, "retrain", request, detail=row.id)
    db.commit()
    hub.publish("events", {"type": "model", "id": row.id})
    return version_view(row)


@router.post("/models/{version}/activate", tags=["models"])
def activate(version: str, request: Request, user: User = Depends(require("models.manage")), db: Session = Depends(get_db)) -> dict[str, Any]:
    row = registry.activate(db, version)
    if not row:
        raise HTTPException(404, "No such model version")
    audit(db, user, "activate_model", request, detail=row.id)
    db.commit()
    hub.publish("events", {"type": "model", "id": row.id})
    return version_view(row)


@router.get("/models/{version}/card", tags=["models"])
def card(version: str, user: User = Depends(require("models.view")), db: Session = Depends(get_db)) -> dict[str, Any]:
    m = db.get(ModelVersion, version)
    if not m:
        raise HTTPException(404, "No such model version")
    return {
        **version_view(m),
        "algorithm": "TF-IDF character n-grams (2 to 5) with multinomial logistic regression, stored as JSON",
        "intended_use": "Raise an AMBER call to RED for human review when a listed high-risk context is present (ML-ESC-01). Nothing else.",
        "not_for": ["diagnosis", "medicine advice", "lowering a level", "changing a GREEN call", "autonomous dispatch"],
        "data": "Synthetic template data plus dispatcher corrections from this deployment. No real calls.",
        "limits": ["The test set is synthetic and shares templates with training, so real calls will score lower.",
                   "The feedback seed and the test set share the withheld phrases, so the recall gain shows that the loop works, not general skill.",
                   "Romanised Hindi and Odia dominate. Native script is covered by the rules, not by the model."],
        "safety_line": SAFETY_LINE,
    }


def _median_red(db: Session) -> Optional[float]:
    values = [v for v in db.scalars(select(Incident.time_to_red_ms)).all() if v is not None]
    return round(statistics.median(values) / 1000, 1) if values else None


def _count(db: Session, table: Any, *where: Any) -> int:
    return db.scalar(select(func.count()).select_from(table).where(*where)) or 0


@router.get("/stats", tags=["stats"])
def stats(user: User = Depends(require("stats.view")), db: Session = Depends(get_db)) -> dict[str, Any]:
    levels = {k or "LISTENING": v for k, v in db.execute(select(Incident.level, func.count()).group_by(Incident.level)).all()}
    status = {k: v for k, v in db.execute(select(Incident.status, func.count()).group_by(Incident.status)).all()}
    return {"by_level": levels, "by_status": status, "total": sum(levels.values()), "calls": _count(db, CallSession),
            "feedback": _count(db, Feedback), "median_time_to_red_s": _median_red(db)}


def audit_rows(rows: Any) -> list[dict[str, Any]]:
    return [{"id": a.id, "ts": a.ts, "actor": a.actor, "role": a.role, "action": a.action, "incident_id": a.incident_id,
             "detail": a.detail, "ip_hash": a.ip_hash[:10]} for a in rows]


@router.get("/audit", tags=["audit"])
def audit_all(limit: int = Query(default=100, ge=1, le=500), user: User = Depends(require("audit.view")),
              db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return audit_rows(db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)).all())


@router.get("/audit/{incident_id}", tags=["audit"])
def audit_one(incident_id: str, user: User = Depends(require("audit.incident")), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return audit_rows(db.scalars(select(AuditLog).where(AuditLog.incident_id == incident_id).order_by(AuditLog.id)).all())


@router.post("/redact/preview", tags=["security"])
def preview(body: Preview, user: User = Depends(require("security.view"))) -> dict[str, str]:
    return {"redacted": redact(body.text)}


EXAMPLES = ["mera number 98765 43210 hai", "mera naam Sunita hai", "OTP is 482913", "Aadhaar 1234 5678 9012", "PAN ABCDE1234F",
            "house no 12/4 ke paas", "I am calling about my sister"]


def scan_report(name: str) -> Optional[dict[str, Any]]:
    path = REPORTS / f"{name}.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


@router.get("/security/overview", tags=["security"])
def overview(user: User = Depends(require("security.view"))) -> dict[str, Any]:
    return {
        "consent": {"prompt": SCRIPTS["prompts"]["consent"], "declined": SCRIPTS["prompts"]["no_consent"]},
        "retention": {"raw_audio": "Never stored", "raw_audio_files": raw_audio_files(),
                      "transcripts": "Redacted before storage. Kept in the demo database until you delete it. There is no automatic deletion yet.",
                      "live_state": f"{store.backend}, dropped when the call ends"},
        "roles": ROLES, "permissions": PERMISSIONS,
        "redaction_examples": [{"before": e, "after": redact(e)} for e in EXAMPLES],
        "controls": {"encryption_at_rest": bool(settings.encryption_key), "jwt_secret_set": settings.jwt_secret_set,
                     "default_demo_password": settings.demo_password == DEFAULT_DEMO_PASSWORD, "app_env": settings.app_env},
        "scans": {"before": scan_report("before"), "after": scan_report("after")},
    }


@router.get("/public/metrics", tags=["public"])
def public_metrics(db: Session = Depends(get_db)) -> dict[str, Any]:
    rows = db.scalars(select(ModelVersion).order_by(ModelVersion.number)).all()
    return {"synthetic": True, "incidents": _count(db, Incident), "red": _count(db, Incident, Incident.level == "RED"),
            "median_time_to_red_s": _median_red(db), "corrections": _count(db, Feedback), "raw_audio_files": raw_audio_files(),
            "models": [{"id": m.id, "active": m.active, "system": m.metrics["system"], "model_only": m.metrics["model_only"]} for m in rows],
            "scans": {n: (scan_report(n) or {}).get("summary") for n in ("before", "after")}}


@router.get("/health", tags=["public"])
def health(db: Session = Depends(get_db)) -> dict[str, Any]:
    db.execute(select(1))
    model = registry.active_model()
    return {"ok": True, "time": now_iso(), "database": settings.database_url.split(":")[0].split("+")[0], "state": store.backend,
            "model": model.version if model else None, "sms": "twilio" if settings.twilio_configured else "fallback_dashboard",
            "asr": "whisper" if whisper_enabled() else "browser", "raw_audio_files": raw_audio_files()}


@router.websocket("/events")
async def events(ws: WebSocket, token: str = "") -> None:
    user = user_from_token(token)
    if not user or not user.can("incident.list"):
        await ws.close(code=4403)
        return
    await ws.accept()
    topic = "events:asha" if user.role == "asha" else "events"
    hub.join(topic, ws)
    try:
        while True:
            await ws.receive_text()
            if await run_in_threadpool(user_from_token, token) is None:
                await ws.close(code=4403)
                return
    except WebSocketDisconnect:
        pass
    finally:
        hub.leave(topic, ws)
