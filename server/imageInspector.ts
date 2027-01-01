import { GoogleGenAI } from '@google/genai';
import type { ImageInspectionRecord, ModelCandidate, RuntimeBackend } from '../src/types/quantgate.ts';
import crypto from 'node:crypto';

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

const INSPECTION_SCHEMA = {
  type: 'object',
  properties: {
    product_name: { type: 'string', description: 'Concise identified product name.' },
    brand: { type: 'string', description: 'Detected brand or "Unbranded".' },
    category: { type: 'string', description: 'E-commerce category (e.g., Apparel, Watches, Footwear, Electronics).' },
    color: { type: 'string', description: 'Primary color(s).' },
    style: { type: 'string', description: 'Style or cut (e.g., Pullover Hoodie, Analog Dive Watch, Running Shoe).' },
    material: { type: 'string', description: 'Visible fabric, metal, leather, or enclosure material.' },
    fit: {
      type: 'string',
      enum: ['runs_small', 'true_to_size', 'runs_large', 'not_applicable'],
      description: 'Best fit classification for apparel/footwear, or not_applicable.',
    },
    auto_tags: {
      type: 'array',
      items: { type: 'string' },
      description: 'Structured Key: Value listing tags (e.g. Brand: Nike, Color: Red, Style: Pullover).',
    },
    search_keywords: {
      type: 'array',
      items: { type: 'string' },
      description: 'High-signal shopper search queries that should surface this listing.',
    },
    waterproof: { type: 'boolean', description: 'True only if clearly waterproof/submersible.' },
    water_resistant: { type: 'boolean', description: 'True if splash or water resistant.' },
    care: {
      type: 'string',
      enum: ['hand_wash_only', 'machine_wash_cold', 'air_dry_only', 'dry_clean_only', 'wipe_clean'],
      description: 'Recommended care instruction.',
    },
    voltage: {
      type: ['string', 'null'],
      description: 'Voltage spec if visible/electronic, otherwise null.',
    },
    negated_constraints: {
      type: 'array',
      items: { type: 'string' },
      description: 'Safety or negative cues (e.g., "not waterproof", "verify serial", "do not bleach").',
    },
    authenticity_status: {
      type: 'string',
      enum: ['verified', 'review', 'blocked_counterfeit'],
      description: 'Risk decision: verified if authentic-looking, review if uncertain or logo unclear, blocked_counterfeit if clear counterfeit cues exist.',
    },
    authenticity_score: {
      type: 'integer',
      description: 'Authenticity confidence score from 0 to 100.',
    },
    risk_flags: {
      type: 'array',
      items: { type: 'string' },
      description: 'Any visual anomalies, counterfeit cues, missing labels, or blurry branding.',
    },
    inspection_summary: {
      type: 'string',
      description: 'One-to-two sentence plain-language explanation of what this item is and why it passed, needs review, or was blocked.',
    },
  },
  required: [
    'product_name',
    'brand',
    'category',
    'color',
    'style',
    'material',
    'fit',
    'auto_tags',
    'search_keywords',
    'waterproof',
    'water_resistant',
    'care',
    'voltage',
    'negated_constraints',
    'authenticity_status',
    'authenticity_score',
    'risk_flags',
    'inspection_summary',
  ],
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function asStringArray(val: unknown, limit = 10): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, limit);
}

function estimateCostPer10k(candidate: ModelCandidate): number {
  // Cost scales inversely with tokens/watt efficiency on AMD ROCm/HIP hardware
  const raw = (1.65 * 2.42) / Math.max(candidate.tokensPerWatt, 0.5);
  return Number(raw.toFixed(2));
}

export function computeCleanlinessBreakdown(
  candidate: ModelCandidate,
  authScore: number,
  riskFlagCount: number,
  schemaValid: boolean
): { cleanedPct: number; dustPct: number; debrisPct: number } {
  const modelBaseDebris =
    candidate.schemaViolations * 1.4 +
    Math.max(0, (1 - candidate.negationF1) * 42) +
    candidate.klDivergence * 18;
  const imagePenalty = (schemaValid ? 0 : 8) + riskFlagCount * 1.2 + Math.max(0, (85 - authScore) * 0.08);
  const debrisPct = Number(Math.min(35, Math.max(0.5, modelBaseDebris + imagePenalty * 0.45)).toFixed(1));
  const dustPct = Number(
    Math.min(
      30,
      Math.max(0.8, candidate.embeddingDrift * 65 + Math.max(0, (98 - authScore) * 0.09) + (1 - candidate.overallSlotF1) * 28)
    ).toFixed(1)
  );
  const cleanedPct = Number(Math.max(0, 100 - debrisPct - dustPct).toFixed(1));
  return { cleanedPct, dustPct, debrisPct };
}

