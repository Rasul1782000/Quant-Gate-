-- QuantGate PostgreSQL Schema
-- Tracks quantized model candidates, shadow-traffic telemetry, constraint diffs,
-- automated CI/CD release gate evaluations, failure artifacts, and promotion audits.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS model_candidates (
    id                  TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    family              TEXT NOT NULL,
    precision_scheme    TEXT NOT NULL CHECK (precision_scheme IN (
                            'FP16', 'BF16', 'FP8_E4M3', 'INT8_SMOOTHQUANT',
                            'INT4_AWQ', 'INT4_GPTQ', 'INT4_GGUF_Q4KM'
                        )),
    runtime_backend     TEXT NOT NULL CHECK (runtime_backend IN (
                            'ONNX_MIGRAPHX', 'SGLANG_HIP', 'VLLM_ROCM', 'LLAMA_CPP_HIP'
                        )),
    hardware_target     TEXT NOT NULL,
    checkpoint_uri      TEXT NOT NULL,
    vram_gb             NUMERIC(6, 2) NOT NULL CHECK (vram_gb > 0),
    bandwidth_gb_s      NUMERIC(8, 2) NOT NULL CHECK (bandwidth_gb_s > 0),
    tokens_per_watt     NUMERIC(8, 2) NOT NULL CHECK (tokens_per_watt > 0),
    avg_power_watts     NUMERIC(7, 2) NOT NULL CHECK (avg_power_watts > 0),
    sm_occupancy_pct    NUMERIC(5, 2) NOT NULL CHECK (sm_occupancy_pct BETWEEN 0 AND 100),
    is_baseline         BOOLEAN NOT NULL DEFAULT FALSE,
    status              TEXT NOT NULL CHECK (status IN (
                            'baseline', 'staging', 'promoted', 'blocked', 'rolled_back'
                        )),
    traffic_pct         NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (traffic_pct BETWEEN 0 AND 100),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sku_corpus (
    sku_id              TEXT PRIMARY KEY,
    category            TEXT NOT NULL,
    title               TEXT NOT NULL,
    description         TEXT NOT NULL,
    constraint_slice    TEXT NOT NULL CHECK (constraint_slice IN (
                            'negation', 'sizing_fit', 'care_instructions',
                            'waterproofing', 'voltage_limits', 'materials'
                        )),
    is_hard_negative    BOOLEAN NOT NULL DEFAULT FALSE,
    expected_json       JSONB NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shadow_requests (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id              TEXT NOT NULL UNIQUE,
    sku_id                  TEXT NOT NULL REFERENCES sku_corpus(sku_id) ON DELETE RESTRICT,
    baseline_model_id       TEXT NOT NULL REFERENCES model_candidates(id),
    candidate_model_id      TEXT NOT NULL REFERENCES model_candidates(id),
    mirror_fraction         NUMERIC(4, 3) NOT NULL CHECK (mirror_fraction BETWEEN 0 AND 1),
    runtime_backend         TEXT NOT NULL,
    -- End-to-end latency breakdown (ms)
    control_latency_ms      NUMERIC(8, 2) NOT NULL CHECK (control_latency_ms >= 0),
    treatment_latency_ms    NUMERIC(8, 2) NOT NULL CHECK (treatment_latency_ms >= 0),
    control_ttft_ms         NUMERIC(8, 2) NOT NULL CHECK (control_ttft_ms >= 0),
    treatment_ttft_ms       NUMERIC(8, 2) NOT NULL CHECK (treatment_ttft_ms >= 0),
    queue_wait_ms           NUMERIC(8, 2) NOT NULL CHECK (queue_wait_ms >= 0),
    -- Hardware telemetry snapshot from rocprof / rocm-smi (AMD ROCm/HIP)
    treatment_vram_gb       NUMERIC(6, 2) NOT NULL,
    treatment_power_watts   NUMERIC(7, 2) NOT NULL,
    treatment_sm_occ_pct    NUMERIC(5, 2) NOT NULL,
    -- Output parity & constraint checks
    control_output          JSONB NOT NULL,
    treatment_output        JSONB NOT NULL,
    schema_valid            BOOLEAN NOT NULL,
    exact_match             BOOLEAN NOT NULL,
    negation_preserved      BOOLEAN NOT NULL,
    kl_divergence           NUMERIC(8, 5) NOT NULL CHECK (kl_divergence >= 0),
    cosine_drift            NUMERIC(8, 5) NOT NULL CHECK (cosine_drift >= 0),
    diff_summary            JSONB NOT NULL DEFAULT '[]'::jsonb,
    profiler_source         TEXT NOT NULL DEFAULT 'rocprof' CHECK (profiler_source IN ('rocprof', 'rocm-smi', 'synthetic')),
    recorded_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shadow_requests_candidate_time
    ON shadow_requests (candidate_model_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_shadow_requests_sku
    ON shadow_requests (sku_id);

CREATE INDEX IF NOT EXISTS idx_shadow_requests_failures
    ON shadow_requests (candidate_model_id, recorded_at DESC)
    WHERE NOT schema_valid OR NOT negation_preserved OR NOT exact_match;

CREATE TABLE IF NOT EXISTS gate_thresholds (
    id                          INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    min_negation_f1             NUMERIC(5, 4) NOT NULL DEFAULT 0.9600,
    min_overall_slot_f1         NUMERIC(5, 4) NOT NULL DEFAULT 0.9450,
    max_kl_divergence           NUMERIC(6, 4) NOT NULL DEFAULT 0.0450,
    max_embedding_drift         NUMERIC(6, 4) NOT NULL DEFAULT 0.0350,
    max_schema_violations       INTEGER NOT NULL DEFAULT 0,
    min_p99_improvement_pct     NUMERIC(5, 2) NOT NULL DEFAULT 20.00,
    min_tokens_per_watt_gain_pct NUMERIC(5, 2) NOT NULL DEFAULT 15.00,
    updated_by                  TEXT NOT NULL DEFAULT 'system',
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gate_evaluations (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_model_id      TEXT NOT NULL REFERENCES model_candidates(id),
    baseline_model_id       TEXT NOT NULL REFERENCES model_candidates(id),
    verdict                 TEXT NOT NULL CHECK (verdict IN ('PASS', 'BLOCKED')),
    negation_f1             NUMERIC(5, 4) NOT NULL,
    overall_slot_f1         NUMERIC(5, 4) NOT NULL,
    kl_divergence           NUMERIC(6, 4) NOT NULL,
    embedding_drift         NUMERIC(6, 4) NOT NULL,
    schema_violations       INTEGER NOT NULL,
    p99_improvement_pct     NUMERIC(6, 2) NOT NULL,
    tokens_per_watt_gain_pct NUMERIC(6, 2) NOT NULL,
    checks_json             JSONB NOT NULL,
    failing_skus_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
    artifact_uri            TEXT,
    triggered_by            TEXT NOT NULL,
    evaluated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gate_evals_candidate_time
    ON gate_evaluations (candidate_model_id, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS promotion_audit_logs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_model_id  TEXT NOT NULL REFERENCES model_candidates(id),
    action              TEXT NOT NULL CHECK (action IN (
                            'PROMOTED', 'BLOCKED', 'ROLLED_BACK',
                            'SHADOW_STARTED', 'MIRROR_UPDATED', 'SHADOW_REPLAY',
                            'THRESHOLDS_UPDATED', 'EVALUATED'
                        )),
    actor               TEXT NOT NULL,
    reason              TEXT NOT NULL,
    previous_status     TEXT,
    new_status          TEXT,
    metadata_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_time
    ON promotion_audit_logs (created_at DESC);
