"""Identity, permissions, object-level access, rate limits, audit."""
from __future__ import annotations

import hashlib
import hmac
import time
from collections import defaultdict, deque
from collections.abc import Callable
from dataclasses import dataclass
from threading import Lock
from typing import Any, Optional

import jwt
from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .config import settings
from .db import AuditLog, CallSession, Incident
from .triage import load_json

ALGORITHM = "HS256"
ROLES = ["caller", "dispatcher", "asha", "admin", "auditor"]
_ASHA_ROWS = load_json("resources.json")["ashas"]
ASHA_BY_USER = {a["username"]: a["id"] for a in _ASHA_ROWS}
USERS: dict[str, dict[str, str]] = {
    "caller": {"role": "caller", "name": "Demo caller"},
    "caller2": {"role": "caller", "name": "Demo caller 2"},
    "dispatcher": {"role": "dispatcher", "name": "Demo dispatcher"},
    "admin": {"role": "admin", "name": "Demo admin"},
    "auditor": {"role": "auditor", "name": "Demo auditor"},
    **{a["username"]: {"role": "asha", "name": a["name"]} for a in _ASHA_ROWS},
}

# permission -> roles. This is the table the Security page shows.
PERMISSIONS: dict[str, list[str]] = {
    "call.start": ["caller", "dispatcher", "admin"],
    "call.any": ["dispatcher", "admin"],
    "transcript.flag": ["dispatcher", "admin"],
    "incident.list": ["dispatcher", "asha", "admin", "auditor"],
    "incident.assign": ["dispatcher", "admin"],
    "incident.edit": ["dispatcher", "admin"],
    "incident.note": ["dispatcher", "asha", "admin"],
    "incident.close": ["dispatcher", "admin"],
    "field.update": ["asha", "dispatcher", "admin"],
    "triage.override": ["dispatcher", "admin"],
    "triage.evaluate": ["dispatcher", "admin"],
    "location.exact": ["dispatcher", "asha", "admin"],
    "resources.view": ["dispatcher", "asha", "admin", "auditor"],
    "alerts.send": ["dispatcher", "admin"],
    "alerts.view": ["dispatcher", "asha", "admin"],
    "feedback.write": ["dispatcher", "admin"],
    "feedback.view": ["dispatcher", "admin", "auditor"],
    "models.view": ["dispatcher", "admin", "auditor"],
    "models.manage": ["admin"],
    "audit.view": ["admin", "auditor"],
    "audit.incident": ["dispatcher", "admin", "auditor"],
    "stats.view": ["dispatcher", "admin", "auditor"],
    "security.view": ["caller", "dispatcher", "asha", "admin", "auditor"],
}


@dataclass(frozen=True)
class User:
    username: str
    role: str
    name: str
    asha_id: Optional[str] = None
    link_incident: Optional[str] = None

    def can(self, permission: str) -> bool:
        return self.role in PERMISSIONS.get(permission, [])


def make_user(username: str) -> User:
    info = USERS[username]
    return User(username, info["role"], info["name"], ASHA_BY_USER.get(username))


def check_password(username: str, password: str) -> Optional[User]:
    ok = hmac.compare_digest(password.encode(), settings.demo_password.encode())
    return make_user(username) if ok and username in USERS else None


def issue_token(user: User) -> str:
    now = int(time.time())
    return jwt.encode({"sub": user.username, "typ": "access", "iat": now, "exp": now + settings.token_hours * 3600},
                      settings.jwt_secret, algorithm=ALGORITHM)


def user_from_token(token: str) -> Optional[User]:
    try:
        claims = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM], options={"require": ["exp", "sub"]})
    except jwt.PyJWTError:
        return None
    # The role comes from the user table, never from the token.
    if claims.get("typ") != "access" or claims["sub"] not in USERS:
        return None
    return make_user(claims["sub"])


def issue_link_token(incident_id: str) -> str:
    now = int(time.time())
    return jwt.encode({"sub": "incident-link", "typ": "link", "inc": incident_id, "iat": now, "exp": now + 24 * 3600},
                      settings.jwt_secret, algorithm=ALGORITHM)


def link_user(token: str, incident_id: str) -> Optional[User]:
    try:
        claims = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM], options={"require": ["exp"]})
    except jwt.PyJWTError:
        return None
    if claims.get("typ") != "link" or claims.get("inc") != incident_id:
        return None
    return User("incident-link", "link", "Incident link", link_incident=incident_id)


def bearer(request: Request) -> Optional[User]:
    header = request.headers.get("authorization", "")
    return user_from_token(header[7:].strip()) if header.lower().startswith("bearer ") else None


def current_user(request: Request) -> User:
    user = bearer(request)
    if not user:
        raise HTTPException(401, "Sign in first", headers={"WWW-Authenticate": "Bearer"})
    return user


def require(permission: str) -> Callable[..., User]:
    def dep(user: User = Depends(current_user)) -> User:
        if not user.can(permission):
            raise HTTPException(403, f"Role {user.role} does not have {permission}")
        return user
    return dep


def can_access_call(user: User, call: CallSession) -> bool:
    return user.can("call.any") or call.created_by == user.username


def owned_call(call_id: str, user: User, db: Session) -> CallSession:
    call = db.get(CallSession, call_id)
    # Same answer for "missing" and "not yours", so ids cannot be probed.
    if not call or not can_access_call(user, call):
        raise HTTPException(404, "Call not found")
    return call


def can_view_incident(user: User, inc: Incident) -> bool:
    if user.role == "link":
        return user.link_incident == inc.id
    if user.role == "asha":
        return inc.asha_id == user.asha_id
    return user.can("incident.list")


def visible_incident(incident_id: str, user: User, db: Session) -> Incident:
    inc = db.get(Incident, incident_id)
    if not inc or not can_view_incident(user, inc):
        raise HTTPException(404, "Incident not found")
    return inc


def client_ip(request: Any) -> str:
    return request.client.host if request.client else "unknown"


def ip_hash(ip: str) -> str:
    return hashlib.sha256(f"{settings.ip_hash_salt}:{ip}".encode()).hexdigest()[:24]


def audit(db: Session, user: User, action: str, request: Any, incident_id: Optional[str] = None,
          detail: Optional[str] = None) -> None:
    db.add(AuditLog(actor=user.username, role=user.role, action=action, incident_id=incident_id,
                    detail=(detail or "")[:300] or None, ip_hash=ip_hash(client_ip(request))))


class RateLimiter:
    """Sliding window, per process."""

    def __init__(self, limit: int, window_s: float = 60.0) -> None:
        self.limit, self.window = limit, window_s
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def allow(self, key: str, now: Optional[float] = None) -> bool:
        now = time.monotonic() if now is None else now
        with self._lock:
            hits = self._hits[key]
            while hits and hits[0] <= now - self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                return False
            hits.append(now)
            if len(self._hits) > 10_000:
                for k in [k for k, v in self._hits.items() if not v or v[-1] <= now - self.window]:
                    del self._hits[k]
            return True


general_limiter = RateLimiter(settings.rate_limit_per_min)
login_limiter = RateLimiter(settings.login_limit_per_min)
