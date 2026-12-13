"""Model versions: v1 on first start, v(n+1) on retrain, activation."""
from __future__ import annotations

import json
import logging
import threading
from pathlib import Path
from typing import Any, Optional

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..config import settings
from ..db import Feedback, ModelVersion
from ..triage import engine
from .model import JsonModel, train_version

log = logging.getLogger("jeevanvaani.ml")
_active: Optional[JsonModel] = None
_train_lock = threading.Lock()


def active_model() -> Optional[JsonModel]:
    return _active


def _artefact_path(version: str) -> Path:
    settings.ml_artifacts_dir.mkdir(parents=True, exist_ok=True)
    return settings.ml_artifacts_dir / f"{version}.json"


def _save(db: Session, artefact: dict[str, Any], number: int, by: str) -> ModelVersion:
    version = artefact["version"]
    path = _artefact_path(version)
    path.write_text(json.dumps(artefact, ensure_ascii=False), encoding="utf-8")
    db.execute(update(ModelVersion).values(active=False))
    row = ModelVersion(id=version, number=number, active=True, path=path.name, metrics=artefact["metrics"],
                       training=artefact["training"], trained_by=by)
    db.add(row)
    return row


def ensure_model(db: Session) -> None:
    """Load the active version. Train v1 when there is none."""
    global _active
    row = db.scalar(select(ModelVersion).where(ModelVersion.active))
    if row is None:
        with _train_lock:
            log.info("No model yet. Training v1 on the synthetic base set.")
            row = _save(db, train_version("v1", [], engine, use_seed=False), 1, "system")
            db.commit()
    path = _artefact_path(row.id)
    if not path.exists():
        log.warning("Artefact for %s is missing. Rules keep running without a model.", row.id)
        _active = None
        return
    _active = JsonModel.load(path)


def retrain(db: Session, by: str) -> ModelVersion:
    global _active
    if not _train_lock.acquire(blocking=False):
        raise RuntimeError("A training run is already in progress")
    try:
        number = (db.scalar(select(ModelVersion.number).order_by(ModelVersion.number.desc()).limit(1)) or 0) + 1
        rows = db.scalars(select(Feedback)).all()
        corrections = [{"text": f.text, "label": f.corrected_level} for f in rows if f.text.strip()]
        artefact = train_version(f"v{number}", corrections, engine, use_seed=True)
        row = _save(db, artefact, number, by)
        for f in rows:
            f.used_in = f.used_in or row.id
        db.commit()
        _active = JsonModel(artefact)
        return row
    finally:
        _train_lock.release()


def activate(db: Session, version: str) -> Optional[ModelVersion]:
    """The version must be a known database row, so the path can never come from user input."""
    global _active
    row = db.get(ModelVersion, version)
    if row is None or not _artefact_path(row.id).exists():
        return None
    db.execute(update(ModelVersion).values(active=False))
    db.execute(update(ModelVersion).where(ModelVersion.id == row.id).values(active=True))
    db.commit()
    db.refresh(row)
    _active = JsonModel.load(_artefact_path(row.id))
    return row
