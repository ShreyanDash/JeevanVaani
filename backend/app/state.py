"""Live call state (Redis, or process memory) and the WebSocket hub (always in-process)."""
from __future__ import annotations

import asyncio
import json
import logging
import threading
from collections import defaultdict
from typing import Any, Optional

from fastapi import WebSocket

from .config import settings

log = logging.getLogger("jeevanvaani.state")
TTL_SECONDS = 6 * 3600


class StateStore:
    """Holds the latched decision for a call. The database stays the source of truth."""

    def __init__(self, url: str = settings.redis_url) -> None:
        self._mem: dict[str, str] = {}
        self._redis: Any = None
        self.backend = "memory"
        if url:
            try:
                import redis
                client = redis.Redis.from_url(url, socket_timeout=1, socket_connect_timeout=1, decode_responses=True)
                client.ping()
                self._redis, self.backend = client, "redis"
            except Exception as exc:
                log.warning("Redis is not reachable (%s). Using process memory.", type(exc).__name__)

    def get(self, key: str) -> Optional[dict[str, Any]]:
        raw = None
        if self._redis is not None:
            try:
                raw = self._redis.get(key)
            except Exception:
                log.warning("Redis read failed. Using process memory.")
        raw = raw or self._mem.get(key)
        return json.loads(raw) if raw else None

    def set(self, key: str, value: dict[str, Any]) -> None:
        raw = json.dumps(value, ensure_ascii=False)
        self._mem[key] = raw
        if self._redis is not None:
            try:
                self._redis.set(key, raw, ex=TTL_SECONDS)
            except Exception:
                log.warning("Redis write failed. Process memory has the value.")

    def delete(self, key: str) -> None:
        self._mem.pop(key, None)
        if self._redis is not None:
            try:
                self._redis.delete(key)
            except Exception:
                log.warning("Redis delete failed.")


class Hub:
    """publish() is safe to call from worker threads."""

    def __init__(self) -> None:
        self._topics: dict[str, set[WebSocket]] = defaultdict(set)
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def bind(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def join(self, topic: str, ws: WebSocket) -> None:
        self._topics[topic].add(ws)

    def leave(self, topic: str, ws: WebSocket) -> None:
        if topic in self._topics:
            self._topics[topic].discard(ws)
            if not self._topics[topic]:
                self._topics.pop(topic, None)

    async def _send(self, topic: str, message: dict[str, Any]) -> None:
        for ws in list(self._topics.get(topic, ())):
            try:
                await asyncio.wait_for(ws.send_json(message), timeout=3)
            except Exception:
                self.leave(topic, ws)

    def publish(self, topic: str, message: dict[str, Any]) -> None:
        if topic == "events":
            # ASHA workers get a bare "refresh", so they never learn ids of incidents that are not theirs.
            self.publish("events:asha", {"type": "refresh"})
        if self._loop and not self._loop.is_closed() and topic in self._topics:
            asyncio.run_coroutine_threadsafe(self._send(topic, message), self._loop)


store = StateStore()
hub = Hub()
_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)
_locks_guard = threading.Lock()


def call_lock(call_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks[call_id]
