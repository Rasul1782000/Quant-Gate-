import { useState } from 'react';

type ScenarioId = 'healthy_pass' | 'negation_block' | 'slow_kernel_hold';

interface ComparatorMetric {
  id: string;
  name: string;
  baselineLabel: string;
  candidateValue: number;
  thresholdValue: number;
  amberCutoff?: number;
  /** Lower is better (e.g. latency ratio) vs higher is better (e.g. pass %, VRAM saved %) */
  direction: 'lower_better' | 'higher_better';
  displayValue: string;
  displayThreshold: string;
  normalizedCandidatePct: number;
  normalizedThresholdPct: number;
  normalizedBaselinePct: number;
}

const SCENARIO_PRESETS: Record<
  ScenarioId,
  {
    label: string;
    verdict: 'PASS' | 'HOLD' | 'BLOCK';
    summary: string;
    values: {
      latencyRatio: number;
      negationPass: number;
      schemaValid: number;
      vramSaved: number;
    };
  }
> = {
  healthy_pass: {
    label: 'Healthy Pass',
    verdict: 'PASS',
    summary: 'Quantized candidate beats latency cutoff (0.58×) and saves 54% VRAM with valid JSON schema.',
    values: {
      latencyRatio: 0.58,
      negationPass: 96.2,
      schemaValid: 100.0,
      vramSaved: 54.0,
    },
  },
  negation_block: {
    label: 'Negation Regression Block',
    verdict: 'BLOCK',
    summary: 'INT4 dropped "not waterproof" cues (91.4% < 98.0% gate) and broke schema validity on boundary SKUs.',
    values: {
      latencyRatio: 0.52,
      negationPass: 91.4,
      schemaValid: 96.8,
      vramSaved: 62.5,
    },
  },
  slow_kernel_hold: {
    label: 'Slow Kernel Hold',
    verdict: 'HOLD',
    summary: 'Accuracy is intact, but dequantization overhead pushes p99 ratio into the amber hold band (0.94×).',
    values: {
      latencyRatio: 0.94,
      negationPass: 98.6,
      schemaValid: 100.0,
      vramSaved: 26.0,
    },
  },
};

function evaluateMetricStatus(m: ComparatorMetric): 'pass' | 'amber' | 'block' {
  if (m.direction === 'lower_better') {
    if (m.candidateValue <= m.thresholdValue) return 'pass';
    if (m.amberCutoff !== undefined && m.candidateValue <= m.amberCutoff) return 'amber';
    return 'block';
  }
  if (m.candidateValue >= m.thresholdValue) return 'pass';
  if (m.candidateValue >= m.thresholdValue - 3) return 'amber';
  return 'block';
}

