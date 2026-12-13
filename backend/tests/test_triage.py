"""Engine, lexicon, extraction and redaction, without the API."""
import pytest

from app.extraction import extract, find_landmark, find_village
from app.redaction import redact, scrub_log
from app.triage import engine, latch


def chunk(text, start=0, conf=0.9):
    return {"text": text, "start_ms": start, "end_ms": start + 1000, "confidence": conf}


def level(*texts, red=None, final=False):
    predict = (lambda _t: {"RED": red}) if red is not None else None
    return engine.evaluate([chunk(t, i * 1000) for i, t in enumerate(texts)], predict, "test", final)


@pytest.mark.parametrize("text,rule", [
    ("delivery hui kal, bahut bleeding ho rahi hai", "PPH-02"),
    ("delivery hui kal, bleeding band nahi ho rahi", "PPH-02"),
    ("gave birth yesterday, bleeding is not stopping, she fainted", "PPH-01"),
    ("papa saans nahi le rahe", "RESP-01"), ("hosh nahi hai", "NEURO-01"), ("bachche ko daura pad raha hai", "NEURO-02"),
    ("saanp ne kaata, soojan hai", "ENV-01"), ("seene mein dard, paseena aa raha hai", "CARD-01"),
    ("pregnant hai, tez sir dard", "MAT-01"), ("saanp ne kaata", "ENV-02"), ("papa ko saap ne kaata hai", "ENV-02"), ("pregnant hai, sir dard hai", "MAT-02"),
    ("saans lene mein dikkat", "RESP-02"), ("teen din se bukhar", "FEV-01"), ("ulti ho rahi hai", "GI-01"),
    ("gir gaya, chot lagi", "INJ-01"), ("chhoti si chot lagi", "MIN-01"), ("khoon ruk gaya", "MIN-02"), ("dawai kab leni hai", "INFO-01"),
])
def test_rules(text, rule):
    assert level(text)["primary_rule"] == rule


@pytest.mark.parametrize("text,signal", [
    ("bleeding nahi ho rahi", "bleeding"), ("she is not unconscious", "unconscious"), ("no fever", "fever"), ("bukhar nathi", "fever"),
])
def test_negation_suppresses(text, signal):
    a = level(text)
    assert signal not in a["signals"] and signal in a["negated"]


def test_negation_limits():
    assert "unconscious" in level("hosh nahi")["signals"]  # the phrase carries its own negation
    assert "dizzy" in level("hosh nahi chakkar aa raha hai")["signals"]  # and it does not leak to the next word
    assert "dizzy" in level("nahi, chakkar aa raha hai")["signals"]  # punctuation ends the scope
    assert "bleeding" in level("na bleeding ho rahi hai")["signals"]  # "na" is not a negation word


@pytest.mark.parametrize("text,rule", [
    ("ସାପ କାମୁଡ଼ିଲା, ଗୋଡ଼ ଫୁଲିଯାଇଛି", "ENV-01"), ("कल डिलीवरी हुई, बहुत खून आ रहा है", "PPH-02"),
    ("कालि ଡେଲିଭରି ହେଲା, ବହୁତ ରକ୍ତ", "PPH-02"), ("होश नहीं है", "NEURO-01"),
])
def test_native_script(text, rule):
    assert level(text)["primary_rule"] == rule


def test_word_boundaries():
    assert level("consultation ke liye")["signals"] == []  # contains "ulta", not "ulti"
    assert "vomiting" not in level("sultiya")["signals"]
    assert "bleeding" not in level("blood pressure theek hai")["signals"]


def test_phrase_split_across_chunks():
    assert "postpartum" in level("kali delivery", "hela")["signals"]


def test_latch_never_lowers():
    high = level("delivery hui, bleeding ho rahi hai")
    held = latch(high, level("khoon ruk gaya"))
    assert held["level"] == "RED" and held["primary_rule"] == "PPH-02" and held["latched"]


def test_model_cannot_touch_green_or_unmatched():
    assert level("chhota sa cut, pregnant hai", red=0.99)["level"] == "GREEN"
    assert level("namaste pregnant hai", red=0.99)["level"] is None


def test_escalation_needs_context_and_threshold():
    assert level("ulti ho rahi hai", red=0.99)["level"] == "AMBER"
    assert level("pregnant hai, sir dard hai", red=0.79)["level"] == "AMBER"
    a = level("pregnant hai, sir dard hai", red=0.80)
    assert (a["level"], a["primary_rule"], a["human_review_required"]) == ("RED", "ML-ESC-01", True)


def test_default_rule():
    assert level("haan ji suniye")["level"] is None
    assert level("haan ji suniye", final=True)["primary_rule"] == "DEF-01"
    assert level(" ".join(["haan"] * 25))["primary_rule"] == "DEF-01"


def test_explanation_format():
    a = engine.evaluate([chunk("delivery hela", 0), chunk("bleeding", 2700), chunk("dizzy", 4800)], lambda _t: {"RED": 0.95}, "v1")
    assert a["explanation"] == ('RED — postpartum bleeding with dizziness or fainting. Rule PPH-01. "delivery hela" 00:00, '
                                '"bleeding" 00:02, "dizzy" 00:04. Model severity 0.95. Human review required.')


def test_locations():
    assert find_village("hum Nuagaon gaon mein hain")[0] == "Nuagaon"
    assert find_village("mere gaon mein")[0] is None
    assert find_landmark("Shiv mandir paakhare")[0] == "Shiv mandir"
    assert find_landmark("hum hain school ke paas")[0] == "school"


def test_extraction_fields():
    chunks = [chunk("mo bhauja ra kali delivery hela"), chunk("bleeding hauchi, Nuagaon gaon, Shiv mandir paakhare")]
    x = extract(chunks, engine.evaluate(chunks), {"bleeding"})
    assert (x["pregnancy_status"], x["time_since_onset"], x["red_flags"]) == ("postpartum", "kali", ["bleeding"])
    assert x["language"]["primary"] == "or" and x["confidence"]["location_text"] > 0.8


@pytest.mark.parametrize("text,gone,tag", [
    ("mera number 98765 43210 hai", "43210", "[PHONE]"), ("+91-9876543210", "98765", "[PHONE]"),
    ("my name is Ravi Kumar", "Ravi Kumar", "[NAME]"), ("mera naam sunita hai", "sunita", "[NAME]"), ("mo naa Bikash", "Bikash", "[NAME]"),
    ("Dr. Mohanty", "Mohanty", "[NAME]"), ("OTP is 4821", "4821", "[OTP]"), ("1234 5678 9012", "5678", "[ID]"),
    ("ABCDE1234F", "ABCDE", "[PAN]"), ("account 123456789012345", "123456789", "[ACCOUNT]"), ("house no 12/4", "12/4", "[HOUSE]"),
    ("nine eight seven six five four three two one zero", "seven", "[PHONE]"),
])
def test_redaction(text, gone, tag):
    out = redact(text)
    assert gone not in out and tag in out


@pytest.mark.parametrize("text", ["I am calling about my sister", "teen din se bukhar hai", "2 ghante pehle", "dial 112 or 108"])
def test_redaction_leaves_useful_words(text):
    assert redact(text) == text


def test_log_scrubbing():
    out = scrub_log('"GET /calls/x/stream?token=abc.def&t=zzz" Authorization: Bearer eyJabc.def.ghi 9876543210')
    assert all(s not in out for s in ("abc.def", "zzz", "eyJabc", "9876543210"))
