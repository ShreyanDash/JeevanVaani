"""Usage: python -m security.run_scan before|after

Runs bandit, pip-audit and live probes against a throwaway copy of the app. Writes what it found, nothing else.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPORTS = ROOT / "security" / "reports"


def bandit() -> dict:
    r = subprocess.run([sys.executable, "-m", "bandit", "-r", "app", "-f", "json", "-q"], cwd=ROOT, capture_output=True, text=True,
                       encoding="utf-8")
    data = json.loads(r.stdout)
    return {"tool": "bandit", "ran": True, "findings": [
        {"id": x["test_id"], "severity": x["issue_severity"], "confidence": x["issue_confidence"], "text": x["issue_text"],
         "where": f"{x['filename'].replace(chr(92), '/').lstrip('./')}:{x['line_number']}"} for x in data["results"]],
        "suppressed_with_reason": data["metrics"]["_totals"].get("nosec", 0)}


def pip_audit() -> dict:
    r = subprocess.run([sys.executable, "-m", "pip_audit", "-r", "requirements.txt", "-f", "json", "--progress-spinner", "off"],
                       cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    try:
        data = json.loads(r.stdout)
    except json.JSONDecodeError:
        return {"tool": "pip-audit", "ran": False, "error": r.stderr[-400:], "findings": []}
    return {"tool": "pip-audit", "ran": True, "packages": len(data["dependencies"]), "findings": [
        {"id": v["id"], "severity": "KNOWN_VULNERABILITY", "text": f"{d['name']} {d['version']}", "where": "requirements.txt",
         "fix": ", ".join(v["fix_versions"])} for d in data["dependencies"] for v in d.get("vulns", [])]}


def probes() -> dict:
    tmp = Path(tempfile.mkdtemp(prefix="jeevanvaani-scan-"))
    os.environ.update({"APP_ENV": "dev", "DATABASE_URL": f"sqlite:///{(tmp / 'scan.db').as_posix()}", "ML_ARTIFACTS_DIR": str(tmp),
                       "DEMO_PASSWORD": "jeevanvaani-demo", "REDIS_URL": "", "LOGIN_LIMIT_PER_MIN": "12", "RATE_LIMIT_PER_MIN": "100000"})
    import logging

    import httpx
    from fastapi.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    from app import resources
    from app.config import Settings, check_production_settings, settings
    from app.main import app
    from app.redaction import install_log_redaction

    out = []

    def check(pid: str, title: str, ok: bool, detail: str) -> None:
        out.append({"id": pid, "title": title, "passed": bool(ok), "detail": detail})

    with TestClient(app) as c:
        def auth(u: str) -> dict:
            return {"Authorization": "Bearer " + c.post("/auth/login", json={"username": u, "password": "jeevanvaani-demo"}).json()["token"]}
        a, b, d = auth("caller"), auth("caller2"), auth("dispatcher")
        call = c.post("/calls/start", json={}, headers=a).json()["id"]
        c.post(f"/calls/{call}/consent", json={"agreed": True}, headers=a)

        s = c.post(f"/calls/{call}/utterance", json={"text": "injected"}, headers=b).status_code
        check("IDOR-WRITE", "A caller cannot write to another caller's call", s in (403, 404), f"HTTP {s}")
        try:
            with c.websocket_connect(f"/calls/{call}/stream?token={b['Authorization'][7:]}"):
                opened = True
        except WebSocketDisconnect:
            opened = False
        check("IDOR-STREAM", "A caller cannot listen to another caller's stream", not opened, "socket opened" if opened else "socket refused")

        lines: list[str] = []
        handler = logging.StreamHandler()
        handler.emit = lambda r: lines.append(handler.format(r))  # type: ignore[method-assign]
        logging.getLogger("uvicorn.access").addHandler(handler)
        install_log_redaction()
        logging.getLogger("uvicorn.access").warning('%s - "GET %s"', "1.2.3.4", "/events?token=probe-secret")
        check("LOG-TOKEN", "Tokens do not reach the logs", bool(lines) and "probe-secret" not in lines[0], lines[0] if lines else "no line")

        os.environ["APP_ENV"] = "production"
        try:
            check_production_settings(Settings())
            refused = False
        except RuntimeError:
            refused = True
        os.environ["APP_ENV"] = "dev"
        check("DEFAULT-PASSWORD", "Production refuses the demo password", refused, "refused to start" if refused else "started")

        inc = c.post(f"/calls/{call}/utterance", json={"text": "ulti ho rahi hai, Nuagaon gaon"}, headers=a).json()["incident"]["id"]
        # Pretend Twilio is configured and hangs for 2 seconds. Nothing leaves this machine.
        settings.twilio_sid = settings.twilio_token = settings.twilio_from = settings.asha_sms_to = "probe"
        real, done = resources.httpx.post, []

        def slow(*_a: object, **_k: object) -> None:
            time.sleep(2)
            done.append(time.perf_counter())
            raise httpx.ConnectTimeout("probe")
        resources.httpx.post = slow  # type: ignore[assignment]
        row = c.post(f"/incidents/{inc}/assign", json={"asha_id": "ASHA-1"}, headers=d).json()["notification"]
        resources.httpx.post = real
        settings.twilio_sid = settings.twilio_token = settings.twilio_from = settings.asha_sms_to = ""
        # The answer is built before the SMS is tried, so it still says "queued".
        check("SMS-BLOCKING", "A hanging SMS provider does not hold up the dispatcher", row["status"] == "queued" and len(done) == 1,
              f"answer said '{row['status']}' before the provider timed out")

        s = c.get("/audit", headers=d).status_code
        check("RBAC-AUDIT", "A dispatcher cannot read the full audit log", s == 403, f"HTTP {s}")
        codes = [c.post("/auth/login", json={"username": "admin", "password": "wrong"}).status_code for _ in range(12)]
        check("LOGIN-LIMIT", "Password guessing is rate limited", 429 in codes, f"HTTP 429 after {codes.index(429) if 429 in codes else '-'} tries")
        h = c.get("/health").headers
        check("HEADERS", "Security headers are set", h.get("x-frame-options") == "DENY" and "content-security-policy" in h, "checked on /health")
    return {"tool": "app-probes", "ran": True, "checks": out}


def main() -> None:
    phase = sys.argv[1] if len(sys.argv) > 1 else ""
    if phase not in ("before", "after"):
        sys.exit("Usage: python -m security.run_scan before|after")
    static, deps, live = bandit(), pip_audit(), probes()
    failed = [c for c in live["checks"] if not c["passed"]]
    report = {"phase": phase, "ran_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
              "summary": {"bandit": len(static["findings"]), "pip_audit": len(deps["findings"]) if deps["ran"] else None,
                          "probes_failed": len(failed), "probes_total": len(live["checks"])},
              "bandit": static, "pip_audit": deps, "probes": live}
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / f"{phase}.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report["summary"]))
    for f in static["findings"] + deps["findings"]:
        print("finding", f["id"], f["severity"], f["where"], f["text"])
    for c in live["checks"]:
        print("pass" if c["passed"] else "FAIL", c["id"], "-", c["detail"])


if __name__ == "__main__":
    main()
