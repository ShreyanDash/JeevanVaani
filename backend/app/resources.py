"""Fictional resources, recommendation and SMS alerts. A dispatcher confirms every assignment."""
from __future__ import annotations

import logging
import math
from typing import Any, Optional

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import Incident, Notification, TimelineEvent, now_iso, session_scope
from .redaction import redact
from .security import issue_link_token
from .state import hub
from .triage import load_json

log = logging.getLogger("jeevanvaani.alerts")
DATA = load_json("resources.json")
FACILITIES = {f["id"]: f for f in DATA["facilities"]}
ASHAS = {a["id"]: a for a in DATA["ashas"]}
AMBULANCES = {a["id"]: a for a in DATA["ambulances"]}
VILLAGES = {v["name"]: v for v in DATA["villages"]}


def km(a: dict[str, Any], lat: float, lng: float) -> float:
    r = math.radians
    h = (math.sin(r(lat - a["lat"]) / 2) ** 2
         + math.cos(r(a["lat"])) * math.cos(r(lat)) * math.sin(r(lng - a["lng"]) / 2) ** 2)
    return 2 * 6371 * math.asin(math.sqrt(h))


def eta_min(distance: float) -> int:
    """Estimate: road distance is 1.4x straight line, 35 km/h, 3 minutes to leave."""
    return round(3 + distance * 1.4 / 35 * 60)


def busy_ambulances(db: Session, ignore: Optional[str] = None) -> set[str]:
    rows = db.execute(select(Incident.ambulance_id, Incident.id).where(
        Incident.ambulance_id.is_not(None), Incident.status != "closed")).all()
    return {a for a, i in rows if a and i != ignore}


def public_asha(a: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in a.items() if k != "username"}


def all_resources(db: Session) -> dict[str, Any]:
    busy = busy_ambulances(db)
    return {"synthetic": True, "note": DATA["note"], "center": DATA["center"], "villages": DATA["villages"],
            "facilities": DATA["facilities"], "ashas": [public_asha(a) for a in DATA["ashas"]],
            "ambulances": [{**a, "available": a["id"] not in busy} for a in DATA["ambulances"]]}


def nearest_facilities(lat: float, lng: float, needs: list[str]) -> list[dict[str, Any]]:
    out = []
    for f in DATA["facilities"]:
        d = km(f, lat, lng)
        missing = [n for n in needs if n not in f["capabilities"]]
        out.append({**f, "distance_km": round(d, 1), "eta_min": eta_min(d), "missing": missing, "suitable": not missing})
    return sorted(out, key=lambda f: (not f["suitable"], len(f["missing"]), f["distance_km"]))


def recommend(db: Session, inc: Incident) -> dict[str, Any]:
    needs = DATA["required_capabilities"].get((inc.extraction or {}).get("emergency_type") or "", [])
    if inc.lat is None or inc.lng is None:
        return {"ready": False, "reason": "No location yet. Ask for the village, or set it by hand.", "needs": needs,
                "facilities": [], "ashas": [], "ambulances": [], "recommended": {}, "reasons": [], "confirm_required": True}
    lat, lng = inc.lat, inc.lng
    facilities = nearest_facilities(lat, lng, needs)
    ashas = sorted(({**public_asha(a), "covers": inc.village in a["coverage"], "distance_km": round(km(a, lat, lng), 1)}
                    for a in DATA["ashas"]), key=lambda a: (not a["covers"], a["distance_km"]))
    busy = busy_ambulances(db, ignore=inc.id)
    ambulances = []
    for a in DATA["ambulances"]:
        d = km(a, lat, lng)
        ambulances.append({**a, "available": a["id"] not in busy, "distance_km": round(d, 1), "eta_min": eta_min(d)})
    ambulances.sort(key=lambda a: (not a["available"], a["distance_km"]))
    pick = ambulances[0] if inc.level == "RED" and ambulances[0]["available"] else None
    reasons = [f"{facilities[0]['name']} is the nearest with {', '.join(needs)}" if needs and facilities[0]["suitable"]
               else f"{facilities[0]['name']} is the nearest facility",
               f"{ashas[0]['name']} covers {inc.village}" if ashas[0]["covers"] else f"{ashas[0]['name']} is the nearest ASHA worker"]
    if pick:
        reasons.append(f"{pick['name']} is about {pick['eta_min']} min away (estimate)")
    elif inc.level == "RED":
        reasons.append("All demo ambulances are busy")
    return {"ready": True, "needs": needs, "facilities": facilities, "ashas": ashas, "ambulances": ambulances,
            "recommended": {"facility_id": facilities[0]["id"], "asha_id": ashas[0]["id"],
                            "ambulance_id": pick["id"] if pick else None},
            "reasons": reasons, "confirm_required": True}


def create_alert(db: Session, inc: Incident, asha_id: str) -> Notification:
    """Stores the alert at once. Any SMS goes out later, in send_sms, so the request never waits on Twilio."""
    asha = ASHAS[asha_id]
    place = inc.village or "location not known"
    if inc.landmark:
        place += f", near {inc.landmark}"
    message = redact(f"JeevanVaani {inc.level or 'NEW'} {inc.id}: {(inc.assessment or {}).get('label', 'call')}. {place}.")
    message += f" Open: {settings.frontend_url}/incidents/?id={inc.id}&t={issue_link_token(inc.id)}"
    live = settings.twilio_configured
    row = Notification(incident_id=inc.id, asha_id=asha_id, to_name=asha["name"], message=message,
                       channel="twilio_sms" if live else "fallback_dashboard",
                       status="queued" if live else "shown_on_dashboard")
    db.add(row)
    db.flush()
    return row


def send_sms(notification_id: int) -> None:
    if not settings.twilio_configured:
        return
    with session_scope() as db:
        row = db.get(Notification, notification_id)
        if row is None:
            return
        try:
            r = httpx.post(f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_sid}/Messages.json",
                           auth=(settings.twilio_sid, settings.twilio_token), timeout=8,
                           data={"From": settings.twilio_from, "To": settings.asha_sms_to, "Body": row.message})
            r.raise_for_status()
            row.status = "sent"
        except httpx.HTTPError as exc:
            log.warning("SMS failed (%s). The alert stays on the dashboard.", type(exc).__name__)
            row.channel, row.status = "fallback_dashboard", "sms_failed_shown_on_dashboard"
            db.add(TimelineEvent(incident_id=row.incident_id, kind="alert", actor="system", ts=now_iso(),
                                 detail="SMS failed. The alert is shown on the dashboard."))
        db.commit()
        hub.publish("events", {"type": "notification", "incident_id": row.incident_id})
