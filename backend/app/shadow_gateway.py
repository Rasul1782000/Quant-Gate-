"""Non-blocking asynchronous shadow-traffic mirroring engine.

Control (baseline FP16/BF16) serves checkout synchronously; treatment (quantized candidate)
runs asynchronously behind a bounded semaphore and timeout so it never adds tail latency
to customer-facing requests.
"""

from __future__ import annotations

import asyncio
import logging
import random
import time
from datetime import datetime, timezone
from typing import Any, Dict, Set

import httpx

from app.config import settings
from app.database import TelemetryRepository
from app.kafka_producer import ShadowEventProducer
from app.metrics import (
    NEGATION_REGRESSIONS_TOTAL,
    REQUEST_LATENCY_MS,
    SCHEMA_VIOLATIONS_TOTAL,
    SHADOW_DROPPED_TOTAL,
    TTFT_MS,
    VRAM_FOOTPRINT_GB,
)
from app.models import ExtractionRequest, ShadowTelemetryRecord
from app.redis_cache import MirrorConfigStore
from gate.constraint_grader import grade_sku

logger = logging.getLogger(__name__)


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed == parsed else default  # guard NaN


class ShadowGateway:
    def __init__(
        self,
        repo: TelemetryRepository,
        mirror_store: MirrorConfigStore,
        producer: ShadowEventProducer,
    ) -> None:
        self._repo = repo
        self._mirror_store = mirror_store
        self._producer = producer
        self._semaphore = asyncio.Semaphore(settings.max_concurrent_shadows)
        self._active_tasks: Set[asyncio.Task[None]] = set()
        self._http = httpx.AsyncClient(timeout=settings.shadow_timeout_ms / 1000.0)

    async def close(self) -> None:
        if self._active_tasks:
            await asyncio.gather(*self._active_tasks, return_exceptions=True)
        await self._http.aclose()

    async def call_runtime(self, url: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        start = time.perf_counter()
        response = await self._http.post(url, json=payload)
        response.raise_for_status()
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        data = response.json()
        if not isinstance(data, dict):
            raise ValueError("Runtime response must be a JSON object")
        data.setdefault("latency_ms", round(elapsed_ms, 2))
        return data

    def should_mirror(self, fraction: float) -> bool:
        if fraction <= 0.0:
            return False
        if fraction >= 1.0:
            return True
        return random.random() < fraction

    async def dispatch_shadow(
        self,
        req: ExtractionRequest,
        control_output: Dict[str, Any],
        control_latency_ms: float,
        control_ttft_ms: float,
        fraction: float,
    ) -> bool:
        if not self.should_mirror(fraction):
            return False
        if self._semaphore.locked():
            SHADOW_DROPPED_TOTAL.labels(reason="backpressure").inc()
            return False

        task = asyncio.create_task(
            self._run_shadow_task(req, control_output, control_latency_ms, control_ttft_ms, fraction)
        )
        self._active_tasks.add(task)
        task.add_done_callback(self._active_tasks.discard)
        return True

    async def _run_shadow_task(
        self,
        req: ExtractionRequest,
        control_output: Dict[str, Any],
        control_latency_ms: float,
        control_ttft_ms: float,
        fraction: float,
    ) -> None:
        enqueue_ts = time.perf_counter()
        async with self._semaphore:
            queue_wait_ms = (time.perf_counter() - enqueue_ts) * 1000.0
            try:
                treatment_resp = await self.call_runtime(
                    settings.candidate_runtime_url,
                    {
                        "sku_id": req.sku_id,
                        "title": req.title,
                        "description": req.description,
                        "model_id": req.candidate_model_id,
                    },
                )
            except (asyncio.TimeoutError, httpx.TimeoutException):
                SHADOW_DROPPED_TOTAL.labels(reason="timeout").inc()
                return
            except Exception as exc:  # pragma: no cover - runtime safety boundary
                SHADOW_DROPPED_TOTAL.labels(reason="runtime_error").inc()
                logger.warning("Shadow inference failed for %s: %s", req.request_id, exc)
                return

            raw_output = treatment_resp.get("output")
            treatment_output: Dict[str, Any] = raw_output if isinstance(raw_output, dict) else {}
            treatment_latency_ms = max(0.0, _safe_float(treatment_resp.get("latency_ms"), 0.0))
            treatment_ttft_ms = max(0.0, _safe_float(treatment_resp.get("ttft_ms"), treatment_latency_ms * 0.28))
            vram_gb = max(0.0, _safe_float(treatment_resp.get("vram_gb"), 0.0))
            power_watts = max(0.0, _safe_float(treatment_resp.get("power_watts"), 0.0))
            sm_occ_pct = min(100.0, max(0.0, _safe_float(treatment_resp.get("sm_occupancy_pct"), 0.0)))
            kl_div = max(0.0, _safe_float(treatment_resp.get("kl_divergence"), 0.0))
            cosine_drift = max(0.0, _safe_float(treatment_resp.get("cosine_drift"), 0.0))
            allowed_backends = {"ONNX_MIGRAPHX", "SGLANG_HIP", "VLLM_ROCM", "LLAMA_CPP_HIP"}
            raw_backend = str(treatment_resp.get("runtime_backend", "ONNX_MIGRAPHX")).upper()
            runtime_backend = raw_backend if raw_backend in allowed_backends else "ONNX_MIGRAPHX"

            grade = grade_sku(control_output, treatment_output, req.constraint_slice)
            negation_preserved = grade.negation_f1 == 1.0

            REQUEST_LATENCY_MS.labels("treatment", req.candidate_model_id, runtime_backend).observe(
                treatment_latency_ms
            )
            TTFT_MS.labels("treatment", req.candidate_model_id).observe(treatment_ttft_ms)
            VRAM_FOOTPRINT_GB.labels(req.candidate_model_id).set(vram_gb)
            if not grade.schema_valid:
                SCHEMA_VIOLATIONS_TOTAL.labels(req.candidate_model_id).inc()
            if not negation_preserved:
                NEGATION_REGRESSIONS_TOTAL.labels(req.candidate_model_id).inc()

            record = ShadowTelemetryRecord(
                request_id=req.request_id,
                sku_id=req.sku_id,
                baseline_model_id="fp16-base",
                candidate_model_id=req.candidate_model_id,
                runtime_backend=runtime_backend,
                mirror_fraction=fraction,
                control_latency_ms=round(control_latency_ms, 2),
                treatment_latency_ms=round(treatment_latency_ms, 2),
                control_ttft_ms=round(control_ttft_ms, 2),
                treatment_ttft_ms=round(treatment_ttft_ms, 2),
                queue_wait_ms=round(queue_wait_ms, 2),
                treatment_vram_gb=vram_gb,
                treatment_power_watts=power_watts,
                treatment_sm_occ_pct=sm_occ_pct,
                control_output=control_output,
                treatment_output=treatment_output,
                schema_valid=grade.schema_valid,
                exact_match=grade.exact_match,
                negation_preserved=negation_preserved,
                kl_divergence=kl_div,
                cosine_drift=cosine_drift,
                diff_summary=grade.diffs,
                profiler_source=settings.profiler_source,
                recorded_at=datetime.now(timezone.utc),
            )

            await self._repo.record_shadow(record)
            await self._producer.publish(record)
