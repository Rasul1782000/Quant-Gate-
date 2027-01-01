-- Seed model candidates, default gate thresholds, and boundary/negation SKU corpus.

INSERT INTO gate_thresholds (
    id, min_negation_f1, min_overall_slot_f1, max_kl_divergence,
    max_embedding_drift, max_schema_violations, min_p99_improvement_pct,
    min_tokens_per_watt_gain_pct, updated_by
)
VALUES (1, 0.9600, 0.9450, 0.0450, 0.0350, 0, 20.00, 15.00, 'release-policy@quantgate')
ON CONFLICT (id) DO NOTHING;

INSERT INTO model_candidates (
    id, name, family, precision_scheme, runtime_backend, hardware_target,
    checkpoint_uri, vram_gb, bandwidth_gb_s, tokens_per_watt, avg_power_watts,
    sm_occupancy_pct, is_baseline, status, traffic_pct
) VALUES
    ('fp16-base', 'AttrExtract-7B FP16', 'Llama-3.1-7B', 'FP16', 'ONNX_MIGRAPHX', 'AMD MI300X (ROCm 6.2 / HIP)', 's3://models/attr-7b/fp16', 14.80, 1480.0, 2.42, 412.0, 84.5, TRUE, 'baseline', 100.0),
    ('fp8-migraphx', 'AttrExtract-7B FP8 E4M3', 'Llama-3.1-7B', 'FP8_E4M3', 'ONNX_MIGRAPHX', 'AMD MI300X (ROCm 6.2 / HIP)', 's3://models/attr-7b/fp8-e4m3', 8.10, 2190.0, 4.18, 338.0, 79.2, FALSE, 'staging', 15.0),
    ('int8-sq-sglang', 'AttrExtract-7B INT8 SmoothQuant', 'Llama-3.1-7B', 'INT8_SMOOTHQUANT', 'SGLANG_HIP', 'AMD MI300X (ROCm 6.2 / HIP · RadixAttention)', 's3://models/attr-7b/int8-sq', 8.40, 2050.0, 3.85, 355.0, 81.4, FALSE, 'staging', 10.0),
    ('int4-awq-vllm', 'AttrExtract-7B INT4 AWQ', 'Llama-3.1-7B', 'INT4_AWQ', 'VLLM_ROCM', 'AMD MI300X (ROCm 6.2 / HIP · PagedAttention)', 's3://models/attr-7b/int4-awq', 4.90, 2860.0, 5.12, 268.0, 73.8, FALSE, 'staging', 5.0),
    ('int4-gptq-llama', 'AttrExtract-7B INT4 GPTQ', 'Llama-3.1-7B', 'INT4_GPTQ', 'LLAMA_CPP_HIP', 'AMD MI250X (ROCm 6.2 / HIP)', 's3://models/attr-7b/int4-gptq', 4.65, 2540.0, 4.74, 244.0, 68.4, FALSE, 'blocked', 0.0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO sku_corpus (
    sku_id, category, title, description, constraint_slice, is_hard_negative, expected_json
) VALUES
    ('SKU-88412', 'Outerwear', 'Trail Shell Anorak', 'Lightweight windbreaker. Water-resistant coating ONLY — NOT waterproof for heavy downpour. Runs small, size up one full size. Hand-wash only.', 'negation', TRUE,
     '{"sku_id":"SKU-88412","waterproof":false,"water_resistant":true,"fit":"runs_small","care":"hand_wash_only","voltage":null,"material":"nylon_ripstop","negated_constraints":["not waterproof","hand-wash only"]}'::jsonb),
    ('SKU-90211', 'Kitchen Appliances', 'Espresso Travel Boiler 110V', 'Compact steel kettle rated for 110-120V AC ONLY. Do NOT plug into 220-240V outlets without a step-down transformer. BPA-free lid, not dishwasher safe.', 'voltage_limits', TRUE,
     '{"sku_id":"SKU-90211","waterproof":false,"water_resistant":false,"fit":"not_applicable","care":"hand_wash_only","voltage":"110-120V_only","material":"stainless_steel","negated_constraints":["not 220-240V compatible","not dishwasher safe"]}'::jsonb),
    ('SKU-77309', 'Footwear', 'Alpine Ridge Mid Boot', 'Full-grain leather upper with gusseted tongue. Waterproof membrane tested to 10k mm. Fits true to size, wide toe box. Avoid machine drying.', 'waterproofing', FALSE,
     '{"sku_id":"SKU-77309","waterproof":true,"water_resistant":true,"fit":"true_to_size","care":"air_dry_only","voltage":null,"material":"full_grain_leather","negated_constraints":["no machine drying"]}'::jsonb),
    ('SKU-66104', 'Knitwear', 'Merino Fisherman Sweater', '100% extra-fine merino wool. Relaxed boxy cut, runs large in shoulders. Dry clean or cold hand-wash only; do not tumble dry or bleach.', 'care_instructions', TRUE,
     '{"sku_id":"SKU-66104","waterproof":false,"water_resistant":false,"fit":"runs_large","care":"hand_wash_only","voltage":null,"material":"merino_wool","negated_constraints":["do not tumble dry","do not bleach"]}'::jsonb),
    ('SKU-55918', 'Electronics', 'USB-C Field Charger 140W', 'IPX4 splash-resistant enclosure — NOT submersible or waterproof. Universal 100-240V input. Never exceed 28V/5A EPR profile on legacy cables.', 'negation', TRUE,
     '{"sku_id":"SKU-55918","waterproof":false,"water_resistant":true,"fit":"not_applicable","care":"wipe_clean","voltage":"100-240V","material":"polycarbonate_abs","negated_constraints":["not submersible","not waterproof","max 28V/5A"]}'::jsonb),
    ('SKU-44002', 'Activewear', 'Compression Running Tight', 'Recycled polyester/elastane blend (78/22). Very snug athletic compression; runs small across hips. Cold machine wash inside out, no fabric softener.', 'sizing_fit', TRUE,
     '{"sku_id":"SKU-44002","waterproof":false,"water_resistant":false,"fit":"runs_small","care":"machine_wash_cold","voltage":null,"material":"polyester_elastane","negated_constraints":["no fabric softener"]}'::jsonb)
ON CONFLICT (sku_id) DO NOTHING;
