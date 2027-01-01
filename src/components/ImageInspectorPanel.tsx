import { useCallback, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ImageUp,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
} from 'lucide-react';
import type { ImageInspectionRecord, ModelCandidate, QuantGateState } from '../types/quantgate';

interface ImageInspectorPanelProps {
  selectedCandidate: ModelCandidate;
  inspections: ImageInspectionRecord[];
  onInspectionComplete: (inspection: ImageInspectionRecord, nextState: QuantGateState) => void;
}

const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_FILE_BYTES = 4 * 1024 * 1024;

const TITLE_HINTS = [
  { label: 'Hoodie', value: 'Red hoodie' },
  { label: 'Watch', value: 'Luxury diver watch' },
  { label: 'Jacket', value: 'Rain jacket' },
];

type ResultTab = 'tags' | 'guard' | 'search';

function authBadgeMeta(status: ImageInspectionRecord['authenticityStatus']) {
  if (status === 'verified') {
    return {
      label: 'Verified',
      className: 'text-teal-700',
      icon: ShieldCheck,
    };
  }
  if (status === 'blocked_counterfeit') {
    return {
      label: 'Blocked Fake',
      className: 'text-orange-700',
      icon: ShieldAlert,
    };
  }
  return {
    label: 'Review',
    className: 'text-amber-700',
    icon: AlertTriangle,
  };
}

