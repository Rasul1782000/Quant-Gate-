import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  FailingSkuArtifact,
  GateMetricsSnapshot,
  LatencyRollup,
  ModelCandidate,
} from '../models/telemetry.models';

@Injectable({ providedIn: 'root' })
export class GateApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api';

  listCandidates(): Observable<ModelCandidate[]> {
    return this.http.get<ModelCandidate[]>(`${this.baseUrl}/candidates`);
  }

  getLatencyRollups(): Observable<LatencyRollup[]> {
    return this.http.get<LatencyRollup[]>(`${this.baseUrl}/rollups/latency`);
  }

  listFailures(candidateId: string, limit = 50): Observable<FailingSkuArtifact[]> {
    return this.http.get<FailingSkuArtifact[]>(
      `${this.baseUrl}/failures/${encodeURIComponent(candidateId)}?limit=${limit}`
    );
  }

  updateMirrorFraction(
    candidateId: string,
    mirrorFraction: number
  ): Observable<{ candidate_model_id: string; mirror_fraction: number }> {
    return this.http.put<{ candidate_model_id: string; mirror_fraction: number }>(
      `${this.baseUrl}/mirror/${encodeURIComponent(candidateId)}`,
      { mirror_fraction: mirrorFraction }
    );
  }

  getGateMetrics(
    candidateId: string,
    mode = 'live'
  ): Observable<GateMetricsSnapshot> {
    return this.http.get<GateMetricsSnapshot>(
      `${this.baseUrl}/gate/metrics?candidate_id=${encodeURIComponent(candidateId)}&mode=${encodeURIComponent(mode)}`
    );
  }
}
