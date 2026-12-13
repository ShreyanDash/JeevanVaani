"""The one path every utterance takes: redact, store, triage, latch, extract, broadcast."""
from __future__ import annotations

import logging
import os
import threading
import time
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import BACKEND_DIR
from .db import CallSession, Feedback, Incident, Note, TimelineEvent, Utterance, now_iso, session_scope
from .extraction import LOW_CONFIDENCE, extract, repairs
from .ml.registry import active_model
from .redaction import redact
from .resources import AMBULANCES, ASHAS, FACILITIES, VILLAGES, public_asha
from .security import User
from .state import call_lock, hub, store
from .triage import LEVEL_ORDER, engine, latch, load_json, stamp, spoken

log = logging.getLogger("jeevanvaani.calls")
SCRIPTS = load_json("first_aid_scripts.json")
DEMO = load_json("demo_scripts.json")
RED_FLAGS = ({s for r in engine.rules["rules"] if r["level"] == "RED" for s in r["all_of"] + r["any_of"]}
             - {"postpartum", "pregnancy"})
AUDIO_EXT = {".wav", ".mp3", ".ogg", ".webm", ".m4a", ".flac", ".aac", ".opus", ".amr", ".3gp"}
SAFETY_LINE = ("Dispatcher copilot, not an AI doctor. The system extracts, prioritises and reads approved first-aid scripts. "
               "A human makes every final decision.")
_number_lock = threading.Lock()


def raw_audio_files() -> int:
    count = 0
    for _, dirs, files in os.walk(BACKEND_DIR):
        dirs[:] = [d for d in dirs if d not in {".venv", "node_modules", "__pycache__", ".git"}]
        count += sum(os.path.splitext(f)[1].lower() in AUDIO_EXT for f in files)
    return count


def add_event(db: Session, incident_id: str, kind: str, detail: str, actor: str) -> None:
    db.add(TimelineEvent(incident_id=incident_id, kind=kind, detail=detail, actor=actor))


def announce(inc: Incident) -> None:
    """Ids only. Clients refetch, so access rules apply to every read."""
    hub.publish("events", {"type": "incident", "id": inc.id})
    hub.publish(f"call:{inc.call_id}", {"type": "update", "call_id": inc.call_id, "incident_id": inc.id})


def call_chunks(db: Session, call_id: str) -> list[dict[str, Any]]:
    rows = db.scalars(select(Utterance).where(Utterance.call_id == call_id).order_by(Utterance.seq)).all()
    return [{"text": u.text, "start_ms": u.start_ms, "end_ms": u.end_ms, "confidence": u.confidence, "source": u.source} for u in rows]


def _new_incident(db: Session, call: CallSession) -> Incident:
    with _number_lock:
        number = (db.scalar(select(func.max(Incident.number))) or 0) + 1
        inc = Incident(id=f"JV-{number:04d}", number=number, call_id=call.id, assessment={}, extraction={}, repairs=[])
        db.add(inc)
        call.incident_id = inc.id
        db.flush()
        add_event(db, inc.id, "call", "Ticket opened. Caller agreed to transcription.", "system")
        db.commit()
    return inc


RULE_LEVELS = {r["id"]: r["level"] for r in
               [*engine.rules["rules"], engine.rules["model_escalation"], engine.rules["default"]]}


def _apply(db: Session, call: CallSession, inc: Incident, chunks: list[dict[str, Any]], final: bool) -> None:
    model = active_model()
    previous = store.get(f"latch:{call.id}") or inc.assessment or None
    current = engine.evaluate(chunks, model.predict if model else None, model.version if model else None, final=final)
    a = latch(previous, current)
    store.set(f"latch:{call.id}", a)

    before = inc.level
    inc.system_level = a["level"]
    inc.assessment = a
    inc.extraction = extract(spoken(chunks), a, RED_FLAGS)
    override = inc.override
    if override and not override.get("superseded"):
        # The dispatcher's level stands unless a more serious rule fires that they had not seen. Every fired rule is
        # checked, not only the primary one: a call lowered from a bleeding rule must still rise on "not breathing".
        unseen = [r for r in a["rule_ids"] if r not in override["rule_ids"]
                  and LEVEL_ORDER[RULE_LEVELS[r]] > LEVEL_ORDER[override["level"]]]
        if unseen:
            inc.level = a["level"]
            inc.override = {**override, "superseded": True}
            add_event(db, inc.id, "risk", f"New evidence after the override. Raised to {a['level']} by {', '.join(unseen)}.", "system")
        else:
            inc.level = override["level"]
    else:
        inc.level = a["level"]
        changed = bool(previous) and previous.get("primary_rule") != a["primary_rule"]
        if LEVEL_ORDER[a["level"]] > LEVEL_ORDER[before] or changed:
            add_event(db, inc.id, "risk", a["explanation"], "system")
    if a["level"] == "RED" and inc.time_to_red_ms is None and chunks:
        inc.time_to_red_ms = chunks[-1]["end_ms"]

    if not inc.location_locked:
        village = inc.extraction["location_text"]
        if village and village != inc.village:
            inc.village = village
            spot = VILLAGES.get(village)
            inc.lat, inc.lng = (spot["lat"], spot["lng"]) if spot else (None, None)
            add_event(db, inc.id, "location", f"Location heard: {village}", "system")
        inc.landmark = inc.extraction["landmark"] or inc.landmark

    seen = {r["key"] for r in inc.repairs or []}
    fresh = repairs(spoken(chunks), a, inc.extraction, seen, SCRIPTS["prompts"], call.language)
    if fresh and not final:
        for r in fresh:
            r["ts"] = now_iso()
        inc.repairs = [*(inc.repairs or []), *fresh]
    inc.updated_at = now_iso()


