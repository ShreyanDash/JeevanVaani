"""Grows the SYNTHETIC training set with Adaption (adaptionlabs.ai), then trains and measures our own small model on it.

    python adaption_expand.py export      writes the training sentences to a file. No internet.
    python adaption_expand.py estimate    uploads them and asks for the price. Generates nothing.
    python adaption_expand.py run         generates the new sentences. SPENDS CREDITS.
    python adaption_expand.py train       checks the new sentences, trains, and compares with v1. No internet.

Needs ADAPTION_API_KEY in backend/.env. Only made-up training sentences are sent: never the test set, never team calls.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

from app.ml import dataset
from app.ml.model import JsonModel, evaluate, fit, run_system
from app.triage import engine

HERE = Path(__file__).parent
WORK = HERE / "artifacts" / "adaption"
SENT, GOT, STATE = WORK / "sent.csv", WORK / "received.jsonl", WORK / "state.json"
SIMILAR_ROWS = 600
LANGUAGES = ["hi", "or"]
SAMPLE = 0.25
LABELS = ("RED", "AMBER", "GREEN")
TOO_CLOSE = 0.8


def client() -> Any:
    from adaption import Adaption
    from dotenv import dotenv_values

    key = (dotenv_values(HERE / ".env").get("ADAPTION_API_KEY") or "").strip()
    if not key:
        sys.exit("ADAPTION_API_KEY is missing. Put it in backend/.env first.")
    return Adaption(api_key=key)


def state(**new: str) -> dict[str, str]:
    saved = json.loads(STATE.read_text()) if STATE.exists() else {}
    if new:
        saved.update(new)
        STATE.write_text(json.dumps(saved, indent=2))
    return saved


def export() -> None:
    WORK.mkdir(parents=True, exist_ok=True)
    rows = dataset.build()["train"]
    with SENT.open("w", encoding="utf-8", newline="") as f:
        out = csv.writer(f)
        out.writerow(["prompt", "completion"])
        out.writerows([r["text"], r["label"]] for r in rows)
    print(f"{len(rows)} made-up sentences in {SENT.relative_to(HERE)}")


def estimate() -> None:
    api = client()
    if "source" not in state():
        export()
        # Raw keeps our sentences and levels exactly as written.
        state(source=api.datasets.upload_file(str(SENT), name="JeevanVaani synthetic calls", processing_mode="raw",
                                              column_mapping={"prompt": "prompt", "completion": "completion"}).dataset_id)
    source = state()["source"]
    print("Imported:", api.datasets.wait_for_completion(source).row_count, "rows")
    price = api.datasets.augment(source, similar_rows=SIMILAR_ROWS, estimate=True)
    print(f"{SIMILAR_ROWS} similar sentences: {price.estimated_credits_consumed} credits")
    for code in LANGUAGES:
        try:
            price = api.datasets.translate(source, languages=[code], sample_rate=SAMPLE, estimate=True)
            print(f"Translate a quarter to '{code}': {price.estimated_credits_consumed} credits")
        except Exception as e:  # an unsupported language is an answer, not a failure
            print(f"Translate to '{code}': refused, {e}")


def run() -> None:
    api = client()
    source = state().get("source") or sys.exit("Run estimate first.")
    # The same key means a second try returns the first result instead of paying again.
    made = api.datasets.augment(source, similar_rows=SIMILAR_ROWS, idempotency_key=f"jv-similar-{source}-{SIMILAR_ROWS}")
    state(similar=made.dataset_id)
    api.datasets.wait_for_completion(made.dataset_id)
    from adaption import BadRequestError

    def translate(codes: list[str]) -> Any:
        return api.datasets.translate(made.dataset_id, languages=codes, sample_rate=SAMPLE,
                                      idempotency_key=f"jv-translate-{made.dataset_id}-{'-'.join(codes)}")

    try:
        both = translate(LANGUAGES)
    except BadRequestError as e:
        print(f"Odia was refused, so Hindi only: {e}")
        both = translate(["hi"])
    state(translated=both.dataset_id)
    print("Finished:", api.datasets.wait_for_completion(both.dataset_id).row_count, "rows")
    api.datasets.download(both.dataset_id, file_format="jsonl").write_to_file(str(GOT))


def grams(text: str) -> set[str]:
    t = re.sub(r"\W+", " ", text.lower()).strip()
    return {t[i:i + 4] for i in range(max(1, len(t) - 3))}


def held_out(join_id: str) -> bool:
    """One source sentence in four, with all its translations, is kept for testing. Decided by its id, not by us."""
    return int(hashlib.sha256(join_id.encode()).hexdigest(), 16) % 4 == 0


def check(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, int]]:
    """Sorts what came back into training rows and a Hindi and Odia script test.

    Adaption's own levels cannot be trusted: nearly all of its 65 new GREEN sentences were emergencies, such as choking.
    So a translation of our sentence keeps our level, and an invented sentence is used only when it is RED.
    """
    data = dataset.build()
    test = [grams(r["text"]) for r in data["test"]]
    ours = {r["text"].strip().lower(): r["label"] for r in data["train"]}
    source = {r["translation_join_id"]: r for r in rows if r["target_language_code"] == "original"}
    seen = set(ours)
    dropped = dict.fromkeys(["invented, not RED", "rules disagree", "withheld phrase", "too close to a test call", "repeated"], 0)
    train_rows, native = [], []
    for row in rows:
        text, low = row["original_prompt"].strip(), row["original_prompt"].strip().lower()
        if low in ours:
            continue
        parent = source.get(row["translation_join_id"], row)
        known = ours.get(parent["original_prompt"].strip().lower())
        label = known or parent["original_completion"].strip().upper().rstrip(".")
        g = grams(text)
        if not known and label != "RED":
            dropped["invented, not RED"] += 1
        elif low in seen:
            dropped["repeated"] += 1
        # v1 must not know this family: the live demo of learning depends on it.
        elif any(p in low for p in ("andhera", "andhere", "andhaara", "going dark", "अंधेरा", "अँधेरा", "ଅନ୍ଧାର")):
            dropped["withheld phrase"] += 1
        elif any(len(g & t) / len(g | t) >= TOO_CLOSE for t in test):
            dropped["too close to a test call"] += 1
        elif known and held_out(row["translation_join_id"]):
            seen.add(low)
            native.append({"text": text, "label": label, "withheld_family": False, "lang": row["target_language_code"]})
        # The written rules know the danger signs. A sentence they call RED cannot be taught as something milder.
        elif label != "RED" and run_system(text, engine, None)[0] == "RED":
            dropped["rules disagree"] += 1
        else:
            seen.add(low)
            train_rows.append({"text": text, "label": label, "kind": "translated" if known else "invented"})
    return train_rows, native, dropped


def train() -> None:
    if not GOT.exists():
        sys.exit("Nothing received from Adaption yet. Run estimate, then run.")
    rows = [json.loads(line) for line in GOT.read_text(encoding="utf-8").splitlines() if line.strip()]
    extra, native, dropped = check(rows)
    data = dataset.build()
    print(f"Received {len(rows)}, of which 600 are ours. New for training: {len(extra)}. Left out: {dropped}")
    print("New for training:", {f"{k} {lb}": sum(r["label"] == lb and r["kind"] == k for r in extra) for k in ("translated", "invented") for lb in LABELS})
    for name, more in (("v1", []), ("adaption", extra)):
        art = fit(data["train"] + more, name)
        model = JsonModel(art)
        art["metrics"] = evaluate(model, data["test"], engine)
        art["native_test"] = evaluate(model, native, engine)
        art["training"] = {"base": len(data["train"]), "adaption": len(more), "total": len(data["train"]) + len(more), "synthetic_base": True}
        (WORK / f"{name}.json").write_text(json.dumps(art, ensure_ascii=False), encoding="utf-8")
        for title, result in (("200 test calls", art["metrics"]), (f"{len(native)} in Hindi and Odia script", art["native_test"])):
            for part in ("system", "model_only"):
                m = result[part]
                print(f"{name:9}{title:31}{part:11} RED recall {m['red_recall']:.1%}  precision {m['red_precision'] or 0:.1%}  accuracy {m['accuracy']:.1%}"
                      f"  GREEN raised {m['green_escalations']}  {m['confusion']}")


if __name__ == "__main__":
    steps = {"export": export, "estimate": estimate, "run": run, "train": train}
    if len(sys.argv) != 2 or sys.argv[1] not in steps:
        sys.exit(__doc__)
    steps[sys.argv[1]]()
