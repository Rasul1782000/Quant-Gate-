import type { ConstraintSlice, ModelCandidate } from '../types/quantgate';

interface SliceHeatmapProps {
  candidates: ModelCandidate[];
  selectedCandidateId: string;
  onSelectCell: (candidateId: string, slice: ConstraintSlice) => void;
}

const SLICE_LABELS: Array<{ key: ConstraintSlice; label: string }> = [
  { key: 'negation', label: 'Negation Cues' },
  { key: 'sizing_fit', label: 'Sizing & Fit' },
  { key: 'care_instructions', label: 'Care Prohibitions' },
  { key: 'waterproofing', label: 'Waterproofing' },
  { key: 'voltage_limits', label: 'Voltage Limits' },
  { key: 'materials', label: 'Material Specs' },
];

function cellClass(score: number): string {
  if (score >= 0.97) return 'bg-teal-50 text-teal-900 hover:bg-teal-100';
  if (score >= 0.95) return 'bg-sky-50 text-sky-900 hover:bg-sky-100';
  if (score >= 0.925) return 'bg-amber-50 text-amber-900 hover:bg-amber-100';
  return 'bg-orange-50 text-orange-900 hover:bg-orange-100';
}

export function SliceHeatmap({
  candidates,
  selectedCandidateId,
  onSelectCell,
}: SliceHeatmapProps) {
  return (
    <div className="bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <div>
          <h3 className="text-[13px] font-semibold text-slate-900">
            Constraint Accuracy Heatmap
          </h3>
          <p className="text-[10.5px] text-slate-500">
            Click any cell to filter matching SKU diffs
          </p>
        </div>
        <div className="flex items-center gap-2 text-[9.5px] text-slate-500">
          <span className="text-teal-700 font-medium">≥97%</span>
          <span className="text-sky-700 font-medium">95–97</span>
          <span className="text-amber-700 font-medium">92.5–95</span>
          <span className="text-orange-700 font-medium">&lt;92.5</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[10.5px] border-collapse min-w-[380px]">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="text-left font-medium py-1 pr-2">Slice</th>
              {candidates.map((c) => (
                <th
                  key={c.id}
                  className={`text-right font-medium py-1 px-1 whitespace-nowrap text-[9.5px] ${
                    c.id === selectedCandidateId ? 'text-teal-700' : 'text-slate-600'
                  }`}
                >
                  {c.precisionScheme.replace('_SMOOTHQUANT', ' SQ').replace('_E4M3', '').replace('INT4_', 'I4 ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SLICE_LABELS.map((slice) => (
              <tr key={slice.key} className="border-b border-slate-100 last:border-b-0">
                <td className="py-1 pr-2 font-medium text-slate-800 whitespace-nowrap">{slice.label.replace(' Prohibitions', '').replace(' Cues', '').replace(' Specs', '').replace(' Limits', '')}</td>
                {candidates.map((c) => {
                  const score = c.sliceAccuracy[slice.key];
                  return (
                    <td key={`${slice.key}-${c.id}`} className="p-0.5">
                      <button
                        type="button"
                        onClick={() => onSelectCell(c.id, slice.key)}
                        className={`w-full rounded px-1.5 py-1 text-right font-mono tabular-nums text-[10px] transition-colors cursor-pointer ${cellClass(score)} ${
                          c.id === selectedCandidateId ? 'ring-1 ring-inset ring-teal-500' : ''
                        }`}
                      >
                        {(score * 100).toFixed(1)}%
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
