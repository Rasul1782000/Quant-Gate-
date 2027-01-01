import { useState } from 'react';
import type { ModelCandidate } from '../types/quantgate';

interface QueueVsGpuChartProps {
  candidate: ModelCandidate;
}

interface TimeBucket {
  label: string;
  queueWaitMs: number;
  computeMs: number;
}

function buildBuckets(candidate: ModelCandidate): TimeBucket[] {
  const baseQueue = Math.max(1.2, candidate.queueWaitP95Ms * 0.65);
  const baseCompute = Math.max(6, candidate.p50Ms - baseQueue);
  const queueFactors = [0.7, 0.85, 1.0, 1.65, 1.25, 0.9, 0.8, 0.95];
  const computeFactors = [0.95, 1.0, 1.04, 1.08, 1.18, 0.98, 0.96, 1.02];

  return queueFactors.map((qf, idx) => ({
    label: `-${8 - idx}m`,
    queueWaitMs: Number((baseQueue * qf).toFixed(1)),
    computeMs: Number((baseCompute * computeFactors[idx]).toFixed(1)),
  }));
}

export function QueueVsGpuChart({ candidate }: QueueVsGpuChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const buckets = buildBuckets(candidate);
  const maxTotal = Math.max(1, ...buckets.map((b) => b.queueWaitMs + b.computeMs)) * 1.15;

  const width = 460;
  const height = 165;
  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const colW = plotW / buckets.length;
  const barW = Math.min(26, colW - 14);

  return (
    <div className="bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <div>
          <h3 className="text-[13px] font-semibold text-slate-900">
            Queue vs. GPU Compute
          </h3>
          <p className="text-[10.5px] text-slate-500">
            Batching backlog vs kernel time (ms)
          </p>
        </div>
        <div className="flex items-center gap-2.5 text-[10px] text-slate-600">
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="w-2 h-2 rounded-[2px] bg-teal-600 inline-block" />
            GPU
          </span>
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="w-2 h-2 rounded-[2px] bg-orange-500 inline-block" />
            Queue
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label="Stacked bar chart of GPU compute time versus queue wait time"
      >
        {[0, 0.33, 0.66, 1].map((step) => {
          const y = padT + plotH * (1 - step);
          return (
            <g key={step}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeWidth={1} />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-400 text-[9px] font-mono tabular-nums">
                {Math.round(maxTotal * step)}
              </text>
            </g>
          );
        })}

        {buckets.map((b, idx) => {
          const x = padL + idx * colW + (colW - barW) / 2;
          const computeH = (b.computeMs / maxTotal) * plotH;
          const queueH = (b.queueWaitMs / maxTotal) * plotH;
          const isHover = hoverIdx === idx;
          return (
            <g
              key={b.label}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={x - 3}
                y={padT}
                width={barW + 6}
                height={plotH}
                fill={isHover ? '#F1F5F9' : 'transparent'}
                rx={3}
              />
              <rect
                x={x}
                y={padT + plotH - computeH}
                width={barW}
                height={computeH}
                fill="#0D9488"
                rx={2}
                style={{ transition: 'y 320ms ease, height 320ms ease' }}
              />
              <rect
                x={x}
                y={padT + plotH - computeH - queueH}
                width={barW}
                height={queueH}
                fill="#F97316"
                rx={2}
                style={{ transition: 'y 320ms ease, height 320ms ease' }}
              />
              <text
                x={x + barW / 2}
                y={height - 10}
                textAnchor="middle"
                className="fill-slate-500 text-[9px] font-mono tabular-nums"
              >
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-1.5 pt-2 border-t border-slate-100 text-[10px] font-mono tabular-nums text-slate-600 flex items-center justify-between gap-2">
        {hoverIdx !== null ? (
          <span>
            {buckets[hoverIdx].label}: GPU <strong className="text-slate-900">{buckets[hoverIdx].computeMs} ms</strong> + Queue{' '}
            <strong className="text-amber-700">{buckets[hoverIdx].queueWaitMs} ms</strong>
          </span>
        ) : (
          <span>Hover a bar to inspect compute vs. backlog breakdown</span>
        )}
        <span className="text-slate-500 whitespace-nowrap">
          Queue p95 {candidate.queueWaitP95Ms.toFixed(1)} ms
        </span>
      </div>
    </div>
  );
}
