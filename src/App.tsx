/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Menu,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import meadowBackdrop from './assets/images/meadow_sky_backdrop_1798400867700.jpg';
import { LatencyHistogram } from './components/LatencyHistogram';
import { VramTradeoffChart } from './components/VramTradeoffChart';
import { SliceHeatmap } from './components/SliceHeatmap';
import { SpeedometerPanel } from './components/SpeedometerPanel';
import { QueueVsGpuChart } from './components/QueueVsGpuChart';
import { JitterMismatchChart } from './components/JitterMismatchChart';
import { GateComparatorChart } from './components/GateComparatorChart';
import { ModelWaterDrop } from './components/ModelWaterDrop';
import { ImageInspectorPanel } from './components/ImageInspectorPanel';
import { formatPytestReplayCommand, type OverallGateStatus } from './utils/gaugeHealth';
import type {
  ConstraintSlice,
  GateThresholds,
  ImageInspectionRecord,
  ModelCandidate,
  QuantGateState,
  ShadowDiffRecord,
} from './types/quantgate';

type SectionKey =
  | 'inspect'
  | 'speedometers'
  | 'drops'
  | 'shadow'
  | 'gate'
  | 'diffs'
  | 'audit';

const NAV_ITEMS: Array<{ key: SectionKey; label: string }> = [
  { key: 'speedometers', label: 'Gauges' },
  { key: 'inspect', label: 'Inspect' },
  { key: 'drops', label: 'Storage' },
  { key: 'shadow', label: 'Shadow' },
  { key: 'gate', label: 'Gate' },
  { key: 'diffs', label: 'Diffs' },
  { key: 'audit', label: 'Audit' },
];

const SLICE_NAMES: Record<ConstraintSlice, string> = {
  negation: 'Negation Cues',
  sizing_fit: 'Sizing & Fit',
  care_instructions: 'Care Prohibitions',
  waterproofing: 'Waterproofing',
  voltage_limits: 'Voltage Limits',
  materials: 'Material Specs',
};

function formatStatusLabel(status: ModelCandidate['status']): string {
  switch (status) {
    case 'baseline':
      return 'Base';
    case 'staging':
      return 'Stage';
    case 'promoted':
      return 'Live';
    case 'blocked':
      return 'Block';
    case 'rolled_back':
      return 'Rollback';
  }
}

function formatStatusColor(status: ModelCandidate['status']): string {
  switch (status) {
    case 'promoted':
      return 'text-teal-700';
    case 'blocked':
    case 'rolled_back':
      return 'text-orange-700';
    case 'staging':
      return 'text-sky-700';
    default:
      return 'text-slate-500';
  }
}

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

const VALID_SECTIONS: SectionKey[] = [
  'inspect',
  'speedometers',
  'drops',
  'shadow',
  'gate',
  'diffs',
  'audit',
];

