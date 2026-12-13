"""Golden paths, access control, privacy and assignment, through the real API."""
import json
import logging
import sqlite3
import time

import pytest
from uvicorn.logging import AccessFormatter
from starlette.websockets import WebSocketDisconnect

from app.config import DEFAULT_DEMO_PASSWORD, Settings, check_production_settings, settings
from app.redaction import RedactingFilter, install_log_redaction
from app.security import RateLimiter, issue_link_token


def test_red_path(api):
    call, states = api.script("red_pph", user="caller")
    assert states[1]["assessment"]["primary_rule"] == "PPH-02"
    assert states[2]["assessment"]["primary_rule"] == "PPH-01"
    assert states[1]["incident"]["time_to_red_ms"] < 5000
    assert [e["phrase"] for e in states[2]["assessment"]["evidence"]] == ["delivery hela", "bleeding", "dizzy"]
    final = states[-1]
    assert final["incident"]["level"] == "RED" and final["incident"]["village"] == "Nuagaon"
    assert final["extraction"]["landmark"] == "Shiv mandir"
    text = json.dumps(final["transcript"])
    assert "[PHONE]" in text and "43210" not in text
    assert {"slow_repeat", "readback"} <= {r["kind"] for r in final["repairs"]}


def test_green_path_never_escalates(api):
    call, states = api.script("green_cut")
    assert [s["incident"]["level"] for s in states] == ["GREEN"] * 3
    assert "bleeding" in states[1]["assessment"]["signals"]
    api.post(f"/calls/{call}/end")
    assert api.get(f"/calls/{call}/state")["incident"]["level"] == "GREEN"


def test_correction_loop(api):
    call, states = api.script("correction_maternal")
    inc = states[-1]["incident"]
    assert (inc["level"], inc["primary_rule"]) == ("AMBER", "MAT-02")
    out = api.post("/dispatcher/override", {"incident_id": inc["id"], "level": "RED", "reason": "vision going dark"})
    row = api.get("/feedback")[0]
    assert row["id"] == out["feedback_id"] and (row["system_level"], row["corrected_level"]) == ("AMBER", "RED")

    v1 = api.get("/models")["versions"][0]
    v2 = api.post("/models/retrain", user="admin")
    assert v2["active"] and v2["training"]["live_corrections"] >= 1
    assert v2["metrics"]["system"]["red_recall"] > v1["metrics"]["system"]["red_recall"]
    assert v2["metrics"]["system"]["green_escalations"] == 0

    _, again = api.script("correction_maternal")
    a = again[-1]["assessment"]
    assert (a["level"], a["primary_rule"], a["human_review_required"]) == ("RED", "ML-ESC-01", True)
    _, green = api.script("green_cut")
    assert all(s["incident"]["level"] == "GREEN" for s in green)
    _, red = api.script("red_pph")
    assert red[1]["assessment"]["primary_rule"] == "PPH-02"

    assert api.post("/models/v1/activate", user="admin")["active"]
    assert [m["id"] for m in api.get("/models")["versions"] if m["active"]] == ["v1"]


def test_advice_follows_the_dispatchers_level(api):
    inc = api.say(api.start(), "pregnant hai, sir dard ho raha hai")["incident"]["id"]
    assert "same-day" in api.get(f"/incidents/{inc}")["action"]
    api.post("/dispatcher/override", {"incident_id": inc, "level": "RED"})
    action = api.get(f"/incidents/{inc}")["action"]
    assert "same-day" not in action and "ambulance" in action


