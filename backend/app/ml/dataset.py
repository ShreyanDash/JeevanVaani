"""Seeded SYNTHETIC dataset. No real calls. Every row says so.

The "vision going dark in pregnancy" phrase family is withheld from train. It appears only in test
and in feedback_seed, so the correction loop has something real to learn.
"""
from __future__ import annotations

import random
from typing import Any, Optional

SEED = 20260112
VILLAGES = ["Nuagaon", "Kantapada", "Baliapada", "Raghunathpur", "Gopalpur", "Kusumi", "Haripur", "Sundarpada"]
SPOTS = ["school ke paas", "Shiv mandir paakhare", "bus stop ke paas", "near the school", "bazaar ke paas", "pokhari paakhare",
         "near the temple", "anganwadi ke paas"]
OPEN = ["Hello", "Namaste", "Hello ambulance darkar", "Please help", "Jaldi aaiye", "Ambulance chahiye", "Dayakari sahajya karantu",
        "Hello 108", "Namaskar", "Suniye"]
CALM = ["Hello", "Namaste", "Namaskar", "Suniye", "Hello didi", "Ek baat thi"]
TAIL = ["", "", "", "jaldi aaiye", "please come fast", "jaldi asantu", "gaadi nahi hai yahan", "hum log akele hain"]
CALM_TAIL = ["", "", "", "dhanyavaad", "thank you", "koi jaldi nahi hai", "bas itna hi"]

WOMAN = ["meri patni", "mo bhauja", "my wife", "meri bhabhi", "mo stri", "my sister", "meri behen"]
PERSON = ["mere papa", "mo baapa", "my father", "mera bhai", "mo bhai", "my uncle", "mere pati", "mo maa", "ek aadmi", "my neighbour"]
CHILD = ["mera beta", "mo pua", "my son", "meri beti", "mo jhia", "my daughter", "mera bachcha"]
DELIV = ["ki kal delivery hui", "ra kali delivery hela", "gave birth yesterday", "ki aaj subah delivery hui", "ra aaji sakalu delivery hela",
         "ki delivery ke baad", "just delivered a baby", "ra ghare pila hela"]
PREG = ["pregnant hai", "garbhabati achhanti", "is pregnant", "saat mahine ki pregnant hai", "aath mahine se pregnant hai",
        "is eight months pregnant", "garbhwati hai"]

