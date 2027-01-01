import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { GateApiService } from './services/gate-api.service';
import { SpeedometerPanelComponent } from './components/speedometer-panel.component';
import { ModelWaterDropComponent } from './components/model-water-drop.component';
import {
  FailingSkuArtifact,
  LatencyRollup,
  ModelCandidate,
} from './models/telemetry.models';

type ConsoleTab = 'speedometers' | 'failures' | 'mirror';

@Component({
  selector: 'qg-root',
  standalone: true,
  imports: [CommonModule, FormsModule, SpeedometerPanelComponent, ModelWaterDropComponent],
  template: `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">QuantGate</div>
        <nav class="nav">
          <button
            type="button"
            class="nav-item"
            [class.active]="activeTab() === 'speedometers'"
            (click)="setTab('speedometers')"
          >
            Speedometers
          </button>
          <button
            type="button"
            class="nav-item"
            [class.active]="activeTab() === 'mirror'"
            (click)="setTab('mirror')"
          >
            Shadow Mirror
          </button>
          <button
            type="button"
            class="nav-item"
            [class.active]="activeTab() === 'failures'"
            (click)="setTab('failures')"
          >
            Failing SKUs
          </button>
        </nav>
      </aside>

      <div class="workspace">
        <header class="topbar">
          <span class="crumb">Quantization &amp; Shadow-Test Gate / E-Commerce Extraction</span>
          <div class="actions">
            <select
              class="select"
              [ngModel]="selectedCandidateId()"
              (ngModelChange)="onSelectCandidate($event)"
            >
              @for (c of candidates(); track c.id) {
                <option [value]="c.id">{{ c.name }}</option>
              }
            </select>
            <button type="button" class="primary-btn" (click)="refreshAll()">
              Refresh Telemetry
            </button>
          </div>
        </header>

        <main class="content">
          @if (errorMessage()) {
            <div class="panel error-banner">{{ errorMessage() }}</div>
          }

          @if (activeTab() === 'speedometers') {
            <qg-speedometer-panel [candidateId]="selectedCandidateId()"></qg-speedometer-panel>
            <qg-model-water-drop
              [candidates]="candidates()"
              [selectedCandidateId]="selectedCandidateId()"
              (selectCandidate)="onSelectCandidate($event)"
            ></qg-model-water-drop>
            <section class="kpi-grid">
              <div class="panel kpi">
                <div class="kpi-label">VRAM Footprint</div>
                <div class="kpi-value mono">{{ selectedCandidate()?.vram_gb ?? '—' }} GB</div>
              </div>
              <div class="panel kpi">
                <div class="kpi-label">Tokens / Watt</div>
                <div class="kpi-value mono">{{ selectedCandidate()?.tokens_per_watt ?? '—' }}</div>
              </div>
              <div class="panel kpi">
                <div class="kpi-label">Treatment p99</div>
                <div class="kpi-value mono">{{ selectedRollup()?.treatment_p99_ms ?? '—' }} ms</div>
              </div>
              <div class="panel kpi">
                <div class="kpi-label">Schema Violations</div>
                <div class="kpi-value mono">{{ selectedRollup()?.schema_violations ?? 0 }}</div>
              </div>
            </section>

            <section class="panel table-panel">
              <h2>Latency &amp; Hardware Rollups</h2>
              <table>
                <thead>
                  <tr>
                    <th>Candidate</th>
                    <th>Backend</th>
                    <th class="num">p50 (ms)</th>
                    <th class="num">p95 (ms)</th>
                    <th class="num">p99 (ms)</th>
                    <th class="num">TTFT p99</th>
                    <th class="num">KL Drift</th>
                    <th class="num">p99 Gain</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of rollups(); track row.candidate_model_id) {
                    <tr>
                      <td>{{ row.candidate_name }}</td>
                      <td class="mono">{{ row.runtime_backend }}</td>
                      <td class="num mono">{{ row.treatment_p50_ms }}</td>
                      <td class="num mono">{{ row.treatment_p95_ms }}</td>
                      <td class="num mono">{{ row.treatment_p99_ms }}</td>
                      <td class="num mono">{{ row.ttft_p99_ms }}</td>
                      <td class="num mono">{{ row.mean_kl_divergence }}</td>
                      <td class="num mono">{{ row.p99_improvement_pct }}%</td>
                    </tr>
                  }
                </tbody>
              </table>
            </section>
          }

          @if (activeTab() === 'mirror') {
            <section class="panel mirror-panel">
              <h2>Live Shadow Mirror Fraction</h2>
              <p class="muted">
                Asynchronously mirrors production checkout attribute extraction requests to
                {{ selectedCandidate()?.name }} without blocking synchronous latency.
              </p>
              <div class="slider-row">
                <input
                  type="range"
                  min="0"
                  max="0.5"
                  step="0.05"
                  [ngModel]="mirrorFraction()"
                  (ngModelChange)="mirrorFraction.set(+$event)"
                />
                <span class="mono">{{ (mirrorFraction() * 100).toFixed(0) }}%</span>
                <button type="button" class="primary-btn" (click)="applyMirrorFraction()">
                  Apply Mirror Rate
                </button>
              </div>
              @if (mirrorSavedMessage()) {
                <p class="saved-msg">{{ mirrorSavedMessage() }}</p>
              }
            </section>
          }

          @if (activeTab() === 'failures') {
            <section class="panel table-panel">
              <h2>Failing SKU Artifacts</h2>
              @if (failures().length === 0) {
                <p class="muted">No failing SKU regressions recorded for this candidate.</p>
              } @else {
                <table>
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Slice</th>
                      <th>Schema</th>
                      <th>Negation</th>
                      <th class="num">KL</th>
                      <th>Diffs</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (f of failures(); track f.sku_id + f.recorded_at) {
                      <tr>
                        <td class="mono">{{ f.sku_id }}</td>
                        <td>{{ f.constraint_slice }}</td>
                        <td>{{ f.schema_valid ? 'Valid' : 'Invalid' }}</td>
                        <td>{{ f.negation_preserved ? 'Preserved' : 'Dropped' }}</td>
                        <td class="num mono">{{ f.kl_divergence }}</td>
                        <td class="mono">{{ f.diff_summary.join('; ') }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              }
            </section>
          }
        </main>
      </div>
    </div>
  `,
  styles: [
    `
      .shell { display: flex; min-height: 100vh; }
      .sidebar { width: 224px; background: #fff; border-right: 1px solid #e2e8f0; padding: 20px 14px; }
      .brand { font-size: 18px; font-weight: 700; letter-spacing: -0.02em; padding: 0 10px 20px; }
      .nav { display: flex; flex-direction: column; gap: 4px; }
      .nav-item { text-align: left; background: transparent; border: none; border-radius: 6px; padding: 9px 10px; font: inherit; font-size: 14px; color: #475569; cursor: pointer; }
      .nav-item.active { background: #eff6ff; color: #1d4ed8; font-weight: 600; }
      .workspace { flex: 1; min-width: 0; display: flex; flex-direction: column; }
      .topbar { height: 56px; background: #fff; border-bottom: 1px solid #e2e8f0; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; gap: 24px; }
      .crumb { font-size: 13px; color: #475569; white-space: nowrap; }
      .actions { display: flex; align-items: center; gap: 10px; }
      .select { height: 34px; padding: 0 10px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; font: inherit; font-size: 13px; }
      .primary-btn { height: 34px; padding: 0 14px; border: none; border-radius: 6px; background: #0f172a; color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; }
      .content { padding: 24px; display: flex; flex-direction: column; gap: 20px; }
      .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
      .kpi { padding: 16px; }
      .kpi-label { font-size: 12px; color: #475569; margin-bottom: 6px; }
      .kpi-value { font-size: 24px; font-weight: 600; }
      .table-panel, .mirror-panel { padding: 20px; overflow-x: auto; }
      h2 { margin: 0 0 14px; font-size: 16px; font-weight: 600; }
      table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 680px; }
      th, td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; text-align: left; }
      th.num, td.num { text-align: right; }
      .slider-row { display: flex; align-items: center; gap: 16px; margin-top: 12px; }
      .muted { color: #475569; font-size: 14px; margin: 0; }
      .saved-msg { color: #15803d; font-size: 13px; margin-top: 10px; }
      .error-banner { padding: 12px 16px; color: #b91c1c; border-color: #fecaca; background: #fef2f2; font-size: 13px; }
    `,
  ],
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly api = inject(GateApiService);

  readonly activeTab = signal<ConsoleTab>('speedometers');
  readonly candidates = signal<ModelCandidate[]>([]);
  readonly rollups = signal<LatencyRollup[]>([]);
  readonly failures = signal<FailingSkuArtifact[]>([]);
  readonly selectedCandidateId = signal<string>('fp8-migraphx');
  readonly mirrorFraction = signal<number>(0.15);
  readonly errorMessage = signal<string>('');
  readonly mirrorSavedMessage = signal<string>('');

  readonly selectedCandidate = computed(() =>
    this.candidates().find((c: ModelCandidate) => c.id === this.selectedCandidateId()) ?? null
  );

  readonly selectedRollup = computed(() =>
    this.rollups().find((r: LatencyRollup) => r.candidate_model_id === this.selectedCandidateId()) ?? null
  );

  private readonly onHashChange = (): void => {
    const raw = window.location.hash.replace(/^#/, '').trim().toLowerCase();
    if (raw === 'speedometers' || raw === 'mirror' || raw === 'failures') {
      this.activeTab.set(raw);
    }
  };

  ngOnInit(): void {
    this.onHashChange();
    window.addEventListener('hashchange', this.onHashChange);
    this.refreshAll();
  }

  ngOnDestroy(): void {
    window.removeEventListener('hashchange', this.onHashChange);
  }

  setTab(tab: ConsoleTab): void {
    this.activeTab.set(tab);
    window.location.hash = tab;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  onSelectCandidate(id: string): void {
    this.selectedCandidateId.set(id);
    this.errorMessage.set('');
    this.mirrorSavedMessage.set('');
    this.loadFailures(id);
  }

  refreshAll(): void {
    this.errorMessage.set('');
    this.api.listCandidates().subscribe({
      next: (list: ModelCandidate[]) => {
        this.candidates.set(list);
        if (list.length > 0 && !list.some((c: ModelCandidate) => c.id === this.selectedCandidateId())) {
          this.selectedCandidateId.set(list[0].id);
        }
        this.loadFailures(this.selectedCandidateId());
      },
      error: () => this.errorMessage.set('Could not load model candidates from FastAPI backend.'),
    });
    this.api.getLatencyRollups().subscribe({
      next: (rows: LatencyRollup[]) => this.rollups.set(rows),
      error: () => this.errorMessage.set('Could not load latency rollups from FastAPI backend.'),
    });
  }

  applyMirrorFraction(): void {
    this.errorMessage.set('');
    this.mirrorSavedMessage.set('');
    const clamped = Math.min(0.5, Math.max(0, Number(this.mirrorFraction())));
    this.mirrorFraction.set(clamped);
    this.api.updateMirrorFraction(this.selectedCandidateId(), clamped).subscribe({
      next: (res: { candidate_model_id: string; mirror_fraction: number }) =>
        this.mirrorSavedMessage.set(
          `Updated mirror fraction for ${res.candidate_model_id} to ${(res.mirror_fraction * 100).toFixed(0)}%.`
        ),
      error: () => this.errorMessage.set('Failed to update shadow mirror fraction in Redis.'),
    });
  }

  private loadFailures(candidateId: string): void {
    this.api.listFailures(candidateId).subscribe({
      next: (rows: FailingSkuArtifact[]) => this.failures.set(rows),
      error: () => this.failures.set([]),
    });
  }
}