def test_no_de_escalation_and_override_floor(api):
    call = api.start()
    api.say(call, "kal delivery hui, bahut bleeding ho rahi hai")
    state = api.say(call, "khoon ruk gaya hai")
    assert state["incident"]["level"] == "RED"
    inc = state["incident"]["id"]
    api.post("/dispatcher/override", {"incident_id": inc, "level": "GREEN"})
    assert api.say(call, "theek hai")["incident"]["level"] == "GREEN"  # the dispatcher's choice stands
    assert api.say(call, "ab saans nahi le rahi")["incident"]["level"] == "RED"  # a new danger sign, though PPH-02 is still primary
    other = api.start()
    inc = api.say(other, "ulti ho rahi hai")["incident"]["id"]
    api.post("/dispatcher/override", {"incident_id": inc, "level": "GREEN"})
    assert api.say(other, "ab saans nahi le rahi")["incident"]["level"] == "RED"  # new evidence


def test_consent_required(api):
    call = api.post("/calls/start", {"language": "hi"}, "caller")["id"]
    api.post(f"/calls/{call}/utterance", {"text": "hello"}, "caller", status=409)
    out = api.post(f"/calls/{call}/consent", {"agreed": False}, "caller")
    assert "112" in out["notice"]["en"] and out["status"] == "declined"
    api.post(f"/calls/{call}/utterance", {"text": "hello"}, "caller", status=409)
    state = api.get(f"/calls/{call}/state", "caller")
    assert state["transcript"] == [] and state["incident"] is None


def test_keypad(api):
    call = api.start()
    api.say(call, "papa ko chakkar aaya, gir gaye")
    state = api.post(f"/calls/{call}/utterance", {"dtmf": "2"})
    assert state["assessment"]["primary_rule"] == "NEURO-01"


def test_call_ownership_http_and_ws(api):
    call = api.start("caller")
    for path in ("state", "transcript", "extraction"):
        api.get(f"/calls/{call}/{path}", "caller2", status=404)
    api.post(f"/calls/{call}/utterance", {"text": "hi"}, "caller2", status=404)
    api.post(f"/calls/{call}/replay", {"script_id": "red_pph"}, "caller2", status=404)
    with pytest.raises(WebSocketDisconnect):
        with api.client.websocket_connect(f"/calls/{call}/stream?token={api.token('caller2')}"):
            pass
    with api.client.websocket_connect(f"/calls/{call}/stream?token={api.token('caller')}") as ws:
        assert ws.receive_json()["type"] == "snapshot"
        api.say(call, "ulti ho rahi hai", "caller")
        assert ws.receive_json()["type"] == "update"


def test_events_socket(api):
    with pytest.raises(WebSocketDisconnect):
        with api.client.websocket_connect(f"/events?token={api.token('caller')}"):
            pass
    with api.client.websocket_connect(f"/events?token={api.token('dispatcher')}") as ws:
        api.say(api.start(), "ulti ho rahi hai")
        assert ws.receive_json()["type"] == "incident"
    with api.client.websocket_connect(f"/events?token={api.token('asha')}") as ws:
        api.say(api.start(), "ulti ho rahi hai")
        assert ws.receive_json() == {"type": "refresh"}


def test_timed_replay(api):
    call = api.start()
    api.post(f"/calls/{call}/replay", {"script_id": "red_pph", "speed": 20})
    api.post(f"/calls/{call}/replay", {"script_id": "red_pph"}, status=409)
    for _ in range(100):
        state = api.get(f"/calls/{call}/state")
        if state["call"]["status"] == "ended":
            break
        time.sleep(0.1)
    assert len(state["transcript"]) == 5 and state["incident"]["level"] == "RED"


