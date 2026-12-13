"""Structured fields from the (already redacted) transcript, each with a confidence, plus repair triggers."""
from __future__ import annotations

import re
from typing import Any, Optional

from .triage import load_json, words

VILLAGES = {v["name"].casefold(): v for v in load_json("resources.json")["villages"]}
NATIVE_VILLAGES = {
    "नुआगांव": "Nuagaon", "नुआगाँव": "Nuagaon", "कांटापड़ा": "Kantapada", "कंटापड़ा": "Kantapada", "बालियापड़ा": "Baliapada",
    "गोपालपुर": "Gopalpur", "रघुनाथपुर": "Raghunathpur", "हरिपुर": "Haripur",
    "ନୂଆଗାଁ": "Nuagaon", "ନୂଆଗାଆଁ": "Nuagaon", "କଣ୍ଟାପଡ଼ା": "Kantapada", "ବାଲିଆପଡ଼ା": "Baliapada", "ଗୋପାଳପୁର": "Gopalpur",
    "ରଘୁନାଥପୁର": "Raghunathpur", "ହରିପୁର": "Haripur", "ସୁନ୍ଦରପଡ଼ା": "Sundarpada",
}
_NOT_PLACE = {"mera", "mere", "hamara", "hamare", "apna", "mo", "ama", "our", "my", "the", "this", "is", "us", "ek", "a",
              "hum", "in", "ye", "yeh", "pura", "poora", "kaun", "kis", "from", "ei", "bilkul", "ji", "haan"}
_PLACE = re.compile(r"([^\s,.!?।]+)\s+(gaon|gaan|village|गांव|गाँव|गाव|ଗାଁ|ଗାଆଁ)(?![^\s,.!?।])", re.I)
_PLACE_CAP = re.compile(r"\b([A-Z][a-z]+)\s+(?:sahi|pada)\b")
_SUFFIX = re.compile(r"\b([A-Z][a-z]+(?:pada|gaon|pur|sahi))\b")
_SPOT = (r"(?:mandir|temple|masjid|mosque|church|school|bus stop|bus stand|hospital|bazaar|bazar|market|haat|pokhari|"
         r"talab|pond|panchayat office|panchayat|station|bridge|pul|chowk|chhak|anganwadi|"
         r"मंदिर|स्कूल|बस स्टॉप|बाजार|ମନ୍ଦିର|ସ୍କୁଲ|ବଜାର)")
_SIDE = r"(?:ke paas|ke pass|ke samne|ke saamne|paakhare|pakhare|pakha re|para|ke nazdeek|के पास|के सामने|ପାଖରେ)"
_LANDMARK_AFTER = re.compile(rf"(?:([^\s,.!?।]+)\s+)?({_SPOT})\s+{_SIDE}", re.I)
_LANDMARK_NEAR = re.compile(rf"\b(?:near|next to|beside|behind)\s+(?:the\s+|a\s+)?((?:[^\s,.!?।]+\s+)?{_SPOT})", re.I)
_LANDMARK_STOP = _NOT_PLACE | {"hai", "hain", "gaon", "mein", "me", "se", "re", "near", "aur", "ke", "village", "में", "है", "ରେ"}

_ONSET = re.compile(
    r"(since (?:this )?(?:morning|yesterday|last night|evening)|\b(?:\d+|one|two|three|four|ek|do|teen|tin|char|dui|tini|aadha)\s+"
    r"(?:minute|minutes|hour|hours|day|days|ghante|ghanta|din|dina)(?:\s+(?:se|ago|pehle|pehele|hela))?|"
    r"subah se|sakalu|raat se|rati ru|shaam se|kal se|kali|yesterday|\bkal\b|aaj|aaji|this morning|abhi|ebe|just now|"
    r"सुबह से|कल से|रात से|अभी|କାଲି|ସକାଳୁ|ଆଜି|ଏବେ)", re.I)
_COUNT = re.compile(r"\b(\d{1,2}|two|three|four|five|do|teen|tin|char|paanch|dui|tini)\s+(?:people|persons|log|logon|jana|injured)\b", re.I)
_NUM = {"two": 2, "three": 3, "four": 4, "five": 5, "do": 2, "teen": 3, "tin": 3, "char": 4, "paanch": 5, "dui": 2, "tini": 3}

