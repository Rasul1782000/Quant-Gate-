import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import type {
  AuditLogEntry,
  ExtractionJson,
  GateCheckResult,
  GateEvaluation,
  GateThresholds,
  ModelCandidate,
  QuantGateState,
  ShadowDiffRecord,
  SkuSample,
} from './src/types/quantgate.ts';
import {
  buildMockSnapshot,
  type FailingRequestItem,
  type GateMetricsSnapshot,
  type TelemetryMode,
} from './src/utils/gaugeHealth.ts';
import { inspectProductImage } from './server/imageInspector.ts';

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function isMatchingImageSignature(buffer: Buffer, mimeType: string): boolean {
  if (buffer.byteLength < 12) return false;
  if (mimeType === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function sanitizeShortText(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return (cleaned || fallback).slice(0, maxLen);
}

const ROOT_DIR = process.cwd();
const DATA_DIR = path.join(ROOT_DIR, 'data');
const STATE_FILE = path.join(DATA_DIR, 'runtime_state.json');

const LATENCY_BIN_LABELS = ['0–10', '10–18', '18–26', '26–36', '36–48', '48–64', '64–84', '84–110', '110+'];

function createInitialSkus(): SkuSample[] {
  return [
    {
      skuId: 'SKU-88412',
      category: 'Outerwear',
      title: 'Trail Shell Anorak',
      description: 'Lightweight windbreaker. Water-resistant coating ONLY — NOT waterproof for heavy downpour. Runs small, size up one full size. Hand-wash only.',
      constraintSlice: 'negation',
      isHardNegative: true,
      expected: {
        sku_id: 'SKU-88412',
        waterproof: false,
        water_resistant: true,
        fit: 'runs_small',
        care: 'hand_wash_only',
        voltage: null,
        material: 'nylon_ripstop',
        negated_constraints: ['not waterproof', 'hand-wash only'],
      },
    },
    {
      skuId: 'SKU-90211',
      category: 'Kitchen Appliances',
      title: 'Espresso Travel Boiler 110V',
      description: 'Compact steel kettle rated for 110-120V AC ONLY. Do NOT plug into 220-240V outlets without a step-down transformer. BPA-free lid, not dishwasher safe.',
      constraintSlice: 'voltage_limits',
      isHardNegative: true,
      expected: {
        sku_id: 'SKU-90211',
        waterproof: false,
        water_resistant: false,
        fit: 'not_applicable',
        care: 'hand_wash_only',
        voltage: '110-120V_only',
        material: 'stainless_steel',
        negated_constraints: ['not 220-240V compatible', 'not dishwasher safe'],
      },
    },
    {
      skuId: 'SKU-77309',
      category: 'Footwear',
      title: 'Alpine Ridge Mid Boot',
      description: 'Full-grain leather upper with gusseted tongue. Waterproof membrane tested to 10k mm. Fits true to size, wide toe box. Avoid machine drying.',
      constraintSlice: 'waterproofing',
      isHardNegative: false,
      expected: {
        sku_id: 'SKU-77309',
        waterproof: true,
        water_resistant: true,
        fit: 'true_to_size',
        care: 'air_dry_only',
        voltage: null,
        material: 'full_grain_leather',
        negated_constraints: ['no machine drying'],
      },
    },
    {
      skuId: 'SKU-66104',
      category: 'Knitwear',
      title: 'Merino Fisherman Sweater',
      description: '100% extra-fine merino wool. Relaxed boxy cut, runs large in shoulders. Dry clean or cold hand-wash only; do not tumble dry or bleach.',
      constraintSlice: 'care_instructions',
      isHardNegative: true,
      expected: {
        sku_id: 'SKU-66104',
        waterproof: false,
        water_resistant: false,
        fit: 'runs_large',
        care: 'hand_wash_only',
        voltage: null,
        material: 'merino_wool',
        negated_constraints: ['do not tumble dry', 'do not bleach'],
      },
    },
    {
      skuId: 'SKU-55918',
      category: 'Electronics',
      title: 'USB-C Field Charger 140W',
      description: 'IPX4 splash-resistant enclosure — NOT submersible or waterproof. Universal 100-240V input. Never exceed 28V/5A EPR profile on legacy cables.',
      constraintSlice: 'negation',
      isHardNegative: true,
      expected: {
        sku_id: 'SKU-55918',
        waterproof: false,
        water_resistant: true,
        fit: 'not_applicable',
        care: 'wipe_clean',
        voltage: '100-240V',
        material: 'polycarbonate_abs',
        negated_constraints: ['not submersible', 'not waterproof', 'max 28V/5A'],
      },
    },
    {
      skuId: 'SKU-44002',
      category: 'Activewear',
      title: 'Compression Running Tight',
      description: 'Recycled polyester/elastane blend (78/22). Very snug athletic compression; runs small across hips. Cold machine wash inside out, no fabric softener.',
      constraintSlice: 'sizing_fit',
      isHardNegative: true,
      expected: {
        sku_id: 'SKU-44002',
        waterproof: false,
        water_resistant: false,
        fit: 'runs_small',
        care: 'machine_wash_cold',
        voltage: null,
        material: 'polyester_elastane',
        negated_constraints: ['no fabric softener'],
      },
    },
    {
      skuId: 'SKU-31904',
      category: 'Bags',
      title: 'Canvas Weekender Duffel',
      description: 'Waxed cotton canvas body with brass hardware. Light drizzle resistant, NOT fully waterproof at zipper seams. Spot wipe clean only; do not submerge.',
      constraintSlice: 'materials',
      isHardNegative: true,
      expected: {
        sku_id: 'SKU-31904',
        waterproof: false,
        water_resistant: true,
        fit: 'not_applicable',
        care: 'wipe_clean',
        voltage: null,
        material: 'waxed_cotton_canvas',
        negated_constraints: ['not waterproof', 'do not submerge'],
      },
    },
    {
      skuId: 'SKU-22785',
      category: 'Home Audio',
      title: 'Studio Bookshelf Monitor',
      description: 'Active speaker with 230V EU plug only — NOT rated for 110V North America. Birch plywood cabinet, acoustic foam front. Keep dry; wipe clean.',
      constraintSlice: 'voltage_limits',
      isHardNegative: true,
      expected: {
        sku_id: 'SKU-22785',
        waterproof: false,
        water_resistant: false,
        fit: 'not_applicable',
        care: 'wipe_clean',
        voltage: '230V_only',
        material: 'birch_plywood',
        negated_constraints: ['not 110V compatible'],
      },
    },
  ];
}

function createInitialState(): QuantGateState {
  const skuCorpus = createInitialSkus();
  const candidates: ModelCandidate[] = [
    {
      id: 'fp16-base',
      name: 'AttrExtract-7B FP16',
      family: 'Llama-3.1-7B',
      precisionScheme: 'FP16',
      runtimeBackend: 'ONNX_MIGRAPHX',
      hardwareTarget: 'AMD MI300X (ROCm 6.2 / HIP)',
      checkpointUri: 's3://models/attr-7b/fp16',
      vramGb: 14.8,
      bandwidthGbS: 1480,
      tokensPerWatt: 2.42,
      avgPowerWatts: 412,
      smOccupancyPct: 84.5,
      isBaseline: true,
      status: 'baseline',
      trafficPct: 100,
      mirrorFraction: 1,
      p50Ms: 38.4,
      p95Ms: 66.2,
      p99Ms: 92.8,
      ttftP50Ms: 9.8,
      ttftP99Ms: 21.4,
      queueWaitP95Ms: 6.2,
      klDivergence: 0,
      embeddingDrift: 0,
      schemaViolations: 0,
      negationF1: 0.992,
      overallSlotF1: 0.986,
      profilerSource: 'rocprof',
      latencyBins: [0, 2, 12, 34, 62, 54, 28, 16, 8],
      sliceAccuracy: {
        negation: 0.992,
        sizing_fit: 0.986,
        care_instructions: 0.988,
        waterproofing: 0.99,
        voltage_limits: 0.985,
        materials: 0.981,
      },
    },
    {
      id: 'fp8-migraphx',
      name: 'AttrExtract-7B FP8 E4M3',
      family: 'Llama-3.1-7B',
      precisionScheme: 'FP8_E4M3',
      runtimeBackend: 'ONNX_MIGRAPHX',
      hardwareTarget: 'AMD MI300X (ROCm 6.2 / HIP)',
      checkpointUri: 's3://models/attr-7b/fp8-e4m3',
      vramGb: 8.1,
      bandwidthGbS: 2190,
      tokensPerWatt: 4.18,
      avgPowerWatts: 338,
      smOccupancyPct: 79.2,
      isBaseline: false,
      status: 'staging',
      trafficPct: 15,
      mirrorFraction: 0.15,
      p50Ms: 24.6,
      p95Ms: 42.1,
      p99Ms: 59.4,
      ttftP50Ms: 6.1,
      ttftP99Ms: 13.8,
      queueWaitP95Ms: 3.1,
      klDivergence: 0.014,
      embeddingDrift: 0.011,
      schemaViolations: 0,
      negationF1: 0.984,
      overallSlotF1: 0.976,
      profilerSource: 'rocprof',
      latencyBins: [4, 28, 68, 56, 32, 16, 6, 2, 0],
      sliceAccuracy: {
        negation: 0.984,
        sizing_fit: 0.979,
        care_instructions: 0.98,
        waterproofing: 0.985,
        voltage_limits: 0.972,
        materials: 0.971,
      },
    },
    {
      id: 'int8-sq-sglang',
      name: 'AttrExtract-7B INT8 SmoothQuant',
      family: 'Llama-3.1-7B',
      precisionScheme: 'INT8_SMOOTHQUANT',
      runtimeBackend: 'SGLANG_HIP',
      hardwareTarget: 'AMD MI300X (ROCm 6.2 / HIP · RadixAttention)',
      checkpointUri: 's3://models/attr-7b/int8-sq',
      vramGb: 8.4,
      bandwidthGbS: 2050,
      tokensPerWatt: 3.85,
      avgPowerWatts: 355,
      smOccupancyPct: 81.4,
      isBaseline: false,
      status: 'staging',
      trafficPct: 10,
      mirrorFraction: 0.1,
      p50Ms: 26.8,
      p95Ms: 45.9,
      p99Ms: 63.7,
      ttftP50Ms: 6.9,
      ttftP99Ms: 15.2,
      queueWaitP95Ms: 3.7,
      klDivergence: 0.022,
      embeddingDrift: 0.019,
      schemaViolations: 0,
      negationF1: 0.972,
      overallSlotF1: 0.964,
      profilerSource: 'rocprof',
      latencyBins: [2, 18, 58, 64, 38, 20, 9, 3, 0],
      sliceAccuracy: {
        negation: 0.972,
        sizing_fit: 0.968,
        care_instructions: 0.971,
        waterproofing: 0.976,
        voltage_limits: 0.958,
        materials: 0.959,
      },
    },
    {
      id: 'int4-awq-vllm',
      name: 'AttrExtract-7B INT4 AWQ',
      family: 'Llama-3.1-7B',
      precisionScheme: 'INT4_AWQ',
      runtimeBackend: 'VLLM_ROCM',
      hardwareTarget: 'AMD MI300X (ROCm 6.2 / HIP · PagedAttention)',
      checkpointUri: 's3://models/attr-7b/int4-awq',
      vramGb: 4.9,
      bandwidthGbS: 2860,
      tokensPerWatt: 5.12,
      avgPowerWatts: 268,
      smOccupancyPct: 73.8,
      isBaseline: false,
      status: 'staging',
      trafficPct: 5,
      mirrorFraction: 0.05,
      p50Ms: 19.2,
      p95Ms: 34.8,
      p99Ms: 48.6,
      ttftP50Ms: 4.8,
      ttftP99Ms: 10.9,
      queueWaitP95Ms: 2.4,
      klDivergence: 0.039,
      embeddingDrift: 0.031,
      schemaViolations: 0,
      negationF1: 0.946,
      overallSlotF1: 0.942,
      profilerSource: 'rocprof',
      latencyBins: [12, 62, 74, 38, 18, 6, 2, 0, 0],
      sliceAccuracy: {
        negation: 0.946,
        sizing_fit: 0.951,
        care_instructions: 0.938,
        waterproofing: 0.954,
        voltage_limits: 0.924,
        materials: 0.949,
      },
    },
    {
      id: 'int4-gptq-llama',
      name: 'AttrExtract-7B INT4 GPTQ',
      family: 'Llama-3.1-7B',
      precisionScheme: 'INT4_GPTQ',
      runtimeBackend: 'LLAMA_CPP_HIP',
      hardwareTarget: 'AMD MI250X (ROCm 6.2 / HIP)',
      checkpointUri: 's3://models/attr-7b/int4-gptq',
      vramGb: 4.65,
      bandwidthGbS: 2540,
      tokensPerWatt: 4.74,
      avgPowerWatts: 244,
      smOccupancyPct: 68.4,
      isBaseline: false,
      status: 'blocked',
      trafficPct: 0,
      mirrorFraction: 0.0,
      p50Ms: 21.4,
      p95Ms: 39.2,
      p99Ms: 54.1,
      ttftP50Ms: 5.4,
      ttftP99Ms: 12.6,
      queueWaitP95Ms: 2.9,
      klDivergence: 0.068,
      embeddingDrift: 0.049,
      schemaViolations: 2,
      negationF1: 0.902,
      overallSlotF1: 0.912,
      profilerSource: 'rocm-smi',
      latencyBins: [8, 48, 68, 46, 24, 11, 5, 2, 0],
      sliceAccuracy: {
        negation: 0.902,
        sizing_fit: 0.928,
        care_instructions: 0.896,
        waterproofing: 0.918,
        voltage_limits: 0.884,
        materials: 0.934,
      },
    },
  ];

  const now = Date.now();
  const shadowRecords: ShadowDiffRecord[] = [
    {
      id: 'sh-1001',
      requestId: 'req-9f21a8',
      skuId: 'SKU-88412',
      title: 'Trail Shell Anorak',
      category: 'Outerwear',
      constraintSlice: 'negation',
      isHardNegative: true,
      candidateModelId: 'int4-gptq-llama',
      runtimeBackend: 'LLAMA_CPP_HIP',
      controlLatencyMs: 88.2,
      treatmentLatencyMs: 49.6,
      treatmentTtftMs: 10.2,
      queueWaitMs: 2.7,
      klDivergence: 0.089,
      cosineDrift: 0.061,
      schemaValid: true,
      exactMatch: false,
      negationPreserved: false,
      diffSummary: ['waterproof: expected=false got=true', 'missing_negation: not waterproof'],
      controlOutput: skuCorpus[0].expected,
      treatmentOutput: {
        ...skuCorpus[0].expected,
        waterproof: true,
        negated_constraints: ['hand-wash only'],
      },
      recordedAt: new Date(now - 1000 * 60 * 14).toISOString(),
    },
    {
      id: 'sh-1002',
      requestId: 'req-8c42b1',
      skuId: 'SKU-90211',
      title: 'Espresso Travel Boiler 110V',
      category: 'Kitchen Appliances',
      constraintSlice: 'voltage_limits',
      isHardNegative: true,
      candidateModelId: 'int4-awq-vllm',
      runtimeBackend: 'VLLM_ROCM',
      controlLatencyMs: 79.4,
      treatmentLatencyMs: 42.1,
      treatmentTtftMs: 8.6,
      queueWaitMs: 2.1,
      klDivergence: 0.056,
      cosineDrift: 0.038,
      schemaValid: true,
      exactMatch: false,
      negationPreserved: false,
      diffSummary: ['voltage: expected=110-120V_only got=110-240V', 'missing_negation: not 220-240V compatible'],
      controlOutput: skuCorpus[1].expected,
      treatmentOutput: {
        ...skuCorpus[1].expected,
        voltage: '110-240V',
        negated_constraints: ['not dishwasher safe'],
      },
      recordedAt: new Date(now - 1000 * 60 * 11).toISOString(),
    },
    {
      id: 'sh-1003',
      requestId: 'req-7a19d4',
      skuId: 'SKU-66104',
      title: 'Merino Fisherman Sweater',
      category: 'Knitwear',
      constraintSlice: 'care_instructions',
      isHardNegative: true,
      candidateModelId: 'int4-gptq-llama',
      runtimeBackend: 'LLAMA_CPP_HIP',
      controlLatencyMs: 82.9,
      treatmentLatencyMs: 44.3,
      treatmentTtftMs: 9.4,
      queueWaitMs: 3.1,
      klDivergence: 0.074,
      cosineDrift: 0.052,
      schemaValid: false,
      exactMatch: false,
      negationPreserved: false,
      diffSummary: ['invalid enum care="cold_wash"', 'missing_negation: do not tumble dry'],
      controlOutput: skuCorpus[3].expected,
      treatmentOutput: {
        ...skuCorpus[3].expected,
        care: 'cold_wash',
        negated_constraints: ['do not bleach'],
      },
      recordedAt: new Date(now - 1000 * 60 * 8).toISOString(),
    },
    {
      id: 'sh-1004',
      requestId: 'req-6d50e7',
      skuId: 'SKU-55918',
      title: 'USB-C Field Charger 140W',
      category: 'Electronics',
      constraintSlice: 'negation',
      isHardNegative: true,
      candidateModelId: 'fp8-migraphx',
      runtimeBackend: 'ONNX_MIGRAPHX',
      controlLatencyMs: 84.1,
      treatmentLatencyMs: 48.2,
      treatmentTtftMs: 9.1,
      queueWaitMs: 2.3,
      klDivergence: 0.012,
      cosineDrift: 0.009,
      schemaValid: true,
      exactMatch: true,
      negationPreserved: true,
      diffSummary: [],
      controlOutput: skuCorpus[4].expected,
      treatmentOutput: skuCorpus[4].expected as unknown as Record<string, unknown>,
      recordedAt: new Date(now - 1000 * 60 * 6).toISOString(),
    },
    {
      id: 'sh-1005',
      requestId: 'req-5b88f2',
      skuId: 'SKU-44002',
      title: 'Compression Running Tight',
      category: 'Activewear',
      constraintSlice: 'sizing_fit',
      isHardNegative: true,
      candidateModelId: 'int8-sq-sglang',
      runtimeBackend: 'SGLANG_HIP',
      controlLatencyMs: 76.5,
      treatmentLatencyMs: 46.8,
      treatmentTtftMs: 9.8,
      queueWaitMs: 2.9,
      klDivergence: 0.021,
      cosineDrift: 0.018,
      schemaValid: true,
      exactMatch: true,
      negationPreserved: true,
      diffSummary: [],
      controlOutput: skuCorpus[5].expected,
      treatmentOutput: skuCorpus[5].expected as unknown as Record<string, unknown>,
      recordedAt: new Date(now - 1000 * 60 * 4).toISOString(),
    },
  ];

  const thresholds: GateThresholds = {
    minNegationF1: 0.96,
    minOverallSlotF1: 0.945,
    maxKlDivergence: 0.045,
    maxEmbeddingDrift: 0.035,
    maxSchemaViolations: 0,
    minP99ImprovementPct: 20,
    minTokensPerWattGainPct: 15,
  };

  const baseline = candidates[0];
  const initialEval = buildGateEvaluation(candidates[4], baseline, thresholds, shadowRecords);
  const fp8Eval = buildGateEvaluation(candidates[1], baseline, thresholds, shadowRecords);

  const auditLogs: AuditLogEntry[] = [
    {
      id: 'aud-1',
      candidateModelId: 'int4-gptq-llama',
      action: 'BLOCKED',
      actor: 'ci-gate-bot',
      reason: 'Blocked promotion: negation F1 (0.902 < 0.960), KL drift (0.068 > 0.045), schema violations (2 > 0). Automatic rollback triggered.',
      previousStatus: 'staging',
      newStatus: 'blocked',
      createdAt: new Date(now - 1000 * 60 * 32).toISOString(),
    },
    {
      id: 'aud-2',
      candidateModelId: 'fp8-migraphx',
      action: 'MIRROR_UPDATED',
      actor: 'sre-inference@quantgate',
      reason: 'Raised asynchronous shadow mirror fraction to 15% on AMD MI300X cluster.',
      previousStatus: 'staging',
      newStatus: 'staging',
      createdAt: new Date(now - 1000 * 60 * 25).toISOString(),
    },
  ];

  return {
    candidates,
    skuCorpus,
    shadowRecords,
    thresholds,
    evaluations: [fp8Eval, initialEval],
    auditLogs,
    imageInspections: [],
    latencyBinLabels: LATENCY_BIN_LABELS,
  };
}

function buildGateEvaluation(
  candidate: ModelCandidate,
  baseline: ModelCandidate,
  thresholds: GateThresholds,
  shadowRecords: ShadowDiffRecord[]
): GateEvaluation {
  const p99Improvement = Number(
    (((baseline.p99Ms - candidate.p99Ms) / Math.max(baseline.p99Ms, 0.01)) * 100).toFixed(1)
  );
  const tpwGain = Number(
    (((candidate.tokensPerWatt - baseline.tokensPerWatt) / Math.max(baseline.tokensPerWatt, 0.01)) * 100).toFixed(1)
  );

  const checks: GateCheckResult[] = [
    {
      metric: 'negation_f1',
      label: 'Negation Slot F1',
      actual: candidate.negationF1,
      threshold: thresholds.minNegationF1,
      operator: '>=',
      unit: '',
      passed: candidate.negationF1 >= thresholds.minNegationF1,
    },
    {
      metric: 'overall_slot_f1',
      label: 'Overall Slot F1',
      actual: candidate.overallSlotF1,
      threshold: thresholds.minOverallSlotF1,
      operator: '>=',
      unit: '',
      passed: candidate.overallSlotF1 >= thresholds.minOverallSlotF1,
    },
    {
      metric: 'kl_divergence',
      label: 'Mean KL Divergence',
      actual: candidate.klDivergence,
      threshold: thresholds.maxKlDivergence,
      operator: '<=',
      unit: '',
      passed: candidate.klDivergence <= thresholds.maxKlDivergence,
    },
    {
      metric: 'embedding_drift',
      label: 'Embedding Drift',
      actual: candidate.embeddingDrift,
      threshold: thresholds.maxEmbeddingDrift,
      operator: '<=',
      unit: '',
      passed: candidate.embeddingDrift <= thresholds.maxEmbeddingDrift,
    },
    {
      metric: 'schema_violations',
      label: 'JSON Schema Violations',
      actual: candidate.schemaViolations,
      threshold: thresholds.maxSchemaViolations,
      operator: '<=',
      unit: '',
      passed: candidate.schemaViolations <= thresholds.maxSchemaViolations,
    },
    {
      metric: 'p99_improvement_pct',
      label: 'p99 Latency Reduction',
      actual: p99Improvement,
      threshold: thresholds.minP99ImprovementPct,
      operator: '>=',
      unit: '%',
      passed: p99Improvement >= thresholds.minP99ImprovementPct,
    },
    {
      metric: 'tokens_per_watt_gain_pct',
      label: 'Tokens / Watt Gain',
      actual: tpwGain,
      threshold: thresholds.minTokensPerWattGainPct,
      operator: '>=',
      unit: '%',
      passed: tpwGain >= thresholds.minTokensPerWattGainPct,
    },
  ];

  const allPassed = checks.every((c) => c.passed);
  const failingSkus = shadowRecords
    .filter((r) => r.candidateModelId === candidate.id && (!r.exactMatch || !r.schemaValid || !r.negationPreserved))
    .slice(0, 8)
    .map((r) => ({
      skuId: r.skuId,
      constraintSlice: r.constraintSlice,
      reason: r.diffSummary.join('; ') || 'Output mismatch against FP16 baseline',
      schemaValid: r.schemaValid,
      negationPreserved: r.negationPreserved,
      klDivergence: r.klDivergence,
    }));

  const evalId = `eval-${crypto.randomUUID().slice(0, 8)}`;
  return {
    id: evalId,
    candidateModelId: candidate.id,
    candidateName: candidate.name,
    verdict: allPassed ? 'PASS' : 'BLOCKED',
    rollbackTriggered: !allPassed,
    checks,
    failingSkus,
    artifactUri: `artifacts/gate/${candidate.id}-${evalId}.json`,
    evaluatedAt: new Date().toISOString(),
  };
}

function loadState(): QuantGateState {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STATE_FILE)) {
    const initial = createInitialState();
    fs.writeFileSync(STATE_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as Record<string, unknown>;
    delete raw.calibration;
    const loaded = raw as unknown as QuantGateState;
    if (Array.isArray(loaded.auditLogs)) {
      loaded.auditLogs = loaded.auditLogs.filter(
        (entry) => (entry as { action?: string }).action !== 'CALIBRATION_BUILT'
      );
    }
    const validHipBackends = new Set(['ONNX_MIGRAPHX', 'SGLANG_HIP', 'VLLM_ROCM', 'LLAMA_CPP_HIP']);
    const validHipProfilers = new Set(['rocprof', 'rocm-smi']);
    const hasLegacyBackend =
      !Array.isArray(loaded.candidates) ||
      loaded.candidates.some(
        (c) => !validHipBackends.has(c.runtimeBackend) || !validHipProfilers.has(c.profilerSource)
      );
    if (hasLegacyBackend) {
      const fresh = createInitialState();
      fs.writeFileSync(STATE_FILE, JSON.stringify(fresh, null, 2), 'utf-8');
      return fresh;
    }
    if (!Array.isArray(loaded.imageInspections)) {
      loaded.imageInspections = [];
    }
    return loaded;
  } catch {
    const initial = createInitialState();
    fs.writeFileSync(STATE_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
}

function saveState(state: QuantGateState): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

function simulateShadowBatch(
  state: QuantGateState,
  candidate: ModelCandidate,
  baseline: ModelCandidate,
  count: number,
  hardNegBias: boolean
): ShadowDiffRecord[] {
  const newRecords: ShadowDiffRecord[] = [];
  const rawPool = hardNegBias
    ? state.skuCorpus.filter((s) => s.isHardNegative)
    : state.skuCorpus;
  const pool = rawPool.length > 0 ? rawPool : state.skuCorpus;
  if (pool.length === 0) return newRecords;
  const riskRate =
    candidate.precisionScheme === 'INT4_GPTQ'
      ? 0.42
      : candidate.precisionScheme === 'INT4_AWQ'
        ? 0.22
        : candidate.precisionScheme === 'INT8_SMOOTHQUANT'
          ? 0.08
          : 0.03;

  for (let i = 0; i < count; i += 1) {
    const sku = pool[Math.floor(Math.random() * pool.length)];
    const controlLat = Number((baseline.p50Ms + (Math.random() * baseline.p95Ms * 0.6)).toFixed(2));
    const treatLat = Number((candidate.p50Ms + (Math.random() * candidate.p95Ms * 0.52)).toFixed(2));
    const ttft = Number((candidate.ttftP50Ms + Math.random() * (candidate.ttftP99Ms - candidate.ttftP50Ms) * 0.7).toFixed(2));
    const qWait = Number((1.2 + Math.random() * candidate.queueWaitP95Ms).toFixed(2));

    const triggersRegression = !candidate.isBaseline && Math.random() < riskRate;
    const treatmentOutput: Record<string, unknown> = { ...sku.expected };
    const diffSummary: string[] = [];
    let schemaValid = true;
    let negationPreserved = true;

    if (triggersRegression) {
      if (sku.constraintSlice === 'negation' || sku.expected.waterproof === false && sku.expected.water_resistant) {
        treatmentOutput.waterproof = true;
        treatmentOutput.negated_constraints = sku.expected.negated_constraints.filter((c) => !c.includes('waterproof'));
        negationPreserved = false;
        diffSummary.push('waterproof: expected=false got=true', 'missing_negation: not waterproof');
      } else if (sku.constraintSlice === 'voltage_limits') {
        treatmentOutput.voltage = '110-240V';
        treatmentOutput.negated_constraints = [];
        negationPreserved = false;
        diffSummary.push(`voltage: expected=${sku.expected.voltage} got=110-240V`);
      } else if (sku.constraintSlice === 'care_instructions' && candidate.precisionScheme === 'INT4_GPTQ') {
        treatmentOutput.care = 'cold_wash';
        schemaValid = false;
        negationPreserved = false;
        diffSummary.push('invalid enum care="cold_wash"', 'missing_negation: hand-wash only');
      } else {
        treatmentOutput.fit = 'true_to_size';
        diffSummary.push(`fit: expected=${sku.expected.fit} got=true_to_size`);
      }
    }

    const kl = Number((candidate.klDivergence * (triggersRegression ? 1.35 : 0.8) + Math.random() * 0.008).toFixed(5));
    const cos = Number((candidate.embeddingDrift * (triggersRegression ? 1.3 : 0.75) + Math.random() * 0.005).toFixed(5));

    newRecords.push({
      id: `sh-${crypto.randomUUID().slice(0, 8)}`,
      requestId: `req-${crypto.randomUUID().slice(0, 6)}`,
      skuId: sku.skuId,
      title: sku.title,
      category: sku.category,
      constraintSlice: sku.constraintSlice,
      isHardNegative: sku.isHardNegative,
      candidateModelId: candidate.id,
      runtimeBackend: candidate.runtimeBackend,
      controlLatencyMs: controlLat,
      treatmentLatencyMs: treatLat,
      treatmentTtftMs: ttft,
      queueWaitMs: qWait,
      klDivergence: kl,
      cosineDrift: cos,
      schemaValid,
      exactMatch: diffSummary.length === 0,
      negationPreserved,
      diffSummary,
      controlOutput: sku.expected as ExtractionJson,
      treatmentOutput,
      recordedAt: new Date().toISOString(),
    });
  }

  return newRecords;
}

async function startServer() {
  const app = express();
  const state = loadState();

  app.post('/api/inspect-image', express.json({ limit: '8mb' }), async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const candidateModelId = typeof body.candidateModelId === 'string' ? body.candidateModelId.trim() : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const rawBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';
    const fileName = sanitizeShortText(body.fileName, 'upload.png', 120).replace(/[/\\]/g, '_');
    const sellerTitle = sanitizeShortText(body.sellerTitle, '', 160);

    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
      res.status(400).json({ error: 'Only PNG, JPEG, and WebP images are supported.' });
      return;
    }

    const stripped = rawBase64.replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '').replace(/\s+/g, '');
    if (!stripped || !/^[A-Za-z0-9+/=]+$/.test(stripped)) {
      res.status(400).json({ error: 'Uploaded image payload is empty or invalid base64.' });
      return;
    }

    const decoded = Buffer.from(stripped, 'base64');
    if (decoded.byteLength === 0 || decoded.byteLength > MAX_IMAGE_BYTES) {
      res.status(400).json({ error: 'Image file must be between 1 byte and 4 MB.' });
      return;
    }
    if (!isMatchingImageSignature(decoded, mimeType)) {
      res.status(400).json({ error: 'Uploaded file contents do not match the declared image format.' });
      return;
    }

    const candidate = state.candidates.find((c) => c.id === candidateModelId);
    const baseline = state.candidates.find((c) => c.isBaseline) ?? state.candidates[0];
    if (!candidate || !baseline) {
      res.status(404).json({ error: 'Selected model candidate not found.' });
      return;
    }

    try {
      const inspection = await inspectProductImage({
        base64Data: decoded.toString('base64'),
        mimeType,
        fileName,
        sellerTitle,
        candidate,
      });

      state.imageInspections = [inspection, ...state.imageInspections].slice(0, 30);

      const diffSummary: string[] = [];
      if (!inspection.schemaValid) {
        diffSummary.push('schema_invalid: missing or malformed slot in model output');
      }
      if (inspection.blockedListing) {
        diffSummary.push(`counterfeit_guard: listing blocked (score ${inspection.authenticityScore}/100)`);
      } else if (inspection.authenticityStatus === 'review') {
        diffSummary.push(`counterfeit_guard: flagged for manual review (score ${inspection.authenticityScore}/100)`);
      }
      if (inspection.riskFlags.length > 0) {
        diffSummary.push(...inspection.riskFlags.slice(0, 3).map((flag) => `risk_flag: ${flag}`));
      }

      const validCareSet = new Set<ExtractionJson['care']>([
        'hand_wash_only',
        'machine_wash_cold',
        'air_dry_only',
        'dry_clean_only',
        'wipe_clean',
      ]);
      const normalizedCare: ExtractionJson['care'] = validCareSet.has(inspection.care as ExtractionJson['care'])
        ? (inspection.care as ExtractionJson['care'])
        : 'wipe_clean';

      const pairedRecord: ShadowDiffRecord = {
        id: `sh-img-${crypto.randomUUID().slice(0, 6)}`,
        requestId: inspection.requestId,
        skuId: `IMG-${inspection.requestId.slice(-4).toUpperCase()}`,
        title: inspection.productName,
        category: inspection.category,
        constraintSlice:
          inspection.negatedConstraints.length > 0
            ? 'negation'
            : inspection.voltage
              ? 'voltage_limits'
              : inspection.fit !== 'not_applicable'
                ? 'sizing_fit'
                : 'materials',
        isHardNegative: inspection.blockedListing || inspection.negatedConstraints.length > 0,
        candidateModelId: candidate.id,
        runtimeBackend: candidate.runtimeBackend,
        controlLatencyMs: baseline.p99Ms,
        treatmentLatencyMs: inspection.latencyMs,
        treatmentTtftMs: Number((inspection.latencyMs * 0.28).toFixed(1)),
        queueWaitMs: Number((1.2 + candidate.queueWaitP95Ms * 0.4).toFixed(1)),
        klDivergence: candidate.klDivergence,
        cosineDrift: candidate.embeddingDrift,
        schemaValid: inspection.schemaValid,
        exactMatch: inspection.schemaValid && !inspection.blockedListing,
        negationPreserved: inspection.schemaValid,
        diffSummary,
        controlOutput: {
          sku_id: `IMG-${inspection.requestId.slice(-4).toUpperCase()}`,
          waterproof: inspection.waterproof,
          water_resistant: inspection.waterResistant,
          fit: inspection.fit,
          care: normalizedCare,
          voltage: inspection.voltage,
          material: inspection.material,
          negated_constraints: inspection.negatedConstraints,
        },
        treatmentOutput: {
          product_name: inspection.productName,
          brand: inspection.brand,
          color: inspection.color,
          style: inspection.style,
          material: inspection.material,
          fit: inspection.fit,
          care: inspection.care,
          auto_tags: inspection.autoTags,
          search_keywords: inspection.searchKeywords,
          authenticity_status: inspection.authenticityStatus,
          authenticity_score: inspection.authenticityScore,
          blocked_listing: inspection.blockedListing,
          risk_flags: inspection.riskFlags,
        },
        recordedAt: inspection.recordedAt,
      };

      state.shadowRecords = [pairedRecord, ...state.shadowRecords].slice(0, 120);
      if (!inspection.schemaValid) {
        candidate.schemaViolations += 1;
      }

      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        candidateModelId: candidate.id,
        action: 'IMAGE_INSPECTED',
        actor: 'image-inspector',
        reason: `Inspected "${inspection.productName}" (${inspection.fileName}) · Brand: ${inspection.brand} · Auth: ${inspection.authenticityStatus} (${inspection.authenticityScore}/100) · ${inspection.latencyMs} ms · Cleaned ${inspection.cleanedPct}% / Dust ${inspection.dustPct}% / Debris ${inspection.debrisPct}%.`,
        createdAt: inspection.recordedAt,
      });
      state.auditLogs = state.auditLogs.slice(0, 120);

      saveState(state);
      res.json({ inspection, state });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Image inspection request failed.';
      const status = /GEMINI_API_KEY/i.test(message)
        ? 503
        : /429|quota|rate/i.test(message)
          ? 429
          : /403|permission|unauthorized|invalid.*key/i.test(message)
            ? 502
            : 500;
      const safeError = status === 503
        ? 'Server image inspection key is not configured.'
        : status === 429
          ? 'Inspection rate limit reached. Please wait a moment and try again.'
          : status === 502
            ? 'Upstream vision model rejected the request. Check server model credentials.'
            : message.slice(0, 220);
      res.status(status).json({ error: safeError });
    }
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'quantgate-observability-api' });
  });

  app.get('/api/gate/metrics', (req, res) => {
    const candidateId = String(req.query.candidate_id ?? 'fp8-migraphx');
    const rawMode = String(req.query.mode ?? 'live');
    const validModes: TelemetryMode[] = [
      'live',
      'mock_healthy',
      'mock_degraded',
      'mock_blocked',
      'mock_stale',
    ];
    const mode: TelemetryMode = validModes.includes(rawMode as TelemetryMode)
      ? (rawMode as TelemetryMode)
      : 'live';

    const baseline = state.candidates.find((c) => c.isBaseline) ?? state.candidates[0];
    const candidate =
      state.candidates.find((c) => c.id === candidateId) ?? state.candidates[1] ?? baseline;

    if (mode !== 'live') {
      res.json(
        buildMockSnapshot(mode, candidate.id, candidate.name, candidate.runtimeBackend)
      );
      return;
    }

    const matchingRecords = state.shadowRecords.filter(
      (r) => r.candidateModelId === candidate.id
    );
    const matchingInspections = state.imageInspections.filter(
      (i) => i.candidateModelId === candidate.id
    );
    const invalidInspections = matchingInspections.filter((i) => !i.schemaValid).length;
    const totalSamples = Math.max(
      1200 + matchingRecords.length * 14 + matchingInspections.length,
      matchingRecords.length + matchingInspections.length
    );
    const errorTimeouts = candidate.schemaViolations + invalidInspections + (candidate.status === 'blocked' ? 9 : 0);
    const vramSavedPct = Number(
      (((baseline.vramGb - candidate.vramGb) / Math.max(baseline.vramGb, 0.01)) * 100).toFixed(1)
    );
    const throughputGainPct = Number(
      (((candidate.tokensPerWatt - baseline.tokensPerWatt) / Math.max(baseline.tokensPerWatt, 0.01)) * 100).toFixed(1)
    );
    const negationPassPct = Number((candidate.sliceAccuracy.negation * 100).toFixed(1));
    const sizingPassPct = Number((candidate.sliceAccuracy.sizing_fit * 100).toFixed(1));
    const schemaValidPct = Number(
      Math.max(
        0,
        100 -
          ((candidate.schemaViolations + invalidInspections) /
            Math.max(100, matchingRecords.length * 10 + matchingInspections.length * 10)) *
            100
      ).toFixed(1)
    );
    const accuracyPct = Number(
      ((negationPassPct + sizingPassPct + schemaValidPct) / 3).toFixed(1)
    );

    const pulseMs = Date.now();
    const jitter = Number((((Math.sin(pulseMs / 2100) + 1) / 2 - 0.5) * 1.4).toFixed(1));
    const failingRequests: FailingRequestItem[] = matchingRecords
      .filter((r) => {
        const isImageReq = r.requestId.startsWith('img-');
        if (isImageReq) {
          return !r.schemaValid || !r.exactMatch || !r.negationPreserved;
        }
        return !r.exactMatch || !r.schemaValid || !r.negationPreserved || r.treatmentLatencyMs > r.controlLatencyMs;
      })
      .slice(0, 12)
      .map((r) => ({
        request_id: r.requestId,
        sku_id: r.skuId,
        title: r.title,
        constraint_slice: r.constraintSlice,
        category: !r.requestId.startsWith('img-') && r.treatmentLatencyMs > r.controlLatencyMs ? 'latency' : 'accuracy',
        reason: r.diffSummary.join('; ') || 'Shadow latency exceeded control baseline',
        control_latency_ms: r.controlLatencyMs,
        shadow_latency_ms: r.treatmentLatencyMs,
        schema_valid: r.schemaValid,
        negation_preserved: r.negationPreserved,
        control_output: r.controlOutput as unknown as Record<string, unknown>,
        treatment_output: r.treatmentOutput,
      }));

    const snapshot: GateMetricsSnapshot = {
      candidate_id: candidate.id,
      candidate_name: candidate.name,
      runtime_backend: candidate.runtimeBackend,
      mode: 'live',
      control_p99_ms: Number(baseline.p99Ms.toFixed(1)),
      shadow_p99_ms: Number(Math.max(1, candidate.p99Ms + jitter).toFixed(1)),
      accuracy_pct: accuracyPct,
      negation_pass_pct: negationPassPct,
      sizing_pass_pct: sizingPassPct,
      schema_valid_pct: schemaValidPct,
      vram_saved_pct: vramSavedPct,
      throughput_gain_pct: throughputGainPct,
      sample_count: totalSamples,
      error_timeout_count: errorTimeouts,
      active_shadow_pct: Number((candidate.mirrorFraction * 100).toFixed(0)),
      updated_at: new Date(pulseMs).toISOString(),
      failing_requests: failingRequests,
    };
    res.json(snapshot);
  });

  app.get('/api/state', (_req, res) => {
    res.json(state);
  });

  app.put('/api/mirror', (req, res) => {
    const { candidateModelId, mirrorFraction } = req.body ?? {};
    const candidate = state.candidates.find((c) => c.id === candidateModelId);
    if (!candidate) {
      res.status(404).json({ error: 'Candidate model not found' });
      return;
    }
    if (candidate.isBaseline) {
      res.status(400).json({ error: 'Cannot change shadow mirror fraction for the baseline model' });
      return;
    }
    const parsed = Number(mirrorFraction);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 0.5) {
      res.status(400).json({ error: 'mirrorFraction must be between 0 and 0.5 (50% cap)' });
      return;
    }
    candidate.mirrorFraction = Number(parsed.toFixed(2));
    state.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      candidateModelId: candidate.id,
      action: 'MIRROR_UPDATED',
      actor: 'console-operator',
      reason: `Updated async shadow mirror rate to ${(candidate.mirrorFraction * 100).toFixed(0)}%.`,
      previousStatus: candidate.status,
      newStatus: candidate.status,
      createdAt: new Date().toISOString(),
    });
    saveState(state);
    res.json({ candidate, auditLog: state.auditLogs[0] });
  });

  app.post('/api/shadow/replay', (req, res) => {
    const { candidateModelId, count = 6, hardNegativeOnly = true } = req.body ?? {};
    const candidate = state.candidates.find((c) => c.id === candidateModelId);
    const baseline = state.candidates.find((c) => c.isBaseline);
    if (!candidate || !baseline) {
      res.status(404).json({ error: 'Candidate or baseline model not found' });
      return;
    }
    const rawCount = Number(count);
    const safeCount = Math.min(Math.max(Number.isFinite(rawCount) ? Math.floor(rawCount) : 6, 1), 25);
    const batch = simulateShadowBatch(state, candidate, baseline, safeCount, Boolean(hardNegativeOnly));
    state.shadowRecords = [...batch, ...state.shadowRecords].slice(0, 120);

    const failures = batch.filter((b) => !b.exactMatch).length;
    const schemaErrors = batch.filter((b) => !b.schemaValid).length;
    if (schemaErrors > 0) {
      candidate.schemaViolations += schemaErrors;
    }
    state.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      candidateModelId: candidate.id,
      action: 'SHADOW_REPLAY',
      actor: 'console-operator',
      reason: `Replayed ${safeCount} shadow requests (${hardNegativeOnly ? 'hard-negative weighted' : 'mixed corpus'}): ${failures} output diff(s), ${schemaErrors} schema error(s).`,
      createdAt: new Date().toISOString(),
    });
    saveState(state);
    res.json({ added: batch, state });
  });

  app.put('/api/thresholds', (req, res) => {
    const incoming = req.body ?? {};
    const safeNum = (val: unknown, fallback: number): number => {
      const n = Number(val);
      return Number.isFinite(n) ? n : fallback;
    };
    const next: GateThresholds = {
      minNegationF1: Math.min(1, Math.max(0, safeNum(incoming.minNegationF1, state.thresholds.minNegationF1))),
      minOverallSlotF1: Math.min(1, Math.max(0, safeNum(incoming.minOverallSlotF1, state.thresholds.minOverallSlotF1))),
      maxKlDivergence: Math.max(0.001, safeNum(incoming.maxKlDivergence, state.thresholds.maxKlDivergence)),
      maxEmbeddingDrift: Math.max(0.001, safeNum(incoming.maxEmbeddingDrift, state.thresholds.maxEmbeddingDrift)),
      maxSchemaViolations: Math.max(0, Math.floor(safeNum(incoming.maxSchemaViolations, state.thresholds.maxSchemaViolations))),
      minP99ImprovementPct: safeNum(incoming.minP99ImprovementPct, state.thresholds.minP99ImprovementPct),
      minTokensPerWattGainPct: safeNum(incoming.minTokensPerWattGainPct, state.thresholds.minTokensPerWattGainPct),
    };
    state.thresholds = next;
    state.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      candidateModelId: 'fp16-base',
      action: 'THRESHOLDS_UPDATED',
      actor: 'console-operator',
      reason: `Updated gate policy: Negation F1 >= ${next.minNegationF1.toFixed(3)}, KL <= ${next.maxKlDivergence.toFixed(3)}, Schema <= ${next.maxSchemaViolations}.`,
      createdAt: new Date().toISOString(),
    });
    saveState(state);
    res.json({ thresholds: state.thresholds, state });
  });

  app.post('/api/gate/evaluate', (req, res) => {
    const { candidateModelId } = req.body ?? {};
    const candidate = state.candidates.find((c) => c.id === candidateModelId);
    const baseline = state.candidates.find((c) => c.isBaseline);
    if (!candidate || !baseline) {
      res.status(404).json({ error: 'Candidate or baseline model not found' });
      return;
    }

    const evaluation = buildGateEvaluation(candidate, baseline, state.thresholds, state.shadowRecords);
    state.evaluations.unshift(evaluation);
    state.evaluations = state.evaluations.slice(0, 30);

    const prevStatus = candidate.status;
    if (evaluation.verdict === 'BLOCKED' && !candidate.isBaseline) {
      candidate.status = 'blocked';
      candidate.trafficPct = 0;
      candidate.mirrorFraction = 0;
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        candidateModelId: candidate.id,
        action: 'BLOCKED',
        actor: 'ci-gate-runner',
        reason: `Release gate BLOCKED ${candidate.name} (${evaluation.checks.filter((c) => !c.passed).map((c) => c.label).join(', ')}). Automatic rollback executed.`,
        previousStatus: prevStatus,
        newStatus: 'blocked',
        createdAt: new Date().toISOString(),
      });
    } else if (evaluation.verdict === 'PASS' && !candidate.isBaseline) {
      if (candidate.status === 'blocked') {
        candidate.status = 'staging';
      }
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        candidateModelId: candidate.id,
        action: 'EVALUATED',
        actor: 'ci-gate-runner',
        reason: `Release gate PASSED ${candidate.name} across all 7 checks.`,
        previousStatus: prevStatus,
        newStatus: candidate.status,
        createdAt: new Date().toISOString(),
      });
    }

    saveState(state);
    res.json({ evaluation, state });
  });

  app.post('/api/candidates/:id/promote', (req, res) => {
    const candidate = state.candidates.find((c) => c.id === req.params.id);
    const baseline = state.candidates.find((c) => c.isBaseline);
    if (!candidate || !baseline) {
      res.status(404).json({ error: 'Candidate not found' });
      return;
    }
    if (candidate.isBaseline) {
      res.status(400).json({ error: 'Baseline model is already the active control reference' });
      return;
    }
    const evaluation = buildGateEvaluation(candidate, baseline, state.thresholds, state.shadowRecords);
    state.evaluations.unshift(evaluation);
    state.evaluations = state.evaluations.slice(0, 30);
    if (evaluation.verdict === 'BLOCKED') {
      saveState(state);
      res.status(409).json({
        error: 'Promotion blocked by release gate policy thresholds.',
        evaluation,
      });
      return;
    }
    const prev = candidate.status;
    for (const c of state.candidates) {
      if (c.isBaseline) {
        c.trafficPct = 0;
      } else if (c.status === 'promoted') {
        c.status = 'staging';
        c.trafficPct = 10;
      }
    }
    candidate.status = 'promoted';
    candidate.trafficPct = 100;
    state.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      candidateModelId: candidate.id,
      action: 'PROMOTED',
      actor: 'release-engineer',
      reason: `Promoted ${candidate.name} after passing all 7 release gate checks.`,
      previousStatus: prev,
      newStatus: 'promoted',
      createdAt: new Date().toISOString(),
    });
    saveState(state);
    res.json({ candidate, evaluation, state });
  });

  app.post('/api/candidates/:id/rollback', (req, res) => {
    const candidate = state.candidates.find((c) => c.id === req.params.id);
    if (!candidate || candidate.isBaseline) {
      res.status(400).json({ error: 'Cannot roll back baseline model' });
      return;
    }
    const prev = candidate.status;
    candidate.status = 'rolled_back';
    candidate.trafficPct = 0;
    candidate.mirrorFraction = 0;
    const baseline = state.candidates.find((c) => c.isBaseline);
    if (baseline && !state.candidates.some((c) => !c.isBaseline && c.status === 'promoted')) {
      baseline.trafficPct = 100;
    }
    state.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      candidateModelId: candidate.id,
      action: 'ROLLED_BACK',
      actor: 'release-engineer',
      reason: `Manual rollback executed for ${candidate.name}; production traffic returned to FP16 baseline.`,
      previousStatus: prev,
      newStatus: 'rolled_back',
      createdAt: new Date().toISOString(),
    });
    saveState(state);
    res.json({ candidate, state });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`QuantGate server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start QuantGate server:', err);
  process.exit(1);
});