def test_assignment_field_update_and_closure(api):
    call, states = api.script("red_pph")
    inc = states[-1]["incident"]["id"]
    api.get(f"/incidents/{inc}", "asha", status=404)  # not assigned yet
    rec = api.get(f"/incidents/{inc}/recommendation")
    pick = rec["recommended"]
    assert pick["facility_id"] == "F-DHH" and pick["asha_id"] == "ASHA-1" and pick["ambulance_id"] and rec["confirm_required"]
    out = api.post(f"/incidents/{inc}/assign", pick)
    assert out["notification"] == {"channel": "fallback_dashboard", "status": "shown_on_dashboard"}
    note = api.get("/notifications")[0]
    assert note["incident_id"] == inc and "Nuagaon" in note["message"]

    link = note["message"].split("t=")[1]
    assert api.client.get(f"/incidents/{inc}", params={"t": link}).json()["id"] == inc
    assert api.client.get("/incidents/JV-0001", params={"t": link}).status_code == 401
    assert api.client.get("/incidents", headers={"Authorization": f"Bearer {link}"}).status_code == 401

    _, second = api.script("red_pph")
    other = second[-1]["incident"]["id"]
    api.post(f"/incidents/{other}/assign", {"ambulance_id": pick["ambulance_id"]}, status=409)

    api.get(f"/incidents/{inc}", "asha2", status=404)
    api.post(f"/incidents/{inc}/field-update", {"status": "on_scene", "note": "mera naam Gita hai, call 9876543210"}, "asha")
    detail = api.get(f"/incidents/{inc}", "asha")
    assert detail["status"] == "on_scene" and "Gita" not in json.dumps(detail["notes"]) and "9876543210" not in json.dumps(detail)
    closed = api.post(f"/incidents/{inc}/close", {"outcome": "handed_over"})
    assert closed["closure"]["raw_audio_files"] == 0
    report = api.get(f"/incidents/{inc}/report")
    assert report["raw_audio_files"] == 0 and "43210" not in json.dumps(report) and report["audit_entries"] > 3
    api.post(f"/incidents/{inc}/close", {"outcome": "handed_over"}, status=409)


def test_edit_location_is_kept(api):
    call, states = api.script("green_cut")
    inc = states[-1]["incident"]["id"]
    out = api.post(f"/incidents/{inc}/edit", {"village": "Gopalpur", "landmark": "pond"})
    assert (out["village"], out["lat"]) == ("Gopalpur", 20.2080)
    assert api.say(call, "Haripur gaon")["incident"]["village"] == "Gopalpur"


def test_false_positive_writes_feedback(api):
    inc = api.say(api.start(), "ulti ho rahi hai")["incident"]["id"]
    api.post(f"/incidents/{inc}/close", {"outcome": "false_positive"})
    row = api.get("/feedback")[0]
    assert (row["incident_id"], row["corrected_level"]) == (inc, "GREEN")


def test_rbac(api):
    _, states = api.script("red_pph")
    inc = states[-1]["incident"]["id"]
    api.post("/dispatcher/override", {"incident_id": inc, "level": "GREEN"}, "asha", status=403)
    api.post("/models/retrain", user="dispatcher", status=403)
    api.post(f"/incidents/{inc}/assign", {"asha_id": "ASHA-1"}, "auditor", status=403)
    api.get("/incidents", "caller", status=403)
    api.get("/audit", "dispatcher", status=403)
    assert api.client.get("/incidents").status_code == 401
    seen = api.get(f"/incidents/{inc}", "auditor")
    assert seen["village"] == "Nuagaon" and seen["lat"] is None and seen["landmark"] is None and seen["location_masked"]
    assert "Shiv mandir" not in json.dumps(seen) and seen["assigned"] is None


def test_redaction_in_logs(api, capsys):
    stream = logging.StreamHandler()
    records = []
    stream.emit = lambda r: records.append(stream.format(r))  # type: ignore[method-assign]
    logger = logging.getLogger("uvicorn.access")
    logger.addHandler(stream)
    install_log_redaction()
    try:
        logger.warning('%s - "%s %s"', "127.0.0.1", "GET", "/calls/a/stream?token=secret.jwt.value")
        logger.warning("caller said mera naam Sunita hai, 98765 43210")
    finally:
        logger.removeHandler(stream)
    joined = " ".join(records)
    assert len(records) == 2 and not any(s in joined for s in ("secret.jwt", "Sunita", "43210"))


