-- QuantGate Analytical Views & Rollup Queries
-- Provides p50/p95/p99 latency percentiles, TTFT, queue wait, slice F1, and regression candidates.

CREATE OR REPLACE VIEW v_candidate_latency_rollups AS
SELECT
    sr.candidate_model_id,
    mc.name AS candidate_name,
    mc.precision_scheme,
    mc.runtime_backend,
    COUNT(*) AS sample_count,
    ROUND(PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY sr.control_latency_ms)::numeric, 2) AS control_p50_ms,
    ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY sr.control_latency_ms)::numeric, 2) AS control_p95_ms,
    ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY sr.control_latency_ms)::numeric, 2) AS control_p99_ms,
    ROUND(PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY sr.treatment_latency_ms)::numeric, 2) AS treatment_p50_ms,
    ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY sr.treatment_latency_ms)::numeric, 2) AS treatment_p95_ms,
    ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY sr.treatment_latency_ms)::numeric, 2) AS treatment_p99_ms,
    ROUND(PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY sr.treatment_ttft_ms)::numeric, 2) AS ttft_p50_ms,
    ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY sr.treatment_ttft_ms)::numeric, 2) AS ttft_p99_ms,
    ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY sr.queue_wait_ms)::numeric, 2) AS queue_wait_p95_ms,
    ROUND(AVG(sr.kl_divergence)::numeric, 5) AS mean_kl_divergence,
    ROUND(AVG(sr.cosine_drift)::numeric, 5) AS mean_cosine_drift,
    SUM(CASE WHEN NOT sr.schema_valid THEN 1 ELSE 0 END) AS schema_violations,
    ROUND(
        (
            100.0 * (
                PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY sr.control_latency_ms)
                - PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY sr.treatment_latency_ms)
            ) / NULLIF(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY sr.control_latency_ms), 0)
        )::numeric,
        2
    ) AS p99_improvement_pct
FROM shadow_requests sr
JOIN model_candidates mc ON mc.id = sr.candidate_model_id
GROUP BY sr.candidate_model_id, mc.name, mc.precision_scheme, mc.runtime_backend;

CREATE OR REPLACE VIEW v_slice_accuracy_heatmap AS
SELECT
    sr.candidate_model_id,
    sc.constraint_slice,
    COUNT(*) AS total_skus,
    SUM(CASE WHEN sc.is_hard_negative THEN 1 ELSE 0 END) AS hard_negative_skus,
    ROUND(AVG(CASE WHEN sr.exact_match THEN 1.0 ELSE 0.0 END)::numeric, 4) AS exact_match_rate,
    ROUND(AVG(CASE WHEN sr.negation_preserved THEN 1.0 ELSE 0.0 END)::numeric, 4) AS negation_retention_rate,
    SUM(CASE WHEN NOT sr.schema_valid THEN 1 ELSE 0 END) AS schema_violations,
    ROUND(MAX(sr.kl_divergence)::numeric, 5) AS max_kl_divergence
FROM shadow_requests sr
JOIN sku_corpus sc ON sc.sku_id = sr.sku_id
GROUP BY sr.candidate_model_id, sc.constraint_slice;

CREATE OR REPLACE VIEW v_failing_sku_artifacts AS
SELECT
    sr.recorded_at,
    sr.request_id,
    sr.candidate_model_id,
    sr.sku_id,
    sc.title,
    sc.category,
    sc.constraint_slice,
    sc.is_hard_negative,
    sr.schema_valid,
    sr.exact_match,
    sr.negation_preserved,
    sr.kl_divergence,
    sr.diff_summary,
    sr.control_output,
    sr.treatment_output
FROM shadow_requests sr
JOIN sku_corpus sc ON sc.sku_id = sr.sku_id
WHERE NOT sr.schema_valid
   OR NOT sr.negation_preserved
   OR NOT sr.exact_match
ORDER BY sr.recorded_at DESC;
