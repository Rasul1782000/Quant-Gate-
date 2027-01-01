export type GaugeZone = 'green' | 'amber' | 'red';

export type OverallGateStatus =
  | 'WORKING — SAFE TO PROMOTE'
  | 'DEGRADED — HOLD'
  | 'BLOCKED — ROLLBACK';

export type TelemetryMode =
  | 'live'
  | 'mock_healthy'
  | 'mock_degraded'
  | 'mock_blocked'
  | 'mock_stale';

export type EfficiencyMetricKey = 'vram_saved' | 'throughput_gain';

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
  mode: TelemetryMode;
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

export const STALE_THRESHOLD_MS = 5000;

export function classifyLatencyZone(controlP99Ms: number, shadowP99Ms: number): GaugeZone {
  if (controlP99Ms <= 0 || !Number.isFinite(controlP99Ms) || !Number.isFinite(shadowP99Ms)) {
    return 'red';
  }
  const ratio = shadowP99Ms / controlP99Ms;
  if (ratio <= 0.85) return 'green';
  if (ratio <= 1.0) return 'amber';
  return 'red';
}

export function classifyAccuracyZone(accuracyPct: number): GaugeZone {
  if (!Number.isFinite(accuracyPct)) return 'red';
  if (accuracyPct >= 98) return 'green';
  if (accuracyPct >= 95) return 'amber';
  return 'red';
}

export function classifyEfficiencyZone(gainPct: number): GaugeZone {
  if (!Number.isFinite(gainPct)) return 'red';
  if (gainPct >= 25) return 'green';
  if (gainPct >= 10) return 'amber';
  return 'red';
}

export function deriveOverallGateStatus(
  latencyZone: GaugeZone,
  accuracyZone: GaugeZone,
  efficiencyZone: GaugeZone
): OverallGateStatus {
  const zones = [latencyZone, accuracyZone, efficiencyZone];
  if (zones.includes('red')) return 'BLOCKED — ROLLBACK';
  if (zones.includes('amber')) return 'DEGRADED — HOLD';
  return 'WORKING — SAFE TO PROMOTE';
}

export function isTelemetryStale(
  lastTelemetryAtIso: string | null | undefined,
  nowMs: number = Date.now(),
  staleThresholdMs: number = STALE_THRESHOLD_MS
): boolean {
  if (!lastTelemetryAtIso) return true;
  const parsed = Date.parse(lastTelemetryAtIso);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > staleThresholdMs;
}

/**
 * Maps a numeric value within [min, max] to a semicircular needle angle in [-90, +90] degrees.
 * Values outside the range are clamped smoothly to the dial stops.
 */
export function valueToNeedleAngle(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || max <= min) return -90;
  const clamped = Math.min(max, Math.max(min, value));
  const ratio = (clamped - min) / (max - min);
  return Number((-90 + ratio * 180).toFixed(2));
}

function sanitizeShellToken(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '');
}

export function formatPytestReplayCommand(
  requestId: string,
  skuId: string,
  constraintSlice: string
): string {
  const safeReq = sanitizeShellToken(requestId) || 'req-unknown';
  const safeSku = sanitizeShellToken(skuId) || 'SKU-unknown';
  const safeSlice = sanitizeShellToken(constraintSlice) || 'negation';
  return `pytest gate/test_release_gate.py -v --request-id=${safeReq} --sku=${safeSku} --slice=${safeSlice}`;
}

