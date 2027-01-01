import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Copy, X } from 'lucide-react';
import {
  buildMockSnapshot,
  classifyAccuracyZone,
  classifyEfficiencyZone,
  classifyLatencyZone,
  deriveOverallGateStatus,
  formatPytestReplayCommand,
  isTelemetryStale,
  valueToNeedleAngle,
  type EfficiencyMetricKey,
  type FailingRequestItem,
  type GateMetricsSnapshot,
  type GaugeZone,
  type OverallGateStatus,
  type TelemetryMode,
} from '../utils/gaugeHealth';

interface SpeedometerPanelProps {
  candidateId: string;
  candidateName: string;
  runtimeBackend: string;
  onStatusChange?: (status: OverallGateStatus) => void;
}

interface ArcSegment {
  from: number;
  to: number;
  color: string;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = Math.abs(endAngle - startAngle) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const ZONE_META: Record<GaugeZone, { label: string; textClass: string; borderClass: string; bgTint: string }> = {
  green: {
    label: 'Healthy',
    textClass: 'text-teal-300',
    borderClass: 'border-slate-700/80',
    bgTint: 'bg-[#0F172A]/85',
  },
  amber: {
    label: 'Warning',
    textClass: 'text-amber-300',
    borderClass: 'border-amber-500/60 hover:border-amber-400',
    bgTint: 'bg-amber-950/30 hover:bg-amber-950/45',
  },
  red: {
    label: 'Regression',
    textClass: 'text-orange-400',
    borderClass: 'border-orange-500/65 hover:border-orange-400',
    bgTint: 'bg-orange-950/30 hover:bg-orange-950/45',
  },
};

function statusBannerClasses(status: OverallGateStatus): string {
  if (status === 'WORKING — SAFE TO PROMOTE') {
    return 'bg-teal-500/15 border-teal-400/40 text-teal-200';
  }
  if (status === 'DEGRADED — HOLD') {
    return 'bg-amber-500/15 border-amber-400/45 text-amber-200';
  }
  return 'bg-orange-600/20 border-orange-400/50 text-orange-200';
}

interface SemicircleGaugeCardProps {
  title: string;
  subtitle: string;
  displayValue: string;
  unitLabel: string;
  zone: GaugeZone;
  value: number;
  min: number;
  max: number;
  segments: ArcSegment[];
  thresholdHint: string;
  minTickLabel: string;
  midTickLabel: string;
  maxTickLabel: string;
  interactiveHint?: string;
  onInspect?: () => void;
}

function SemicircleGaugeCard({
  title,
  subtitle,
  displayValue,
  unitLabel,
  zone,
  value,
  min,
  max,
  segments,
  thresholdHint,
  minTickLabel,
  midTickLabel,
  maxTickLabel,
  interactiveHint,
  onInspect,
}: SemicircleGaugeCardProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const cx = 100;
  const cy = 92;
  const radius = 72;
  const angle = valueToNeedleAngle(value, min, max);
  const meta = ZONE_META[zone];
  const clickable = zone !== 'green' && Boolean(onInspect);

  const toDeg = (val: number) => -90 + ((Math.min(max, Math.max(min, val)) - min) / (max - min)) * 180;

  return (
    <div
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? onInspect : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onInspect?.();
              }
            }
          : undefined
      }
      className={`border rounded-xl p-2.5 flex flex-col justify-between transition-colors ${meta.borderClass} ${meta.bgTint} ${
        clickable ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-400' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0">
          <h4 className="text-[12px] font-semibold text-slate-100 truncate">{title}</h4>
          <p className="text-[10px] text-slate-400 truncate">{subtitle}</p>
        </div>
        <span className={`text-[10px] font-semibold whitespace-nowrap shrink-0 ${meta.textClass}`}>
          {meta.label}
        </span>
      </div>

      <div className="mt-1 flex flex-col items-center">
        <svg viewBox="0 0 200 108" className="w-full max-w-[168px] h-auto overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id={`needle-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FB923C" />
              <stop offset="100%" stopColor="#14B8A6" />
            </linearGradient>
          </defs>

          <path
            d={describeArc(cx, cy, radius, -90, 90)}
            fill="none"
            stroke="#1E293B"
            strokeWidth={12}
            strokeLinecap="butt"
          />

          {segments.map((seg, idx) => (
            <path
              key={`${seg.color}-${idx}`}
              d={describeArc(cx, cy, radius, toDeg(seg.from), toDeg(seg.to))}
              fill="none"
              stroke={seg.color}
              strokeWidth={12}
              strokeLinecap="butt"
            />
          ))}

          {[0, 0.25, 0.5, 0.75, 1].map((step) => {
            const tickDeg = -90 + step * 180;
            const inner = polarToCartesian(cx, cy, radius - 11, tickDeg);
            const outer = polarToCartesian(cx, cy, radius - 7, tickDeg);
            return (
              <line
                key={step}
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke="#64748B"
                strokeWidth={1.3}
              />
            );
          })}

          <text x={cx - radius} y={cy + 13} textAnchor="middle" className="fill-slate-400 text-[8px] font-mono tabular-nums">
            {minTickLabel}
          </text>
          <text x={cx} y={cy - radius + 21} textAnchor="middle" className="fill-slate-400 text-[8px] font-mono tabular-nums">
            {midTickLabel}
          </text>
          <text x={cx + radius} y={cy + 13} textAnchor="middle" className="fill-slate-400 text-[8px] font-mono tabular-nums">
            {maxTickLabel}
          </text>

          <g
            style={{
              transform: `rotate(${angle}deg)`,
              transformOrigin: `${cx}px ${cy}px`,
              transition: 'transform 420ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            <line
              x1={cx}
              y1={cy}
              x2={cx}
              y2={cy - radius + 11}
              stroke={`url(#needle-grad-${uid})`}
              strokeWidth={2.6}
              strokeLinecap="round"
            />
          </g>
          <circle cx={cx} cy={cy} r={5} fill="#F8FAFC" />
          <circle cx={cx} cy={cy} r={2} fill="#0F172A" />
        </svg>

        <div className="-mt-1 text-center">
          <div className={`text-[19px] font-semibold font-mono tabular-nums leading-tight ${meta.textClass}`}>
            {displayValue}
          </div>
          <div className="text-[10px] font-mono text-slate-400">{unitLabel}</div>
        </div>
      </div>

      <div className="mt-1.5 pt-1.5 border-t border-slate-800 flex items-center justify-between gap-1 text-[10px]">
        <span className="text-slate-400 truncate">{thresholdHint}</span>
        {clickable && (
          <span className={`inline-flex items-center gap-0.5 font-semibold whitespace-nowrap shrink-0 ${meta.textClass}`}>
            {interactiveHint ?? 'Diffs'}
            <ArrowRight className="w-2.5 h-2.5" />
          </span>
        )}
      </div>
    </div>
  );
}

export function SpeedometerPanel({
  candidateId,
  candidateName,
  runtimeBackend,
  onStatusChange,
}: SpeedometerPanelProps) {
  const [mode, setMode] = useState<TelemetryMode>('live');
  const [efficiencyMetric, setEfficiencyMetric] = useState<EfficiencyMetricKey>('vram_saved');
  const [snapshot, setSnapshot] = useState<GateMetricsSnapshot | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [fetchError, setFetchError] = useState<string>('');
  const [drawerCategory, setDrawerCategory] = useState<'latency' | 'accuracy' | 'efficiency' | null>(null);
  const [copiedReqId, setCopiedReqId] = useState<string>('');
  const reqSeqRef = useRef<number>(0);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setDrawerCategory(null);
    setFetchError('');
  }, [candidateId]);

  const pollMetrics = useCallback(async (signal?: AbortSignal) => {
    const seq = ++reqSeqRef.current;
    try {
      const res = await fetch(
        `/api/gate/metrics?candidate_id=${encodeURIComponent(candidateId)}&mode=${encodeURIComponent(mode)}`,
        { signal }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as GateMetricsSnapshot;
      if (seq !== reqSeqRef.current) return;
      setSnapshot(data);
      setNowMs(Date.now());
      setFetchError('');
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (seq !== reqSeqRef.current) return;
      if (mode !== 'live') {
        setSnapshot(buildMockSnapshot(mode, candidateId, candidateName, runtimeBackend));
        setNowMs(Date.now());
        setFetchError('');
      } else {
        setFetchError('Telemetry endpoint unreachable');
      }
    }
  }, [candidateId, candidateName, mode, runtimeBackend]);

  useEffect(() => {
    const controller = new AbortController();
    void pollMetrics(controller.signal);
    const timer = window.setInterval(() => {
      void pollMetrics(controller.signal);
    }, 2000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [pollMetrics]);

  useEffect(() => {
    const clock = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!drawerCategory) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerCategory(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerCategory]);

  const stale = useMemo(
    () => Boolean(fetchError) || isTelemetryStale(snapshot?.updated_at, nowMs),
    [fetchError, snapshot?.updated_at, nowMs]
  );

  const latencyRatio = useMemo(() => {
    if (!snapshot || snapshot.control_p99_ms <= 0) return 1;
    return snapshot.shadow_p99_ms / snapshot.control_p99_ms;
  }, [snapshot]);

  const latencyZone = snapshot
    ? classifyLatencyZone(snapshot.control_p99_ms, snapshot.shadow_p99_ms)
    : 'amber';
  const accuracyZone = snapshot ? classifyAccuracyZone(snapshot.accuracy_pct) : 'amber';
  const efficiencyValue = snapshot
    ? efficiencyMetric === 'vram_saved'
      ? snapshot.vram_saved_pct
      : snapshot.throughput_gain_pct
    : 0;
  const efficiencyZone = classifyEfficiencyZone(efficiencyValue);

  const overallStatus = deriveOverallGateStatus(latencyZone, accuracyZone, efficiencyZone);

  useEffect(() => {
    if (snapshot && snapshot.candidate_id === candidateId) {
      onStatusChange?.(overallStatus);
    }
  }, [candidateId, onStatusChange, overallStatus, snapshot]);

  const handleCopyReplay = async (req: FailingRequestItem) => {
    const cmd = formatPytestReplayCommand(req.request_id, req.sku_id, req.constraint_slice);
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedReqId(req.request_id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedReqId(''), 1600);
    } catch {
      setCopiedReqId('');
    }
  };

  const ageSeconds = useMemo(() => {
    if (!snapshot?.updated_at) return null;
    const ts = Date.parse(snapshot.updated_at);
    if (!Number.isFinite(ts)) return null;
    return Math.max(0, Math.floor((nowMs - ts) / 1000));
  }, [snapshot?.updated_at, nowMs]);

  const { drawerRequests, showingAllFallback } = useMemo(() => {
    if (!snapshot || !drawerCategory) {
      return { drawerRequests: [] as FailingRequestItem[], showingAllFallback: false };
    }
    const matching = snapshot.failing_requests.filter((r) => r.category === drawerCategory);
    if (matching.length > 0) {
      return { drawerRequests: matching, showingAllFallback: false };
    }
    return {
      drawerRequests: snapshot.failing_requests,
      showingAllFallback: snapshot.failing_requests.length > 0,
    };
  }, [snapshot, drawerCategory]);

  if (!snapshot) {
    return (
      <section className="bg-[#111827] border border-slate-700/80 rounded-xl p-4 text-xs text-slate-300">
        Connecting to <span className="font-mono text-teal-300">/api/gate/metrics</span>...
      </section>
    );
  }

  return (
    <>
      <section
        className="bg-[#111827] border border-slate-700/80 rounded-xl p-3 space-y-2.5 h-full flex flex-col justify-between"
        aria-label="Live Speedometer and Gate Health Panel"
      >
        {/* Top bar: Verdict + Live/Stale + Efficiency Toggle + Telemetry Mode */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-md border text-[10px] font-bold tracking-wide font-mono whitespace-nowrap ${statusBannerClasses(overallStatus)}`}
            >
              {overallStatus}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap ${
                stale ? 'text-orange-400' : 'text-teal-300'
              }`}
              title={stale ? 'No telemetry received for more than 5 seconds' : 'Receiving telemetry every 2 seconds'}
            >
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ${
                  stale ? 'bg-orange-500' : 'bg-teal-400 animate-pulse'
                }`}
              />
              {stale ? 'Stale' : 'Live'}
              {ageSeconds !== null && (
                <span className="text-slate-400 font-mono tabular-nums">({ageSeconds}s)</span>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center p-0.5 rounded-md bg-slate-800/90 border border-slate-700">
              <button
                type="button"
                onClick={() => setEfficiencyMetric('vram_saved')}
                className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  efficiencyMetric === 'vram_saved'
                    ? 'bg-gradient-to-r from-orange-500 to-teal-500 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                VRAM Saved
              </button>
              <button
                type="button"
                onClick={() => setEfficiencyMetric('throughput_gain')}
                className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  efficiencyMetric === 'throughput_gain'
                    ? 'bg-gradient-to-r from-orange-500 to-teal-500 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Throughput
              </button>
            </div>

            <label htmlFor="telemetry-mode-select" className="sr-only">
              Telemetry source mode
            </label>
            <select
              id="telemetry-mode-select"
              value={mode}
              onChange={(e) => setMode(e.target.value as TelemetryMode)}
              className="h-6 rounded-md border border-slate-700 bg-slate-800 px-2 text-[10px] font-medium text-slate-200 focus:outline-none focus:ring-1 focus:ring-teal-400"
            >
              <option value="live">Live API (2s)</option>
              <option value="mock_healthy">Mock: Healthy</option>
              <option value="mock_degraded">Mock: Degraded</option>
              <option value="mock_blocked">Mock: Blocked</option>
              <option value="mock_stale">Mock: Stale (&gt;5s)</option>
            </select>
          </div>
        </div>

        {fetchError && (
          <div className="text-[11px] text-orange-200 bg-orange-950/50 border border-orange-500/40 rounded px-2.5 py-1.5">
            {fetchError} — showing last sample.
          </div>
        )}

        {/* 3 Compact Semicircular Speedometer Gauges */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <SemicircleGaugeCard
            title="Latency (p99)"
            subtitle={`vs ${snapshot.control_p99_ms.toFixed(1)} ms FP16`}
            displayValue={`${snapshot.shadow_p99_ms.toFixed(1)} ms`}
            unitLabel={`${latencyRatio.toFixed(2)}× baseline`}
            zone={latencyZone}
            value={latencyRatio}
            min={0.4}
            max={1.3}
            segments={[
              { from: 0.4, to: 0.85, color: '#14B8A6' },
              { from: 0.85, to: 1.0, color: '#F59E0B' },
              { from: 1.0, to: 1.3, color: '#EA580C' },
            ]}
            minTickLabel="0.4×"
            midTickLabel="0.85×"
            maxTickLabel="1.3×"
            thresholdHint="≤0.85× fast · >1× slow"
            interactiveHint="Slow reqs"
            onInspect={() => setDrawerCategory('latency')}
          />

          <SemicircleGaugeCard
            title="Rule Health"
            subtitle={`Neg ${snapshot.negation_pass_pct}% · Fit ${snapshot.sizing_pass_pct}%`}
            displayValue={`${snapshot.accuracy_pct.toFixed(1)}%`}
            unitLabel="composite pass rate"
            zone={accuracyZone}
            value={snapshot.accuracy_pct}
            min={85}
            max={100}
            segments={[
              { from: 85, to: 95, color: '#EA580C' },
              { from: 95, to: 98, color: '#F59E0B' },
              { from: 98, to: 100, color: '#14B8A6' },
            ]}
            minTickLabel="85%"
            midTickLabel="92.5%"
            maxTickLabel="100%"
            thresholdHint="≥98% ok · <95% block"
            interactiveHint="Fails"
            onInspect={() => setDrawerCategory('accuracy')}
          />

          <SemicircleGaugeCard
            title={efficiencyMetric === 'vram_saved' ? 'VRAM Saved' : 'Throughput Gain'}
            subtitle={
              efficiencyMetric === 'vram_saved'
                ? `Tok/W ${snapshot.throughput_gain_pct >= 0 ? '+' : ''}${snapshot.throughput_gain_pct.toFixed(1)}%`
                : `VRAM -${snapshot.vram_saved_pct.toFixed(1)}%`
            }
            displayValue={`${efficiencyValue >= 0 ? '+' : ''}${efficiencyValue.toFixed(1)}%`}
            unitLabel={efficiencyMetric === 'vram_saved' ? 'memory reduction' : 'tokens/W gain'}
            zone={efficiencyZone}
            value={efficiencyValue}
            min={-15}
            max={85}
            segments={[
              { from: -15, to: 10, color: '#EA580C' },
              { from: 10, to: 25, color: '#F59E0B' },
              { from: 25, to: 85, color: '#14B8A6' },
            ]}
            minTickLabel="-15%"
            midTickLabel="35%"
            maxTickLabel="85%"
            thresholdHint="≥25% opt · <10% low"
            interactiveHint="Overhead"
            onInspect={() => setDrawerCategory('efficiency')}
          />
        </div>

        {/* Compact Control vs Shadow readout + Checkout Isolation */}
        <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-300">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <span className="text-slate-400 font-sans">Ctrl</span> {snapshot.control_p99_ms.toFixed(1)} ms
            </span>
            <span>
              <span className="text-slate-400 font-sans">Shadow</span>{' '}
              <strong className={ZONE_META[latencyZone].textClass}>{snapshot.shadow_p99_ms.toFixed(1)} ms</strong>
            </span>
            <span>
              <span className="text-slate-400 font-sans">Samples</span> {snapshot.sample_count.toLocaleString()}
            </span>
            <span>
              <span className="text-slate-400 font-sans">Errors</span>{' '}
              <strong className={snapshot.error_timeout_count > 0 ? 'text-orange-400' : 'text-teal-300'}>
                {snapshot.error_timeout_count}
              </strong>
            </span>
            <span>
              <span className="text-slate-400 font-sans">Mirror</span> {snapshot.active_shadow_pct}%
            </span>
          </div>

          <span className="text-[10px] text-slate-400 whitespace-nowrap">
            Checkout 200 OK <strong className="text-teal-300">99.98%</strong> · Impact{' '}
            <strong className="text-teal-300">0.0 ms</strong>
          </span>
        </div>
      </section>

      {/* Mismatch Diff Drawer */}
      {drawerCategory && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close mismatch drawer"
            className="flex-1 bg-slate-950/60 cursor-pointer"
            onClick={() => setDrawerCategory(null)}
          />
          <aside className="w-full max-w-xl bg-white text-slate-900 border-l border-slate-200 h-full overflow-y-auto p-5 shadow-2xl flex flex-col gap-4">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Mismatch Diff Drawer — {drawerCategory.charAt(0).toUpperCase() + drawerCategory.slice(1)}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {drawerRequests.length} failing request(s) for {snapshot.candidate_name} · mode: {snapshot.mode}
                  {showingAllFallback ? ` (showing all active failures)` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerCategory(null)}
                className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                aria-label="Close drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawerRequests.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">
                No failing request IDs recorded in the current telemetry window.
              </div>
            ) : (
              <div className="space-y-3">
                {drawerRequests.map((req) => (
                  <div
                    key={req.request_id}
                    className="border border-slate-200 rounded-lg p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-slate-900">
                        {req.request_id} · {req.sku_id}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] tabular-nums text-slate-600">
                          {req.control_latency_ms.toFixed(1)} ms → {req.shadow_latency_ms.toFixed(1)} ms
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyReplay(req)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-white text-[10px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          {copiedReqId === req.request_id ? (
                            <Check className="w-3 h-3 text-teal-700" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedReqId === req.request_id ? 'Copied' : 'Copy pytest'}
                        </button>
                      </div>
                    </div>
                    <div className="text-xs font-medium text-slate-800">{req.title}</div>
                    <div className="text-[11px] font-mono text-orange-800 bg-orange-50 border border-orange-200 rounded px-2.5 py-1.5">
                      {req.reason}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <div className="text-[10px] text-slate-500 mb-1">Control (FP16)</div>
                        <pre className="bg-slate-50 border border-slate-200 rounded p-2 text-[10px] font-mono overflow-x-auto">
                          {JSON.stringify(req.control_output, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500 mb-1">Shadow Treatment</div>
                        <pre className="bg-orange-50/50 border border-orange-200 rounded p-2 text-[10px] font-mono overflow-x-auto">
                          {JSON.stringify(req.treatment_output, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