# label -> group -> list of clause lists. "{w}" etc. are filled per row.
T: dict[str, dict[str, list[list[str]]]] = {
    "RED": {
        "pph": [["{w} {d}", "bahut bleeding ho rahi hai"], ["{w} {d}", "rakta band heuni"], ["{w} {d}", "she is bleeding a lot", "feeling dizzy"],
                ["{w} {d}", "khoon band nahi ho raha", "chakkar aa raha hai"], ["{w} {d}", "bahut rakta jauchi", "munda bulauchi"],
                ["{w} {d}", "bleeding is not stopping"], ["{w} {d}", "khoon bahut aa raha hai", "behosh ho rahi hai"]],
        "arrest": [["{p} saans nahi le raha"], ["{p} is not breathing"], ["{p} ra nishwasa band heigala"], ["{p} gir gaya", "saans band hai"],
                   ["{p} stopped breathing"]],
        "unconscious": [["{p} behosh hai", "uth nahi raha"], ["{p} is unconscious"], ["{p} ra hosa nahi"], ["{p} hosh mein nahi hai"],
                        ["{p} is not responding to us"], ["{p} acheta heigale"]],
        "convulsion": [["{c} ko daura pad raha hai"], ["{c} is having fits"], ["{c} ku baata maruchi"], ["{c} ko jhatke aa rahe hain", "muh se jhaag aa raha hai"],
                       ["{w} {g}", "usko daura pad raha hai"]],
        "snake": [["{p} ko saanp ne kaata", "pair mein soojan hai"], ["{p} ku sapa kamudila", "goda phulijaichi"],
                  ["snake bite hua hai {p} ko", "leg is swollen"], ["{p} ko saanp ne kaata", "saans lene mein dikkat hai"]],
        "cardiac": [["{p} ko seene mein dard hai", "bahut paseena aa raha hai"], ["{p} has chest pain", "he is sweating a lot"],
                    ["{p} ra chhati re jantrana", "jhala bahuchi"], ["{p} has chest pain", "pain in his left arm"]],
        "maternal": [["{w} {g}", "bahut tez sir dard hai"], ["{w} {g}", "severe headache since morning"], ["{w} {g}", "dhundla dikh raha hai"],
                     ["{w} {g}", "bahut munda bindhuchi"], ["{w} {g}", "sir dard hai", "blurred vision"]],
    },
    "AMBER": {
        "snake": [["{p} ko saanp ne kaata", "abhi theek hai"], ["{p} ku sapa kamudila", "ebe bhala achhanti"],
                  ["snake bite hua hai {p} ko", "walking normally"]],
        "pregnancy_headache": [["{w} {g}", "sir dard ho raha hai"], ["{w} {g}", "subah se sir dard hai"], ["{w} {g}", "she has a headache"],
                               ["{w} {g}", "munda bindhuchi"], ["{w} {g}", "halka sir dard hai", "baaki theek hai"],
                               ["{w} {g}", "sir dard hai", "khana kha rahi hai"]],
        "breathing": [["{p} ko saans lene mein dikkat hai"], ["{p} has trouble breathing", "but he is talking"], ["{p} ra nishwasa kasta heuchi"]],
        "fever": [["{c} ko teen din se bukhar hai"], ["{c} has fever for three days"], ["{c} ku tini dina hela jwara"], ["{p} ko char din se bukhar hai"]],
        "vomiting": [["{c} ko ulti ho rahi hai"], ["{c} is vomiting since morning"], ["{c} banti karuchi"], ["{p} ko subah se ulti ho rahi hai"]],
        "injury": [["{p} gir gaya", "pair mein chot hai"], ["{p} had an accident", "leg is hurting"], ["{p} padigala", "hata re aghata"],
                   ["{c} gir gaya ped se", "haath mein dard hai"]],
    },
    "GREEN": {
        "minor_cut": [["{c} ke haath mein chhota sa cut lag gaya"], ["{c} has a small cut on the finger"], ["{c} ra hata tike kati jaichi"],
                      ["{c} ko kharoch lagi hai"]],
        "stopped": [["{c} ko cut laga tha", "khoon ruk gaya hai"], ["{c} ra goda kati jaithila", "rakta band heigala"],
                    ["{c} had a cut", "bleeding has stopped"]],
        "info": [["bas puchna tha ki camp kab lagega"], ["I want to know the clinic timing"], ["pacharibaku thila tika kebe heba"],
                 ["jaankari chahiye vaccination ke baare mein"], ["just asking about the health card"]],
        "medicine": [["dawai kab leni hai"], ["which medicine is for morning"], ["ausadha kebe khaiba"], ["medicine khatam ho gayi", "kahan milegi"]],
    },
}
# Ways of saying an emergency that the lexicon does not cover. Present in test only; some will be missed, and the numbers show it.
TEST_ONLY: dict[str, dict[str, list[list[str]]]] = {
    "RED": {"paraphrase": [["{p} aankhein nahi khol raha", "bilkul thanda pad gaya"], ["{p} ka sharir akad gaya hai", "aankhein ulat gayi"],
                           ["{w} {d}", "poora bistar laal ho gaya hai"]]},
    "AMBER": {"dark_outside": [["{w} {g}", "sir dard ho raha hai", "bahar andhera hai gaadi nahi milegi"],
                               ["{w} {g}", "she has a headache", "it is dark outside"]]},
    "GREEN": {},
}
WITHHELD = ["aankh ke aage andhera aa raha hai", "aankhon ke aage andhera chha raha hai", "aakhi aagare andhaara heijauchi",
            "everything is going dark", "aankh ke saamne andhera ho jata hai", "aakhi ku andhaara dishuchi",
            "she says everything is going dark in front of her eyes"]
