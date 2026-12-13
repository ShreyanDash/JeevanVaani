from __future__ import annotations

import io
import secrets
import threading
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..asr import transcribe, whisper_enabled
from ..db import CallSession, Incident, Utterance, get_db, now_iso, session_scope
from ..redaction import redact
from ..security import User, audit, can_access_call, current_user, owned_call, require, user_from_token
from ..service import DEMO, SCRIPTS, announce, finish_call, incident_summary, ingest, replay, transcript
from ..state import hub, store
from ..triage import QUESTIONS, answer_text, next_question

router = APIRouter(prefix="/calls", tags=["calls"])
MAX_AUDIO = 5 * 1024 * 1024
MAX_MS = 6 * 3600 * 1000


class Start(BaseModel):
    language: Literal["en", "hi", "or"] = "hi"
    channel: Literal["browser", "android", "simulator"] = "browser"


class Consent(BaseModel):
    agreed: bool


class Say(BaseModel):
    text: Optional[str] = Field(default=None, min_length=1, max_length=1000)
    confidence: float = Field(default=0.8, ge=0, le=1)
    start_ms: Optional[int] = Field(default=None, ge=0, le=MAX_MS)
    end_ms: Optional[int] = Field(default=None, ge=0, le=MAX_MS)
    source: Literal["speech", "typed"] = "speech"
    dtmf: Optional[Literal["1", "2"]] = None


class Answer(BaseModel):
    question: str = Field(max_length=12)
    answer: Literal["yes", "no", "unsure"]


class Replay(BaseModel):
    script_id: str = Field(max_length=40)
    speed: float = Field(default=1.0, ge=0.5, le=20)
    instant: bool = False


class Flag(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=200)
    flagged: bool = True


def ready(call: CallSession) -> None:
    if call.consent is not True:
        raise HTTPException(409, "The caller has not agreed to transcription")
    if call.status != "active":
        raise HTTPException(409, "This call has ended")


def call_state(db: Session, call: CallSession, user: User) -> dict[str, Any]:
    inc = db.get(Incident, call.incident_id) if call.incident_id else None
    a = (inc.assessment if inc else None) or None
    lines = transcript(db, call.id, None, user)
    ask = next_question(a, [u["source"] for u in lines]) if call.status == "active" else None
    return {
        "call": {"id": call.id, "status": call.status, "language": call.language, "consent": call.consent, "channel": call.channel,
                 "started_at": call.started_at, "ended_at": call.ended_at, "replaying": store.get(f"replay:{call.id}") is not None},
        "incident": incident_summary(inc, user) if inc else None, "assessment": a,
        "extraction": inc.extraction if inc else None, "repairs": inc.repairs if inc else [],
        "transcript": lines,
        "question": next(({"id": q["id"], "text": q["text"]} for q in QUESTIONS if q["id"] == ask), None),
        "script": SCRIPTS["scripts"][a["script_id"]] if a else None,
        "script_status": SCRIPTS["approval"]["status"],
    }


@router.post("/start", status_code=201)
def start(body: Start, request: Request, user: User = Depends(require("call.start")), db: Session = Depends(get_db)) -> dict[str, Any]:
    call = CallSession(id=secrets.token_urlsafe(12), created_by=user.username, language=body.language, channel=body.channel,
                       status="awaiting_consent")
    db.add(call)
    audit(db, user, "call_start", request)
    db.commit()
    return {"id": call.id, "status": call.status, "consent_prompt": SCRIPTS["prompts"]["consent"]}


@router.post("/{call_id}/consent")
def consent(call_id: str, body: Consent, request: Request, user: User = Depends(current_user),
            db: Session = Depends(get_db)) -> dict[str, Any]:
    call = owned_call(call_id, user, db)
    if call.status != "awaiting_consent":
        raise HTTPException(409, "Consent was already answered")
    call.consent, call.consent_at = body.agreed, now_iso()
    call.status = "active" if body.agreed else "declined"
    if not body.agreed:
        call.ended_at = now_iso()
    audit(db, user, "consent_yes" if body.agreed else "consent_no", request)
    db.commit()
    return {"id": call.id, "status": call.status, "notice": None if body.agreed else SCRIPTS["prompts"]["no_consent"]}


