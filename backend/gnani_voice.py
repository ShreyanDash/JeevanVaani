"""Records the first-aid texts and caller prompts in a Gnani.ai voice, so the app can play them with no key and no internet.

    python gnani_voice.py cost      counts the characters and the price. No internet.
    python gnani_voice.py record    records what is missing or changed. SPENDS CREDITS.

Needs GNANI_API_KEY in backend/.env. Only our own fixed texts are sent: never a caller's words or voice.
Gnani has no Odia voice. Odia keeps the device's own voice.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import httpx
from dotenv import dotenv_values

HERE = Path(__file__).parent
APP = HERE.parent / "frontend"
OUT, LIST = APP / "public" / "voice", APP / "lib" / "voices.json"
URL = "https://api.vachana.ai/api/v1/tts/inference"
MODEL, VOICE = "timbre-v3.0", "Shivani"
LOCALE = {"en": "en-IN", "hi": "hi-IN"}
RUPEES_PER_CHAR = 18 / 10_000


def texts() -> list[tuple[str, str, str]]:
    data = json.loads((HERE / "app" / "data" / "first_aid_scripts.json").read_text(encoding="utf-8"))
    rows = [(f"{name}-{lang}.mp3", lang, item[lang]) for part in ("scripts", "prompts") for name, item in data[part].items() for lang in LOCALE]
    return [r for r in rows if "{" not in r[2]]  # the read-back prompt changes on every call


def record() -> None:
    key = (dotenv_values(HERE / ".env").get("GNANI_API_KEY") or "").strip()
    if not key:
        sys.exit("GNANI_API_KEY is missing. Put it in backend/.env first.")
    OUT.mkdir(parents=True, exist_ok=True)
    # Text to file. The app looks up the exact text, so an edited instruction can never play an old recording.
    done: dict[str, str] = json.loads(LIST.read_text(encoding="utf-8"))
    wanted = {text: name for name, _, text in texts()}
    done = {t: f for t, f in done.items() if wanted.get(t) == f and (OUT / f).exists()}
    for name, lang, text in texts():
        if text in done:
            continue
        for wait in (0, 2, 5, 10):
            time.sleep(wait)
            r = httpx.post(URL, headers={"X-API-Key-ID": key}, timeout=90, json={
                "text": text, "voice": VOICE, "model": MODEL, "language": LOCALE[lang],
                "audio_config": {"sample_rate": 24000, "container": "mp3", "bitrate": "64k"}})
            if r.status_code != 429:
                break
        if r.status_code != 200 or not r.headers.get("content-type", "").startswith("audio/"):
            sys.exit(f"{name}: {r.status_code} {r.text[:300]}")
        (OUT / name).write_bytes(r.content)
        done[text] = name
        LIST.write_text(json.dumps(done, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"{name}  {len(r.content) // 1024} KB")
        time.sleep(1.1)  # the free plan allows one request a second
    LIST.write_text(json.dumps(done, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    if sys.argv[1:] == ["cost"]:
        n = sum(len(t) for _, _, t in texts())
        print(f"{len(texts())} recordings, {n} characters, about {n * RUPEES_PER_CHAR:.0f} rupees before tax")
    elif sys.argv[1:] == ["record"]:
        record()
    else:
        sys.exit(__doc__)
