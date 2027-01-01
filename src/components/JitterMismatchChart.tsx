import { useState } from 'react';
import type { ModelCandidate } from '../types/quantgate';

interface JitterMismatchChartProps {
  candidate: ModelCandidate;
}

const BASELINE_JITTER_PCT = 2.8;

export function JitterMismatchChart({ candidate }: JitterMismatchChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const baseMismatch = candidate.isBaseline
    ? 1.4
    : Math.max(0.8, Number(((1 - candidate.overallSlotF1) * 100).toFixed(1)));

  const multipliers = [0.75, 0.9, 1.05, 0.88, 1.22, 1.1, 0.96, 1.0];
  const points = multipliers.map((m, idx) => ({
    label: `-${8 - idx}m`,
    rate: Number((baseMismatch * m).toFixed(1)),
  }));

  const maxY = Math.max(BASELINE_JITTER_PCT * 2.1, ...points.map((p) => p.rate)) * 1.15;
  const width = 460;
  const height = 165;
  const padL = 34;
  const padR = 14;
  const padT = 12;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (i: number) => padL + (i / (points.length - 1)) * plotW;
  const toY = (val: number) => padT + (1 - val / maxY) * plotH;
  const jitterY = toY(BASELINE_JITTER_PCT);

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.rate).toFixed(1)}`)
    .join(' ');

  const exceedsJitter = points.some((p) => p.rate > BASELINE_JITTER_PCT);

  return (
    <div className="bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <div>
          <h3 className="text-[13px] font-semibold text-slate-900">
            Noise vs. Regression Drift
          </h3>
          <p className="text-[10.5px] text-slate-500">
            Mismatch % vs FP16 jitter ({BASELINE_JITTER_PCT}%)
          </p>
        </div>
        <span className={`text-[10px] font-semibold whitespace-nowrap ${exceedsJitter ? 'text-orange-700' : 'text-teal-700'}`}>
          {exceedsJitter ? 'Above jitter' : 'Normal noise'}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label="Mismatch percentage over time with dashed FP16 baseline jitter threshold"
      >
        {[0, 0.5, 1].map((step) => {
          const val = maxY * step;
          const y = toY(val);
          return (
            <g key={step}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeWidth={1} />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-400 text-[9px] font-mono tabular-nums">
                {val.toFixed(0)}%
              </text>
            </g>
          );
        })}

        {/* Dashed baseline jitter line */}
        <line
          x1={padL}
          y1={jitterY}
          x2={width - padR}
          y2={jitterY}
          stroke="#475569"
          strokeWidth={1.5}
          strokeDasharray="5 4"
        />
        <text
          x={width - padR}
          y={jitterY - 5}
          textAnchor="end"
          className="fill-slate-600 text-[9px] font-mono"
        >
          FP16 jitter {BASELINE_JITTER_PCT}%
        </text>

        <path
          d={linePath}
          fill="none"
          stroke={exceedsJitter ? '#EA580C' : '#0D9488'}
          strokeWidth={2}
          strokeLinejoin="round"
        />

        {points.map((p, i) => {
          const cx = toX(i);
          const cy = toY(p.rate);
          const above = p.rate > BASELINE_JITTER_PCT;
          return (
            <g
              key={p.label}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <circle cx={cx} cy={cy} r={10} fill="transparent" />
              <circle
                cx={cx}
                cy={cy}
                r={hoverIdx === i ? 5 : 3.5}
                fill={above ? '#EA580C' : '#0D9488'}
                stroke="#FFFFFF"
                strokeWidth={1.5}
              />
              <text
                x={cx}
                y={height - 10}
                textAnchor="middle"
                className="fill-slate-500 text-[9px] font-mono tabular-nums"
              >
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-1.5 pt-2 border-t border-slate-100 text-[10px] font-mono tabular-nums text-slate-600 flex items-center justify-between gap-2">
        {hoverIdx !== null ? (
          <span>
            Window {points[hoverIdx].label}: mismatch{' '}
            <strong className={points[hoverIdx].rate > BASELINE_JITTER_PCT ? 'text-red-700' : 'text-emerald-700'}>
              {points[hoverIdx].rate}%
            </strong>{' '}
            ({(points[hoverIdx].rate - BASELINE_JITTER_PCT >= 0 ? '+' : '')}
            {(points[hoverIdx].rate - BASELINE_JITTER_PCT).toFixed(1)} pp vs jitter)
          </span>
        ) : (
          <span>Points above dashed line indicate true quantization drift</span>
        )}
        <span className="text-slate-500 whitespace-nowrap">KL {candidate.klDivergence.toFixed(3)}</span>
      </div>
    </div>
  );
}