def ingest(db: Session, call: CallSession, text: str, confidence: float = 0.8, start_ms: Optional[int] = None,
           end_ms: Optional[int] = None, source: str = "speech") -> Utterance:
    """The route must have checked consent and access already."""
    clean = redact(text.strip())
    with call_lock(call.id):
        db.refresh(call)
        last = db.execute(select(Utterance.seq, Utterance.end_ms).where(Utterance.call_id == call.id)
                          .order_by(Utterance.seq.desc()).limit(1)).first()
        seq, last_end = (last[0] + 1, last[1]) if last else (0, 0)
        if start_ms is None:
            begun = datetime.fromisoformat((call.consent_at or now_iso()).replace("Z", "+00:00"))
            end_ms = max(last_end, int((datetime.now(timezone.utc) - begun).total_seconds() * 1000))
            start_ms = max(last_end, end_ms - int(len(clean.split()) / 2.5 * 1000))
        end_ms = max(start_ms, end_ms if end_ms is not None else start_ms)
        row = Utterance(call_id=call.id, seq=seq, text=clean, confidence=confidence, start_ms=start_ms, end_ms=end_ms,
                        source=source)
        db.add(row)
        db.commit()
        inc = db.get(Incident, call.incident_id) if call.incident_id else None
        if inc is None:
            inc = _new_incident(db, call)
        else:
            db.refresh(inc)
        _apply(db, call, inc, call_chunks(db, call.id), final=False)
        db.commit()
    announce(inc)
    return row


def finish_call(db: Session, call: CallSession) -> None:
    with call_lock(call.id):
        db.refresh(call)
        if call.status != "active":
            return
        call.status, call.ended_at = "ended", now_iso()
        inc = db.get(Incident, call.incident_id) if call.incident_id else None
        if inc:
            db.refresh(inc)
            _apply(db, call, inc, call_chunks(db, call.id), final=True)
            add_event(db, inc.id, "call", "Call ended.", "system")
        db.commit()
        store.delete(f"latch:{call.id}")
    if inc:
        announce(inc)
    else:
        hub.publish(f"call:{call.id}", {"type": "update", "call_id": call.id, "incident_id": None})


def replay(call_id: str, script_id: str, speed: float, instant: bool) -> None:
    """Feeds a scripted call through ingest() with its real timing."""
    script = next(s for s in DEMO["scripts"] if s["id"] == script_id)
    try:
        begun = time.monotonic()
        for chunk in script["chunks"]:
            if not instant:
                time.sleep(max(0.0, chunk["end_ms"] / 1000 / speed - (time.monotonic() - begun)))
            with session_scope() as db:
                call = db.get(CallSession, call_id)
                if call is None or call.status != "active":
                    return
                ingest(db, call, chunk["text"], chunk["confidence"], chunk["start_ms"], chunk["end_ms"], source="scripted")
        with session_scope() as db:
            call = db.get(CallSession, call_id)
            if call:
                store.delete(f"replay:{call_id}")
                finish_call(db, call)
    except Exception:
        log.exception("Replay stopped for call %s", call_id)
    finally:
        store.delete(f"replay:{call_id}")


def add_feedback(db: Session, inc: Incident, level: str, reason: Optional[str], user: User) -> Feedback:
    text = ", ".join(c["text"] for c in spoken(call_chunks(db, inc.call_id)))
    a = inc.assessment or {}
    row = Feedback(incident_id=inc.id, text=text, system_level=inc.system_level, corrected_level=level,
                   reason=redact(reason) if reason else None, rule_id=a.get("primary_rule"), model_version=a.get("model_version"),
                   created_by=user.username)
    db.add(row)
    return row


