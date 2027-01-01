import { CommonModule } from '@angular/common';
import {
  Component,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  SimpleChanges,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { GateApiService } from '../services/gate-api.service';
import {
  FailingRequestItem,
  GateMetricsSnapshot,
} from '../models/telemetry.models';

type GaugeZone = 'green' | 'amber' | 'red';

@Component({
  selector: 'qg-speedometer-panel',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="panel gauge-panel">
      <div class="header-row">
        <div class="status-cluster">
          <span class="status-pill" [class]="statusClass()">
            {{ overallStatus() }}
          </span>
          <span class="heartbeat" [class.stale]="isStale()">
            <span class="dot"></span>
            {{ isStale() ? 'Stale' : 'Live' }}
          </span>
        </div>
        <select class="select" [ngModel]="mode()" (ngModelChange)="setMode($event)">
          <option value="live">Live API (2s poll)</option>
          <option value="mock_healthy">Mock: Healthy</option>
          <option value="mock_degraded">Mock: Degraded</option>
          <option value="mock_blocked">Mock: Blocked</option>
          <option value="mock_stale">Mock: Stale (&gt;5s)</option>
        </select>
      </div>

      @if (snapshot(); as s) {
        <div class="gauge-grid">
          <button
            type="button"
            class="gauge-card"
            [class]="latencyZone()"
            (click)="latencyZone() !== 'green' && openDrawer('latency')"
          >
            <div class="g-title">Latency (p99)</div>
            <svg viewBox="0 0 220 124" class="gauge-svg">
              <path d="M 30 104 A 80 80 0 0 1 190 104" fill="none" stroke="#e2e8f0" stroke-width="14" />
              <g [style.transform]="'rotate(' + latencyAngle() + 'deg)'" class="needle">
                <line x1="110" y1="104" x2="110" y2="36" stroke="#0f172a" stroke-width="2.5" stroke-linecap="round" />
              </g>
              <circle cx="110" cy="104" r="5" fill="#0f172a" />
            </svg>
            <div class="g-val mono">{{ s.shadow_p99_ms }} ms</div>
            <div class="g-sub mono">{{ (s.shadow_p99_ms / (s.control_p99_ms || 1)).toFixed(2) }}x control</div>
          </button>

          <button
            type="button"
            class="gauge-card"
            [class]="accuracyZone()"
            (click)="accuracyZone() !== 'green' && openDrawer('accuracy')"
          >
            <div class="g-title">Accuracy / Rule Health</div>
            <svg viewBox="0 0 220 124" class="gauge-svg">
              <path d="M 30 104 A 80 80 0 0 1 190 104" fill="none" stroke="#e2e8f0" stroke-width="14" />
              <g [style.transform]="'rotate(' + accuracyAngle() + 'deg)'" class="needle">
                <line x1="110" y1="104" x2="110" y2="36" stroke="#0f172a" stroke-width="2.5" stroke-linecap="round" />
              </g>
              <circle cx="110" cy="104" r="5" fill="#0f172a" />
            </svg>
            <div class="g-val mono">{{ s.accuracy_pct }}%</div>
            <div class="g-sub">Negation {{ s.negation_pass_pct }}% · Schema {{ s.schema_valid_pct }}%</div>
          </button>

          <button
            type="button"
            class="gauge-card"
            [class]="efficiencyZone()"
            (click)="efficiencyZone() !== 'green' && openDrawer('efficiency')"
          >
            <div class="g-title">VRAM Saved</div>
            <svg viewBox="0 0 220 124" class="gauge-svg">
              <path d="M 30 104 A 80 80 0 0 1 190 104" fill="none" stroke="#e2e8f0" stroke-width="14" />
              <g [style.transform]="'rotate(' + efficiencyAngle() + 'deg)'" class="needle">
                <line x1="110" y1="104" x2="110" y2="36" stroke="#0f172a" stroke-width="2.5" stroke-linecap="round" />
              </g>
              <circle cx="110" cy="104" r="5" fill="#0f172a" />
            </svg>
            <div class="g-val mono">+{{ s.vram_saved_pct }}%</div>
            <div class="g-sub mono">Throughput +{{ s.throughput_gain_pct }}%</div>
          </button>
        </div>

        <div class="readout-row mono">
          <span>Control p99: <strong>{{ s.control_p99_ms }} ms</strong></span>
          <span>Shadow p99: <strong>{{ s.shadow_p99_ms }} ms</strong></span>
          <span>Samples: <strong>{{ s.sample_count }}</strong></span>
          <span>Errors/Timeouts: <strong>{{ s.error_timeout_count }}</strong></span>
          <span>Active Shadow: <strong>{{ s.active_shadow_pct }}%</strong></span>
        </div>
      }
    </section>

    @if (drawerCategory()) {
      <div class="drawer-backdrop" (click)="drawerCategory.set(null)">
        <aside class="drawer" (click)="$event.stopPropagation()">
          <div class="drawer-head">
            <h3>Mismatch Diff Drawer</h3>
            <button type="button" (click)="drawerCategory.set(null)">Close</button>
          </div>
          @for (req of drawerItems(); track req.request_id) {
            <div class="diff-card">
              <div class="diff-head">
                <span class="mono"><strong>{{ req.request_id }}</strong> · {{ req.sku_id }}</span>
                <button type="button" class="copy-btn" (click)="copyReplay(req)">
                  {{ copiedReqId() === req.request_id ? 'Copied!' : 'Copy pytest Replay' }}
                </button>
              </div>
              <div class="diff-reason">{{ req.reason }}</div>
            </div>
          }
        </aside>
      </div>
    }
  `,
  styles: [
    `
      .gauge-panel { padding: 20px; display: flex; flex-direction: column; gap: 16px; }
      .header-row { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
      .status-cluster { display: flex; align-items: center; gap: 12px; }
      .status-pill { padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; border: 1px solid; font-family: 'IBM Plex Mono', monospace; }
      .status-pill.pass { background: #ecfdf5; border-color: #6ee7b7; color: #065f46; }
      .status-pill.warn { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
      .status-pill.fail { background: #fef2f2; border-color: #fca5a5; color: #991b1b; }
      .heartbeat { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #15803d; font-weight: 600; }
      .heartbeat.stale { color: #b91c1c; }
      .dot { width: 8px; height: 8px; border-radius: 999px; background: currentColor; }
      .gauge-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
      .gauge-card { text-align: center; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; cursor: pointer; font: inherit; }
      .gauge-card.amber { border-color: #f59e0b; background: #fffbeb; }
      .gauge-card.red { border-color: #ef4444; background: #fef2f2; }
      .gauge-svg { width: 100%; max-width: 210px; }
      .needle { transform-origin: 110px 104px; transition: transform 420ms cubic-bezier(0.16, 1, 0.3, 1); }
      .g-title { font-size: 13px; font-weight: 600; }
      .g-val { font-size: 20px; font-weight: 600; margin-top: 4px; }
      .g-sub { font-size: 11px; color: #475569; margin-top: 2px; }
      .readout-row { display: flex; flex-wrap: wrap; gap: 18px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 12px; }
      .select { height: 32px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; }
      .drawer-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.3); display: flex; justify-content: flex-end; z-index: 40; }
      .drawer { width: 420px; max-width: 100%; background: #fff; height: 100%; padding: 20px; overflow-y: auto; border-left: 1px solid #e2e8f0; }
      .drawer-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
      .diff-card { border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; margin-bottom: 10px; font-size: 12px; }
      .diff-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
      .copy-btn { padding: 3px 8px; border: 1px solid #cbd5e1; border-radius: 4px; background: #fff; font: inherit; font-size: 11px; cursor: pointer; }
      .diff-reason { color: #b91c1c; margin-top: 6px; font-family: 'IBM Plex Mono', monospace; }
    `,
  ],
})
export class SpeedometerPanelComponent implements OnInit, OnChanges, OnDestroy {
  @Input() candidateId = 'fp8-migraphx';

  private readonly api = inject(GateApiService);
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private activeSub: Subscription | null = null;

  readonly mode = signal<string>('live');
  readonly snapshot = signal<GateMetricsSnapshot | null>(null);
  readonly nowMs = signal<number>(Date.now());
  readonly drawerCategory = signal<string | null>(null);
  readonly copiedReqId = signal<string>('');

  readonly isStale = computed(() => {
    const s = this.snapshot();
    if (!s) return true;
    const ts = Date.parse(s.updated_at);
    return !Number.isFinite(ts) || this.nowMs() - ts > 5000;
  });

  readonly latencyZone = computed<GaugeZone>(() => {
    const s = this.snapshot();
    if (!s || s.control_p99_ms <= 0) return 'red';
    const ratio = s.shadow_p99_ms / s.control_p99_ms;
    if (ratio <= 0.85) return 'green';
    if (ratio <= 1.0) return 'amber';
    return 'red';
  });

  readonly accuracyZone = computed<GaugeZone>(() => {
    const s = this.snapshot();
    if (!s) return 'red';
    if (s.accuracy_pct >= 98) return 'green';
    if (s.accuracy_pct >= 95) return 'amber';
    return 'red';
  });

  readonly efficiencyZone = computed<GaugeZone>(() => {
    const s = this.snapshot();
    if (!s) return 'red';
    if (s.vram_saved_pct >= 25) return 'green';
    if (s.vram_saved_pct >= 10) return 'amber';
    return 'red';
  });

  readonly overallStatus = computed(() => {
    const zones = [this.latencyZone(), this.accuracyZone(), this.efficiencyZone()];
    if (zones.includes('red')) return 'BLOCKED — ROLLBACK';
    if (zones.includes('amber')) return 'DEGRADED — HOLD';
    return 'WORKING — SAFE TO PROMOTE';
  });

  readonly statusClass = computed(() => {
    const status = this.overallStatus();
    if (status === 'BLOCKED — ROLLBACK') return 'status-pill fail';
    if (status === 'DEGRADED — HOLD') return 'status-pill warn';
    return 'status-pill pass';
  });

  readonly latencyAngle = computed(() => {
    const s = this.snapshot();
    const ratio = s && s.control_p99_ms > 0 ? s.shadow_p99_ms / s.control_p99_ms : 1;
    return this.clampAngle(ratio, 0.4, 1.3);
  });

  readonly accuracyAngle = computed(() =>
    this.clampAngle(this.snapshot()?.accuracy_pct ?? 95, 85, 100)
  );

  readonly efficiencyAngle = computed(() =>
    this.clampAngle(this.snapshot()?.vram_saved_pct ?? 0, -15, 85)
  );

  readonly drawerItems = computed<FailingRequestItem[]>(() => {
    const s = this.snapshot();
    const cat = this.drawerCategory();
    if (!s || !cat) return [];
    const matched = s.failing_requests.filter((r: FailingRequestItem) => r.category === cat);
    return matched.length > 0 ? matched : s.failing_requests;
  });

  ngOnInit(): void {
    this.fetchMetrics();
    this.pollTimer = setInterval(() => this.fetchMetrics(), 2000);
    this.clockTimer = setInterval(() => this.nowMs.set(Date.now()), 1000);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['candidateId'] && !changes['candidateId'].firstChange) {
      this.drawerCategory.set(null);
      this.fetchMetrics();
    }
  }

  ngOnDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.activeSub?.unsubscribe();
  }

  setMode(nextMode: string): void {
    this.mode.set(nextMode);
    this.fetchMetrics();
  }

  openDrawer(category: string): void {
    this.drawerCategory.set(category);
  }

  copyReplay(req: FailingRequestItem): void {
    const clean = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '');
    const cmd = `pytest gate/test_release_gate.py -v --request-id=${clean(req.request_id)} --sku=${clean(req.sku_id)} --slice=${clean(req.constraint_slice)}`;
    void navigator.clipboard
      ?.writeText(cmd)
      .then(() => {
        this.copiedReqId.set(req.request_id);
        setTimeout(() => this.copiedReqId.set(''), 1600);
      })
      .catch(() => {
        this.copiedReqId.set('');
      });
  }

  private clampAngle(value: number, min: number, max: number): number {
    const clamped = Math.min(max, Math.max(min, value));
    return -90 + ((clamped - min) / (max - min)) * 180;
  }

  private fetchMetrics(): void {
    this.activeSub?.unsubscribe();
    this.activeSub = this.api.getGateMetrics(this.candidateId, this.mode()).subscribe({
      next: (data: GateMetricsSnapshot) => this.snapshot.set(data),
      error: () => {
        // Keep last snapshot so >5s heartbeat flips to Stale cleanly.
      },
    });
  }
}
