"""Pydantic schemas for extraction requests, shadow telemetry, gate reports, and audits."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field

RuntimeBackend = Literal["ONNX_MIGRAPHX", "SGLANG_HIP", "VLLM_ROCM", "LLAMA_CPP_HIP"]
ConstraintSlice = Literal[
    "negation",
    "sizing_fit",
    "care_instructions",
    "waterproofing",
    "voltage_limits",
    "materials",
]


class ExtractionRequest(BaseModel):
    request_id: str = Field(..., min_length=1, max_length=128)
    sku_id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1)
    description: str = Field(..., min_length=1)
    constraint_slice: ConstraintSlice = "negation"
    candidate_model_id: str = "fp8-migraphx"
    mirror_fraction: Optional[float] = Field(default=None, ge=0.0, le=1.0)


class ExtractionResponse(BaseModel):
    request_id: str
    sku_id: str
    baseline_model_id: str
    output: Dict[str, Any]
    control_latency_ms: float
    shadow_dispatched: bool


class ShadowTelemetryRecord(BaseModel):
    request_id: str
    sku_id: str
    baseline_model_id: str
    candidate_model_id: str
    runtime_backend: RuntimeBackend
    mirror_fraction: float
    control_latency_ms: float
    treatment_latency_ms: float
    control_ttft_ms: float
    treatment_ttft_ms: float
    queue_wait_ms: float
    treatment_vram_gb: float
    treatment_power_watts: float
    treatment_sm_occ_pct: float
    control_output: Dict[str, Any]
    treatment_output: Dict[str, Any]
    schema_valid: bool
    exact_match: bool
    negation_preserved: bool
    kl_divergence: float
    cosine_drift: float
    diff_summary: List[str]
    profiler_source: str
    recorded_at: datetime


class GateThresholds(BaseModel):
    min_negation_f1: float = Field(default=0.96, ge=0.0, le=1.0)
    min_overall_slot_f1: float = Field(default=0.945, ge=0.0, le=1.0)
    max_kl_divergence: float = Field(default=0.045, ge=0.0)
    max_embedding_drift: float = Field(default=0.035, ge=0.0)
    max_schema_violations: int = Field(default=0, ge=0)
    min_p99_improvement_pct: float = Field(default=20.0)
    min_tokens_per_watt_gain_pct: float = Field(default=15.0)
