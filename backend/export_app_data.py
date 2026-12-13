"""Copies the rules, texts, dataset and model v1 into the app, with reference answers for its parity test.

Run after changing anything in app/data, the triage code or the dataset:  python export_app_data.py
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app import extraction, redaction
from app.extraction import extract, repairs
from app.ml import dataset
from app.ml.model import JsonModel, train_version
from app.redaction import redact
from app.service import RED_FLAGS, SCRIPTS
from app.triage import engine, latch, load_json, ANSWERS, answer_text, next_question

APP = Path(__file__).resolve().parent.parent / "frontend"
DATA = APP / "lib" / "local" / "data"

REDACT = [
    "mera number 98765 43210 hai, jaldi aaiye", "+91-9876543210 pe call karo", "call 09876543210", "mera naam Sunita hai", "mera naam sunita devi hai",
    "my name is Ramesh Kumar and he is hurt", "My name's ravi", "mo naa Laxmi", "mo na Sita heuchi", "मेरा नाम सुनीता है", "ମୋ ନାଁ ସୁନୀତା",
    "OTP is 482913", "pin code: 752 055", "Aadhaar 1234 5678 9012", "PAN ABCDE1234F", "house no 12/4 ke paas", "ghar number 14B mein", "plot #77",
    "I am calling about my sister", "I am Ramesh calling from Nuagaon", "this is Sita Devi speaking", "main Ravi bol raha hoon", "I am Ravi se bol raha",
    "Dr. Mohanty ko bulao", "Smt Gita Nayak is here", "nine eight seven six five four three two one zero", "teen din se bukhar hai", "account 123456789012345",
    "९८७६५ ४३२१० पर फोन करो", "୯୮୭୬୫୪୩୨୧୦", "she is 8 months pregnant, 108 ko bulao", "mera naam nahi pata", "", "patient name is [NAME]",
]
TALK: list[list[str]] = [
    ["भाभी की कल डिलीवरी हुई", "खून बंद नहीं हो रहा", "चक्कर आ रहा है, नुआगांव मंदिर के पास"], ["ମୋ ଭାଉଜ ର କାଲି ଡେଲିଭରୀ ହେଲା", "ରକ୍ତ ବନ୍ଦ ହେଉନାହିଁ", "ନୂଆଗାଁ ସ୍କୁଲ ପାଖରେ"],
    ["bleeding nahi hai, bas dard hai"], ["not unconscious, he is talking"], ["hosh nahi hai papa ko"], ["keypad 2: unconscious"], ["keypad 1: caller says the person is awake"],
    ["there are 3 people injured near the old bridge"], ["teen log ghayal hain, Balipur gaon"], ["haan ji"], ["!!!"], ["my son's bleeding won't stop"], ["khoon", "band nahi ho raha"],
    ["sans nahi le raha hai, chhoti si chot"], ["since yesterday fever, Tangi village next to the temple"], ["Kusumi gaon, pokhari paakhare, saanp ne kaata, soojan hai"],
    ["pati ko seene mein dard", "paseena aa raha hai", "Haripur hospital ke samne", "do ghante se"], ["newborn baby saans nahi le raha"],
    ["hello"] + ["kuch samajh nahi aa raha kya karna hai bataiye jaldi se"] * 4,
]


def answers(lines: list[tuple[str, float]], model: JsonModel, lang: str) -> list[dict[str, Any]]:
    out, chunks, state, seen = [], [], None, set()
    for i, (text, conf) in enumerate(lines):
        chunks.append({"text": redact(text), "start_ms": i * 2500, "end_ms": i * 2500 + 2000, "confidence": conf})
        current = engine.evaluate(chunks, model.predict, model.version, final=i == len(lines) - 1)
        state = latch(state, current)
        fields = extract(chunks, state, RED_FLAGS)
        ask = repairs(chunks, state, fields, seen, SCRIPTS["prompts"], lang)
        seen |= {r["key"] for r in ask}
        out.append({"assessment": state, "extraction": fields, "repairs": ask})
    return out


ASKED = ["mora sanga ra jhada hauchi", "mu bhala nahi", "haath jal gaya", "bukhar hai", "pati ko seene mein dard", "saanp ne kaata", "meri patni pregnant hai", "chhota sa cut laga",
         "delivery hui kal", "behosh nahi hai, ulti ho rahi hai", "papa behosh hai", "gir gaya, chot lagi", "just asking, timing kya hai", "kutte ne kaata", "phenyl pi liya"]


def paths(text: str) -> list[list[Any]]:
    """Every way a caller can answer the questions: [answers so far, level, rule, advice, next question]."""
    out: list[list[Any]] = []

    def walk(sources: list[str], chunks: list[dict[str, Any]], state: Any) -> None:
        state = latch(state, engine.evaluate(chunks))
        ask = next_question(state, sources)
        out.append([sources, state["level"], state["primary_rule"], state["script_id"], ask])
        if ask:
            for a in ANSWERS:
                source = f"q:{ask}:{a}"
                walk([*sources, source], [*chunks, {"text": answer_text(ask, a), "start_ms": len(chunks) * 1000, "end_ms": len(chunks) * 1000, "confidence": 1.0, "source": source}], state)

    walk([], [{"text": text, "start_ms": 0, "end_ms": 0, "confidence": 0.95}], None)
    return out


def write(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def module(name: str, value: Any) -> None:
    """Large files become plain modules, so TypeScript does not have to infer a type with thousands of keys."""
    text = json.dumps(json.dumps(value, ensure_ascii=False, separators=(",", ":")), ensure_ascii=False)
    (DATA / f"{name}.mjs").write_text(f"export default JSON.parse({text});\n", encoding="utf-8")


def main() -> None:
    for name in ("lexicon", "rules", "resources", "first_aid_scripts", "demo_scripts", "questions"):
        write(DATA / f"{name}.json", load_json(f"{name}.json"))
    write(DATA / "words.json", {
        "native_villages": extraction.NATIVE_VILLAGES, "not_place": sorted(extraction._NOT_PLACE), "landmark_stop": sorted(extraction._LANDMARK_STOP),
        "age": [[group, sorted(ws)] for group, ws in extraction._AGE], "markers": {k: sorted(v) for k, v in extraction._MARKERS.items()},
        "name_stop": sorted(redaction._STOP), "loose_stop": sorted(redaction._LOOSE_STOP)})
    data = dataset.build()
    v1 = train_version("v1", [], engine, use_seed=False)
    module("model_v1", v1)
    module("dataset", {"stats": dataset.stats(data), **{k: [[r["text"], r["label"], r["withheld_family"]] for r in rows] for k, rows in data.items()}})

    model = JsonModel(v1)
    calls: list[tuple[list[tuple[str, float]], str]] = [([(t, 0.9) for t in r["text"].split(", ")], "hi") for r in data["test"] + data["feedback_seed"]]
    calls += [([(t, 0.55 if i % 3 == 2 else 0.85) for i, t in enumerate(lines)], "or") for lines in TALK]
    calls += [([(c["text"], c["confidence"]) for c in s["chunks"]], s["language"]) for s in load_json("demo_scripts.json")["scripts"]]
    extra = [{"text": "Meri patni pregnant hai, saat mahine ki, subah se uska sir dard ho raha hai, aankh ke aage andhera aa raha hai", "label": "RED"}]
    v2 = train_version("v2", extra, engine, use_seed=True)
    write(APP / "tests" / "reference.json", {
        "redact": [[t, redact(t)] for t in REDACT],
        "calls": [{"lines": lines, "lang": lang, "expect": answers(lines, model, lang)} for lines, lang in calls],
        "asked": [[t, paths(t)] for t in ASKED],
        "retrain": {"corrections": extra, "metrics": v2["metrics"], "training": v2["training"], "intercept": v2["intercept"],
                    "red": [JsonModel(v2).predict(r["text"])["RED"] for r in data["test"]]},
    })
    print(f"{len(calls)} calls, {len(REDACT)} redaction cases")


if __name__ == "__main__":
    main()