_AGE = [
    ("newborn", {"newborn", "navjaat", "navjat", "nabajata", "sadyojata", "नवजात", "ନବଜାତ"}),
    ("child", {"bete", "beta", "beti", "bachche", "bachcha", "bachchi", "child", "son", "daughter", "kid", "pila", "pua",
               "jhia", "chhua", "बेटा", "बेटे", "बेटी", "बच्चा", "बच्चे", "ପିଲା", "ପୁଅ", "ଝିଅ"}),
    ("elderly", {"dada", "dadi", "nana", "nani", "grandfather", "grandmother", "aja", "aai", "budha", "budhi", "दादा", "दादी", "ଜେଜେ"}),
    ("adult", {"patni", "wife", "bhauja", "bhabhi", "pati", "husband", "maa", "mother", "papa", "father", "baapa", "bapa",
               "bhai", "brother", "sister", "behen", "didi", "stri", "woman", "man", "पत्नी", "पति", "माँ", "मां", "भाभी",
               "ଭାଉଜ", "ମାଆ", "ବାପା", "ସ୍ତ୍ରୀ"}),
]
_MARKERS = {
    "or": {"mo", "mora", "ebe", "kali", "hela", "hauchi", "heuni", "heuchi", "darkar", "paakhare", "pakhare", "bhauja", "achhi",
           "re", "kahuchi", "tanka", "munda", "nishwasa", "kamudi", "kamudila", "sapa", "jantrana", "rakta", "chhati", "jauchi",
           "jaichi", "pila", "ama", "au", "dina", "kana", "goda", "hata", "banti", "jwara", "nahin"},
    "hi": {"hai", "hain", "mein", "mera", "meri", "mere", "ho", "raha", "rahi", "gaya", "gayi", "ke", "ki", "ka", "aur", "se",
           "hum", "bol", "patni", "bahut", "kya", "nahi", "ko", "jaldi", "aaiye", "subah", "khoon", "saans", "dard", "ne", "uska", "bas"},
    "en": {"the", "is", "she", "he", "feeling", "my", "and", "please", "help", "ambulance", "hello", "bleeding", "delivery", "not",
           "has", "are", "we", "in", "of", "need", "pain", "pregnant", "dizzy", "her", "his", "from", "after", "with"},
}
NAMES = {"or": "Odia", "hi": "Hindi", "en": "English"}


def detect_language(text: str) -> dict[str, Any]:
    counts = {"or": 0, "hi": 0, "en": 0}
    for w in words(text):
        if any("଀" <= c <= "୿" for c in w):
            counts["or"] += 1
        elif any("ऀ" <= c <= "ॿ" for c in w):
            counts["hi"] += 1
        else:
            for lang, markers in _MARKERS.items():
                if w in markers:
                    counts[lang] += 1
    total = sum(counts.values())
    if not total:
        return {"primary": None, "mix": [], "code_mixed": False, "confidence": 0.0}
    mix = [{"lang": k, "name": NAMES[k], "share": round(v / total, 2)}
           for k, v in sorted(counts.items(), key=lambda kv: -kv[1]) if v]
    return {"primary": mix[0]["lang"], "mix": mix, "code_mixed": len([m for m in mix if m["share"] >= 0.15]) > 1,
            "confidence": round(min(0.95, 0.4 + 0.05 * total), 2)}


def find_village(text: str) -> tuple[Optional[str], float]:
    for token in re.findall(r"[^\s,.!?।]+", text):
        if token.casefold() in VILLAGES:
            return VILLAGES[token.casefold()]["name"], 0.95
        if token in NATIVE_VILLAGES:
            return NATIVE_VILLAGES[token], 0.9
    m = _PLACE.search(text)
    if m and m.group(1).casefold() not in _NOT_PLACE:
        return m.group(1), 0.6
    m = _PLACE_CAP.search(text)
    if m and m.group(1).casefold() not in _NOT_PLACE:
        return m.group(0), 0.5
    m = _SUFFIX.search(text)
    return (m.group(1), 0.5) if m else (None, 0.0)