def test_access_log_lines_are_clean_and_readable():
    stream = logging.StreamHandler()
    stream.setFormatter(AccessFormatter('%(client_addr)s "%(request_line)s" %(status_code)s', use_colors=False))
    record = logging.LogRecord("uvicorn.access", logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d',
                               ("127.0.0.1:53696", "GET", "/incidents/JV-0001?t=secret.jwt.value", "1.1", 200), None)
    assert RedactingFilter().filter(record)
    assert stream.format(record) == '127.0.0.1:53696 "GET /incidents/JV-0001?t=[SECRET] HTTP/1.1" 200 OK'


def test_encryption_at_rest(api):
    call = api.start()
    inc = api.say(call, "zebra crossing ke paas ulti ho rahi hai")["incident"]["id"]
    api.post(f"/incidents/{inc}/note", {"text": "zebra note"})
    con = sqlite3.connect(settings.database_url.removeprefix("sqlite:///"))
    text = con.execute("select text from utterances where call_id=?", (call,)).fetchone()[0]
    note = con.execute("select text from notes where incident_id=?", (inc,)).fetchone()[0]
    assert text.startswith("enc:") and note.startswith("enc:") and "zebra" not in text + note
    assert "zebra" in api.get(f"/calls/{call}/transcript")[0]["text"]
    for sql in ("update audit_log set actor='x'", "delete from audit_log"):
        with pytest.raises(sqlite3.DatabaseError, match="append-only"):
            con.execute(sql)
    con.close()


def test_every_view_is_audited(api):
    inc = api.say(api.start(), "ulti ho rahi hai")["incident"]["id"]
    api.get(f"/incidents/{inc}", "auditor")
    rows = api.get(f"/audit/{inc}")
    assert rows[-1]["action"] == "view_incident" and rows[-1]["actor"] == "auditor" and "testclient" not in json.dumps(rows)


def test_production_guard(monkeypatch):
    def env(**kw):
        for k, v in kw.items():
            monkeypatch.setenv(k, v)
        return Settings()
    with pytest.raises(RuntimeError, match="default"):
        check_production_settings(env(APP_ENV="prod", DEMO_PASSWORD=DEFAULT_DEMO_PASSWORD))
    with pytest.raises(RuntimeError, match="shorter"):
        check_production_settings(env(APP_ENV="prod", DEMO_PASSWORD="short"))
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        check_production_settings(env(APP_ENV="prod", DEMO_PASSWORD="a-long-enough-one", JWT_SECRET=""))
    check_production_settings(env(APP_ENV="prod", DEMO_PASSWORD="a-long-enough-one", JWT_SECRET="x" * 40))


def test_open_access_is_for_dev_only(api, monkeypatch):
    out = api.post("/auth/enter", {"username": "asha"})
    assert out["user"]["role"] == "asha" and out["token"]
    api.post("/auth/enter", {"username": "nobody"}, status=404)
    monkeypatch.setattr(settings, "open_access", False)
    api.post("/auth/enter", {"username": "admin"}, status=403)
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("OPEN_ACCESS", "1")
    assert Settings().open_access is False


def test_rate_limiter():
    limiter = RateLimiter(3)
    assert [limiter.allow("a", now=t) for t in (0, 1, 2, 3, 61)] == [True, True, True, False, True]


def test_link_token_is_for_one_incident(api):
    assert api.client.get("/incidents/JV-0002", params={"t": issue_link_token("JV-0001")}).status_code == 401


def test_public_and_headers(api):
    r = api.client.get("/health", headers={"Origin": "http://localhost"})
    assert r.json()["raw_audio_files"] == 0 and r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["access-control-allow-origin"] == "http://localhost"
    assert api.client.get("/public/metrics").json()["synthetic"] is True
    assert api.client.post("/auth/login", content=b"x" * 70000).status_code == 413
    api.post(f"/calls/{api.start()}/audio", status=503)
    for path in ("/security/overview", "/stats", "/resources", "/triage/rules", "/models/v1/card"):
        api.get(path)