export function GateComparatorChart() {
  const [scenario, setScenario] = useState<ScenarioId>('healthy_pass');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const preset = SCENARIO_PRESETS[scenario];
  const metrics: ComparatorMetric[] = [
    {
      id: 'latency_ratio',
      name: 'Latency Ratio',
      baselineLabel: 'FP16 1.00×',
      candidateValue: preset.values.latencyRatio,
      thresholdValue: 0.85,
      amberCutoff: 1.0,
      direction: 'lower_better',
      displayValue: `${preset.values.latencyRatio.toFixed(2)}×`,
      displayThreshold: '≤ 0.85×',
      normalizedCandidatePct: Math.min(100, (preset.values.latencyRatio / 1.25) * 100),
      normalizedThresholdPct: (0.85 / 1.25) * 100,
      normalizedBaselinePct: (1.0 / 1.25) * 100,
    },
    {
      id: 'negation_pass',
      name: 'Negation Slice',
      baselineLabel: 'Ref 99.2%',
      candidateValue: preset.values.negationPass,
      thresholdValue: 98.0,
      direction: 'higher_better',
      displayValue: `${preset.values.negationPass.toFixed(1)}%`,
      displayThreshold: '≥ 98.0%',
      normalizedCandidatePct: preset.values.negationPass,
      normalizedThresholdPct: 98.0,
      normalizedBaselinePct: 99.2,
    },
    {
      id: 'schema_valid',
      name: 'Schema Valid',
      baselineLabel: 'Ref 100%',
      candidateValue: preset.values.schemaValid,
      thresholdValue: 100.0,
      direction: 'higher_better',
      displayValue: `${preset.values.schemaValid.toFixed(1)}%`,
      displayThreshold: '100.0%',
      normalizedCandidatePct: preset.values.schemaValid,
      normalizedThresholdPct: 100.0,
      normalizedBaselinePct: 100.0,
    },
    {
      id: 'vram_saved',
      name: 'VRAM Saved',
      baselineLabel: 'FP16 0%',
      candidateValue: preset.values.vramSaved,
      thresholdValue: 30.0,
      direction: 'higher_better',
      displayValue: `${preset.values.vramSaved.toFixed(1)}%`,
      displayThreshold: '≥ 30.0%',
      normalizedCandidatePct: preset.values.vramSaved,
      normalizedThresholdPct: 30.0,
      normalizedBaselinePct: 0.0,
    },
  ];

  const hoveredMetric = metrics.find((m) => m.id === hoveredId) ?? null;

  return (
    <div className="bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-2.5">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-slate-900">
            Gate Threshold Comparator
          </h3>
          <p className="text-[10.5px] text-slate-500 mt-0.5 line-clamp-1">{preset.summary}</p>
        </div>

        <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-100 border border-slate-200">
          {(Object.keys(SCENARIO_PRESETS) as ScenarioId[]).map((key) => {
            const active = scenario === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setScenario(key)}
                className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-gradient-to-r from-orange-500 to-teal-500 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {key === 'healthy_pass' ? 'Pass' : key === 'negation_block' ? 'Block' : 'Hold'}
              </button>
            );
          })}
        </div>
      </div>

      {/* Grouped Bar Comparator */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {metrics.map((m) => {
          const status = evaluateMetricStatus(m);
          const barColor =
            status === 'pass'
              ? 'bg-teal-600'
              : status === 'amber'
                ? 'bg-amber-500'
                : 'bg-orange-600';
          const statusColor =
            status === 'pass'
              ? 'text-teal-700'
              : status === 'amber'
                ? 'text-amber-700'
                : 'text-orange-700';

          return (
            <div
              key={m.id}
              onMouseEnter={() => setHoveredId(m.id)}
              onMouseLeave={() => setHoveredId(null)}
              className={`border rounded-lg p-2 transition-colors cursor-default ${
                hoveredId === m.id ? 'border-teal-400 bg-slate-50/70' : 'border-slate-200 bg-slate-50/40'
              }`}
            >
              <div className="flex items-baseline justify-between gap-1 mb-1">
                <span className="text-[10.5px] font-semibold text-slate-800 truncate">{m.name}</span>
                <span className={`text-[9.5px] font-bold font-mono uppercase ${statusColor}`}>
                  {status === 'pass' ? 'Pass' : status === 'amber' ? 'Hold' : 'Blk'}
                </span>
              </div>

              <div className="relative h-20 flex items-end justify-center gap-2 px-1 border-b border-slate-200">
                <div
                  className="absolute left-0 right-0 border-t border-dashed border-slate-700/80 z-10 pointer-events-none"
                  style={{ bottom: `${m.normalizedThresholdPct}%`, transition: 'bottom 360ms ease' }}
                >
                  <span className="absolute right-0 -top-3.5 bg-white/95 px-0.5 text-[8px] font-mono text-slate-700">
                    {m.displayThreshold}
                  </span>
                </div>

                <div className="flex flex-col items-center w-6 h-full justify-end">
                  <div
                    className="w-full bg-slate-300 rounded-t-[2px]"
                    style={{
                      height: `${Math.max(4, m.normalizedBaselinePct)}%`,
                      transition: 'height 380ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                    title={`${m.name} baseline: ${m.baselineLabel}`}
                  />
                </div>

                <div className="flex flex-col items-center w-6 h-full justify-end">
                  <div
                    className={`w-full rounded-t-[2px] ${barColor}`}
                    style={{
                      height: `${Math.max(6, m.normalizedCandidatePct)}%`,
                      transition: 'height 380ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                    title={`${m.name} candidate: ${m.displayValue}`}
                  />
                </div>
              </div>

              <div className="mt-1.5 flex items-baseline justify-between gap-1 text-[10px] font-mono tabular-nums">
                <span className="text-slate-400 truncate">{m.baselineLabel}</span>
                <span className={`font-semibold ${statusColor}`}>{m.displayValue}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
        <div className="flex items-center gap-4 text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-slate-200 rounded-[2px] inline-block" />
            Baseline ref
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-emerald-600 rounded-[2px] inline-block" />
            Candidate
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-slate-700 inline-block" />
            Gate threshold
          </span>
        </div>

        <div className="font-mono text-[11px] text-slate-700 tabular-nums">
          {hoveredMetric ? (
            <>
              {hoveredMetric.name}: candidate <strong>{hoveredMetric.displayValue}</strong> vs cutoff{' '}
              <strong>{hoveredMetric.displayThreshold}</strong> ({evaluateMetricStatus(hoveredMetric).toUpperCase()})
            </>
          ) : (
            <>
              Scenario verdict:{' '}
              <strong
                className={
                  preset.verdict === 'PASS'
                    ? 'text-emerald-700'
                    : preset.verdict === 'HOLD'
                      ? 'text-amber-700'
                      : 'text-red-700'
                }
              >
                {preset.verdict}
              </strong>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
