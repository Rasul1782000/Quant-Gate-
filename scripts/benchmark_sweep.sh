#!/usr/bin/env bash
set -euo pipefail

# Reproducible QuantGate CI/CD release gate verification sweep.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[1/2] Running automated CI/CD release gate checks (pass simulation)..."
python3 gate/run_gate.py --simulate pass --artifact-out artifacts/gate_pass.json

echo "[2/2] Running unit checks for metrics health thresholds..."
python3 -c "import gate.test_metrics_health as t; t.test_latency_and_accuracy_zones(); t.test_stale_detection(); print('METRICS_HEALTH_OK')"

echo "Sweep complete."
