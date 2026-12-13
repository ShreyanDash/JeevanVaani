"""The caller always gets something to do, from the first message."""
import pytest

from app.service import SCRIPTS
from app.triage import ANSWERS, QUESTIONS, answer_text, engine

CASES = [
    ("Mora sanga ra jhada hauchi kana karibi", "AMBER", "diarrhoea"), ("mere dost ko dast ho raha hai kya karna chahiye", "AMBER", "diarrhoea"),
    ("ମୋ ସାଙ୍ଗର ଝାଡ଼ା ହେଉଛି କଣ କରିବି", "AMBER", "diarrhoea"), ("food poisoning ho gaya", "AMBER", "diarrhoea"),
    ("naak se khoon nikal raha hai", "AMBER", "bleeding"), ("haath jal gaya", "AMBER", "burn"), ("बच्चे ने ज़हर खा लिया", "RED", "poison"),
    ("gale mein atak gaya", "RED", "choking"), ("mo bhai ku current lagila", "RED", "electric_shock"), ("bachcha paani mein doob gaya", "RED", "drowning"),
    ("heat stroke", "RED", "heat_stroke"), ("papa ko lakwa", "RED", "stroke"), ("ମୋତେ କୁକୁର କାମୁଡ଼ିଛି", "AMBER", "animal_bite"),
    ("meri behen pregnant hai bleeding ho rahi hai", "RED", "maternal_danger"), ("pati ko seene mein dard", "AMBER", "chest_pain"), ("saans lene mein taklif", "AMBER", "breathing"),
    ("chhota sa cut laga hai thoda khoon", "GREEN", "minor_cut"), ("mu bhala nahi", None, "general"),
]


@pytest.mark.parametrize(("text", "level", "script"), CASES)
def test_first_message_gets_advice(text: str, level: str, script: str) -> None:
    out = engine.evaluate([{"text": text, "start_ms": 0, "end_ms": 1000, "confidence": 0.95}])
    assert (out["level"], out["script_id"]) == (level, script)


def test_every_rule_has_a_text_in_three_languages() -> None:
    for rule in [*engine.rules["rules"], engine.rules["default"]]:
        assert all(SCRIPTS["scripts"][rule["script"]][lang].strip() for lang in ("en", "hi", "or")), rule["id"]


def test_screen_gets_advice_without_a_level(api) -> None:
    state = api.say(api.start("caller"), "mu bhala nahi")
    assert state["incident"]["level"] is None and state["script"]["en"]


def test_questions_lead_to_red(api) -> None:
    call = api.start("caller")
    state = api.say(call, "Nuagaon gaon, mora sanga ra jhada hauchi")
    assert (state["incident"]["level"], state["question"]["id"]) == ("AMBER", "awake")
    for question, answer, level, following in [("awake", "yes", "AMBER", "breath_bad"), ("breath_bad", "no", "AMBER", "drink"), ("drink", "yes", "RED", None)]:
        state = api.post(f"/calls/{call}/answer", {"question": question, "answer": answer}, "caller")
        assert (state["incident"]["level"], (state["question"] or {}).get("id")) == (level, following)
    assert state["incident"]["primary_rule"] == "GI-03" and state["incident"]["village"] == "Nuagaon"
    assert [u["source"] for u in state["transcript"][1:]] == ["q:awake:yes", "q:breath_bad:no", "q:drink:yes"]
    again = api.post(f"/calls/{call}/answer", {"question": "drink", "answer": "no"}, "caller")
    assert len(again["transcript"]) == 4 and again["incident"]["level"] == "RED"  # a double press counts once
    api.post(f"/calls/{call}/answer", {"question": "nope", "answer": "no"}, "caller", status=404)


def test_every_answer_is_safe() -> None:
    """The danger answer always makes a call RED. No other answer ever raises a level or hides a danger."""
    start = {"heavy": "gir gaya", "preg_bleed": "pregnant", "preg_head": "pregnant", "snake": "saanp ne kaata", "chest": "seene mein dard", "drink": "dast", "neck": "bukhar", "burn": "haath jal gaya"}
    for q in QUESTIONS:
        first = {"text": start.get(q["id"], "mu bhala nahi"), "start_ms": 0, "end_ms": 0, "confidence": 0.9}
        before = engine.evaluate([first])["level"]
        danger = "no" if q["id"] in ("awake", "breathing") else "yes"
        for a in ANSWERS:
            after = engine.evaluate([first, {**first, "text": answer_text(q["id"], a), "source": f"q:{q['id']}:{a}"}])["level"]
            assert after == ("RED" if a == danger else before), (q["id"], a)
