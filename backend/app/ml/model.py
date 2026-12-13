"""TF-IDF + logistic regression, saved as JSON. Nothing is ever unpickled."""
from __future__ import annotations

import json
import math
import statistics
from collections import Counter
from pathlib import Path
from typing import Any, Optional

from sklearn.feature_extraction.text import TfidfVectorizer

from ..triage import LEVEL_ORDER, Engine, latch
from . import dataset

LABELS = ["RED", "AMBER", "GREEN"]
PARAMS = {"analyzer": "char_wb", "ngram_range": (2, 5), "sublinear_tf": True}
WORDS_PER_SECOND = 2.5


class JsonModel:
    def __init__(self, data: dict[str, Any]) -> None:
        self.data = data
        self.version: str = data["version"]
        self.classes: list[str] = data["classes"]
        self.vocab: dict[str, int] = data["vocabulary"]
        self.idf: list[float] = data["idf"]
        self.coef: list[list[float]] = data["coef"]
        self.intercept: list[float] = data["intercept"]
        self._analyse = TfidfVectorizer(analyzer="char_wb", ngram_range=tuple(data["ngram_range"])).build_analyzer()

    @classmethod
    def load(cls, path: Path) -> "JsonModel":
        return cls(json.loads(path.read_text(encoding="utf-8")))

    def predict(self, text: str) -> dict[str, float]:
        counts = Counter(i for g in self._analyse(text) if (i := self.vocab.get(g)) is not None)
        weights = {i: (1.0 + math.log(n)) * self.idf[i] for i, n in counts.items()}
        norm = math.sqrt(sum(w * w for w in weights.values())) or 1.0
        scores = [b + sum(w / norm * row[i] for i, w in weights.items()) for row, b in zip(self.coef, self.intercept)]
        top = max(scores)
        exps = [math.exp(s - top) for s in scores]
        total = sum(exps)
        return {c: e / total for c, e in zip(self.classes, exps)}


def fit(rows: list[dict[str, Any]], version: str) -> dict[str, Any]:
    from sklearn.linear_model import LogisticRegression

    vec = TfidfVectorizer(**PARAMS)
    x = vec.fit_transform([r["text"] for r in rows])
    # alpha = 1/C, so this is C=4. scikit-learn 1.10 deprecates the C argument.
    clf = LogisticRegression(alpha=0.25, class_weight="balanced", max_iter=2000)
    clf.fit(x, [r["label"] for r in rows])
    return {
        "format": "jeevanvaani-tfidf-logreg-1", "version": version, "classes": [str(c) for c in clf.classes_],
        "ngram_range": [2, 5], "sublinear_tf": True,
        "vocabulary": {k: int(v) for k, v in vec.vocabulary_.items()},
        "idf": [round(float(v), 6) for v in vec.idf_],
        "coef": [[round(float(v), 6) for v in row] for row in clf.coef_],
        "intercept": [round(float(v), 6) for v in clf.intercept_],
    }


def _summary(pairs: list[tuple[str, str]], withheld: list[tuple[str, str]]) -> dict[str, Any]:
    matrix = {t: {p: 0 for p in LABELS} for t in LABELS}
    for truth, pred in pairs:
        matrix[truth][pred] += 1
    red = sum(matrix["RED"].values())
    predicted_red = sum(matrix[t]["RED"] for t in LABELS)
    tp = matrix["RED"]["RED"]
    return {
        "red_recall": round(tp / red, 4) if red else None,
        "red_precision": round(tp / predicted_red, 4) if predicted_red else None,
        "red_false_negative_rate": round(1 - tp / red, 4) if red else None,
        "accuracy": round(sum(matrix[c][c] for c in LABELS) / len(pairs), 4),
        "green_escalations": matrix["GREEN"]["AMBER"] + matrix["GREEN"]["RED"],
        "withheld_family_recall": round(sum(p == "RED" for _, p in withheld) / len(withheld), 4) if withheld else None,
        "confusion": matrix, "n": len(pairs),
    }


def run_system(text: str, engine: Engine, model: Optional[JsonModel]) -> tuple[str, Optional[float]]:
    """Stream a call clause by clause, latched, as production does. Returns final level and seconds to RED."""
    chunks: list[dict[str, Any]] = []
    said, state, red_at = 0, None, None
    parts = [p.strip() for p in text.split(",") if p.strip()]
    for i, part in enumerate(parts):
        start = said / WORDS_PER_SECOND
        said += len(part.split())
        chunks.append({"text": part, "start_ms": int(start * 1000), "confidence": 0.9})
        state = latch(state, engine.evaluate(chunks, model.predict if model else None, model.version if model else None,
                                             final=i == len(parts) - 1))
        if red_at is None and LEVEL_ORDER[state["level"]] == 3:
            red_at = said / WORDS_PER_SECOND
    return (state or {}).get("level") or "AMBER", red_at


def evaluate(model: JsonModel, test: list[dict[str, Any]], engine: Engine) -> dict[str, Any]:
    only, system, times = [], [], []
    for row in test:
        probs = model.predict(row["text"])
        only.append((row["label"], max(probs, key=lambda k: probs[k])))
        level, seconds = run_system(row["text"], engine, model)
        system.append((row["label"], level))
        if row["label"] == "RED" and seconds is not None:
            times.append(seconds)
    held = [i for i, r in enumerate(test) if r["withheld_family"]]
    return {
        "synthetic": True,
        "model_only": _summary(only, [only[i] for i in held]),
        "system": {**_summary(system, [system[i] for i in held]),
                   "median_time_to_red_s": round(statistics.median(times), 1) if times else None,
                   "time_to_red_note": "Estimate at 2.5 words per second"},
    }


def train_version(version: str, corrections: list[dict[str, Any]], engine: Engine, use_seed: bool) -> dict[str, Any]:
    data = dataset.build()
    rows = data["train"] + (data["feedback_seed"] if use_seed else []) + corrections
    artefact = fit(rows, version)
    artefact["metrics"] = evaluate(JsonModel(artefact), data["test"], engine)
    artefact["training"] = {"base": len(data["train"]), "feedback_seed": len(data["feedback_seed"]) if use_seed else 0,
                            "live_corrections": len(corrections), "total": len(rows), "trainer": "local scikit-learn", "synthetic_base": True}
    return artefact
