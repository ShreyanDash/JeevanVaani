import os
import tempfile
from pathlib import Path

from cryptography.fernet import Fernet

# Set before the app is imported, so tests never touch the demo database or artefacts.
_tmp = Path(tempfile.mkdtemp(prefix="jeevanvaani-test-"))
os.environ.update({
    "APP_ENV": "dev", "DATABASE_URL": f"sqlite:///{(_tmp / 'test.db').as_posix()}", "ML_ARTIFACTS_DIR": str(_tmp / "artifacts"),
    "ENCRYPTION_KEY": Fernet.generate_key().decode(), "REDIS_URL": "", "JWT_SECRET": "test-only-secret-that-is-long-enough-000",
    "LOGIN_LIMIT_PER_MIN": "10000", "RATE_LIMIT_PER_MIN": "100000", "DEMO_PASSWORD": "jeevanvaani-demo", "ASR_PROVIDER": "browser",
    "TWILIO_ACCOUNT_SID": "", "TWILIO_AUTH_TOKEN": "", "TWILIO_FROM": "", "ASHA_SMS_TO": "",
})

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


class Api:
    def __init__(self, client: TestClient):
        self.client = client
        self._tokens: dict[str, str] = {}

    def token(self, username: str) -> str:
        if username not in self._tokens:
            r = self.client.post("/auth/login", json={"username": username, "password": "jeevanvaani-demo"})
            assert r.status_code == 200, r.text
            self._tokens[username] = r.json()["token"]
        return self._tokens[username]

    def headers(self, username: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token(username)}"}

    def get(self, path: str, user: str = "dispatcher", status: int = 200, **kw):
        r = self.client.get(path, headers=self.headers(user), **kw)
        assert r.status_code == status, r.text
        return r.json()

    def post(self, path: str, body=None, user: str = "dispatcher", status=(200, 201, 202)):
        r = self.client.post(path, json=body or {}, headers=self.headers(user))
        expected = (status,) if isinstance(status, int) else status
        assert r.status_code in expected, r.text
        return r.json()

    def start(self, user: str = "dispatcher", language: str = "hi", agreed: bool = True) -> str:
        call = self.post("/calls/start", {"language": language}, user)["id"]
        self.post(f"/calls/{call}/consent", {"agreed": agreed}, user)
        return call

    def say(self, call: str, text: str, user: str = "dispatcher", **kw):
        return self.post(f"/calls/{call}/utterance", {"text": text, **kw}, user)

    def script(self, script_id: str, user: str = "dispatcher"):
        """Speaks a demo script line by line and returns the state after each line."""
        script = next(s for s in self.client.get("/demo/scripts").json()["scripts"] if s["id"] == script_id)
        call = self.start(user, script["language"])
        states = [self.say(call, c["text"], user, confidence=c["confidence"], start_ms=c["start_ms"], end_ms=c["end_ms"])
                  for c in script["chunks"]]
        return call, states


@pytest.fixture(scope="session")
def api():
    with TestClient(app) as client:
        yield Api(client)
