from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..security import PERMISSIONS, USERS, User, audit, check_password, client_ip, current_user, issue_token, login_limiter, make_user

router = APIRouter(prefix="/auth", tags=["auth"])


class Login(BaseModel):
    username: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=200)


def profile(user: User) -> dict[str, object]:
    return {"username": user.username, "role": user.role, "name": user.name, "asha_id": user.asha_id,
            "permissions": [p for p in PERMISSIONS if user.can(p)]}


@router.post("/login")
def login(body: Login, request: Request, db: Session = Depends(get_db)) -> dict[str, object]:
    if not login_limiter.allow(client_ip(request)):
        raise HTTPException(429, "Too many sign-in attempts. Wait a minute.")
    user = check_password(body.username, body.password)
    if not user:
        audit(db, User("unknown", "none", ""), "login_failed", request)
        db.commit()
        raise HTTPException(401, "Wrong account or password")
    audit(db, user, "login", request)
    db.commit()
    return {"token": issue_token(user), "user": profile(user)}


class Enter(BaseModel):
    username: str = Field(min_length=1, max_length=40)


@router.post("/enter")
def enter(body: Enter, request: Request, db: Session = Depends(get_db)) -> dict[str, object]:
    """Open a demo account without a password. Refused unless APP_ENV is dev."""
    if not settings.open_access:
        raise HTTPException(403, "This server needs a password")
    if body.username not in USERS:
        raise HTTPException(404, "No such account")
    user = make_user(body.username)
    audit(db, user, "enter", request)
    db.commit()
    return {"token": issue_token(user), "user": profile(user)}


@router.get("/me")
def me(user: User = Depends(current_user)) -> dict[str, object]:
    return profile(user)
