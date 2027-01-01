"""Redis client for dynamic mirror fraction control and rolling p99 latency caches."""

from __future__ import annotations

from typing import Optional

import redis.asyncio as redis


class MirrorConfigStore:
    def __init__(self, redis_url: str, default_fraction: float) -> None:
        self._redis_url = redis_url
        self._default_fraction = default_fraction
        self._client: Optional[redis.Redis] = None

    async def connect(self) -> None:
        self._client = redis.from_url(self._redis_url, encoding="utf-8", decode_responses=True)

    async def close(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def get_mirror_fraction(self, candidate_id: str) -> float:
        if self._client is None:
            return self._default_fraction
        raw = await self._client.get(f"quantgate:mirror:{candidate_id}")
        if raw is None:
            return self._default_fraction
        try:
            return max(0.0, min(1.0, float(raw)))
        except ValueError:
            return self._default_fraction

    async def set_mirror_fraction(self, candidate_id: str, fraction: float) -> float:
        clamped = max(0.0, min(1.0, fraction))
        if self._client is not None:
            await self._client.set(f"quantgate:mirror:{candidate_id}", f"{clamped:.4f}")
        return clamped
