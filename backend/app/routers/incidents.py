from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import AuditLog, CallSession, Incident, Note, Notification, get_db, now_iso
from ..redaction import redact
from ..resources import (AMBULANCES, ASHAS, FACILITIES, VILLAGES, all_resources, busy_ambulances, create_alert,
                         nearest_facilities, recommend, send_sms)
from ..security import User, audit, bearer, link_user, require, visible_incident
from ..service import add_event, add_feedback, announce, finish_call, incident_detail, incident_summary, raw_audio_files
from ..state import hub

router = APIRouter(tags=["incidents"])
Level = Literal["RED", "AMBER", "GREEN"]


class Override(BaseModel):
    incident_id: str = Field(max_length=20)
    level: Level
    reason: Optional[str] = Field(default=None, max_length=500)


class Assign(BaseModel):
    asha_id: Optional[str] = Field(default=None, max_length=20)
    facility_id: Optional[str] = Field(default=None, max_length=20)
    ambulance_id: Optional[str] = Field(default=None, max_length=20)


class Edit(BaseModel):
    village: Optional[str] = Field(default=None, max_length=80)
    landmark: Optional[str] = Field(default=None, max_length=160)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)


class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    kind: Literal["note", "voice"] = "note"


class FieldUpdate(BaseModel):
    status: Literal["en_route", "on_scene", "patient_moved", "handed_over", "needs_help"]
    note: Optional[str] = Field(default=None, max_length=2000)
    client_ts: Optional[str] = Field(default=None, max_length=40, pattern=r"^[0-9T:.Z+-]+$")


class Close(BaseModel):
    outcome: Literal["handed_over", "treated_on_scene", "referred", "no_contact", "false_positive"]
    note: Optional[str] = Field(default=None, max_length=2000)


class AlertIn(BaseModel):
    incident_id: str = Field(max_length=20)
    asha_id: str = Field(max_length=20)


def is_open(inc: Incident) -> None:
    if inc.status == "closed":
        raise HTTPException(409, "This incident is closed")


def save(db: Session, inc: Incident) -> None:
    inc.updated_at = now_iso()
    db.commit()
    announce(inc)


def said(value: str) -> str:
    return value.replace("_", " ")


