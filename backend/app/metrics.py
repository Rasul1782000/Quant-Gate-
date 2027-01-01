"""Prometheus metrics definitions for checkout control and asynchronous shadow runtimes."""

from __future__ import annotations

from prometheus_client import Counter, Gauge, Histogram

REQUEST_LATENCY_MS = Histogram(
    "quantgate_inference_latency_ms",
    "End-to-end inference latency in milliseconds",
    ["role", "model_id", "runtime_backend"],
    buckets=(5, 10, 15, 25, 40, 60, 85, 120, 180, 250, 400),
)

TTFT_MS = Histogram(
    "quantgate_ttft_ms",
    "Time to first token in milliseconds",
    ["role", "model_id"],
    buckets=(2, 5, 10, 15, 25, 40, 60, 100),
)

SHADOW_DROPPED_TOTAL = Counter(
    "quantgate_shadow_dropped_total",
    "Shadow requests dropped due to concurrency backpressure or timeout",
    ["reason"],
)

SCHEMA_VIOLATIONS_TOTAL = Counter(
    "quantgate_schema_violations_total",
    "JSON-schema violations emitted by candidate runtimes",
    ["model_id"],
)

NEGATION_REGRESSIONS_TOTAL = Counter(
    "quantgate_negation_regressions_total",
    "Shadow requests where quantized output dropped or inverted a negation cue",
    ["model_id"],
)

VRAM_FOOTPRINT_GB = Gauge(
    "quantgate_vram_footprint_gb",
    "Latest VRAM footprint reported by rocprof/rocm-smi (AMD ROCm/HIP)",
    ["model_id"],
)