@router.post("/{call_id}/utterance", status_code=201)
def utterance(call_id: str, body: Say, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    call = owned_call(call_id, user, db)
    ready(call)
    if body.dtmf:
        text = "keypad 1: caller says the person is awake" if body.dtmf == "1" else "keypad 2: unconscious"
        row = ingest(db, call, text, 1.0, source="keypad")
    elif body.text and body.text.strip():
        row = ingest(db, call, body.text, body.confidence, body.start_ms, body.end_ms, body.source)
    else:
        raise HTTPException(422, "Send text or a keypad digit")
    return {"seq": row.seq, **call_state(db, call, user)}


@router.post("/{call_id}/answer", status_code=201)
def answer(call_id: str, body: Answer, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    """A pressed Yes, No or Not sure. It goes through the same rules as speech."""
    call = owned_call(call_id, user, db)
    ready(call)
    text = answer_text(body.question, body.answer)
    if text is None:
        raise HTTPException(404, "No such question")
    if not any(u["source"].startswith(f"q:{body.question}:") for u in transcript(db, call.id, None, user)):  # a double press counts once
        ingest(db, call, text, 1.0, source=f"q:{body.question}:{body.answer}")
    return call_state(db, call, user)


@router.post("/{call_id}/audio", status_code=201)
async def audio(call_id: str, request: Request, user: User = Depends(current_user)) -> dict[str, Any]:
    """Optional server speech recognition. The audio lives in memory only and is dropped after decoding."""
    if not whisper_enabled():
        raise HTTPException(503, "Server speech recognition is off. Use the browser or type.")

    def check() -> str:
        with session_scope() as db:
            call = owned_call(call_id, user, db)
            ready(call)
            return call.language

    lang = await run_in_threadpool(check)
    buf = io.BytesIO()
    async for part in request.stream():
        buf.write(part)
        if buf.tell() > MAX_AUDIO:
            raise HTTPException(413, "Audio is larger than 5 MB")
    buf.seek(0)
    text, conf = await run_in_threadpool(transcribe, buf, lang)
    buf.close()
    if not text:
        return {"text": "", "confidence": 0.0}

    def save() -> dict[str, Any]:
        with session_scope() as db:
            row = ingest(db, owned_call(call_id, user, db), text[:1000], conf)
            return {"text": row.text, "confidence": row.confidence, "seq": row.seq}

    return await run_in_threadpool(save)


@router.post("/{call_id}/replay", status_code=202)
def start_replay(call_id: str, body: Replay, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    call = owned_call(call_id, user, db)
    ready(call)
    if not any(s["id"] == body.script_id for s in DEMO["scripts"]):
        raise HTTPException(404, "No such demo script")
    if store.get(f"replay:{call_id}"):
        raise HTTPException(409, "A scripted track is already playing on this call")
    store.set(f"replay:{call_id}", {"script": body.script_id})
    if body.instant:
        replay(call_id, body.script_id, body.speed, True)
    else:
        threading.Thread(target=replay, args=(call_id, body.script_id, body.speed, False), daemon=True).start()
    return {"playing": body.script_id, "synthetic": True}


@router.post("/{call_id}/end")
def end(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    call = owned_call(call_id, user, db)
    if call.status == "awaiting_consent":
        call.status, call.ended_at = "ended", now_iso()
        db.commit()
    else:
        finish_call(db, call)
    return {"id": call.id, "status": call.status, "incident_id": call.incident_id}


@router.get("/{call_id}/transcript")
def get_transcript(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return transcript(db, owned_call(call_id, user, db).id, None, user)


@router.post("/{call_id}/utterance/{seq}/flag")
def flag(call_id: str, seq: int, body: Flag, request: Request, user: User = Depends(require("transcript.flag")),
         db: Session = Depends(get_db)) -> dict[str, Any]:
    call = owned_call(call_id, user, db)
    row = db.scalar(select(Utterance).where(Utterance.call_id == call.id, Utterance.seq == seq))
    if not row:
        raise HTTPException(404, "Line not found")
    row.flagged, row.flag_reason = body.flagged, redact(body.reason) if body.reason else None
    audit(db, user, "flag_line", request, call.incident_id, f"line {seq + 1}")
    db.commit()
    if call.incident_id and (inc := db.get(Incident, call.incident_id)):
        announce(inc)
    return {"seq": seq, "flagged": row.flagged}


@router.get("/{call_id}/extraction")
def get_extraction(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> Optional[dict[str, Any]]:
    call = owned_call(call_id, user, db)
    inc = db.get(Incident, call.incident_id) if call.incident_id else None
    return inc.extraction if inc else None


@router.get("/{call_id}/state")
def get_state(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    return call_state(db, owned_call(call_id, user, db), user)


@router.websocket("/{call_id}/stream")
async def stream(ws: WebSocket, call_id: str, token: str = "") -> None:
    def snapshot() -> Optional[dict[str, Any]]:
        user = user_from_token(token)
        if not user:
            return None
        with session_scope() as db:
            call = db.get(CallSession, call_id)
            if not call or not can_access_call(user, call):
                return None
            return call_state(db, call, user)

    first = await run_in_threadpool(snapshot)
    if first is None:
        await ws.close(code=4403)
        return
    await ws.accept()
    topic = f"call:{call_id}"
    hub.join(topic, ws)
    try:
        await ws.send_json({"type": "snapshot", **first})
        while True:
            # Any client message asks for a fresh snapshot, and access is checked again each time.
            await ws.receive_text()
            state = await run_in_threadpool(snapshot)
            if state is None:
                await ws.close(code=4403)
                return
            await ws.send_json({"type": "snapshot", **state})
    except WebSocketDisconnect:
        pass
    finally:
        hub.leave(topic, ws)
