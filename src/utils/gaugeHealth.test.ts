import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STALE_THRESHOLD_MS,
  buildMockSnapshot,
  classifyAccuracyZone,
  classifyEfficiencyZone,
  classifyLatencyZone,
  deriveOverallGateStatus,
  isTelemetryStale,
  valueToNeedleAngle,
} from './gaugeHealth.ts';

test('classifyLatencyZone enforces green/amber/red thresholds vs control p99', () => {
  assert.equal(classifyLatencyZone(100, 72), 'green');
  assert.equal(classifyLatencyZone(100, 85), 'green');
  assert.equal(classifyLatencyZone(100, 92), 'amber');
  assert.equal(classifyLatencyZone(100, 100), 'amber');
  assert.equal(classifyLatencyZone(100, 101), 'red');
  assert.equal(classifyLatencyZone(0, 50), 'red');
});

test('classifyAccuracyZone enforces >=98% green, 95-98% amber, <95% red', () => {
  assert.equal(classifyAccuracyZone(99.2), 'green');
  assert.equal(classifyAccuracyZone(98.0), 'green');
  assert.equal(classifyAccuracyZone(97.9), 'amber');
  assert.equal(classifyAccuracyZone(95.0), 'amber');
  assert.equal(classifyAccuracyZone(94.9), 'red');
  assert.equal(classifyAccuracyZone(Number.NaN), 'red');
});

test('classifyEfficiencyZone enforces >=25% green, 10-25% amber, <10% red', () => {
  assert.equal(classifyEfficiencyZone(45.2), 'green');
  assert.equal(classifyEfficiencyZone(25.0), 'green');
  assert.equal(classifyEfficiencyZone(18.5), 'amber');
  assert.equal(classifyEfficiencyZone(10.0), 'amber');
  assert.equal(classifyEfficiencyZone(9.9), 'red');
  assert.equal(classifyEfficiencyZone(-5.0), 'red');
});

test('deriveOverallGateStatus escalates accurately across all combinations', () => {
  assert.equal(
    deriveOverallGateStatus('green', 'green', 'green'),
    'WORKING — SAFE TO PROMOTE'
  );
  assert.equal(
    deriveOverallGateStatus('green', 'amber', 'green'),
    'DEGRADED — HOLD'
  );
  assert.equal(
    deriveOverallGateStatus('amber', 'red', 'green'),
    'BLOCKED — ROLLBACK'
  );
  assert.equal(
    deriveOverallGateStatus('red', 'green', 'green'),
    'BLOCKED — ROLLBACK'
  );
});

test('isTelemetryStale detects missing, invalid, and >5s stale timestamps', () => {
  const now = 1_700_000_000_000;
  assert.equal(isTelemetryStale(new Date(now - 1000).toISOString(), now), false);
  assert.equal(isTelemetryStale(new Date(now - STALE_THRESHOLD_MS).toISOString(), now), false);
  assert.equal(isTelemetryStale(new Date(now - STALE_THRESHOLD_MS - 1).toISOString(), now), true);
  assert.equal(isTelemetryStale(null, now), true);
  assert.equal(isTelemetryStale('not-a-timestamp', now), true);
});

test('valueToNeedleAngle clamps smoothly between -90 and +90 degrees', () => {
  assert.equal(valueToNeedleAngle(0, 0, 100), -90);
  assert.equal(valueToNeedleAngle(50, 0, 100), 0);
  assert.equal(valueToNeedleAngle(100, 0, 100), 90);
  assert.equal(valueToNeedleAngle(-25, 0, 100), -90);
  assert.equal(valueToNeedleAngle(250, 0, 100), 90);
});

test('buildMockSnapshot generates stale and blocked fixtures accurately', () => {
  const now = 1_700_000_000_000;
  const stale = buildMockSnapshot('mock_stale', 'fp8-migraphx', 'FP8', 'ONNX_MIGRAPHX', now);
  assert.equal(isTelemetryStale(stale.updated_at, now), true);

  const blocked = buildMockSnapshot('mock_blocked', 'int4-gptq', 'INT4', 'LLAMA_CPP', now);
  assert.equal(classifyLatencyZone(blocked.control_p99_ms, blocked.shadow_p99_ms), 'red');
  assert.equal(classifyAccuracyZone(blocked.accuracy_pct), 'red');
  assert.ok(blocked.failing_requests.length >= 2);
});

test('formatPytestReplayCommand strips unsafe shell characters', async () => {
  const { formatPytestReplayCommand } = await import('./gaugeHealth.ts');
  const cmd = formatPytestReplayCommand('req-98f2a1; rm -rf /', 'SKU-88412$(whoami)', 'negation');
  assert.equal(
    cmd,
    'pytest gate/test_release_gate.py -v --request-id=req-98f2a1rm-rf --sku=SKU-88412whoami --slice=negation'
  );
});
