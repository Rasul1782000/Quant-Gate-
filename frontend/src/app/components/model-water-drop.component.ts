import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { ModelCandidate } from '../models/telemetry.models';

type DropMode = 'vram' | 'efficiency';

@Component({
  selector: 'qg-model-water-drop',
  standalone: true,
  imports: [CommonModule],
  template: `
    <section class="panel drop-section">
      <div class="drop-header">
        <div>
          <h3>Model Water-Drop Metrics</h3>
          <p class="muted">Liquid level visualizes each model's capacity or efficiency. Click a drop to select it.</p>
        </div>
        <div class="mode-switch">
          <button type="button" [class.active]="mode() === 'vram'" (click)="mode.set('vram')">VRAM Retained</button>
          <button type="button" [class.active]="mode() === 'efficiency'" (click)="mode.set('efficiency')">Tokens / Watt</button>
        </div>
      </div>

      <div class="drop-grid">
        @for (c of candidates; track c.id) {
          <button
            type="button"
            class="drop-card"
            [class.selected]="c.id === selectedCandidateId"
            (click)="selectCandidate.emit(c.id)"
          >
            <svg viewBox="0 0 120 160" class="drop-svg">
              <defs>
                <clipPath [attr.id]="'ng-drop-' + c.id">
                  <path d="M 60 12 C 60 12 104 64 104 98 C 104 126.7 84.3 148 60 148 C 35.7 148 16 126.7 16 98 C 16 64 60 12 60 12 Z" />
                </clipPath>
              </defs>
              <path
                d="M 60 12 C 60 12 104 64 104 98 C 104 126.7 84.3 148 60 148 C 35.7 148 16 126.7 16 98 C 16 64 60 12 60 12 Z"
                fill="#f8fafc"
                [attr.stroke]="c.id === selectedCandidateId ? '#1d4ed8' : '#cbd5e1'"
                stroke-width="2"
              />
              <g [attr.clip-path]="'url(#ng-drop-' + c.id + ')'">
                <g [style.transform]="'translateY(' + waterY(c) + 'px)'" class="liquid">
                  <path
                    d="M -20 4 Q 15 -4 45 4 T 115 4 T 160 4 L 160 160 L -20 160 Z"
                    [attr.fill]="c.status === 'blocked' ? '#dc2626' : '#0284c7'"
                  />
                </g>
              </g>
              <text
                x="60"
                y="108"
                text-anchor="middle"
                class="drop-val mono"
                [attr.fill]="fillPct(c) >= 44 ? '#ffffff' : '#0f172a'"
              >
                {{ displayVal(c) }}
              </text>
            </svg>
            <div class="drop-name">{{ c.precision_scheme }}</div>
            <div class="drop-status">{{ c.status }}</div>
          </button>
        }
      </div>
    </section>
  `,
  styles: [
    `
      .drop-section { padding: 20px; }
      .drop-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
      h3 { margin: 0; font-size: 15px; font-weight: 600; }
      .muted { margin: 4px 0 0; font-size: 12px; color: #475569; }
      .mode-switch { display: flex; gap: 4px; background: #f1f5f9; border: 1px solid #e2e8f0; padding: 3px; border-radius: 6px; }
      .mode-switch button { border: none; background: transparent; padding: 5px 10px; font: inherit; font-size: 11px; border-radius: 4px; cursor: pointer; color: #475569; }
      .mode-switch button.active { background: #fff; color: #0f172a; font-weight: 600; }
      .drop-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px; }
      .drop-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; cursor: pointer; text-align: center; font: inherit; }
      .drop-card.selected { border-color: #1d4ed8; background: #eff6ff; }
      .drop-svg { width: 100%; max-width: 110px; }
      .liquid { transition: transform 520ms cubic-bezier(0.16, 1, 0.3, 1); }
      .drop-val { font-size: 15px; font-weight: 700; }
      .drop-name { font-size: 12px; font-weight: 600; margin-top: 4px; }
      .drop-status { font-size: 10px; color: #64748b; text-transform: uppercase; margin-top: 2px; }
    `,
  ],
})
export class ModelWaterDropComponent {
  @Input() candidates: ModelCandidate[] = [];
  @Input() selectedCandidateId = '';
  @Output() selectCandidate = new EventEmitter<string>();

  readonly mode = signal<DropMode>('vram');

  fillPct(c: ModelCandidate): number {
    if (this.mode() === 'vram') {
      const maxVram = Math.max(...this.candidates.map((x) => x.vram_gb), 1);
      return Math.min(100, Math.max(8, (c.vram_gb / maxVram) * 100));
    }
    const maxTpw = Math.max(...this.candidates.map((x) => x.tokens_per_watt), 1);
    return Math.min(100, Math.max(10, (c.tokens_per_watt / maxTpw) * 100));
  }

  waterY(c: ModelCandidate): number {
    return 12 + 136 * (1 - this.fillPct(c) / 100);
  }

  displayVal(c: ModelCandidate): string {
    return this.mode() === 'vram' ? `${c.vram_gb} GB` : `${c.tokens_per_watt}`;
  }
}
