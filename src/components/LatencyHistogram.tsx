import { useState } from 'react';
import type { ModelCandidate } from '../types/quantgate';

interface LatencyHistogramProps {
  baseline: ModelCandidate;
  candidate: ModelCandidate;
  binLabels: string[];
}

export function LatencyHistogram({ baseline, candidate, binLabels }: LatencyHistogramProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxCount = Math.max(
    1,
    ...baseline.latencyBins,
    ...candidate.latencyBins
  );

  const chartW = 580;
  const chartH = 165;
  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 26;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const groupW = plotW / binLabels.length;
  const barW = Math.max(8, (groupW - 14) / 2);

  const gridSteps = [0, 0.33, 0.66, 1];
  const p99Delta = Number((((baseline.p99Ms - candidate.p99Ms) / Math.max(baseline.p99Ms, 0.01)) * 100).toFixed(1));

  return (
    <div className="bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <div>
          <h3 className="text-[13px] font-semibold text-slate-900">
            Latency Distribution (ms)
          </h3>
          <p className="text-[10.5px] text-slate-500">
            FP16 vs {candidate.name}
          </p>
        </div>
        <div className="flex items-center gap-2.5 text-[10px] text-slate-600 tabular-nums">
          <span className="flex items-center gap-1 whitespace-nowrap">
            <span className="inline-block w-2 h-2 bg-slate-300 rounded-[2px]" />
            FP16
          </span>
          <span className="flex items-center gap-1 whitespace-nowrap">
            <span className="inline-block w-2 h-2 bg-teal-600 rounded-[2px]" />
            Cand
          </span>
          <span className={p99Delta >= 20 ? 'text-teal-700 font-semibold' : 'text-orange-700 font-semibold'}>
            p99 {p99Delta >= 0 ? `-${p99Delta}%` : `+${Math.abs(p99Delta)}%`}
          </span>
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartW} ${chartH}`}
          className="w-full min-w-[460px] h-auto select-none"
          role="img"
          aria-label="Latency histogram comparing baseline FP16 and quantized candidate"
        >
          {gridSteps.map((step) => {
            const y = padT + plotH * (1 - step);
            const val = Math.round(maxCount * step);
            return (
              <g key={step}>
                <line
                  x1={padL}
                  y1={y}
                  x2={chartW - padR}
                  y2={y}
                  stroke="#E2E8F0"
                  strokeWidth={1}
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono tabular-nums"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {binLabels.map((label, idx) => {
            const gx = padL + idx * groupW;
            const bVal = baseline.latencyBins[idx] ?? 0;
            const cVal = candidate.latencyBins[idx] ?? 0;
            const bH = (bVal / maxCount) * plotH;
            const cH = (cVal / maxCount) * plotH;
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={label}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={gx + 2}
                  y={padT}
                  width={groupW - 4}
                  height={plotH}
                  fill={isHovered ? '#F1F5F9' : 'transparent'}
                  rx={3}
                />
                <rect
                  x={gx + (groupW - barW * 2 - 4) / 2}
                  y={padT + plotH - bH}
                  width={barW}
                  height={bH}
                  fill="#CBD5E1"
                  rx={2}
                />
                <rect
                  x={gx + (groupW - barW * 2 - 4) / 2 + barW + 4}
                  y={padT + plotH - cH}
                  width={barW}
                  height={cH}
                  fill="#0D9488"
                  rx={2}
                />
                <text
                  x={gx + groupW / 2}
                  y={chartH - 12}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px] font-mono tabular-nums"
                >
                  {label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="mt-1.5 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-slate-600">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            p50 <strong className="text-slate-900">{candidate.p50Ms.toFixed(1)} ms</strong>{' '}
            <span className="text-slate-400">(base {baseline.p50Ms.toFixed(1)})</span>
          </span>
          <span>
            p95 <strong className="text-slate-900">{candidate.p95Ms.toFixed(1)} ms</strong>{' '}
            <span className="text-slate-400">(base {baseline.p95Ms.toFixed(1)})</span>
          </span>
          <span>
            p99 <strong className="text-slate-900">{candidate.p99Ms.toFixed(1)} ms</strong>{' '}
            <span className="text-slate-400">(base {baseline.p99Ms.toFixed(1)})</span>
          </span>
          <span>
            TTFT p99 <strong className="text-slate-900">{candidate.ttftP99Ms.toFixed(1)} ms</strong>
          </span>
          <span>
            Queue p95 <strong className="text-slate-900">{candidate.queueWaitP95Ms.toFixed(1)} ms</strong>
          </span>
        </div>
        {hoveredIdx !== null && (
          <span className="text-slate-700">
            Bucket {binLabels[hoveredIdx]} ms · FP16: {baseline.latencyBins[hoveredIdx]} req · Cand: {candidate.latencyBins[hoveredIdx]} req
          </span>
        )}
      </div>
    </div>
  );
}