export async function inspectProductImage(params: {
  base64Data: string;
  mimeType: string;
  fileName: string;
  sellerTitle: string;
  candidate: ModelCandidate;
}): Promise<ImageInspectionRecord> {
  const ai = getGeminiClient();
  const started = Date.now();
  const cleanTitle = params.sellerTitle.trim() || 'Untitled seller upload';

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are an e-commerce catalog auto-tagging, constraint-extraction, and counterfeit-detection inspection engine. Inspect the uploaded product photo carefully, identify the item, fill missing structured listing tags even if the seller provided only a minimal title, generate useful shopper search keywords, note any safety/negation constraints, and conservatively flag obvious counterfeit cues or unclear branding for review. Never fabricate brand certainty when a logo is obscured or missing. Respond strictly in the requested JSON schema.',
    input: [
      {
        type: 'image',
        mime_type: params.mimeType,
        data: params.base64Data,
      },
      {
        type: 'text',
        text: `Seller title: "${cleanTitle}". File name: "${params.fileName}". Connected ROCm/HIP target model: ${params.candidate.name} (${params.candidate.runtimeBackend}). Inspect this image for: (1) Lazy-seller auto-tagging, (2) Counterfeit/risk screening, (3) Shopper search indexing, and (4) Safety/constraint extraction.`,
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: INSPECTION_SCHEMA,
    },
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const latencyMs = Number(Math.max(1, Date.now() - started).toFixed(1));
  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Model returned an empty inspection response.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('Model returned malformed JSON during image inspection.');
  }

  const validFits = new Set(['runs_small', 'true_to_size', 'runs_large', 'not_applicable']);
  const validCare = new Set([
    'hand_wash_only',
    'machine_wash_cold',
    'air_dry_only',
    'dry_clean_only',
    'wipe_clean',
  ]);
  const validAuth = new Set(['verified', 'review', 'blocked_counterfeit']);

  const fitRaw = String(parsed.fit ?? 'not_applicable');
  const careRaw = String(parsed.care ?? 'wipe_clean');
  const authRaw = String(parsed.authenticity_status ?? 'review');
  const schemaValid =
    typeof parsed.product_name === 'string' &&
    typeof parsed.brand === 'string' &&
    validFits.has(fitRaw) &&
    validCare.has(careRaw) &&
    validAuth.has(authRaw);

  const authStatus = (validAuth.has(authRaw) ? authRaw : 'review') as
    | 'verified'
    | 'review'
    | 'blocked_counterfeit';
  const authScore = clampInt(parsed.authenticity_score, 0, 100, authStatus === 'verified' ? 92 : 64);
  const riskFlags = asStringArray(parsed.risk_flags, 8);
  const { cleanedPct, dustPct, debrisPct } = computeCleanlinessBreakdown(
    params.candidate,
    authScore,
    riskFlags.length,
    schemaValid
  );

  const requestId = `img-${crypto.randomUUID().slice(0, 6)}`;
  return {
    id: `insp-${crypto.randomUUID().slice(0, 8)}`,
    requestId,
    candidateModelId: params.candidate.id,
    candidateName: params.candidate.name,
    runtimeBackend: params.candidate.runtimeBackend as RuntimeBackend,
    sellerTitle: cleanTitle,
    fileName: params.fileName,
    mimeType: params.mimeType,
    productName: String(parsed.product_name || cleanTitle),
    brand: String(parsed.brand || 'Unbranded'),
    category: String(parsed.category || 'General'),
    color: String(parsed.color || 'Unspecified'),
    style: String(parsed.style || 'Standard'),
    material: String(parsed.material || 'Unconfirmed'),
    fit: (validFits.has(fitRaw) ? fitRaw : 'not_applicable') as ImageInspectionRecord['fit'],
    autoTags: asStringArray(parsed.auto_tags, 10),
    searchKeywords: asStringArray(parsed.search_keywords, 10),
    waterproof: Boolean(parsed.waterproof),
    waterResistant: Boolean(parsed.water_resistant),
    care: validCare.has(careRaw) ? careRaw : 'wipe_clean',
    voltage: typeof parsed.voltage === 'string' && parsed.voltage.trim() ? parsed.voltage.trim() : null,
    negatedConstraints: asStringArray(parsed.negated_constraints, 8),
    authenticityStatus: authStatus,
    authenticityScore: authScore,
    blockedListing: authStatus === 'blocked_counterfeit',
    riskFlags,
    inspectionSummary: String(parsed.inspection_summary || 'Inspection completed.'),
    latencyMs,
    estimatedCostPer10kUsd: estimateCostPer10k(params.candidate),
    cleanedPct,
    dustPct,
    debrisPct,
    schemaValid,
    recordedAt: new Date().toISOString(),
  };
}
