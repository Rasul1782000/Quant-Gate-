import { useId, useState } from 'react';
import type { ImageInspectionRecord, ModelCandidate } from '../types/quantgate';

export type DropMetricMode = 'cleanliness' | 'vram' | 'speed' | 'efficiency';

interface ModelWaterDropProps {
  candidates: ModelCandidate[];
  baseline: ModelCandidate;
  selectedCandidateId: string;
  imageInspections?: ImageInspectionRecord[];
  onSelectCandidate: (id: string) => void;
}

const MODE_LABELS: Record<DropMetricMode, { label: string; description: string }> = {
  cleanliness: {
    label: 'Quality Drops',
    description: 'Full teal/green drop = optimized. Mini drops show Cleaned, Dust, and Debris.',
  },
  vram: {
    label: 'VRAM Storage',
    description: 'GPU memory footprint vs FP16 baseline (less liquid = smaller model).',
  },
  speed: {
    label: 'p99 Speedup',
    description: 'Tail latency savings compared to FP16 control baseline.',
  },
  efficiency: {
    label: 'Tok / Watt',
    description: 'Energy efficiency relative to the top quantized runtime.',
  },
};

const DROP_PATH =
  'M 60 12 C 60 12 104 64 104 98 C 104 126.7 84.3 148 60 148 C 35.7 148 16 126.7 16 98 C 16 64 60 12 60 12 Z';

interface CleanlinessSplit {
  cleanedPct: number;
  dustPct: number;
  debrisPct: number;
  fromLivePhoto: boolean;
}

function deriveCleanliness(
  candidate: ModelCandidate,
  latestInspection?: ImageInspectionRecord
): CleanlinessSplit {
  if (latestInspection) {
    return {
      cleanedPct: latestInspection.cleanedPct,
      dustPct: latestInspection.dustPct,
      debrisPct: latestInspection.debrisPct,
      fromLivePhoto: true,
    };
  }
  const debrisPct = Number(
    Math.min(
      35,
      Math.max(
        0.5,
        candidate.schemaViolations * 1.4 +
          Math.max(0, (1 - candidate.negationF1) * 42) +
          candidate.klDivergence * 18
      )
    ).toFixed(1)
  );
  const dustPct = Number(
    Math.min(
      30,
      Math.max(0.8, candidate.embeddingDrift * 65 + (1 - candidate.overallSlotF1) * 28)
    ).toFixed(1)
  );
  const cleanedPct = Number(Math.max(0, 100 - debrisPct - dustPct).toFixed(1));
  return { cleanedPct, dustPct, debrisPct, fromLivePhoto: false };
}

function getLiquidPalette(
  fillPct: number,
  mode: DropMetricMode,
  isBlocked: boolean
): { top: string; bottom: string; stroke: string; labelClass: string } {
  if (mode === 'cleanliness') {
    if (fillPct >= 95 && !isBlocked) {
      return { top: '#2DD4BF', bottom: '#059669', stroke: '#14B8A6', labelClass: 'text-teal-300' };
    }
    if (fillPct >= 88 && !isBlocked) {
      return { top: '#FBBF24', bottom: '#D97706', stroke: '#F59E0B', labelClass: 'text-amber-300' };
    }
    return { top: '#FB923C', bottom: '#C2410C', stroke: '#F97316', labelClass: 'text-orange-400' };
  }
  if (isBlocked) {
    return { top: '#FB923C', bottom: '#B91C1C', stroke: '#EA580C', labelClass: 'text-orange-400' };
  }
  if (mode === 'vram') {
    if (fillPct <= 40) {
      return { top: '#2DD4BF', bottom: '#0F766E', stroke: '#14B8A6', labelClass: 'text-teal-300' };
    }
    if (fillPct <= 65) {
      return { top: '#38BDF8', bottom: '#0284C7', stroke: '#0EA5E9', labelClass: 'text-sky-300' };
    }
    return { top: '#94A3B8', bottom: '#475569', stroke: '#64748B', labelClass: 'text-slate-300' };
  }
  if (fillPct >= 65) {
    return { top: '#FB923C', bottom: '#14B8A6', stroke: '#2DD4BF', labelClass: 'text-teal-300' };
  }
  return { top: '#FBBF24', bottom: '#EA580C', stroke: '#F97316', labelClass: 'text-amber-300' };
}