@router.post("/dispatcher/override")
def override(body: Override, request: Request, user: User = Depends(require("triage.override")),
             db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(body.incident_id, user, db)
    is_open(inc)
    before = inc.level
    inc.override = {"level": body.level, "by": user.username, "at": now_iso(), "reason": redact(body.reason) if body.reason else None,
                    "system_level": inc.system_level, "rule_ids": (inc.assessment or {}).get("rule_ids", [])}
    inc.level = body.level
    feedback = add_feedback(db, inc, body.level, body.reason, user) if body.level != inc.system_level else None
    add_event(db, inc.id, "override", f"Dispatcher set {body.level} (system said {inc.system_level or 'nothing yet'}).", user.username)
    audit(db, user, "override", request, inc.id, f"{before} to {body.level}")
    save(db, inc)
    if feedback:
        hub.publish("events", {"type": "feedback", "id": feedback.id})
    return {"incident": incident_summary(inc, user), "feedback_id": feedback.id if feedback else None}


@router.get("/incidents")
def list_incidents(priority: Optional[Level] = None, status: Optional[str] = Query(default=None, max_length=20),
                   user: User = Depends(require("incident.list")), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    q = select(Incident).order_by(Incident.number.desc()).limit(300)
    if user.role == "asha":
        q = q.where(Incident.asha_id == user.asha_id)
    if priority:
        q = q.where(Incident.level == priority)
    if status:
        q = q.where(Incident.status == status)
    return [incident_summary(i, user) for i in db.scalars(q).all()]


def reader(incident_id: str, request: Request, t: str = Query(default="", max_length=1000)) -> User:
    """A signed-in user, or someone holding this incident's 24 hour link."""
    user = link_user(t, incident_id) if t else None
    user = user or bearer(request)
    if not user:
        raise HTTPException(401, "Sign in, or open a current incident link")
    return user


@router.get("/incidents/{incident_id}")
def get_incident(incident_id: str, request: Request, user: User = Depends(reader), db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    # The console refetches on every new line. One entry per person per minute keeps the log readable.
    minute_ago = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    seen = db.scalar(select(AuditLog.id).where(AuditLog.incident_id == inc.id, AuditLog.actor == user.username,
                                               AuditLog.action == "view_incident", AuditLog.ts > minute_ago).limit(1))
    if not seen:
        audit(db, user, "view_incident", request, inc.id)
        db.commit()
    return incident_detail(db, inc, user)


@router.get("/incidents/{incident_id}/recommendation")
def recommendation(incident_id: str, user: User = Depends(require("incident.assign")), db: Session = Depends(get_db)) -> dict[str, Any]:
    return recommend(db, visible_incident(incident_id, user, db))


@router.post("/incidents/{incident_id}/assign")
def assign(incident_id: str, body: Assign, request: Request, tasks: BackgroundTasks, user: User = Depends(require("incident.assign")),
           db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    is_open(inc)
    if not (body.asha_id or body.facility_id or body.ambulance_id):
        raise HTTPException(422, "Choose at least one resource")
    chosen = ((body.ambulance_id, AMBULANCES, "ambulance"), (body.asha_id, ASHAS, "ASHA worker"), (body.facility_id, FACILITIES, "facility"))
    for value, table, name in chosen:
        if value and value not in table:
            raise HTTPException(422, f"Unknown {name}")
    if body.ambulance_id and body.ambulance_id in busy_ambulances(db, ignore=inc.id):
        raise HTTPException(409, "That ambulance is on another call")
    inc.asha_id = body.asha_id or inc.asha_id
    inc.facility_id = body.facility_id or inc.facility_id
    inc.ambulance_id = body.ambulance_id or inc.ambulance_id
    if inc.status == "open":
        inc.status = "assigned"
    names = ", ".join(table[v]["name"] for v, table, _ in chosen if v)
    add_event(db, inc.id, "assign", "Dispatcher confirmed: " + names, user.username)
    note = None
    if body.asha_id:
        note = create_alert(db, inc, body.asha_id)
        add_event(db, inc.id, "alert", f"Alert for {note.to_name}: {said(note.status)}", "system")
    audit(db, user, "assign", request, inc.id, names)
    save(db, inc)
    if note:
        tasks.add_task(send_sms, note.id)
        hub.publish("events", {"type": "notification", "incident_id": inc.id})
    return {"incident": incident_summary(inc, user), "notification": {"channel": note.channel, "status": note.status} if note else None}


@router.post("/incidents/{incident_id}/edit")
def edit(incident_id: str, body: Edit, request: Request, user: User = Depends(require("incident.edit")),
         db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    is_open(inc)
    if body.village is not None:
        inc.village = redact(body.village.strip()) or None
        spot = VILLAGES.get(inc.village or "")
        inc.lat, inc.lng = (spot["lat"], spot["lng"]) if spot else (None, None)
    if body.landmark is not None:
        inc.landmark = redact(body.landmark.strip()) or None
    if body.lat is not None and body.lng is not None:
        inc.lat, inc.lng = body.lat, body.lng
    inc.location_locked = True
    add_event(db, inc.id, "location", f"Location set by hand: {inc.village or 'map position'}", user.username)
    audit(db, user, "edit_location", request, inc.id)
    save(db, inc)
    return incident_summary(inc, user)


@router.post("/incidents/{incident_id}/note", status_code=201)
def add_note(incident_id: str, body: NoteIn, request: Request, user: User = Depends(require("incident.note")),
             db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    db.add(Note(incident_id=inc.id, author=user.username, role=user.role, kind=body.kind, text=redact(body.text)))
    add_event(db, inc.id, "note", "Voice note added" if body.kind == "voice" else "Note added", user.username)
    audit(db, user, "note", request, inc.id)
    save(db, inc)
    return {"ok": True}


@router.post("/incidents/{incident_id}/callback")
def callback(incident_id: str, request: Request, user: User = Depends(require("incident.edit")), db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    is_open(inc)
    add_event(db, inc.id, "callback", "Callback requested through the switchboard.", user.username)
    audit(db, user, "callback", request, inc.id)
    save(db, inc)
    return {"ok": True, "call_reference": inc.call_id,
            "message": "Callback logged. Phone numbers are never stored, so use the call reference at the switchboard."}


@router.post("/incidents/{incident_id}/field-update")
def field_update(incident_id: str, body: FieldUpdate, request: Request, user: User = Depends(require("field.update")),
                 db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    is_open(inc)
    inc.status = body.status
    late = f" (sent from the phone at {body.client_ts})" if body.client_ts else ""
    add_event(db, inc.id, "field", f"Field status: {said(body.status)}{late}", user.username)
    if body.note:
        db.add(Note(incident_id=inc.id, author=user.username, role=user.role, kind="note", text=redact(body.note)))
    audit(db, user, "field_update", request, inc.id, body.status)
    save(db, inc)
    return incident_summary(inc, user)


@router.post("/incidents/{incident_id}/close")
def close(incident_id: str, body: Close, request: Request, user: User = Depends(require("incident.close")),
          db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    is_open(inc)
    call = db.get(CallSession, inc.call_id)
    if call and call.status == "active":
        finish_call(db, call)
        db.refresh(inc)
    feedback = None
    if body.outcome == "false_positive" and inc.system_level != "GREEN":
        feedback = add_feedback(db, inc, "GREEN", "Closed as a false positive", user)
    if body.note:
        db.add(Note(incident_id=inc.id, author=user.username, role=user.role, kind="note", text=redact(body.note)))
    inc.status, inc.outcome, inc.closed_at = "closed", body.outcome, now_iso()
    inc.closure = {"outcome": body.outcome, "by": user.username, "at": inc.closed_at, "raw_audio_files": raw_audio_files()}
    add_event(db, inc.id, "close", f"Closed: {said(body.outcome)}", user.username)
    audit(db, user, "close", request, inc.id, body.outcome)
    save(db, inc)
    if feedback:
        hub.publish("events", {"type": "feedback", "id": feedback.id})
    return {"incident": incident_summary(inc, user), "closure": inc.closure}


@router.get("/incidents/{incident_id}/report")
def report(incident_id: str, request: Request, user: User = Depends(require("incident.list")), db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(incident_id, user, db)
    audit(db, user, "export_report", request, inc.id)
    db.commit()
    actions = db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.incident_id == inc.id))
    return {**incident_detail(db, inc, user), "generated_at": now_iso(), "generated_by": user.username, "audit_entries": actions,
            "raw_audio_files": raw_audio_files(), "redacted": True}


@router.get("/resources")
def resources(user: User = Depends(require("resources.view")), db: Session = Depends(get_db)) -> dict[str, Any]:
    return all_resources(db)


@router.get("/facilities/nearest")
def nearest(lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180),
            capability: list[str] = Query(default=[], max_length=6),
            user: User = Depends(require("resources.view"))) -> list[dict[str, Any]]:
    return nearest_facilities(lat, lng, capability)


@router.post("/alerts/asha", status_code=201)
def alert_asha(body: AlertIn, request: Request, tasks: BackgroundTasks, user: User = Depends(require("alerts.send")),
               db: Session = Depends(get_db)) -> dict[str, Any]:
    inc = visible_incident(body.incident_id, user, db)
    if body.asha_id not in ASHAS:
        raise HTTPException(422, "Unknown ASHA worker")
    row = create_alert(db, inc, body.asha_id)
    add_event(db, inc.id, "alert", f"Alert for {row.to_name}: {said(row.status)}", user.username)
    audit(db, user, "alert", request, inc.id)
    save(db, inc)
    tasks.add_task(send_sms, row.id)
    hub.publish("events", {"type": "notification", "incident_id": inc.id})
    return {"id": row.id, "channel": row.channel, "status": row.status, "message": row.message}


@router.get("/notifications")
def notifications(user: User = Depends(require("alerts.view")), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    q = select(Notification).order_by(Notification.id.desc()).limit(50)
    if user.role == "asha":
        q = q.where(Notification.asha_id == user.asha_id)
    return [{"id": n.id, "incident_id": n.incident_id, "to_name": n.to_name, "channel": n.channel, "status": n.status,
             "message": n.message, "ts": n.ts} for n in db.scalars(q).all()]
