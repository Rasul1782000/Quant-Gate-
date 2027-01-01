"""FastAPI entrypoint for the QuantGate Shadow-Traffic Replay & Live-Mirroring Gateway."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import math
from typing import Any, AsyncIterator, Dict, List

from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from app.config import settings
from app.database import TelemetryRepository
from app.kafka_producer import ShadowEventProducer
from app.metrics import REQUEST_LATENCY_MS, TTFT_MS
from app.models import ExtractionRequest, ExtractionResponse
from app.redis_cache import MirrorConfigStore
from app.shadow_gateway import ShadowGateway

repo = TelemetryRepository(settings.postgres_dsn)
mirror_store = MirrorConfigStore(settings.redis_url, settings.default_mirror_fraction)
producer = ShadowEventProducer(settings.kafka_bootstrap_servers, settings.kafka_shadow_topic)
gateway = ShadowGateway(repo, mirror_store, producer)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    try:
        await repo.connect()
        await mirror_store.connect()
        await producer.start()
        yield
    finally:
        await gateway.close()
        await producer.stop()
        await mirror_store.close()
        await repo.close()


app = FastAPI(title=settings.app_name, version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:4200", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> Dict[str, str]:
    return {"status": "ok", "service": "quantgate-shadow-gateway"}


@app.get("/metrics")
async def metrics() -> Response:
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.post("/api/extract", response_model=ExtractionResponse)
async def extract_attributes(req: ExtractionRequest) -> ExtractionResponse:
    """Synchronous baseline extraction with asynchronous shadow mirroring to candidate runtime."""
    try:
        baseline_resp = await gateway.call_runtime(
            settings.baseline_runtime_url,
            {"sku_id": req.sku_id, "title": req.title, "description": req.description},
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Baseline runtime unavailable: {exc}") from exc

    raw_output = baseline_resp.get("output")
    control_output: Dict[str, Any] = raw_output if isinstance(raw_output, dict) else {}
    try:
        control_latency_ms = float(baseline_resp.get("latency_ms", 0.0))
        if not math.isfinite(control_latency_ms) or control_latency_ms < 0:
            control_latency_ms = 0.0
    except (TypeError, ValueError):
        control_latency_ms = 0.0
    try:
        control_ttft_ms = float(baseline_resp.get("ttft_ms", control_latency_ms * 0.25))
        if not math.isfinite(control_ttft_ms) or control_ttft_ms < 0:
            control_ttft_ms = control_latency_ms * 0.25
    except (TypeError, ValueError):
        control_ttft_ms = control_latency_ms * 0.25

    REQUEST_LATENCY_MS.labels("control", "fp16-base", "ONNX_MIGRAPHX").observe(control_latency_ms)
    TTFT_MS.labels("control", "fp16-base").observe(control_ttft_ms)

    fraction = (
        req.mirror_fraction
        if req.mirror_fraction is not None
        else await mirror_store.get_mirror_fraction(req.candidate_model_id)
    )
    dispatched = await gateway.dispatch_shadow(
        req=req,
        control_output=control_output,
        control_latency_ms=control_latency_ms,
        control_ttft_ms=control_ttft_ms,
        fraction=fraction,
    )
    return ExtractionResponse(
        request_id=req.request_id,
        sku_id=req.sku_id,
        baseline_model_id="fp16-base",
        output=control_output,
        control_latency_ms=round(control_latency_ms, 2),
        shadow_dispatched=dispatched,
    )


@app.get("/api/candidates")
async def list_candidates() -> List[Dict[str, Any]]:
    return await repo.list_candidates()


@app.get("/api/rollups/latency")
async def latency_rollups() -> List[Dict[str, Any]]:
    return await repo.get_latency_rollups()


@app.get("/api/failures/{candidate_id}")
async def failing_skus(candidate_id: str, limit: int = 50) -> List[Dict[str, Any]]:
    return await repo.list_failing_skus(candidate_id, min(max(limit, 1), 200))


@app.put("/api/mirror/{candidate_id}")
async def update_mirror_fraction(candidate_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    raw_fraction = body.get("mirror_fraction", settings.default_mirror_fraction)
    try:
        fraction = float(raw_fraction)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="mirror_fraction must be a valid number") from exc
    if not math.isfinite(fraction) or fraction < 0.0 or fraction > 0.5:
        raise HTTPException(status_code=400, detail="mirror_fraction must be between 0.0 and 0.5")
    applied = await mirror_store.set_mirror_fraction(candidate_id, fraction)
    return {"candidate_model_id": candidate_id, "mirror_fraction": applied}


@app.get("/api/gate/metrics")
async def gate_metrics(
    candidate_id: str = "fp8-migraphx",
    mode: str = "live",
) -> Dict[str, Any]:
    """Return live speedometer & gate health snapshot for 2-second polling."""
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    if mode in {"mock_healthy", "mock_degraded", "mock_blocked", "mock_stale"}:
        presets: Dict[str, Dict[str, Any]] = {
            "mock_healthy": {
                "control_p99_ms": 92.4, "shadow_p99_ms": 53.6, "accuracy_pct": 98.7,
                "negation_pass_pct": 98.6, "sizing_pass_pct": 98.2, "schema_valid_pct": 100.0,
                "vram_saved_pct": 54.0, "throughput_gain_pct": 72.4, "sample_count": 14280,
                "error_timeout_count": 0, "active_shadow_pct": 15.0, "updated_at": now_iso,
                "failing_requests": [],
            },
            "mock_degraded": {
                "control_p99_ms": 92.0, "shadow_p99_ms": 85.6, "accuracy_pct": 96.4,
                "negation_pass_pct": 95.8, "sizing_pass_pct": 96.9, "schema_valid_pct": 99.2,
                "vram_saved_pct": 18.5, "throughput_gain_pct": 14.2, "sample_count": 9842,
                "error_timeout_count": 3, "active_shadow_pct": 10.0, "updated_at": now_iso,
                "failing_requests": [],
            },
            "mock_blocked": {
                "control_p99_ms": 91.5, "shadow_p99_ms": 104.2, "accuracy_pct": 91.8,
                "negation_pass_pct": 89.4, "sizing_pass_pct": 92.8, "schema_valid_pct": 96.5,
                "vram_saved_pct": 6.4, "throughput_gain_pct": -8.2, "sample_count": 6418,
                "error_timeout_count": 14, "active_shadow_pct": 5.0, "updated_at": now_iso,
                "failing_requests": [],
            },
            "mock_stale": {
                "control_p99_ms": 92.4, "shadow_p99_ms": 63.1, "accuracy_pct": 98.4,
                "negation_pass_pct": 98.2, "sizing_pass_pct": 98.5, "schema_valid_pct": 100.0,
                "vram_saved_pct": 43.2, "throughput_gain_pct": 64.0, "sample_count": 11204,
                "error_timeout_count": 1, "active_shadow_pct": 15.0,
                "updated_at": (now_dt - timedelta(seconds=12)).isoformat(),
                "failing_requests": [],
            },
        }
        return {
            "candidate_id": candidate_id,
            "candidate_name": candidate_id,
            "runtime_backend": "ONNX_MIGRAPHX",
            "mode": mode,
            **presets[mode],
        }

    candidates = await repo.list_candidates()
    rollups = await repo.get_latency_rollups()
    failures = await repo.list_failing_skus(candidate_id, 200)

    baseline = next((c for c in candidates if c.get("is_baseline")), None)
    candidate = next((c for c in candidates if c.get("id") == candidate_id), None)
    rollup = next((r for r in rollups if r.get("candidate_model_id") == candidate_id), None)

    if not baseline or not candidate or not rollup:
        raise HTTPException(status_code=404, detail=f"Metrics unavailable for candidate '{candidate_id}'")

    control_p99 = float(rollup.get("control_p99_ms", 0.0))
    shadow_p99 = float(rollup.get("treatment_p99_ms", 0.0))
    base_vram = max(float(baseline.get("vram_gb", 1.0)), 0.01)
    cand_vram = float(candidate.get("vram_gb", base_vram))
    base_tpw = max(float(baseline.get("tokens_per_watt", 1.0)), 0.01)
    cand_tpw = float(candidate.get("tokens_per_watt", base_tpw))
    sample_count = int(rollup.get("sample_count", 0))
    schema_violations = int(rollup.get("schema_violations", 0))
    schema_valid_pct = round(max(0.0, 100.0 * (1.0 - schema_violations / max(sample_count, 1))), 1)
    negation_fail = sum(1 for f in failures if not f.get("negation_preserved", True))
    negation_pass_pct = round(max(0.0, 100.0 * (1.0 - negation_fail / max(sample_count, 1))), 1)
    sizing_fail = sum(1 for f in failures if f.get("constraint_slice") == "sizing_fit")
    sizing_pass_pct = round(max(0.0, 100.0 * (1.0 - sizing_fail / max(sample_count, 1))), 1)
    accuracy_pct = round((negation_pass_pct + sizing_pass_pct + schema_valid_pct) / 3.0, 1)
    mirror_fraction = await mirror_store.get_mirror_fraction(candidate_id)

    return {
        "candidate_id": candidate_id,
        "candidate_name": candidate.get("name", candidate_id),
        "runtime_backend": candidate.get("runtime_backend", "ONNX_MIGRAPHX"),
        "mode": mode,
        "control_p99_ms": control_p99,
        "shadow_p99_ms": shadow_p99,
        "accuracy_pct": accuracy_pct,
        "negation_pass_pct": negation_pass_pct,
        "sizing_pass_pct": sizing_pass_pct,
        "schema_valid_pct": schema_valid_pct,
        "vram_saved_pct": round(100.0 * (base_vram - cand_vram) / base_vram, 1),
        "throughput_gain_pct": round(100.0 * (cand_tpw - base_tpw) / base_tpw, 1),
        "sample_count": sample_count,
        "error_timeout_count": schema_violations,
        "active_shadow_pct": round(mirror_fraction * 100.0, 1),
        "updated_at": now_iso,
        "failing_requests": [
            {
                "request_id": str(f.get("request_id", f.get("sku_id", "unknown"))),
                "sku_id": str(f.get("sku_id", "")),
                "title": str(f.get("title", "")),
                "constraint_slice": str(f.get("constraint_slice", "negation")),
                "category": "accuracy",
                "reason": "; ".join(f.get("diff_summary", [])) or "Output mismatch",
                "control_latency_ms": control_p99,
                "shadow_latency_ms": shadow_p99,
                "schema_valid": bool(f.get("schema_valid", True)),
                "negation_preserved": bool(f.get("negation_preserved", True)),
                "control_output": f.get("control_output", {}),
                "treatment_output": f.get("treatment_output", {}),
            }
            for f in failures[:15]
        ],
    }
