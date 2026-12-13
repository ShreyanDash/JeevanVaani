"""PII redaction. Runs before anything is stored, broadcast or logged."""
from __future__ import annotations

import logging
import re

# Phones start 6-9 in India. Devanagari and Odia digits count too.
_START = "[6-9६-९୬-୯]"
_PHONE = re.compile(rf"(?<!\d)(?:(?:\+?91|0)[\s-]?)?{_START}(?:[\s-]?\d){{9}}(?!\d)")
_AADHAAR = re.compile(r"(?<!\d)\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)")
_ACCOUNT = re.compile(r"(?<!\d)\d{9,18}(?!\d)")
_PAN = re.compile(r"\b[A-Za-z]{5}\d{4}[A-Za-z]\b")
_OTP = re.compile(r"(?i)\b((?:otp|o\.t\.p\.?|one time password|verification code|pin code|pin)"
                  r"(?:\s+(?:is|hai|number|heuchi|:))*\s*[:#-]?\s*)\d(?:[\s-]?\d){3,7}(?!\d)")
_HOUSE = re.compile(r"(?i)\b((?:house|ghar|plot|flat|quarter|door|makaan|makan|ghara)\s*"
                    r"(?:no\.?|number|nambar|num|#)\s*(?:is|hai)?\s*[:#-]?\s*)\d+(?:\s?[-/]\s?\d+|[A-Za-z]\b)?")

_DIGIT_WORD = (r"(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple|shunya|ek|do|teen|tin|char|"
               r"chaar|paanch|panch|chhe|chhah|cheh|saat|sat|aath|aat|nau)")
_SPOKEN = re.compile(rf"(?i)\b{_DIGIT_WORD}(?:[\s,-]+{_DIGIT_WORD}){{7,}}\b")

_WORD = r"[^\s\d.,;:!?।\"()\[\]]+"
_STOP = {
    "hai", "he", "nahi", "nahin", "kya", "bata", "batao", "bataiye", "bolo", "boliye", "aur", "mera", "mere", "meri",
    "is", "not", "the", "a", "important", "and", "unknown", "main", "hum", "ka", "ki", "ke", "se", "hela", "heuchi",
    "naam", "name", "है", "नहीं", "क्या", "और", "का", "की", "के", "ହେଉଛି", "ନାହିଁ",
}
# Explicit cues: the next word is a name whatever its case, because speech recognition often lowercases.
_NAME_CUE = re.compile(
    rf"(?i:(?P<cue>(?<!\w)(?:(?:my|her|his|patient|patient's|caller)\s+name(?:\s+is|'s)?|"
    rf"(?:mera|meri|uska|uski|unka|patient ka|hamara)\s+(?:naam|nam)(?:\s+(?:hai|he))?|"
    rf"(?:mo|tanka|tankara|taa|ama)\s+(?:naa|naan|nama|na(?=\s+[A-Z]))(?:\s+(?:heuchi|hela))?|"
    rf"(?:मेरा|उसका|उनका)\s+नाम|ମୋ\s+(?:ନାଁ|ନାମ|ନା))\s+))(?P<n1>{_WORD})(?P<rest>\s+{_WORD})?")
# Loose cues need a capitalised word after them, and "I am calling" must survive.
_LOOSE_CUE = re.compile(r"(?P<cue>(?<!\w)(?i:i am|i'm|this is|main|mu)\s+)(?P<name>[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)"
                        r"(?=\s+(?i:speaking|calling|bol|kahuchi|from|se)\b)")
_HONORIFIC = re.compile(r"(?P<cue>(?<!\w)(?i:mr|mrs|ms|dr|shri|shrimati|smt|sri)\.?\s+)"
                        r"(?P<name>[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)")
_LOOSE_STOP = {"Calling", "Speaking", "From", "In", "Near", "Not", "Very"}


def _name_sub(m: re.Match[str]) -> str:
    first = m.group("n1")
    rest = m.group("rest") or ""
    if first.casefold() in _STOP or first.startswith("["):
        return m.group(0)
    second = rest.strip()
    # A second word is a surname only when it is capitalised.
    if second and second[0].isupper() and second.casefold() not in _STOP:
        rest = ""
    return f"{m.group('cue')}[NAME]{rest}"


def _loose_sub(m: re.Match[str]) -> str:
    if m.group("name").split()[0] in _LOOSE_STOP:
        return m.group(0)
    return f"{m.group('cue')}[NAME]"


def redact(text: str) -> str:
    if not text:
        return text
    text = _OTP.sub(lambda m: m.group(1) + "[OTP]", text)
    text = _HOUSE.sub(lambda m: m.group(1) + "[HOUSE]", text)
    text = _AADHAAR.sub("[ID]", text)
    text = _PHONE.sub("[PHONE]", text)
    text = _SPOKEN.sub("[PHONE]", text)
    text = _PAN.sub("[PAN]", text)
    text = _ACCOUNT.sub("[ACCOUNT]", text)
    text = _NAME_CUE.sub(_name_sub, text)
    text = _LOOSE_CUE.sub(_loose_sub, text)
    text = _HONORIFIC.sub(lambda m: f"{m.group('cue')}[NAME]", text)
    return text


_SECRET_PARAM = re.compile(r"(?i)([?&\s\"']|^)(token|t|access_token)=[^&\s\"']+")
_BEARER = re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]+")
_JWT = re.compile(r"\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")


def scrub_log(text: str) -> str:
    text = _SECRET_PARAM.sub(lambda m: f"{m.group(1)}{m.group(2)}=[SECRET]", text)
    text = _BEARER.sub("Bearer [SECRET]", text)
    text = _JWT.sub("[SECRET]", text)
    return redact(text)


class RedactingFilter(logging.Filter):
    """Formats the record first, so secrets passed as arguments are caught too."""

    def filter(self, record: logging.LogRecord) -> bool:
        if record.name == "uvicorn.access" and isinstance(record.args, tuple) and len(record.args) == 5:
            # Uvicorn's access formatter unpacks these five values itself, so clean them in place.
            record.args = tuple(scrub_log(a) if isinstance(a, str) else a for a in record.args)
            return True
        try:
            message = record.getMessage()
        except Exception:
            message = str(record.msg)
        record.msg = scrub_log(message)
        record.args = ()
        if record.exc_info and not record.exc_text:
            record.exc_text = scrub_log(logging.Formatter().formatException(record.exc_info))
        elif record.exc_text:
            record.exc_text = scrub_log(record.exc_text)
        return True


def install_log_redaction() -> None:
    """Put the filter on every handler that exists now. Called again at startup for uvicorn's handlers."""
    if not logging.getLogger().handlers:
        logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    loggers = [logging.getLogger()] + [lg for lg in logging.Logger.manager.loggerDict.values()
                                       if isinstance(lg, logging.Logger)]
    for lg in loggers:
        for handler in lg.handlers:
            if not any(isinstance(f, RedactingFilter) for f in handler.filters):
                handler.addFilter(RedactingFilter())