function computeMetric(
  candidate: ModelCandidate,
  baseline: ModelCandidate,
  maxTpw: number,
  mode: DropMetricMode,
  cleanliness: CleanlinessSplit
): { fillPct: number; primary: string; secondary: string } {
  if (mode === 'cleanliness') {
    return {
      fillPct: Math.min(100, Math.max(6, cleanliness.cleanedPct)),
      primary: `${cleanliness.cleanedPct.toFixed(0)}%`,
      secondary: cleanliness.fromLivePhoto ? 'Live photo' : 'Baseline',
    };
  }
  if (mode === 'vram') {
    const pct = (candidate.vramGb / Math.max(baseline.vramGb, 0.01)) * 100;
    return {
      fillPct: Math.min(100, Math.max(10, pct)),
      primary: `${candidate.vramGb.toFixed(1)}G`,
      secondary: candidate.isBaseline ? 'FP16 ref' : `-${(100 - pct).toFixed(0)}% mem`,
    };
  }
  if (mode === 'speed') {
    const speedupPct = Math.max(
      0,
      ((baseline.p99Ms - candidate.p99Ms) / Math.max(baseline.p99Ms, 0.01)) * 100
    );
    const fill = candidate.isBaseline ? 20 : Math.min(100, Math.max(12, (speedupPct / 60) * 100));
    return {
      fillPct: fill,
      primary: candidate.isBaseline ? `${candidate.p99Ms.toFixed(0)}` : `-${speedupPct.toFixed(0)}%`,
      secondary: `${candidate.p99Ms.toFixed(1)} ms`,
    };
  }
  const pct = (candidate.tokensPerWatt / Math.max(maxTpw, 0.01)) * 100;
  return {
    fillPct: Math.min(100, Math.max(12, pct)),
    primary: `${candidate.tokensPerWatt.toFixed(1)}`,
    secondary: `${candidate.avgPowerWatts} W`,
  };
}

function shortModelName(c: ModelCandidate): string {
  return c.precisionScheme
    .replace('INT8_SMOOTHQUANT', 'INT8 SQ')
    .replace('FP8_E4M3', 'FP8 E4M3')
    .replace('INT4_AWQ', 'INT4 AWQ')
    .replace('INT4_GPTQ', 'INT4 GPTQ');
}