# ---- what each role sees ----

def exact(user: User) -> bool:
    return user.role == "link" or user.can("location.exact")


def mask(text: Optional[str], inc: Incident, user: User) -> Optional[str]:
    """Landmarks are said out loud, so they must also leave the transcript for roles without exact location."""
    if not text or exact(user):
        return text
    for place in {inc.landmark, (inc.extraction or {}).get("landmark")} - {None}:
        text = text.replace(place, "[LANDMARK]")
    return text


def incident_summary(inc: Incident, user: User) -> dict[str, Any]:
    a, show = inc.assessment or {}, exact(user)
    return {
        "id": inc.id, "call_id": inc.call_id, "level": inc.level, "system_level": inc.system_level, "status": inc.status,
        "label": a.get("label"), "primary_rule": a.get("primary_rule"),
        "emergency_type": (inc.extraction or {}).get("emergency_type"),
        "human_review_required": bool(a.get("human_review_required")), "model_score": a.get("model_score"),
        "village": inc.village, "landmark": inc.landmark if show else None,
        "lat": inc.lat if show else None, "lng": inc.lng if show else None, "location_masked": not show,
        "asha_id": inc.asha_id, "facility_id": inc.facility_id, "ambulance_id": inc.ambulance_id,
        "overridden": bool(inc.override and not inc.override.get("superseded")), "outcome": inc.outcome,
        "time_to_red_ms": inc.time_to_red_ms, "created_at": inc.created_at, "updated_at": inc.updated_at,
        "closed_at": inc.closed_at,
    }


def transcript(db: Session, call_id: str, inc: Optional[Incident], user: User) -> list[dict[str, Any]]:
    rows = db.scalars(select(Utterance).where(Utterance.call_id == call_id).order_by(Utterance.seq)).all()
    return [{"seq": u.seq, "text": mask(u.text, inc, user) if inc else u.text, "confidence": u.confidence,
             "start_ms": u.start_ms, "end_ms": u.end_ms, "stamp": stamp(u.start_ms),
             "low_confidence": u.confidence < LOW_CONFIDENCE, "flagged": u.flagged, "flag_reason": u.flag_reason,
             "source": u.source} for u in rows]


OVERRIDE_ACTIONS = {
    "RED": "Set to RED by a dispatcher. Confirm an ambulance and a facility now.",
    "AMBER": "Set to AMBER by a dispatcher. Arrange a same-day check and keep watching for danger signs.",
    "GREEN": "Set to GREEN by a dispatcher. Offer an ASHA follow-up.",
}


def current_action(inc: Incident) -> Optional[str]:
    """The rule's advice only fits the level the rule gave. After an override, the advice follows the dispatcher's level."""
    a = inc.assessment or {}
    if inc.level and a.get("level") and inc.level != a["level"]:
        return OVERRIDE_ACTIONS[inc.level]
    return a.get("suggested_action")


def incident_detail(db: Session, inc: Incident, user: User) -> dict[str, Any]:
    call = db.get(CallSession, inc.call_id)
    show = exact(user)
    extraction = dict(inc.extraction or {})
    if not show:
        extraction["landmark"] = None
    events = db.scalars(select(TimelineEvent).where(TimelineEvent.incident_id == inc.id).order_by(TimelineEvent.id)).all()
    notes = db.scalars(select(Note).where(Note.incident_id == inc.id).order_by(Note.id)).all()
    return {
        **incident_summary(inc, user), "assessment": inc.assessment or None, "extraction": extraction or None,
        "repairs": inc.repairs or [], "override": inc.override, "action": current_action(inc), "closure": inc.closure,
        "call": {"id": inc.call_id, "status": call.status if call else None, "language": call.language if call else None,
                 "started_at": call.started_at if call else None, "ended_at": call.ended_at if call else None,
                 "channel": call.channel if call else None},
        "transcript": transcript(db, inc.call_id, inc, user),
        "timeline": [{"kind": e.kind, "detail": mask(e.detail, inc, user), "actor": e.actor, "ts": e.ts} for e in events],
        "notes": [{"author": n.author, "role": n.role, "kind": n.kind, "text": mask(n.text, inc, user), "ts": n.ts} for n in notes],
        "assigned": {"asha": public_asha(ASHAS[inc.asha_id]) if inc.asha_id else None,
                     "facility": FACILITIES[inc.facility_id] if inc.facility_id else None,
                     "ambulance": AMBULANCES[inc.ambulance_id] if inc.ambulance_id else None} if show else None,
        "safety_line": SAFETY_LINE,
    }
