"""Async PostgreSQL repository layer using asyncpg with parameterized queries."""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any, Dict, List, Optional

import asyncpg

from app.models import ShadowTelemetryRecord


class TelemetryRepository:
    def __init__(self, dsn: str) -> None:
        self._dsn = dsn
        self._pool: Optional[asyncpg.Pool] = None

    async def connect(self) -> None:
        self._pool = await asyncpg.create_pool(self._dsn, min_size=2, max_size=12)

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.close()
            self._pool = None

    async def record_shadow(self, rec: ShadowTelemetryRecord) -> None:
        if self._pool is None:
            return
        query = """
            INSERT INTO shadow_requests (
                request_id, sku_id, baseline_model_id, candidate_model_id,
                mirror_fraction, runtime_backend,
                control_latency_ms, treatment_latency_ms,
                control_ttft_ms, treatment_ttft_ms, queue_wait_ms,
                treatment_vram_gb, treatment_power_watts, treatment_sm_occ_pct,
                control_output, treatment_output,
                schema_valid, exact_match, negation_preserved,
                kl_divergence, cosine_drift, diff_summary, profiler_source, recorded_at
            ) VALUES (
                $1, $2, $3, $4, $5, $6,
                $7, $8, $9, $10, $11,
                $12, $13, $14, $15::jsonb, $16::jsonb,
                $17, $18, $19, $20, $21, $22::jsonb, $23, $24
            )
            ON CONFLICT (request_id) DO NOTHING
        """
        async with self._pool.acquire() as conn:
            await conn.execute(
                query,
                rec.request_id,
                rec.sku_id,
                rec.baseline_model_id,
                rec.candidate_model_id,
                rec.mirror_fraction,
                rec.runtime_backend,
                rec.control_latency_ms,
                rec.treatment_latency_ms,
                rec.control_ttft_ms,
                rec.treatment_ttft_ms,
                rec.queue_wait_ms,
                rec.treatment_vram_gb,
                rec.treatment_power_watts,
                rec.treatment_sm_occ_pct,
                json.dumps(rec.control_output),
                json.dumps(rec.treatment_output),
                rec.schema_valid,
                rec.exact_match,
                rec.negation_preserved,
                rec.kl_divergence,
                rec.cosine_drift,
                json.dumps(rec.diff_summary),
                rec.profiler_source,
                rec.recorded_at,
            )

    @staticmethod
    def _normalize_row(row: asyncpg.Record) -> Dict[str, Any]:
        out: Dict[str, Any] = {}
        for key, value in dict(row).items():
            out[key] = float(value) if isinstance(value, Decimal) else value
        return out

    async def list_candidates(self) -> List[Dict[str, Any]]:
        if self._pool is None:
            return []
        async with self._pool.acquire() as conn:
            rows = await conn.fetch("SELECT * FROM model_candidates ORDER BY is_baseline DESC, vram_gb DESC")
            return [self._normalize_row(r) for r in rows]

    async def get_latency_rollups(self) -> List[Dict[str, Any]]:
        if self._pool is None:
            return []
        async with self._pool.acquire() as conn:
            rows = await conn.fetch("SELECT * FROM v_candidate_latency_rollups ORDER BY treatment_p99_ms ASC")
            return [self._normalize_row(r) for r in rows]

    async def list_failing_skus(self, candidate_id: str, limit: int = 50) -> List[Dict[str, Any]]:
        if self._pool is None:
            return []
        async with self._pool.acquire() as conn:
            rows = await conn.fetch(
                "SELECT * FROM v_failing_sku_artifacts WHERE candidate_model_id = $1 LIMIT $2",
                candidate_id,
                limit,
            )
            return [self._normalize_row(r) for r in rows]