function MiniDrop({
  id,
  label,
  pct,
  topColor,
  bottomColor,
  textClass,
  scaleMax = 100,
  sediment = false,
}: {
  id: string;
  label: string;
  pct: number;
  topColor: string;
  bottomColor: string;
  textClass: string;
  scaleMax?: number;
  sediment?: boolean;
}) {
  const normalized = Math.min(100, Math.max(pct > 0 ? 14 : 0, (pct / scaleMax) * 100));
  const waterY = 12 + 136 * (1 - normalized / 100);

  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      <svg viewBox="0 0 120 160" className="w-3.5 h-4 shrink-0 overflow-visible" aria-hidden="true">
        <defs>
          <clipPath id={`mc-${id}`}>
            <path d={DROP_PATH} />
          </clipPath>
          <linearGradient id={`mg-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={topColor} />
            <stop offset="100%" stopColor={bottomColor} />
          </linearGradient>
        </defs>
        <path d={DROP_PATH} fill="#0F172A" stroke="#475569" strokeWidth="6" />
        <g clipPath={`url(#mc-${id})`}>
          <g
            style={{
              transform: `translateY(${waterY}px)`,
              transition: 'transform 500ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            <path d="M -20 4 Q 18 -8 56 4 T 135 4 L 135 160 L -20 160 Z" fill={`url(#mg-${id})`} />
          </g>
          {sediment && pct > 0 && (
            <g fill="#451A03" fillOpacity="0.85">
              <circle cx="44" cy="136" r="7" />
              <circle cx="68" cy="140" r="6" />
            </g>
          )}
        </g>
      </svg>
      <span className="text-slate-400">{label}</span>
      <span className={`font-mono font-semibold tabular-nums ml-auto ${textClass}`}>
        {pct.toFixed(1)}%
      </span>
    </div>
  );
}

export function ModelWaterDrop({
  candidates,
  baseline,
  selectedCandidateId,
  imageInspections = [],
  onSelectCandidate,
}: ModelWaterDropProps) {
  const [mode, setMode] = useState<DropMetricMode>('cleanliness');
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const maxTpw = Math.max(...candidates.map((c) => c.tokensPerWatt), 1);

  return (
    <section
      id="drops"
      className="bg-[#111827] border border-slate-700/80 rounded-xl p-3 scroll-mt-14"
      aria-label="Storage and Model Quality Water Drops"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="text-[13px] font-semibold text-slate-100">
            Storage &amp; Quality Water Drops
          </h3>
          <span className="text-[10.5px] text-slate-400">{MODE_LABELS[mode].description}</span>
        </div>

        <div className="flex flex-wrap items-center gap-0.5 p-0.5 rounded-md bg-slate-800/90 border border-slate-700">
          {(Object.keys(MODE_LABELS) as DropMetricMode[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                mode === key
                  ? 'bg-gradient-to-r from-orange-500 to-teal-500 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {MODE_LABELS[key].label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {candidates.map((candidate) => {
          const latestPhoto = imageInspections.find(
            (item) => item.candidateModelId === candidate.id
          );
          const cleanliness = deriveCleanliness(candidate, latestPhoto);
          const { fillPct, primary, secondary } = computeMetric(
            candidate,
            baseline,
            maxTpw,
            mode,
            cleanliness
          );
          const palette = getLiquidPalette(fillPct, mode, candidate.status === 'blocked');
          const isSelected = candidate.id === selectedCandidateId;
          const clipId = `drop-clip-${instanceId}-${candidate.id}`;
          const gradId = `drop-grad-${instanceId}-${candidate.id}`;
          const waterY = 12 + 136 * (1 - fillPct / 100);
          const sedimentCount = Math.min(5, Math.round(cleanliness.debrisPct / 3));

          return (
            <button
              key={candidate.id}
              type="button"
              onClick={() => onSelectCandidate(candidate.id)}
              className={`rounded-lg border p-2.5 flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-400 ${
                isSelected
                  ? 'border-teal-400/80 bg-slate-800/90'
                  : 'border-slate-700/75 bg-[#0F172A]/75 hover:border-orange-400/55 hover:bg-slate-800/60'
              }`}
            >
              {/* Main compact water drop */}
              <div className="w-[50px] shrink-0">
                <svg
                  viewBox="0 0 120 160"
                  className="w-full h-auto overflow-visible"
                  role="img"
                  aria-label={`${candidate.name} ${primary}`}
                >
                  <defs>
                    <clipPath id={clipId}>
                      <path d={DROP_PATH} />
                    </clipPath>
                    <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={palette.top} stopOpacity="0.95" />
                      <stop offset="100%" stopColor={palette.bottom} stopOpacity="1" />
                    </linearGradient>
                  </defs>
                  <path
                    d={DROP_PATH}
                    fill="#0B1120"
                    stroke={isSelected ? '#2DD4BF' : '#334155'}
                    strokeWidth={3.5}
                  />
                  <g clipPath={`url(#${clipId})`}>
                    <g
                      style={{
                        transform: `translateY(${waterY}px)`,
                        transition: 'transform 520ms cubic-bezier(0.16, 1, 0.3, 1)',
                      }}
                    >
                      <path
                        d="M -20 4 Q 15 -6 45 4 T 115 4 T 160 4 L 160 160 L -20 160 Z"
                        fill={`url(#${gradId})`}
                      />
                    </g>
                    {mode === 'cleanliness' && cleanliness.debrisPct > 0.8 && (
                      <g fill="#451A03" fillOpacity="0.72">
                        {Array.from({ length: sedimentCount }, (_, idx) => (
                          <circle
                            key={idx}
                            cx={36 + ((idx * 15) % 48)}
                            cy={132 + ((idx * 5) % 10)}
                            r={3.5}
                          />
                        ))}
                      </g>
                    )}
                  </g>
                  <path
                    d={DROP_PATH}
                    fill="none"
                    stroke={palette.stroke}
                    strokeOpacity="0.6"
                    strokeWidth={2}
                  />
                  <text
                    x="60"
                    y="108"
                    textAnchor="middle"
                    className="font-mono text-[22px] font-bold fill-white tabular-nums"
                    style={{ textShadow: '0 1px 3px rgba(15,23,42,0.75)' }}
                  >
                    {primary}
                  </text>
                </svg>
              </div>

              {/* Right side: title + 3 compact mini drops */}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-baseline justify-between gap-1">
                  <span className="text-[11.5px] font-semibold text-slate-100 truncate">
                    {shortModelName(candidate)}
                  </span>
                  <span className={`text-[9.5px] font-mono uppercase shrink-0 ${palette.labelClass}`}>
                    {mode === 'cleanliness' && cleanliness.cleanedPct >= 95 && candidate.status !== 'blocked'
                      ? 'Opt'
                      : candidate.status === 'blocked'
                        ? 'Blk'
                        : secondary}
                  </span>
                </div>
                <div className="space-y-0.5 pt-0.5 border-t border-slate-800">
                  <MiniDrop
                    id={`${instanceId}-${candidate.id}-c`}
                    label="Clean"
                    pct={cleanliness.cleanedPct}
                    topColor="#2DD4BF"
                    bottomColor="#059669"
                    textClass="text-teal-300"
                    scaleMax={100}
                  />
                  <MiniDrop
                    id={`${instanceId}-${candidate.id}-d`}
                    label="Dust"
                    pct={cleanliness.dustPct}
                    topColor="#FCD34D"
                    bottomColor="#D97706"
                    textClass="text-amber-300"
                    scaleMax={25}
                  />
                  <MiniDrop
                    id={`${instanceId}-${candidate.id}-b`}
                    label="Debris"
                    pct={cleanliness.debrisPct}
                    topColor="#FB923C"
                    bottomColor="#9A3412"
                    textClass="text-orange-400"
                    scaleMax={25}
                    sediment
                  />
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
