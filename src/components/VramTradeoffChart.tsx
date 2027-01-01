import type { ModelCandidate } from '../types/quantgate';

interface VramTradeoffChartProps {
  candidates: ModelCandidate[];
  selectedId: string;
  onSelect: (id: string) => void;
}

export function VramTradeoffChart({
  candidates,
  selectedId,
  onSelect,
}: VramTradeoffChartProps) {
  const width = 460;
  const height = 165;
  const padL = 40;
  const padR = 20;
  const padT = 12;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const vramValues = candidates.map((c) => c.vramGb);
  const tpwValues = candidates.map((c) => c.tokensPerWatt);
  const minVram = Math.min(3.5, Math.floor(Math.min(...vramValues, 3.5) - 0.5));
  const maxVram = Math.max(16.5, Math.ceil(Math.max(...vramValues, 16.5) + 0.5));
  const minTpw = Math.min(1.8, Math.floor(Math.min(...tpwValues, 1.8) - 0.3));
  const maxTpw = Math.max(5.8, Math.ceil(Math.max(...tpwValues, 5.8) + 0.3));

  const scaleX = (vram: number) =>
    padL + ((vram - minVram) / Math.max(maxVram - minVram, 0.1)) * plotW;
  const scaleY = (tpw: number) =>
    padT + (1 - (tpw - minTpw) / Math.max(maxTpw - minTpw, 0.1)) * plotH;

  const xTicks = [4, 8, 12, 16];
  const yTicks = [2, 3, 4, 5];

  return (
    <div className="bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col justify-between h-full">
      <div className="mb-2">
        <h3 className="text-[13px] font-semibold text-slate-900">
          VRAM vs. Tokens / Watt
        </h3>
        <p className="text-[10.5px] text-slate-500">
          Upper-left = lower memory, higher efficiency
        </p>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label="Scatter chart comparing VRAM GB and tokens per watt"
      >
        {yTicks.map((t) => {
          const y = scaleY(t);
          return (
            <g key={`y-${t}`}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeWidth={1} />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {t.toFixed(0)}
              </text>
            </g>
          );
        })}

        {xTicks.map((t) => {
          const x = scaleX(t);
          return (
            <g key={`x-${t}`}>
              <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#F1F5F9" strokeWidth={1} />
              <text
                x={x}
                y={height - 16}
                textAnchor="middle"
                className="fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {t}GB
              </text>
            </g>
          );
        })}

        <text
          x={padL + plotW / 2}
          y={height - 2}
          textAnchor="middle"
          className="fill-slate-500 text-[10px]"
        >
          Peak VRAM Footprint (lower is better)
        </text>

        {candidates.map((c) => {
          const cx = scaleX(c.vramGb);
          const cy = scaleY(c.tokensPerWatt);
          const isSelected = c.id === selectedId;
          const color = c.status === 'blocked'
            ? '#EA580C'
            : c.isBaseline
              ? '#475569'
              : c.status === 'promoted'
                ? '#059669'
                : '#0D9488';
          const shortLabel = c.precisionScheme.replace('_SMOOTHQUANT', ' SQ').replace('_E4M3', '');
          const labelAnchor = cx > width - 110 ? 'end' : 'start';
          const labelDx = cx > width - 110 ? -10 : 10;

          return (
            <g
              key={c.id}
              onClick={() => onSelect(c.id)}
              className="cursor-pointer"
            >
              {isSelected && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={11}
                  fill="none"
                  stroke={color}
                  strokeWidth={1.5}
                  strokeOpacity={0.45}
                />
              )}
              <circle cx={cx} cy={cy} r={isSelected ? 6.5 : 5} fill={color} />
              <text
                x={cx + labelDx}
                y={cy + 3}
                textAnchor={labelAnchor}
                className={`text-[10px] font-mono ${isSelected ? 'fill-slate-900 font-semibold' : 'fill-slate-600'}`}
              >
                {shortLabel}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-1.5 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-600 font-mono tabular-nums">
        <span>
          Selected:{' '}
          <strong className="text-slate-900">
            {candidates.find((c) => c.id === selectedId)?.bandwidthGbS ?? 0} GB/s
          </strong>{' '}
          effective BW
        </span>
        <span>
          SM Occ:{' '}
          <strong className="text-slate-900">
            {candidates.find((c) => c.id === selectedId)?.smOccupancyPct ?? 0}%
          </strong>
        </span>
      </div>
    </div>
  );
}
