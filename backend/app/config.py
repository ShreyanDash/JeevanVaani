"""Settings. Everything has a local default so the demo runs with no keys and no Docker."""
from __future__ import annotations

import os
import secrets
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(__file__).resolve().parent / "data"
load_dotenv(BACKEND_DIR / ".env")

DEFAULT_DEMO_PASSWORD = "jeevanvaani-demo"  # nosec B105 - documented demo default; refused outside dev below


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, "").strip() or default


class Settings:
    def __init__(self) -> None:
        self.app_env = _env("APP_ENV", "dev")
        self.database_url = _env("DATABASE_URL", f"sqlite:///{(BACKEND_DIR / 'jeevanvaani.db').as_posix()}")
        self.redis_url = _env("REDIS_URL")
        self.demo_password = _env("DEMO_PASSWORD", DEFAULT_DEMO_PASSWORD)
        self.jwt_secret_set = bool(_env("JWT_SECRET"))
        # Without JWT_SECRET, a random one is used per process: tokens stop working after a restart.
        self.jwt_secret = _env("JWT_SECRET") or secrets.token_urlsafe(48)
        self.encryption_key = _env("ENCRYPTION_KEY")
        self.ip_hash_salt = _env("IP_HASH_SALT") or secrets.token_hex(16)
        self.cors_origins = [o.strip() for o in _env(
            "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000,http://localhost,capacitor://localhost"
        ).split(",") if o.strip()]
        self.frontend_url = _env("FRONTEND_URL", "http://localhost:3000").rstrip("/")
        self.asr_provider = _env("ASR_PROVIDER", "browser")
        self.whisper_model = _env("WHISPER_MODEL", "small")
        self.twilio_sid = _env("TWILIO_ACCOUNT_SID")
        self.twilio_token = _env("TWILIO_AUTH_TOKEN")
        self.twilio_from = _env("TWILIO_FROM")
        self.asha_sms_to = _env("ASHA_SMS_TO")
        self.ml_artifacts_dir = Path(_env("ML_ARTIFACTS_DIR", str(BACKEND_DIR / "artifacts")))
        self.rate_limit_per_min = int(_env("RATE_LIMIT_PER_MIN", "600"))
        self.login_limit_per_min = int(_env("LOGIN_LIMIT_PER_MIN", "10"))
        # Entering without a password is for the local demo only. It never works outside dev.
        self.open_access = self.app_env == "dev" and _env("OPEN_ACCESS", "1") != "0"
        self.token_hours = int(_env("TOKEN_HOURS", "12"))

    @property
    def twilio_configured(self) -> bool:
        return all([self.twilio_sid, self.twilio_token, self.twilio_from, self.asha_sms_to])


settings = Settings()


def check_production_settings(s: Settings = settings) -> None:
    """Refuse to start outside dev with demo-grade secrets."""
    if s.app_env == "dev":
        return
    problems = []
    if s.demo_password == DEFAULT_DEMO_PASSWORD:
        problems.append("DEMO_PASSWORD is still the default")
    if len(s.demo_password) < 12:
        problems.append("DEMO_PASSWORD is shorter than 12 characters")
    if not s.jwt_secret_set:
        problems.append("JWT_SECRET is not set")
    if problems:
        raise RuntimeError("Refusing to start with APP_ENV=" + s.app_env + ": " + "; ".join(problems))