def find_landmark(text: str) -> tuple[Optional[str], float]:
    m = _LANDMARK_AFTER.search(text)
    if m:
        before = m.group(1)
        if before and before.casefold() not in _LANDMARK_STOP and before.casefold() not in VILLAGES:
            return f"{before} {m.group(2)}", 0.85
        return m.group(2), 0.75
    m = _LANDMARK_NEAR.search(text)
    return (m.group(1), 0.8) if m else (None, 0.0)


def extract(chunks: list[dict[str, Any]], assessment: dict[str, Any], red_flag_signals: set[str]) -> dict[str, Any]:
    text = ". ".join(c["text"] for c in chunks)
    toks = set(words(text))
    signals = set(assessment["signals"])
    conf = [c.get("confidence", 0.8) for c in chunks] or [0.0]
    speech = sum(conf) / len(conf)
    village, vconf = find_village(text)
    landmark, lconf = find_landmark(text)
    onset = _ONSET.search(text)
    count = _COUNT.search(text)
    raw = count.group(1).casefold() if count else None
    victims = (_NUM.get(raw) or int(raw)) if raw else 1
    age = "newborn" if "newborn" in signals else next((g for g, ws in _AGE if toks & ws), None)
    pregnancy = "postpartum" if "postpartum" in signals else "pregnant" if "pregnancy" in signals else "unknown"
    if pregnancy != "unknown" and age in (None, "child"):
        age = "adult"  # the child in "bachcha hua" is not the patient
    etype = assessment["emergency_type"]
    flags = [s for s in assessment["signals"] if s in red_flag_signals
             and not (s == "bleeding" and "bleeding_stopped" in signals and "postpartum" not in signals)]

    def c(value: float) -> float:
        return round(min(0.99, value * (0.5 + speech / 2)), 2)

    return {
        "emergency_type": etype,
        "primary_complaint": assessment["label"] if assessment["level"] else None,
        "red_flags": flags,
        "victim_count": victims,
        "age_group": age,
        "pregnancy_status": pregnancy,
        "location_text": village,
        "landmark": landmark,
        "time_since_onset": onset.group(0) if onset else None,
        "language": detect_language(text),
        "confidence": {
            "emergency_type": c(0.95) if etype else 0.0,
            "red_flags": c(0.95) if flags else 0.0,
            "victim_count": c(0.85) if count else 0.5,
            "age_group": c(0.8) if age else 0.0,
            "pregnancy_status": c(0.95) if pregnancy != "unknown" else 0.0,
            "location_text": c(vconf), "landmark": c(lconf),
            "time_since_onset": c(0.75) if onset else 0.0,
        },
    }


LOW_CONFIDENCE = 0.6
_READBACK_LEVEL = "RED"


def repairs(chunks: list[dict[str, Any]], assessment: dict[str, Any], extraction: dict[str, Any],
            already: set[str], prompts: dict[str, dict[str, str]], lang: str) -> list[dict[str, Any]]:
    """Prompts the dispatcher (or TTS) can read out now. Each key fires once per call."""
    out: list[dict[str, Any]] = []

    def add(key: str, kind: str, reason: str, phrase: str = "") -> None:
        if key not in already:
            t = prompts[kind]
            out.append({"key": key, "kind": kind, "reason": reason,
                        "text": {k: v.replace("{phrase}", phrase) for k, v in t.items()}, "lang": lang})

    last = len(chunks) - 1
    if chunks and chunks[last].get("confidence", 1.0) < LOW_CONFIDENCE:
        add(f"slow_repeat:{last}", "slow_repeat", f"Line {last + 1} has low confidence")
    if assessment["level"] == _READBACK_LEVEL and assessment["evidence"]:
        phrase = ", ".join(e["phrase"] for e in assessment["evidence"])
        add(f"readback:{assessment['primary_rule']}", "readback", "Confirm the red flag", phrase)
    if {"unconscious", "fainted"} & set(assessment["signals"]):
        add("dtmf_conscious", "dtmf_conscious", "Check consciousness by keypad")
    if len(chunks) >= 3 and not extraction["landmark"]:
        add("landmark", "landmark", "No landmark yet")
    return out
