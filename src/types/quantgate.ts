export type PrecisionScheme =
  | 'FP16'
  | 'BF16'
  | 'FP8_E4M3'
  | 'INT8_SMOOTHQUANT'
  | 'INT4_AWQ'
  | 'INT4_GPTQ';

export type RuntimeBackend =
  | 'ONNX_MIGRAPHX'
  | 'SGLANG_HIP'
  | 'VLLM_ROCM'
  | 'LLAMA_CPP_HIP';

export type CandidateStatus =
  | 'baseline'
  | 'staging'
  | 'promoted'
  | 'blocked'
  | 'rolled_back';

export type ConstraintSlice =
  | 'negation'
  | 'sizing_fit'
  | 'care_instructions'
  | 'waterproofing'
  | 'voltage_limits'
  | 'materials';

export interface ExtractionJson {
  sku_id: string;
  waterproof: boolean;
  water_resistant: boolean;
  fit: 'runs_small' | 'true_to_size' | 'runs_large' | 'not_applicable';
  care:
    | 'hand_wash_only'
    | 'machine_wash_cold'
    | 'air_dry_only'
    | 'dry_clean_only'
    | 'wipe_clean';
  voltage: string | null;
  material: string;
  negated_constraints: string[];
}

export interface ModelCandidate {
  id: string;
  name: string;
  family: string;
  precisionScheme: PrecisionScheme;
  runtimeBackend: RuntimeBackend;
  hardwareTarget: string;
  checkpointUri: string;
  vramGb: number;
  bandwidthGbS: number;
  tokensPerWatt: number;
  avgPowerWatts: number;
  smOccupancyPct: number;
  isBaseline: boolean;
  status: CandidateStatus;
  trafficPct: number;
  mirrorFraction: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  ttftP50Ms: number;
  ttftP99Ms: number;
  queueWaitP95Ms: number;
  klDivergence: number;
  embeddingDrift: number;
  schemaViolations: number;
  negationF1: number;
  overallSlotF1: number;
  profilerSource: 'rocprof' | 'rocm-smi';
  latencyBins: number[];
  sliceAccuracy: Record<ConstraintSlice, number>;
}

export interface SkuSample {
  skuId: string;
  category: string;
  title: string;
  description: string;
  constraintSlice: ConstraintSlice;
  isHardNegative: boolean;
  expected: ExtractionJson;
}

export interface ShadowDiffRecord {
  id: string;
  requestId: string;
  skuId: string;
  title: string;
  category: string;
  constraintSlice: ConstraintSlice;
  isHardNegative: boolean;
  candidateModelId: string;
  runtimeBackend: RuntimeBackend;
  controlLatencyMs: number;
  treatmentLatencyMs: number;
  treatmentTtftMs: number;
  queueWaitMs: number;
  klDivergence: number;
  cosineDrift: number;
  schemaValid: boolean;
  exactMatch: boolean;
  negationPreserved: boolean;
  diffSummary: string[];
  controlOutput: ExtractionJson;
  treatmentOutput: Record<string, unknown>;
  recordedAt: string;
}

export interface GateThresholds {
  minNegationF1: number;
  minOverallSlotF1: number;
  maxKlDivergence: number;
  maxEmbeddingDrift: number;
  maxSchemaViolations: number;
  minP99ImprovementPct: number;
  minTokensPerWattGainPct: number;
}

export interface GateCheckResult {
  metric: string;
  label: string;
  actual: number;
  threshold: number;
  operator: '>=' | '<=';
  unit: string;
  passed: boolean;
}

export interface GateEvaluation {
  id: string;
  candidateModelId: string;
  candidateName: string;
  verdict: 'PASS' | 'BLOCKED';
  rollbackTriggered: boolean;
  checks: GateCheckResult[];
  failingSkus: Array<{
    skuId: string;
    constraintSlice: ConstraintSlice;
    reason: string;
    schemaValid: boolean;
    negationPreserved: boolean;
    klDivergence: number;
  }>;
  artifactUri: string;
  evaluatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  candidateModelId: string;
  action:
    | 'PROMOTED'
    | 'BLOCKED'
    | 'ROLLED_BACK'
    | 'MIRROR_UPDATED'
    | 'THRESHOLDS_UPDATED'
    | 'SHADOW_REPLAY'
    | 'EVALUATED'
    | 'IMAGE_INSPECTED';
  actor: string;
  reason: string;
  previousStatus?: string;
  newStatus?: string;
  createdAt: string;
}

export interface ImageInspectionRecord {
  id: string;
  requestId: string;
  candidateModelId: string;
  candidateName: string;
  runtimeBackend: RuntimeBackend;
  sellerTitle: string;
  fileName: string;
  mimeType: string;
  productName: string;
  brand: string;
  category: string;
  color: string;
  style: string;
  material: string;
  fit: 'runs_small' | 'true_to_size' | 'runs_large' | 'not_applicable';
  autoTags: string[];
  searchKeywords: string[];
  waterproof: boolean;
  waterResistant: boolean;
  care: string;
  voltage: string | null;
  negatedConstraints: string[];
  authenticityStatus: 'verified' | 'review' | 'blocked_counterfeit';
  authenticityScore: number;
  blockedListing: boolean;
  riskFlags: string[];
  inspectionSummary: string;
  latencyMs: number;
  estimatedCostPer10kUsd: number;
  cleanedPct: number;
  dustPct: number;
  debrisPct: number;
  schemaValid: boolean;
  recordedAt: string;
}

export interface QuantGateState {
  candidates: ModelCandidate[];
  skuCorpus: SkuSample[];
  shadowRecords: ShadowDiffRecord[];
  thresholds: GateThresholds;
  evaluations: GateEvaluation[];
  auditLogs: AuditLogEntry[];
  imageInspections: ImageInspectionRecord[];
  latencyBinLabels: string[];
}