export function ImageInspectorPanel({
  selectedCandidate,
  inspections,
  onInspectionComplete,
}: ImageInspectorPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [fileName, setFileName] = useState('');
  const [mimeType, setMimeType] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [base64Data, setBase64Data] = useState('');
  const [sellerTitle, setSellerTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<ResultTab>('tags');
  const [activeInspection, setActiveInspection] = useState<ImageInspectionRecord | null>(
    inspections[0] ?? null
  );

  const displayed = activeInspection ?? inspections[0] ?? null;

  const clearSelection = useCallback(() => {
    setFileName('');
    setMimeType('');
    setPreviewUrl('');
    setBase64Data('');
    setError('');
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  }, []);

  const readFile = useCallback((file: File) => {
    setError('');
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('Please upload a PNG, JPEG, or WebP image file.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('Image must be 4 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      if (!result || commaIndex === -1) {
        setError('Could not read image bytes from that file.');
        return;
      }
      setFileName(file.name);
      setMimeType(file.type);
      setPreviewUrl(result);
      setBase64Data(result.slice(commaIndex + 1));
    };
    reader.onerror = () => {
      setError('Failed to read the selected image.');
    };
    reader.readAsDataURL(file);
  }, []);

  const handleInspect = async () => {
    if (!base64Data || !mimeType) {
      setError('Upload a product photo first.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/inspect-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateModelId: selectedCandidate.id,
          fileName: fileName || 'product.png',
          mimeType,
          dataBase64: base64Data,
          sellerTitle: sellerTitle.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? `Inspection failed (HTTP ${res.status}).`);
      }
      setActiveInspection(data.inspection);
      onInspectionComplete(data.inspection, data.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect image.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      id="inspect"
      className="bg-white text-slate-900 rounded-xl p-3.5 shadow-sm border border-white/80 h-full flex flex-col gap-2.5 scroll-mt-14"
      aria-label="Product Image Upload and Live Inspection"
    >
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-slate-900 truncate">
            Product Image Inspector
          </h2>
          <p className="text-[10px] text-slate-500 truncate">
            Auto-tag, counterfeit screen &amp; search index via {selectedCandidate.name}
          </p>
        </div>
        <span className="font-mono text-[10px] text-teal-700 font-semibold whitespace-nowrap shrink-0">
          {inspections.length} inspected
        </span>
      </div>

      {/* Compact Upload + Title Row */}
      <div className="flex items-stretch gap-2">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) readFile(file);
          }}
          className={`relative rounded-lg border border-dashed px-2.5 py-2 transition-colors flex items-center gap-2 w-[142px] shrink-0 ${
            dragActive
              ? 'border-orange-500 bg-orange-50'
              : 'border-slate-300 bg-slate-50 hover:border-teal-500'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            id="product-image-upload"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) readFile(file);
            }}
          />
          {previewUrl ? (
            <div className="flex items-center gap-2 w-full min-w-0">
              <img
                src={previewUrl}
                alt={fileName || 'Uploaded product preview'}
                referrerPolicy="no-referrer"
                className="w-11 h-11 object-cover rounded border border-slate-200 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-medium text-slate-800 truncate">{fileName}</div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <label
                    htmlFor="product-image-upload"
                    className="text-[10px] text-teal-700 font-medium hover:underline cursor-pointer"
                  >
                    Swap
                  </label>
                  <button
                    type="button"
                    onClick={clearSelection}
                    aria-label="Clear selected image"
                    className="text-slate-400 hover:text-orange-700 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <label
              htmlFor="product-image-upload"
              className="flex flex-col items-center justify-center text-center w-full cursor-pointer py-0.5"
            >
              <ImageUp className="w-4 h-4 text-teal-600 mb-0.5" />
              <span className="text-[10px] font-semibold text-slate-700 leading-tight">
                Drop Photo
              </span>
              <span className="text-[9px] text-slate-400">PNG/JPG/WebP</span>
            </label>
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col gap-1.5 justify-between">
          <input
            id="seller-title-input"
            type="text"
            maxLength={160}
            value={sellerTitle}
            onChange={(e) => setSellerTitle(e.target.value)}
            placeholder='Minimal title, e.g. "Red hoodie"'
            className="w-full h-7 px-2.5 rounded-md border border-slate-300 text-[11px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 overflow-x-auto">
              {TITLE_HINTS.map((hint) => (
                <button
                  key={hint.label}
                  type="button"
                  onClick={() => setSellerTitle(hint.value)}
                  className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[10px] text-slate-600 cursor-pointer whitespace-nowrap"
                >
                  {hint.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleInspect}
              disabled={loading || !base64Data}
              className="h-7 px-3 rounded-md accent-cta-amber text-white text-[11px] font-semibold disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
              {loading ? 'Scanning' : 'Inspect'}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-[11px] text-orange-800"
        >
          {error}
        </div>
      )}

      {/* Compact Result Area with Tabbed Output */}
      {displayed ? (
        <div className="rounded-lg bg-slate-50 border border-slate-200/90 p-2.5 flex-1 flex flex-col gap-2 min-h-[118px]">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-semibold text-slate-900 truncate">
                  {displayed.productName}
                </span>
                <span className="text-[10px] text-slate-400">·</span>
                <span className="font-mono text-[10px] text-slate-500">{displayed.requestId}</span>
              </div>
            </div>
            {(() => {
              const meta = authBadgeMeta(displayed.authenticityStatus);
              const Icon = meta.icon;
              return (
                <span className={`inline-flex items-center gap-1 text-[10px] font-semibold whitespace-nowrap shrink-0 ${meta.className}`}>
                  <Icon className="w-3 h-3" />
                  {meta.label} {displayed.authenticityScore}/100
                </span>
              );
            })()}
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded bg-slate-200/70">
              <button
                type="button"
                onClick={() => setActiveTab('tags')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                  activeTab === 'tags' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                <Tag className="w-2.5 h-2.5 text-teal-600" />
                Auto-Tags
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('guard')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                  activeTab === 'guard' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                <ShieldAlert className="w-2.5 h-2.5 text-orange-600" />
                Guard
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('search')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                  activeTab === 'search' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                <Search className="w-2.5 h-2.5 text-sky-600" />
                Search
              </button>
            </div>
            <div className="font-mono text-[10px] tabular-nums text-slate-500 whitespace-nowrap">
              {displayed.latencyMs.toFixed(0)} ms · ${displayed.estimatedCostPer10kUsd.toFixed(2)}/10k
            </div>
          </div>

          <div className="text-[11px] text-slate-700 leading-snug flex-1">
            {activeTab === 'tags' && (
              <div className="space-y-1">
                <div>
                  <span className="text-slate-400">Brand:</span> <strong>{displayed.brand}</strong>
                  <span className="mx-1.5 text-slate-300">·</span>
                  <span className="text-slate-400">Color:</span> {displayed.color}
                  <span className="mx-1.5 text-slate-300">·</span>
                  <span className="text-slate-400">Style:</span> {displayed.style}
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {displayed.autoTags.slice(0, 6).join(' · ') || displayed.material}
                </div>
              </div>
            )}

            {activeTab === 'guard' && (
              <div className="space-y-1">
                <p className="text-[10.5px] text-slate-600 line-clamp-2">{displayed.inspectionSummary}</p>
                {displayed.riskFlags.length > 0 ? (
                  <div className="text-[10px] text-orange-700 truncate">
                    Flags: {displayed.riskFlags.join(' · ')}
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1 text-[10px] text-teal-700 font-medium">
                    <CheckCircle2 className="w-3 h-3" />
                    No counterfeit cues detected
                  </div>
                )}
              </div>
            )}

            {activeTab === 'search' && (
              <div className="space-y-1">
                <div className="text-[10.5px] text-slate-700">
                  {displayed.searchKeywords.slice(0, 8).join(' · ') || 'No keywords returned'}
                </div>
                {displayed.negatedConstraints.length > 0 && (
                  <div className="text-[10px] text-orange-700 truncate">
                    Constraints: {displayed.negatedConstraints.join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span className="text-teal-700 font-semibold">Cleaned {displayed.cleanedPct.toFixed(1)}%</span>
            <span className="text-amber-700 font-semibold">Dust {displayed.dustPct.toFixed(1)}%</span>
            <span className="text-orange-700 font-semibold">Debris {displayed.debrisPct.toFixed(1)}%</span>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-3 flex-1 flex flex-col items-center justify-center text-center min-h-[118px]">
          <span className="text-[11px] font-semibold text-slate-700">
            Ready to inspect your first photo
          </span>
          <span className="text-[10px] text-slate-500 mt-0.5 max-w-[260px]">
            Upload a hoodie, watch, or jacket to auto-fill tags, screen counterfeits, and update all gauges &amp; water drops.
          </span>
        </div>
      )}

      {inspections.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5">
          <span className="text-[10px] text-slate-400 shrink-0">History:</span>
          {inspections.slice(0, 5).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveInspection(item)}
              className={`px-1.5 py-0.5 rounded text-[10px] whitespace-nowrap cursor-pointer border transition-colors ${
                displayed?.id === item.id
                  ? 'border-teal-500 bg-teal-50 text-teal-900 font-semibold'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {item.productName} ({item.cleanedPct.toFixed(0)}%)
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
