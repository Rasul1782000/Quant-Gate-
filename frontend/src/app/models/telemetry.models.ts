export interface ModelCandidate {
  id: string;
  name: string;
  precision_scheme: string;
  runtime_backend: string;
  hardware_target: string;
  vram_gb: number;
  bandwidth_gb_s: number;
  tokens_per_watt: number;
  avg_power_watts: number;
  sm_occupancy_pct: number;
  is_baseline: boolean;
  status: 'baseline' | 'staging' | 'promoted' | 'blocked' | 'rolled_back';
  traffic_pct: number;
}

export interface LatencyRollup {
  candidate_model_id: string;
  candidate_name: string;
  precision_scheme: string;
  runtime_backend: string;
  sample_count: number;
  control_p50_ms: number;
  control_p95_ms: number;
  control_p99_ms: number;
  treatment_p50_ms: number;
  treatment_p95_ms: number;
  treatment_p99_ms: number;
  ttft_p50_ms: number;
  ttft_p99_ms: number;
  queue_wait_p95_ms: number;
  mean_kl_divergence: number;
  mean_cosine_drift: number;
  schema_violations: number;
  p99_improvement_pct: number;
}

export interface FailingSkuArtifact {
  recorded_at: string;
  candidate_model_id: string;
  sku_id: string;
  title: string;
  category: string;
  constraint_slice: string;
  is_hard_negative: boolean;
  schema_valid: boolean;
  exact_match: boolean;
  negation_preserved: boolean;
  kl_divergence: number;
  diff_summary: string[];
  control_output: Record<string, unknown>;
  treatment_output: Record<string, unknown>;
}

export interface FailingRequestItem {
  request_id: string;
  sku_id: string;
  title: string;
  constraint_slice: string;
  category: 'latency' | 'accuracy' | 'efficiency';
  reason: string;
  control_latency_ms: number;
  shadow_latency_ms: number;
  schema_valid: boolean;
  negation_preserved: boolean;
  control_output: Record<string, unknown>;
  treatment_output: Record<string, unknown>;
}

export interface GateMetricsSnapshot {
  candidate_id: string;
  candidate_name: string;
  runtime_backend: string;
  mode: string;
  control_p99_ms: number;
  shadow_p99_ms: number;
  accuracy_pct: number;
  negation_pass_pct: number;
  sizing_pass_pct: number;
  schema_valid_pct: number;
  vram_saved_pct: number;
  throughput_gain_pct: number;
  sample_count: number;
  error_timeout_count: number;
  active_shadow_pct: number;
  updated_at: string;
  failing_requests: FailingRequestItem[];
}
