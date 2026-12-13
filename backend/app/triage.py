"""Lexicon matching and the deterministic triage engine.

Evidence for every decision is the phrase the caller said and when. The model can only raise
AMBER to RED, only in a listed high-risk context, and only with human review.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Optional

from .config import DATA_DIR

LEVEL_ORDER = {None: 0, "GREEN": 1, "AMBER": 2, "RED": 3}

# Python's \w drops Indic vowel signs, so tokens are "anything that is not a separator".
_TOKEN = re.compile(r"[^\s.,;:!?।॥\"“”()\[\]{}/…|\-–—]+")
_CLAUSE_BREAK = re.compile(r"[.,;:!?।॥]")
_DROP = str.maketrans("", "", "'’‘`​‌‍﻿")


def load_json(name: str) -> dict[str, Any]:
    return json.loads((DATA_DIR / name).read_text(encoding="utf-8"))


def normalise(text: str) -> str:
    return unicodedata.normalize("NFC", text).translate(_DROP).casefold()


def words(text: str) -> list[str]:
    return _TOKEN.findall(normalise(text))


@dataclass
class Token:
    norm: str
    surface: str
    chunk: int
    clause: int


@dataclass
class Match:
    signal: str
    start: int
    end: int  # exclusive
    phrase: str
    negated: bool = False


@dataclass
class Scan:
    signals: dict[str, dict[str, Any]] = field(default_factory=dict)
    negated: list[str] = field(default_factory=list)
    word_count: int = 0


class Lexicon:
    def __init__(self, data: Optional[dict[str, Any]] = None) -> None:
        data = data or load_json("lexicon.json")
        self.version: str = data["version"]
        self.window: int = data["negation_window"]
        self.negations = {normalise(w) for w in data["negation_words"]}
        self.signals = data["signals"]
        self.index: dict[str, list[tuple[tuple[str, ...], str]]] = {}
        for signal, spec in self.signals.items():
            for phrase in spec["phrases"]:
                toks = tuple(words(phrase))
                self.index.setdefault(toks[0], []).append((toks, signal))
        for entries in self.index.values():
            entries.sort(key=lambda e: -len(e[0]))

    def tokenise(self, chunks: Iterable[dict[str, Any]]) -> list[Token]:
        out: list[Token] = []
        clause = 0
        for ci, chunk in enumerate(chunks):
            text = unicodedata.normalize("NFC", chunk["text"])
            last = 0
            for m in _TOKEN.finditer(text):
                if _CLAUSE_BREAK.search(text[last:m.start()]):
                    clause += 1
                last = m.end()
                norm = normalise(m.group())
                if norm:
                    out.append(Token(norm, m.group(), ci, clause))
            if _CLAUSE_BREAK.search(text[last:]):
                clause += 1
        return out

    def scan(self, chunks: list[dict[str, Any]]) -> Scan:
        toks = self.tokenise(chunks)
        matches: list[Match] = []
        for i, tok in enumerate(toks):
            longest: set[str] = set()
            for phrase, signal in self.index.get(tok.norm, ()):
                if signal in longest or i + len(phrase) > len(toks):
                    continue
                window = toks[i:i + len(phrase)]
                # Phrases may continue into the next chunk, but never across punctuation.
                if window[-1].clause != tok.clause or any(t.norm != p for t, p in zip(window, phrase)):
                    continue
                longest.add(signal)
                matches.append(Match(signal, i, i + len(phrase), " ".join(t.surface for t in window)))

        # A negation inside a matched phrase ("hosh nahi") belongs to that phrase and negates nothing else.
        owned = {j for m in matches for j in range(m.start, m.end) if toks[j].norm in self.negations}
        free = [j for j, t in enumerate(toks) if t.norm in self.negations and j not in owned]
        for m in matches:
            if not self.signals[m.signal].get("negatable"):
                continue
            if any(t.norm in self.negations for t in toks[m.start:m.end]):
                continue
            for j in free:
                near = (m.start - self.window <= j < m.start) or (m.end <= j < m.end + self.window)
                anchor = toks[m.start] if j < m.start else toks[m.end - 1]
                if near and toks[j].clause == anchor.clause and toks[j].chunk == anchor.chunk:
                    m.negated = True
                    break

        # "chhoti si chot" is a minor cut, so it should not also count as an injury.
        absorbed: set[int] = set()
        for a in matches:
            for other in self.signals[a.signal].get("absorbs", []):
                for k, b in enumerate(matches):
                    if b.signal == other and a.start <= b.start and b.end <= a.end:
                        absorbed.add(k)

        result = Scan(word_count=len(toks))
        negated: set[str] = set()
        for k, m in enumerate(matches):
            if k in absorbed:
                continue
            if m.negated:
                negated.add(m.signal)
            elif m.signal not in result.signals:
                start_ms = int(chunks[toks[m.start].chunk].get("start_ms") or 0)
                result.signals[m.signal] = {"signal": m.signal, "phrase": m.phrase, "start_ms": start_ms,
                                            "stamp": stamp(start_ms), "chunk": toks[m.start].chunk}
        result.negated = sorted(negated - set(result.signals))
        return result


def stamp(ms: int) -> str:
    s = max(0, int(ms)) // 1000
    return f"{s // 60:02d}:{s % 60:02d}"


Predictor = Callable[[str], dict[str, float]]


class Engine:
    def __init__(self, lexicon: Optional[Lexicon] = None, rules: Optional[dict[str, Any]] = None) -> None:
        self.lexicon = lexicon or Lexicon()
        self.rules = rules or load_json("rules.json")

    def _matching(self, signals: Iterable[str]) -> list[dict[str, Any]]:
        have = set(signals)
        return [r for r in self.rules["rules"]
                if have.issuperset(r["all_of"])
                and (not r["any_of"] or have.intersection(r["any_of"]))
                and not have.intersection(r["none_of"])]

    def evaluate(self, chunks: list[dict[str, Any]], predict: Optional[Predictor] = None,
                 model_version: Optional[str] = None, final: bool = False) -> dict[str, Any]:
        scan = self.lexicon.scan(chunks)
        matched = self._matching(scan.signals)
        level: Optional[str] = None
        primary: Optional[dict[str, Any]] = None
        if matched:
            level = max((r["level"] for r in matched), key=lambda x: LEVEL_ORDER[x])
            primary = next(r for r in matched if r["level"] == level)
        rule_ids = [r["id"] for r in matched]

        default = self.rules["default"]
        if primary is None and scan.word_count and (final or scan.word_count >= default["after_words"]):
            primary, level = default, default["level"]
            rule_ids = [default["id"]]

        score: Optional[float] = None
        if predict is not None and scan.word_count:
            score = round(float(predict(" ".join(c["text"] for c in spoken(chunks)))["RED"]), 4)

        used = set(primary.get("all_of", [])) | set(primary.get("any_of", [])) if primary else set()
        script, emergency_type = (primary["script"], primary["emergency_type"]) if primary else ("general", None)
        esc = self.rules["model_escalation"]
        context = [s for s in esc["context_signals"] if s in scan.signals]
        if level == esc["from_level"] and score is not None and score >= esc["threshold"] and context:
            primary, level = esc, esc["level"]
            rule_ids.insert(0, esc["id"])
            used |= set(context)

        evidence = sorted((e for s, e in scan.signals.items() if s in used),
                          key=lambda e: (e["start_ms"], e["chunk"]))
        out = {
            "level": level,
            "primary_rule": primary["id"] if primary else None,
            "label": primary["label"] if primary else "listening, no rule matched yet",
            "rule_ids": rule_ids,
            "model_score": score,
            "model_version": model_version if score is not None else None,
            "evidence": evidence,
            "suggested_action": primary["action"] if primary else "Keep listening. Ask what happened.",
            "script_id": script,
            "emergency_type": emergency_type,
            "human_review_required": bool(primary and (primary["review"] or level == "RED")),
            "rules_version": self.rules["version"],
            "lexicon_version": self.lexicon.version,
            "signals": sorted(scan.signals),
            "negated": scan.negated,
            "word_count": scan.word_count,
            "latched": False,
        }
        out["explanation"] = explain(out)
        return out


def explain(a: dict[str, Any]) -> str:
    if not a["level"]:
        return "No rule has matched yet. Listening."
    parts = [f"{a['level']} — {a['label']}.", f"Rule {a['primary_rule']}."]
    if a["evidence"]:
        parts.append(", ".join(f'"{e["phrase"]}" {e["stamp"]}' for e in a["evidence"]) + ".")
    parts.append(f"Model severity {a['model_score']:.2f}." if a["model_score"] is not None else "Model not available.")
    if a.get("latched"):
        parts.append("Level held: only a dispatcher can lower it.")
    if a["human_review_required"]:
        parts.append("Human review required.")
    return " ".join(parts)


def latch(previous: Optional[dict[str, Any]], current: dict[str, Any]) -> dict[str, Any]:
    """Never lower a level inside a call. Keep the decision that set it, refresh everything else."""
    if not previous or LEVEL_ORDER[current["level"]] >= LEVEL_ORDER[previous["level"]]:
        return current
    held = dict(current)
    for key in ("level", "primary_rule", "label", "evidence", "suggested_action", "script_id",
                "emergency_type", "human_review_required"):
        held[key] = previous[key]
    held["rule_ids"] = list(dict.fromkeys(previous["rule_ids"] + current["rule_ids"]))
    held["latched"] = True
    held["explanation"] = explain(held)
    return held


QUESTIONS: list[dict[str, Any]] = load_json("questions.json")["questions"]
ANSWERS = ("yes", "no", "unsure")


def answer_text(question: str, answer: str) -> Optional[str]:
    """The fixed words the rules read for a pressed button. None for an unknown question."""
    q = next((q for q in QUESTIONS if q["id"] == question), None)
    return None if q is None or answer not in ANSWERS else "not sure" if answer == "unsure" else q[answer]


def spoken(chunks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What the caller said or typed, without the pressed answers (source "q:<question>:<answer>")."""
    return [c for c in chunks if not str(c.get("source") or "").startswith("q:")]


def next_question(assessment: Optional[dict[str, Any]], sources: Iterable[str]) -> Optional[str]:
    """The next danger question for the caller, or None."""
    if not assessment:
        return None
    answers = dict(s.split(":")[1:3] for s in sources if s.startswith("q:"))
    heard, level = set(assessment["signals"]), assessment["level"]
    known = heard | set(assessment["negated"])
    awake = answers.get("awake") == "yes" or ("unconscious" in assessment["negated"] and "unconscious" not in heard)
    unclear = level is None or assessment["primary_rule"] == "DEF-01"
    for q in QUESTIONS:
        always = "*" in q["when"]
        if q["id"] in answers or known.intersection(q["skip"]) or heard.intersection(q["unless"]):
            continue
        if (level == "RED" and not q.get("red")) or (level == "GREEN" and always) or ("awake" in q and q["awake"] != awake):
            continue
        if always or heard.intersection(q["when"]) or ("none" in q["when"] and unclear):
            return q["id"]
    return None


engine = Engine()