HEAD = ["sir dard ho raha hai", "subah se sir dard hai", "she has a headache", "munda bindhuchi"]


def _fill(rng: random.Random, clauses: list[str], calm: bool) -> str:
    vals = {"w": rng.choice(WOMAN), "p": rng.choice(PERSON), "c": rng.choice(CHILD), "d": rng.choice(DELIV), "g": rng.choice(PREG)}
    body = [c.format(**vals) for c in clauses]
    parts = [rng.choice(CALM if calm else OPEN)] + body
    if rng.random() < 0.75:
        place = rng.choice([f"{rng.choice(VILLAGES)} gaon", f"hum {rng.choice(VILLAGES)} gaon mein hain", f"{rng.choice(VILLAGES)} village",
                            f"ama gaon {rng.choice(VILLAGES)}"])
        parts.insert(rng.choice([len(parts), len(parts), 1]), place)
        if rng.random() < 0.5:
            parts.append(rng.choice(SPOTS))
    tail = rng.choice(CALM_TAIL if calm else TAIL)
    if tail:
        parts.append(tail)
    return ", ".join(parts)


def _row(text: str, label: str, group: str, split: str, withheld: bool = False) -> dict[str, Any]:
    return {"text": text, "label": label, "group": group, "split": split, "withheld_family": withheld, "synthetic": True}


def _generate(rng: random.Random, split: str, per_label: dict[str, int], seen: set[str],
              extra: Optional[dict[str, dict[str, list[list[str]]]]] = None) -> list[dict[str, Any]]:
    rows = []
    for label, n in per_label.items():
        groups = dict(T[label])
        if extra:
            groups.update(extra[label])
        names = sorted(groups)
        made = 0
        while made < n:
            group = names[made % len(names)]
            text = _fill(rng, rng.choice(groups[group]), calm=label == "GREEN")
            if text in seen:
                continue
            seen.add(text)
            rows.append(_row(text, label, group, split))
            made += 1
    return rows


def _vision(rng: random.Random, split: str, n: int, seen: set[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    while len(rows) < n:
        clauses = ["{w} {g}", rng.choice(HEAD), rng.choice(WITHHELD)]
        if rng.random() < 0.2:
            clauses.pop(1)
        text = _fill(rng, clauses, calm=False)
        if text not in seen:
            seen.add(text)
            rows.append(_row(text, "RED", "maternal_vision", split, True))
    return rows


def build() -> dict[str, list[dict[str, Any]]]:
    rng = random.Random(SEED)  # nosec B311 - reproducible synthetic data, not security
    seen: set[str] = set()
    train = _generate(rng, "train", {"RED": 210, "AMBER": 210, "GREEN": 180}, seen)
    test = _generate(rng, "test", {"RED": 69, "AMBER": 66, "GREEN": 50}, seen, TEST_ONLY) + _vision(rng, "test", 15, seen)
    seed = _vision(rng, "feedback_seed", 28, seen)
    while len(seed) < 40:
        tpl = rng.choice(T["AMBER"]["pregnancy_headache"] + TEST_ONLY["AMBER"]["dark_outside"])
        text = _fill(rng, tpl, calm=False)
        if text not in seen:
            seen.add(text)
            seed.append(_row(text, "AMBER", "pregnancy_headache", "feedback_seed"))
    for rows in (train, test, seed):
        rng.shuffle(rows)
    return {"train": train, "test": test, "feedback_seed": seed}


def stats(data: Optional[dict[str, list[dict[str, Any]]]] = None) -> dict[str, Any]:
    data = data or build()
    out: dict[str, Any] = {"synthetic": True, "seed": SEED, "withheld_phrases": WITHHELD, "splits": {}}
    for name, rows in data.items():
        out["splits"][name] = {"total": len(rows), "withheld_family": sum(r["withheld_family"] for r in rows),
                               **{lb: sum(r["label"] == lb for r in rows) for lb in ("RED", "AMBER", "GREEN")}}
    return out
