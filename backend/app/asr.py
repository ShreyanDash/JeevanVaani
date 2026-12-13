"""Optional server speech recognition. Off unless ASR_PROVIDER=whisper and faster-whisper is installed."""
from __future__ import annotations

import importlib.util
import io
import math
from functools import lru_cache
from typing import Any

from .config import settings


def whisper_enabled() -> bool:
    return settings.asr_provider == "whisper" and importlib.util.find_spec("faster_whisper") is not None


@lru_cache(maxsize=1)
def _model() -> Any:
    from faster_whisper import WhisperModel
    return WhisperModel(settings.whisper_model, device="cpu", compute_type="int8")


def transcribe(audio: io.BytesIO, lang: str) -> tuple[str, float]:
    # Whisper does not list Odia, so Odia calls use automatic detection.
    segments, _ = _model().transcribe(audio, language=lang if lang in ("hi", "en") else None, vad_filter=True)
    parts = list(segments)
    if not parts:
        return "", 0.0
    confidence = math.exp(sum(s.avg_logprob for s in parts) / len(parts))
    return " ".join(s.text.strip() for s in parts), round(min(0.99, max(0.0, confidence)), 2)