function readSectionFromHash(): SectionKey {
  if (typeof window === 'undefined') return 'speedometers';
  const raw = window.location.hash.replace(/^#/, '').trim().toLowerCase();
  return VALID_SECTIONS.includes(raw as SectionKey) ? (raw as SectionKey) : 'speedometers';
}

export default function App() {
  const [state, setState] = useState<QuantGateState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string>('');
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
    actionLabel?: string;
    actionSection?: SectionKey;
  } | null>(null);

  const [activeSection, setActiveSection] = useState<SectionKey>(() => readSectionFromHash());
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>('fp8-migraphx');

  const scrollToSection = useCallback((section: SectionKey) => {
    setActiveSection(section);
    if (typeof window === 'undefined') return;
    if (window.location.hash !== `#${section}`) {
      window.history.replaceState(null, '', `#${section}`);
    }
    const el = document.getElementById(section);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const next = readSectionFromHash();
      setActiveSection(next);
      const el = document.getElementById(next);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const [diffSliceFilter, setDiffSliceFilter] = useState<'all' | ConstraintSlice>('all');
  const [diffOnlyFailures, setDiffOnlyFailures] = useState<boolean>(false);
  const [diffSearch, setDiffSearch] = useState<string>('');
  const [selectedDiffId, setSelectedDiffId] = useState<string>('');

  const [replayCount, setReplayCount] = useState<number>(6);
  const [hardNegativeOnly, setHardNegativeOnly] = useState<boolean>(true);
  const [mirrorDraft, setMirrorDraft] = useState<number>(0.15);

  const [thresholdDraft, setThresholdDraft] = useState<GateThresholds | null>(null);
  const [liveGateStatus, setLiveGateStatus] = useState<OverallGateStatus | null>(null);
  const [copiedDiffId, setCopiedDiffId] = useState<string>('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as QuantGateState;
      const normalized: QuantGateState = {
        ...data,
        imageInspections: Array.isArray(data.imageInspections) ? data.imageInspections : [],
      };
      setState(normalized);
      setThresholdDraft(normalized.thresholds);
      const initialCand =
        normalized.candidates.find((c) => c.id === 'fp8-migraphx') ??
        normalized.candidates[1] ??
        normalized.candidates[0];
      if (initialCand) {
        setSelectedCandidateId(initialCand.id);
        setMirrorDraft(initialCand.mirrorFraction);
      }
      if (normalized.shadowRecords.length > 0) {
        setSelectedDiffId(normalized.shadowRecords[0].id);
      }
    } catch {
      setNotice({ kind: 'error', text: 'Failed to load QuantGate telemetry from backend API.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const baseline = useMemo(
    () => state?.candidates.find((c) => c.isBaseline) ?? state?.candidates[0] ?? null,
    [state]
  );

  const selectedCandidate = useMemo(
    () =>
      state?.candidates.find((c) => c.id === selectedCandidateId) ??
      state?.candidates[1] ??
      baseline,
    [state, selectedCandidateId, baseline]
  );

  useEffect(() => {
    setLiveGateStatus(null);
    if (selectedCandidate) {
      setMirrorDraft(selectedCandidate.mirrorFraction);
    }
  }, [selectedCandidate]);

  const filteredDiffs = useMemo(() => {
    if (!state) return [];
    return state.shadowRecords.filter((rec) => {
      if (diffSliceFilter !== 'all' && rec.constraintSlice !== diffSliceFilter) return false;
      if (diffOnlyFailures && rec.exactMatch && rec.schemaValid && rec.negationPreserved) return false;
      if (diffSearch.trim()) {
        const q = diffSearch.trim().toLowerCase();
        const hay = `${rec.skuId} ${rec.title} ${rec.category} ${rec.candidateModelId} ${rec.diffSummary.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state, diffSliceFilter, diffOnlyFailures, diffSearch]);

  const activeDiff: ShadowDiffRecord | null = useMemo(() => {
    if (filteredDiffs.length === 0) return null;
    return filteredDiffs.find((d) => d.id === selectedDiffId) ?? filteredDiffs[0];
  }, [filteredDiffs, selectedDiffId]);

  const latestEvaluation = useMemo(() => {
    if (!state || !selectedCandidate) return null;
    return state.evaluations.find((e) => e.candidateModelId === selectedCandidate.id) ?? null;
  }, [state, selectedCandidate]);

  const handleInspectionComplete = useCallback(
    (inspection: ImageInspectionRecord, nextState: QuantGateState) => {
      setState({
        ...nextState,
        imageInspections: Array.isArray(nextState.imageInspections)
          ? nextState.imageInspections
          : [inspection],
      });
      if (nextState.shadowRecords.length > 0) {
        setSelectedDiffId(nextState.shadowRecords[0].id);
      }
      setNotice({
        kind: inspection.blockedListing ? 'error' : 'ok',
        text: inspection.blockedListing
          ? `Blocked "${inspection.productName}" (score ${inspection.authenticityScore}/100) · Clean ${inspection.cleanedPct}% / Dust ${inspection.dustPct}% / Debris ${inspection.debrisPct}%.`
          : `Inspected "${inspection.productName}" (${inspection.brand}) in ${inspection.latencyMs.toFixed(0)} ms · Clean ${inspection.cleanedPct}% / Dust ${inspection.dustPct}% / Debris ${inspection.debrisPct}%.`,
        actionLabel: 'Water Drops',
        actionSection: 'drops',
      });
    },
    []
  );

  const handleRunGate = async () => {
    if (!selectedCandidate) return;
    setBusyAction('gate');
    setNotice(null);
    try {
      const res = await fetch('/api/gate/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateModelId: selectedCandidate.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Gate evaluation failed');
      setState(data.state);
      const verdict = data.evaluation.verdict;
      setNotice({
        kind: verdict === 'PASS' ? 'ok' : 'error',
        text:
          verdict === 'PASS'
            ? `Release gate PASSED for ${selectedCandidate.name}.`
            : `Release gate BLOCKED ${selectedCandidate.name}. Rollback triggered.`,
        actionLabel: 'View Gate',
        actionSection: 'gate',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Gate run failed.' });
    } finally {
      setBusyAction('');
    }
  };

  const handleUpdateMirror = async () => {
    if (!selectedCandidate) return;
    setBusyAction('mirror');
    setNotice(null);
    const clampedMirror = Number(Math.min(0.5, Math.max(0, mirrorDraft)).toFixed(2));
    try {
      const res = await fetch('/api/mirror', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateModelId: selectedCandidate.id,
          mirrorFraction: clampedMirror,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not update mirror fraction');
      setState((prev) =>
        prev
          ? {
              ...prev,
              candidates: prev.candidates.map((c) => (c.id === data.candidate.id ? data.candidate : c)),
              auditLogs: [data.auditLog, ...prev.auditLogs],
            }
          : prev
      );
      setNotice({
        kind: 'ok',
        text: `Mirror rate for ${selectedCandidate.name} set to ${(clampedMirror * 100).toFixed(0)}%.`,
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Mirror update failed.' });
    } finally {
      setBusyAction('');
    }
  };

  const handleReplayBatch = async () => {
    if (!selectedCandidate) return;
    setBusyAction('replay');
    setNotice(null);
    try {
      const res = await fetch('/api/shadow/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateModelId: selectedCandidate.id,
          count: replayCount,
          hardNegativeOnly,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Shadow replay failed');
      setState(data.state);
      if (data.added?.length > 0) {
        setSelectedDiffId(data.added[0].id);
      }
      const fails = data.added.filter((r: ShadowDiffRecord) => !r.exactMatch).length;
      setNotice({
        kind: fails > 0 ? 'error' : 'ok',
        text: `Replayed ${data.added.length} requests: ${fails} diff(s) captured.`,
        actionLabel: 'View Diffs',
        actionSection: 'diffs',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Replay failed.' });
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveThresholds = async () => {
    if (!thresholdDraft) return;
    setBusyAction('thresholds');
    setNotice(null);
    try {
      const res = await fetch('/api/thresholds', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(thresholdDraft),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to save thresholds');
      setState(data.state);
      setThresholdDraft(data.thresholds);
      setNotice({ kind: 'ok', text: 'Updated promotion gate thresholds.' });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Threshold save failed.' });
    } finally {
      setBusyAction('');
    }
  };

  const handlePromote = async () => {
    if (!selectedCandidate) return;
    setBusyAction('promote');
    setNotice(null);
    try {
      const res = await fetch(`/api/candidates/${selectedCandidate.id}/promote`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          kind: 'error',
          text: data.error ?? 'Promotion blocked by release gate policy.',
        });
        return;
      }
      setState(data.state);
      setNotice({ kind: 'ok', text: `Promoted ${selectedCandidate.name} to 100% traffic.` });
    } catch {
      setNotice({ kind: 'error', text: 'Promotion request failed.' });
    } finally {
      setBusyAction('');
    }
  };

  const handleRollback = async () => {
    if (!selectedCandidate || selectedCandidate.isBaseline) return;
    setBusyAction('rollback');
    setNotice(null);
    try {
      const res = await fetch(`/api/candidates/${selectedCandidate.id}/rollback`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Rollback failed');
      setState(data.state);
      setNotice({
        kind: 'ok',
        text: `Rolled back ${selectedCandidate.name} to FP16 baseline.`,
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Rollback failed.' });
    } finally {
      setBusyAction('');
    }
  };

  return (
    <div className="relative min-h-screen overflow-x-clip">
      {/* Vivid Sky-Blue & Sunlit Green Meadow Wildflower Backdrop */}
      <div className="fixed inset-0 -z-10 pointer-events-none select-none overflow-hidden">
        <img
          src={meadowBackdrop}
          alt=""
          referrerPolicy="no-referrer"
          aria-hidden="true"
          className="w-full h-full object-cover object-center scale-[1.02]"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(14,116,144,0.10) 0%, rgba(255,255,255,0.02) 45%, rgba(15,23,42,0.16) 100%)',
          }}
        />
      </div>

      {/* Centered Sleek Brushed-Silver Desktop Monitor Mockup Shell */}
      <div className="px-2.5 sm:px-6 lg:px-10 pt-3 sm:pt-5 pb-6 max-w-[1480px] mx-auto flex flex-col items-center">
        {/* Outer Silver Aluminum Bezel */}
        <div className="silver-monitor-frame w-full rounded-[22px] p-[6px] sm:p-[9px] relative">
          {/* Inner Dark-Themed Screen */}
          <div className="bg-[#0B101A] rounded-[15px] overflow-hidden border border-slate-900/90 flex flex-col shadow-inner">
            {/* Subtle orange-to-teal accent crown */}
            <div className="h-[2.5px] w-full accent-orange-teal" aria-hidden="true" />

            {/* Compact Single-Row Header — 3 Zones */}
            <header className="h-11 bg-[#0F172A]/95 border-b border-slate-800/90 px-3.5 sm:px-4 flex items-center justify-between gap-4 sticky top-0 z-30 backdrop-blur-md">
              {/* Zone 1: Brand wordmark */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label="Open section menu"
                  className="lg:hidden p-1 text-slate-300 hover:text-white cursor-pointer"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <a
                  href="#speedometers"
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection('speedometers');
                  }}
                  className="text-[15px] font-bold tracking-tight text-white whitespace-nowrap shrink-0"
                >
                  Quant<span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 to-teal-400">Gate</span>
                </a>
              </div>

              {/* Zone 2: Clean Single-Line Nav Links */}
              <nav
                className="hidden lg:flex items-center gap-5"
                aria-label="Dashboard sections"
              >
                {NAV_ITEMS.map((item) => {
                  const isActive = activeSection === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => scrollToSection(item.key)}
                      className={`text-[12px] whitespace-nowrap shrink-0 cursor-pointer pb-0.5 transition-colors border-b-2 ${
                        isActive
                          ? 'text-white font-semibold border-orange-400'
                          : 'text-slate-400 hover:text-white font-medium border-transparent'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              {/* Zone 3: Candidate Picker + Primary Action */}
              <div className="flex items-center gap-2 shrink-0">
                {state && selectedCandidate && (
                  <>
                    <label htmlFor="candidate-select" className="sr-only">
                      Active model candidate
                    </label>
                    <select
                      id="candidate-select"
                      value={selectedCandidate.id}
                      onChange={(e) => setSelectedCandidateId(e.target.value)}
                      className="h-7 rounded-md border border-slate-700 bg-slate-800/90 px-2 text-[11px] text-slate-100 font-medium focus:outline-none focus:ring-1 focus:ring-teal-400 max-w-[140px] sm:max-w-[205px] truncate"
                    >
                      {state.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleRunGate}
                  disabled={busyAction === 'gate' || !selectedCandidate}
                  className="h-7 px-3 rounded-md accent-cta-amber text-white text-[11px] font-semibold disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {busyAction === 'gate' ? 'Running...' : 'Run Gate'}
                </button>
              </div>
            </header>

            {/* Mobile Drawer */}
            {mobileNavOpen && (
              <div className="fixed inset-0 z-50 lg:hidden flex">
                <div className="w-60 bg-[#0F172A] border-r border-slate-700 p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-sm font-bold text-white">QuantGate</span>
                    <button
                      type="button"
                      onClick={() => setMobileNavOpen(false)}
                      aria-label="Close menu"
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <nav className="space-y-1">
                    {NAV_ITEMS.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          scrollToSection(item.key);
                          setMobileNavOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-md text-xs cursor-pointer ${
                          activeSection === item.key
                            ? 'bg-gradient-to-r from-orange-500/20 to-teal-500/20 text-white font-semibold'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </nav>
                </div>
                <button
                  type="button"
                  className="flex-1 bg-slate-950/60"
                  aria-label="Dismiss menu backdrop"
                  onClick={() => setMobileNavOpen(false)}
                />
              </div>
            )}

            {/* Main Compact Workspace Inside Monitor Screen */}
            {loading || !state || !baseline || !selectedCandidate ? (
              <div className="p-12 text-center text-xs text-slate-300">
                Loading QuantGate telemetry...
              </div>
            ) : (
              <main className="p-3 sm:p-3.5 space-y-2.5">
                {notice && (
                  <div
                    role="status"
                    className={`border rounded-lg px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                      notice.kind === 'ok'
                        ? 'bg-teal-950/70 border-teal-500/40 text-teal-100'
                        : 'bg-orange-950/75 border-orange-500/45 text-orange-100'
                    }`}
                  >
                    <span>{notice.text}</span>
                    <div className="flex items-center gap-3 shrink-0">
                      {notice.actionSection && notice.actionLabel && (
                        <button
                          type="button"
                          onClick={() => scrollToSection(notice.actionSection!)}
                          className="font-semibold underline whitespace-nowrap cursor-pointer"
                        >
                          {notice.actionLabel}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotice(null)}
                        className="font-medium underline whitespace-nowrap cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                {/* Compact Unboxed Metadata Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400 px-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-200">{selectedCandidate.name}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-teal-300">{selectedCandidate.runtimeBackend}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedCandidate.hardwareTarget}</span>
                  </div>
                  <div className="font-mono tabular-nums">
                    {selectedCandidate.profilerSource} · Mirror{' '}
                    <span className="text-orange-300">{(selectedCandidate.mirrorFraction * 100).toFixed(0)}%</span>
                    {' '}· Photos {state.imageInspections.length}
                  </div>
                </div>

                {/* ROW 1 — Hero: Dark 3-Gauge Speedometers + White Card Image Inspector */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5 items-stretch">
                  <div id="speedometers" className="xl:col-span-7 scroll-mt-14">
                    <SpeedometerPanel
                      candidateId={selectedCandidate.id}
                      candidateName={selectedCandidate.name}
                      runtimeBackend={selectedCandidate.runtimeBackend}
                      onStatusChange={setLiveGateStatus}
                    />
                  </div>
                  <div className="xl:col-span-5">
                    <ImageInspectorPanel
                      selectedCandidate={selectedCandidate}
                      inspections={state.imageInspections}
                      onInspectionComplete={handleInspectionComplete}
                    />
                  </div>
                </div>

                {/* ROW 2 — Compact Dark Storage & Quality Water Drops */}
                <ModelWaterDrop
                  candidates={state.candidates}
                  baseline={baseline}
                  selectedCandidateId={selectedCandidate.id}
                  imageInspections={state.imageInspections}
                  onSelectCandidate={setSelectedCandidateId}
                />

                {/* ROW 3 — 3-Column White Card Analytics */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 items-stretch">
                  <GateComparatorChart />
                  <QueueVsGpuChart candidate={selectedCandidate} />
                  <JitterMismatchChart candidate={selectedCandidate} />
                </div>

                {/* ROW 4 — 3-Column White Card Distribution & Accuracy Heatmap */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5 items-stretch">
                  <div className="xl:col-span-4">
                    <LatencyHistogram
                      baseline={baseline}
                      candidate={selectedCandidate}
                      binLabels={state.latencyBinLabels}
                    />
                  </div>
                  <div className="xl:col-span-4">
                    <VramTradeoffChart
                      candidates={state.candidates}
                      selectedId={selectedCandidate.id}
                      onSelect={setSelectedCandidateId}
                    />
                  </div>
                  <div className="xl:col-span-4">
                    <SliceHeatmap
                      candidates={state.candidates}
                      selectedCandidateId={selectedCandidate.id}
                      onSelectCell={(candId, slice) => {
                        setSelectedCandidateId(candId);
                        setDiffSliceFilter(slice);
                        setDiffOnlyFailures(false);
                        scrollToSection('diffs');
                      }}
                    />
                  </div>
                </div>

                {/* ROW 5 — Compact White Card Operations: Shadow / Gate / Runtime Matrix */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5 items-stretch">
                  <section
                    id="shadow"
                    className="xl:col-span-4 bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col gap-2.5 scroll-mt-14"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-[13px] font-semibold text-slate-900">Shadow Traffic &amp; Replay</h2>
                      <span className="font-mono text-[10px] text-slate-500">{state.shadowRecords.length} recs</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 space-y-1.5">
                        <div className="flex items-center justify-between text-[10.5px]">
                          <span className="font-semibold text-slate-700">Mirror</span>
                          <span className="font-mono font-bold text-teal-700 tabular-nums">
                            {(Math.min(0.5, mirrorDraft) * 100).toFixed(0)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={0.5}
                          step={0.05}
                          value={Math.min(0.5, mirrorDraft)}
                          onChange={(e) => setMirrorDraft(Number(e.target.value))}
                          className="w-full accent-teal-600"
                          aria-label="Shadow mirror fraction (0% to 50%)"
                        />
                        <button
                          type="button"
                          onClick={handleUpdateMirror}
                          disabled={busyAction === 'mirror' || selectedCandidate.isBaseline}
                          className="w-full h-6 rounded bg-slate-900 text-white text-[10px] font-medium hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
                        >
                          {selectedCandidate.isBaseline ? 'Baseline' : busyAction === 'mirror' ? 'Saving...' : 'Save Rate'}
                        </button>
                      </div>

                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-1 text-[10px] text-slate-700">
                          <label className="flex items-center gap-1">
                            Qty
                            <input
                              type="number"
                              min={1}
                              max={25}
                              value={replayCount}
                              onChange={(e) => setReplayCount(Number(e.target.value))}
                              className="w-10 h-5 px-1 border border-slate-300 rounded font-mono text-[10px] tabular-nums bg-white"
                            />
                          </label>
                          <label className="flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={hardNegativeOnly}
                              onChange={(e) => setHardNegativeOnly(e.target.checked)}
                              className="accent-orange-500"
                            />
                            Hard
                          </label>
                        </div>
                        <button
                          type="button"
                          onClick={handleReplayBatch}
                          disabled={busyAction === 'replay'}
                          className="w-full h-6 rounded accent-cta-amber text-white text-[10px] font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer mt-2"
                        >
                          <Play className="w-2.5 h-2.5" />
                          {busyAction === 'replay' ? 'Running...' : 'Replay'}
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-[140px] overflow-y-auto border border-slate-100 rounded-md flex-1">
                      <table className="w-full text-[10px] border-collapse">
                        <thead className="sticky top-0 bg-slate-50">
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="text-left font-medium py-1 px-2">Req</th>
                            <th className="text-right font-medium py-1 px-1.5">Ctrl</th>
                            <th className="text-right font-medium py-1 px-1.5">Shad</th>
                            <th className="text-left font-medium py-1 px-2">Parity</th>
                          </tr>
                        </thead>
                        <tbody>
                          {state.shadowRecords.slice(0, 8).map((rec) => (
                            <tr
                              key={rec.id}
                              onClick={() => setSelectedDiffId(rec.id)}
                              className={`border-b border-slate-100 last:border-b-0 cursor-pointer ${
                                selectedDiffId === rec.id ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-1 px-2 font-mono text-slate-700 truncate max-w-[100px]">{rec.requestId}</td>
                              <td className="py-1 px-1.5 text-right font-mono tabular-nums">{rec.controlLatencyMs.toFixed(0)}ms</td>
                              <td className="py-1 px-1.5 text-right font-mono tabular-nums">{rec.treatmentLatencyMs.toFixed(0)}ms</td>
                              <td className={`py-1 px-2 font-semibold ${rec.exactMatch && rec.schemaValid ? 'text-teal-700' : 'text-orange-700'}`}>
                                {!rec.schemaValid ? 'Schema' : !rec.negationPreserved ? 'Neg' : rec.exactMatch ? 'OK' : 'Diff'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section
                    id="gate"
                    className="xl:col-span-4 bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col gap-2 scroll-mt-14"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-[13px] font-semibold text-slate-900">Release Gate &amp; Policy</h2>
                        <p className="text-[10px] text-slate-500">
                          {latestEvaluation ? formatTimestamp(latestEvaluation.evaluatedAt) : 'Not evaluated yet'}
                        </p>
                      </div>
                      {latestEvaluation && (
                        <span
                          className={`text-[11px] font-bold font-mono ${
                            latestEvaluation.verdict === 'PASS' ? 'text-teal-700' : 'text-orange-700'
                          }`}
                        >
                          {latestEvaluation.verdict}
                        </span>
                      )}
                    </div>

                    {latestEvaluation ? (
                      <div className="overflow-x-auto max-h-[118px] overflow-y-auto border border-slate-100 rounded-md">
                        <table className="w-full text-[10px] border-collapse">
                          <tbody>
                            {latestEvaluation.checks.map((chk) => (
                              <tr key={chk.metric} className="border-b border-slate-100 last:border-b-0">
                                <td className="py-1 px-2 text-slate-700 font-medium">{chk.label}</td>
                                <td className="py-1 px-1.5 text-right font-mono tabular-nums text-slate-900">
                                  {chk.actual}{chk.unit}
                                </td>
                                <td className={`py-1 px-2 text-right font-semibold ${chk.passed ? 'text-teal-700' : 'text-orange-700'}`}>
                                  {chk.passed ? 'Pass' : 'Fail'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-center text-[10.5px] text-slate-500">
                        Click <strong>Run Gate</strong> to check {selectedCandidate.name}.
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handlePromote}
                        disabled={
                          busyAction === 'promote' ||
                          selectedCandidate.isBaseline ||
                          (latestEvaluation?.candidateModelId === selectedCandidate.id &&
                            latestEvaluation.verdict === 'BLOCKED') ||
                          liveGateStatus === 'BLOCKED — ROLLBACK'
                        }
                        className="flex-1 h-7 px-3 rounded-md bg-teal-600 text-white text-[10.5px] font-semibold hover:bg-teal-700 disabled:opacity-45 cursor-pointer"
                      >
                        Promote
                      </button>
                      <button
                        type="button"
                        onClick={handleRollback}
                        disabled={busyAction === 'rollback' || selectedCandidate.isBaseline}
                        className="h-7 inline-flex items-center gap-1 px-3 rounded-md border border-slate-300 bg-white text-slate-700 text-[10.5px] font-medium hover:bg-slate-50 disabled:opacity-45 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Rollback
                      </button>
                    </div>

                    {thresholdDraft && (
                      <div className="pt-1.5 border-t border-slate-100 grid grid-cols-4 gap-1.5 text-[9.5px] mt-auto">
                        <label>
                          <span className="text-slate-500 block">Neg F1</span>
                          <input
                            type="number"
                            step="0.005"
                            min="0"
                            max="1"
                            value={thresholdDraft.minNegationF1}
                            onChange={(e) => setThresholdDraft({ ...thresholdDraft, minNegationF1: Number(e.target.value) })}
                            className="w-full h-6 px-1.5 border border-slate-300 rounded font-mono tabular-nums"
                          />
                        </label>
                        <label>
                          <span className="text-slate-500 block">Max KL</span>
                          <input
                            type="number"
                            step="0.005"
                            min="0.001"
                            value={thresholdDraft.maxKlDivergence}
                            onChange={(e) => setThresholdDraft({ ...thresholdDraft, maxKlDivergence: Number(e.target.value) })}
                            className="w-full h-6 px-1.5 border border-slate-300 rounded font-mono tabular-nums"
                          />
                        </label>
                        <label>
                          <span className="text-slate-500 block">Schema</span>
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={thresholdDraft.maxSchemaViolations}
                            onChange={(e) => setThresholdDraft({ ...thresholdDraft, maxSchemaViolations: Number(e.target.value) })}
                            className="w-full h-6 px-1.5 border border-slate-300 rounded font-mono tabular-nums"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={handleSaveThresholds}
                          disabled={busyAction === 'thresholds'}
                          className="self-end h-6 px-2 rounded bg-slate-900 text-white text-[10px] font-medium hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </section>

                  <div className="xl:col-span-4 bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col">
                    <div className="flex items-baseline justify-between gap-2 mb-2">
                      <h3 className="text-[13px] font-semibold text-slate-900">
                        AMD ROCm Runtime Matrix
                      </h3>
                      <span className="text-[10px] text-slate-500">Click row to switch</span>
                    </div>
                    <div className="overflow-x-auto flex-1">
                      <table className="w-full text-[10.5px] border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="text-left font-medium py-1 pr-2">Model</th>
                            <th className="text-right font-medium py-1 px-1">VRAM</th>
                            <th className="text-right font-medium py-1 px-1">p99</th>
                            <th className="text-right font-medium py-1 px-1">Neg</th>
                            <th className="text-left font-medium py-1 pl-2">State</th>
                          </tr>
                        </thead>
                        <tbody>
                          {state.candidates.map((c) => (
                            <tr
                              key={c.id}
                              onClick={() => setSelectedCandidateId(c.id)}
                              className={`border-b border-slate-100 last:border-b-0 cursor-pointer transition-colors ${
                                c.id === selectedCandidate.id ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-1.5 pr-2 font-medium text-slate-900">
                                <div className="truncate max-w-[125px]">{c.name.replace('AttrExtract-7B ', '')}</div>
                                <div className="font-mono text-[9px] text-slate-400">{c.runtimeBackend}</div>
                              </td>
                              <td className="py-1.5 px-1 text-right font-mono tabular-nums">{c.vramGb.toFixed(1)}G</td>
                              <td className="py-1.5 px-1 text-right font-mono tabular-nums">{c.p99Ms.toFixed(0)}ms</td>
                              <td className="py-1.5 px-1 text-right font-mono tabular-nums">{(c.negationF1 * 100).toFixed(1)}%</td>
                              <td className={`py-1.5 pl-2 font-semibold ${formatStatusColor(c.status)}`}>
                                {formatStatusLabel(c.status)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* ROW 6 — Compact White Card Records: Diffs & Audit Logs */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5 items-stretch">
                  <section
                    id="diffs"
                    className="xl:col-span-7 bg-white border border-white/80 rounded-xl p-3.5 shadow-sm space-y-2.5 scroll-mt-14"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-[13px] font-semibold text-slate-900">SKU &amp; Photo Diffs</h2>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="search"
                          placeholder="Search..."
                          value={diffSearch}
                          onChange={(e) => setDiffSearch(e.target.value)}
                          className="h-6 px-2 border border-slate-300 rounded text-[10.5px] w-32"
                        />
                        <select
                          value={diffSliceFilter}
                          onChange={(e) => setDiffSliceFilter(e.target.value as 'all' | ConstraintSlice)}
                          className="h-6 px-1.5 border border-slate-300 rounded text-[10.5px] bg-white"
                        >
                          <option value="all">All slices</option>
                          {(Object.keys(SLICE_NAMES) as ConstraintSlice[]).map((slice) => (
                            <option key={slice} value={slice}>
                              {SLICE_NAMES[slice]}
                            </option>
                          ))}
                        </select>
                        <label className="text-[10.5px] text-slate-600 flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={diffOnlyFailures}
                            onChange={(e) => setDiffOnlyFailures(e.target.checked)}
                            className="accent-orange-500"
                          />
                          Fails
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start">
                      <div className="md:col-span-5 border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-[220px] overflow-y-auto">
                        {filteredDiffs.length === 0 ? (
                          <div className="p-3 text-[11px] text-slate-500">No matching records.</div>
                        ) : (
                          filteredDiffs.map((rec) => {
                            const active = activeDiff?.id === rec.id;
                            const isFail = !rec.exactMatch || !rec.schemaValid || !rec.negationPreserved;
                            return (
                              <button
                                key={rec.id}
                                type="button"
                                onClick={() => setSelectedDiffId(rec.id)}
                                className={`w-full text-left px-2.5 py-2 transition-colors cursor-pointer ${
                                  active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono text-[10.5px] font-semibold text-slate-900">
                                    {rec.skuId}
                                  </span>
                                  <span className={`text-[9.5px] font-semibold ${isFail ? 'text-orange-700' : 'text-teal-700'}`}>
                                    {!rec.schemaValid ? 'Schema' : !rec.negationPreserved ? 'Neg Drop' : isFail ? 'Diff' : 'OK'}
                                  </span>
                                </div>
                                <div className="text-[11px] font-medium text-slate-800 truncate">{rec.title}</div>
                              </button>
                            );
                          })
                        )}
                      </div>

                      <div className="md:col-span-7 border border-slate-200 rounded-lg p-2.5 space-y-2">
                        {activeDiff ? (
                          <>
                            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                              <div className="min-w-0">
                                <div className="text-[11.5px] font-semibold text-slate-900 truncate">
                                  {activeDiff.skuId} — {activeDiff.title}
                                </div>
                                <div className="text-[9.5px] font-mono text-slate-500">
                                  {activeDiff.requestId} · {activeDiff.controlLatencyMs} → {activeDiff.treatmentLatencyMs} ms
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const cmd = formatPytestReplayCommand(
                                    activeDiff.requestId,
                                    activeDiff.skuId,
                                    activeDiff.constraintSlice
                                  );
                                  try {
                                    await navigator.clipboard.writeText(cmd);
                                    setCopiedDiffId(activeDiff.id);
                                    if (copyTimerRef.current !== null) {
                                      window.clearTimeout(copyTimerRef.current);
                                    }
                                    copyTimerRef.current = window.setTimeout(() => setCopiedDiffId(''), 1600);
                                  } catch {
                                    setCopiedDiffId('');
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-white text-[10px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                              >
                                {copiedDiffId === activeDiff.id ? (
                                  <Check className="w-2.5 h-2.5 text-teal-700" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" />
                                )}
                                {copiedDiffId === activeDiff.id ? 'Copied' : 'pytest'}
                              </button>
                            </div>
                            {activeDiff.diffSummary.length > 0 && (
                              <div className="bg-orange-50 border border-orange-200 rounded px-2 py-1 text-[10px] font-mono text-orange-900">
                                {activeDiff.diffSummary.join(' · ')}
                              </div>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <pre className="bg-slate-50 border border-slate-200 rounded p-2 text-[9.5px] font-mono overflow-x-auto max-h-[125px] text-slate-800">
                                {JSON.stringify(activeDiff.controlOutput, null, 2)}
                              </pre>
                              <pre
                                className={`border rounded p-2 text-[9.5px] font-mono overflow-x-auto max-h-[125px] ${
                                  activeDiff.exactMatch && activeDiff.schemaValid
                                    ? 'bg-teal-50/40 border-teal-200 text-slate-800'
                                    : 'bg-orange-50/40 border-orange-200 text-slate-900'
                                }`}
                              >
                                {JSON.stringify(activeDiff.treatmentOutput, null, 2)}
                              </pre>
                            </div>
                          </>
                        ) : (
                          <div className="text-[11px] text-slate-500 py-8 text-center">
                            Select a record to inspect diffs.
                          </div>
                        )}
                      </div>
                    </div>
                  </section>

                  <section
                    id="audit"
                    className="xl:col-span-5 bg-white border border-white/80 rounded-xl p-3.5 shadow-sm flex flex-col gap-2 scroll-mt-14"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-[13px] font-semibold text-slate-900">Audit Logs</h2>
                      <span className="font-mono text-[10px] text-slate-500">{state.auditLogs.length} events</span>
                    </div>
                    <div className="overflow-x-auto max-h-[220px] overflow-y-auto flex-1 border border-slate-100 rounded-md">
                      <table className="w-full text-[10px] border-collapse">
                        <thead className="sticky top-0 bg-slate-50">
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="text-left font-medium py-1 px-2">Action</th>
                            <th className="text-left font-medium py-1 px-1.5">Model</th>
                            <th className="text-left font-medium py-1 px-2">Details</th>
                          </tr>
                        </thead>
                        <tbody>
                          {state.auditLogs.map((log) => (
                            <tr key={log.id} className="border-b border-slate-100 last:border-b-0 align-top">
                              <td className="py-1.5 px-2 whitespace-nowrap">
                                <div
                                  className={`font-mono font-semibold text-[9.5px] ${
                                    log.action === 'BLOCKED' || log.action === 'ROLLED_BACK'
                                      ? 'text-orange-700'
                                      : log.action === 'PROMOTED'
                                        ? 'text-teal-700'
                                        : log.action === 'IMAGE_INSPECTED'
                                          ? 'text-sky-700'
                                          : 'text-slate-700'
                                  }`}
                                >
                                  {log.action}
                                </div>
                                <div className="text-[9px] text-slate-400 font-mono">
                                  {formatTimestamp(log.createdAt)}
                                </div>
                              </td>
                              <td className="py-1.5 px-1.5 font-mono text-[9.5px] text-slate-600 whitespace-nowrap">
                                {log.candidateModelId}
                              </td>
                              <td className="py-1.5 px-2 text-slate-700 leading-snug">{log.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              </main>
            )}
          </div>

          {/* Minimal Sleek Silver Monitor Chin Bar */}
          <div className="h-5 flex items-center justify-center">
            <span className="w-8 h-[2.5px] rounded-full bg-slate-500/45" aria-hidden="true" />
          </div>
        </div>

        {/* Sleek Brushed-Silver Monitor Stand Neck & Base */}
        <div className="hidden sm:flex flex-col items-center pointer-events-none select-none" aria-hidden="true">
          <div className="silver-monitor-neck w-28 h-6 rounded-b-sm" />
          <div className="silver-monitor-base w-64 h-3 rounded-full -mt-0.5" />
        </div>
      </div>
    </div>
  );
}