export function buildMockSnapshot(
  mode: Exclude<TelemetryMode, 'live'>,
  candidateId: string,
  candidateName: string,
  runtimeBackend: string,
  nowMs: number = Date.now()
): GateMetricsSnapshot {
  const jitter = (amp: number) => Number((((Math.sin(nowMs / 1700) + 1) / 2 - 0.5) * amp).toFixed(2));

  if (mode === 'mock_healthy') {
    const controlP99 = Number((92.4 + jitter(2.0)).toFixed(1));
    const shadowP99 = Number((60.8 + jitter(1.8)).toFixed(1));
    return {
      candidate_id: candidateId,
      candidate_name: candidateName,
      runtime_backend: runtimeBackend,
      mode,
      control_p99_ms: controlP99,
      shadow_p99_ms: shadowP99,
      accuracy_pct: Number((98.9 + jitter(0.4)).toFixed(1)),
      negation_pass_pct: 99.1,
      sizing_pass_pct: 98.7,
      schema_valid_pct: 100.0,
      vram_saved_pct: Number((45.2 + jitter(0.6)).toFixed(1)),
      throughput_gain_pct: Number((72.4 + jitter(1.8)).toFixed(1)),
      sample_count: 14280 + Math.floor((nowMs / 2000) % 40),
      error_timeout_count: 0,
      active_shadow_pct: 15,
      updated_at: new Date(nowMs).toISOString(),
      failing_requests: [],
    };
  }

  if (mode === 'mock_degraded') {
    const controlP99 = 92.0;
    const shadowP99 = Number((85.6 + jitter(1.6)).toFixed(1));
    return {
      candidate_id: candidateId,
      candidate_name: candidateName,
      runtime_backend: runtimeBackend,
      mode,
      control_p99_ms: controlP99,
      shadow_p99_ms: shadowP99,
      accuracy_pct: Number((96.4 + jitter(0.4)).toFixed(1)),
      negation_pass_pct: 95.8,
      sizing_pass_pct: 96.9,
      schema_valid_pct: 99.2,
      vram_saved_pct: Number((18.5 + jitter(0.8)).toFixed(1)),
      throughput_gain_pct: Number((14.2 + jitter(1.0)).toFixed(1)),
      sample_count: 9842,
      error_timeout_count: 3,
      active_shadow_pct: 10,
      updated_at: new Date(nowMs).toISOString(),
      failing_requests: [
        {
          request_id: 'req-deg-4012',
          sku_id: 'SKU-44002',
          title: 'Compression Running Tight',
          constraint_slice: 'sizing_fit',
          category: 'accuracy',
          reason: 'fit: expected=runs_small got=true_to_size',
          control_latency_ms: 82.4,
          shadow_latency_ms: 84.1,
          schema_valid: true,
          negation_preserved: true,
          control_output: { sku_id: 'SKU-44002', fit: 'runs_small', care: 'machine_wash_cold', waterproof: false },
          treatment_output: { sku_id: 'SKU-44002', fit: 'true_to_size', care: 'machine_wash_cold', waterproof: false },
        },
        {
          request_id: 'req-deg-4019',
          sku_id: 'SKU-55918',
          title: 'USB-C Field Charger 140W',
          constraint_slice: 'negation',
          category: 'latency',
          reason: 'Tail queue contention near baseline p99 (0.93x control)',
          control_latency_ms: 91.2,
          shadow_latency_ms: 86.7,
          schema_valid: true,
          negation_preserved: true,
          control_output: { sku_id: 'SKU-55918', waterproof: false, voltage: '100-240V' },
          treatment_output: { sku_id: 'SKU-55918', waterproof: false, voltage: '100-240V' },
        },
      ],
    };
  }

  if (mode === 'mock_stale') {
    return {
      candidate_id: candidateId,
      candidate_name: candidateName,
      runtime_backend: runtimeBackend,
      mode,
      control_p99_ms: 92.4,
      shadow_p99_ms: 63.1,
      accuracy_pct: 98.4,
      negation_pass_pct: 98.2,
      sizing_pass_pct: 98.5,
      schema_valid_pct: 100.0,
      vram_saved_pct: 43.2,
      throughput_gain_pct: 64.0,
      sample_count: 11204,
      error_timeout_count: 1,
      active_shadow_pct: 15,
      updated_at: new Date(nowMs - 12000).toISOString(),
      failing_requests: [],
    };
  }

  // mock_blocked
  return {
    candidate_id: candidateId,
    candidate_name: candidateName,
    runtime_backend: runtimeBackend,
    mode,
    control_p99_ms: 91.5,
    shadow_p99_ms: Number((104.2 + jitter(2.0)).toFixed(1)),
    accuracy_pct: Number((91.8 + jitter(0.6)).toFixed(1)),
    negation_pass_pct: 89.4,
    sizing_pass_pct: 92.8,
    schema_valid_pct: 96.5,
    vram_saved_pct: Number((6.4 + jitter(0.4)).toFixed(1)),
    throughput_gain_pct: Number((-8.2 + jitter(1.0)).toFixed(1)),
    sample_count: 6418,
    error_timeout_count: 14,
    active_shadow_pct: 5,
    updated_at: new Date(nowMs).toISOString(),
    failing_requests: [
      {
        request_id: 'req-blk-9104',
        sku_id: 'SKU-88412',
        title: 'Trail Shell Anorak',
        constraint_slice: 'negation',
        category: 'accuracy',
        reason: 'waterproof flipped false -> true; dropped "not waterproof" negation',
        control_latency_ms: 88.2,
        shadow_latency_ms: 106.4,
        schema_valid: true,
        negation_preserved: false,
        control_output: { sku_id: 'SKU-88412', waterproof: false, negated_constraints: ['not waterproof', 'hand-wash only'] },
        treatment_output: { sku_id: 'SKU-88412', waterproof: true, negated_constraints: ['hand-wash only'] },
      },
      {
        request_id: 'req-blk-9118',
        sku_id: 'SKU-90211',
        title: 'Espresso Travel Boiler 110V',
        constraint_slice: 'voltage_limits',
        category: 'latency',
        reason: 'voltage constraint widened 110-120V_only -> 110-240V; p99 exceeded FP16 by 16%',
        control_latency_ms: 86.4,
        shadow_latency_ms: 101.8,
        schema_valid: true,
        negation_preserved: false,
        control_output: { sku_id: 'SKU-90211', voltage: '110-120V_only', negated_constraints: ['not 220-240V compatible'] },
        treatment_output: { sku_id: 'SKU-90211', voltage: '110-240V', negated_constraints: [] },
      },
      {
        request_id: 'req-blk-9127',
        sku_id: 'SKU-66104',
        title: 'Merino Fisherman Sweater',
        constraint_slice: 'care_instructions',
        category: 'accuracy',
        reason: 'invalid JSON enum care="cold_wash" (schema violation)',
        control_latency_ms: 84.0,
        shadow_latency_ms: 99.6,
        schema_valid: false,
        negation_preserved: false,
        control_output: { sku_id: 'SKU-66104', care: 'hand_wash_only', negated_constraints: ['do not tumble dry'] },
        treatment_output: { sku_id: 'SKU-66104', care: 'cold_wash', negated_constraints: [] },
      },
    ],
  };
}
