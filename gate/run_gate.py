"""CLI runner for the QuantGate CI/CD release gate (works with or without pytest installed)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from gate.constraint_grader import (
    evaluate_candidate_report,
    grade_sku,
    load_golden_dataset,
    load_thresholds,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Execute QuantGate CI/CD release gate")
    parser.add_argument("--simulate", choices=["pass", "regress"], default="pass")
    parser.add_argument("--artifact-out", default="artifacts/gate_report.json")
    args = parser.parse_args()

    gate_dir = Path(__file__).resolve().parent
    skus = load_golden_dataset(gate_dir / "golden_dataset.json")
    thresholds = load_thresholds(gate_dir / "thresholds.yaml")

    grades = []
    for item in skus:
        pred = dict(item["expected"])
        if args.simulate == "regress" and item["sku_id"] == "SKU-88412":
            pred["waterproof"] = True
            pred["negated_constraints"] = ["hand-wash only"]
        elif args.simulate == "regress" and item["sku_id"] == "SKU-90211":
            pred["voltage"] = "110-240V"
            pred["negated_constraints"] = []
        grades.append(grade_sku(item["expected"], pred, item["constraint_slice"]))

    report = evaluate_candidate_report(
        grades,
        kl_divergence=0.014 if args.simulate == "pass" else 0.072,
        embedding_drift=0.011 if args.simulate == "pass" else 0.048,
        p99_improvement_pct=34.2 if args.simulate == "pass" else 41.0,
        tokens_per_watt_gain_pct=72.7 if args.simulate == "pass" else 95.8,
        thresholds=thresholds,
    )

    out_path = Path(args.artifact_out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"verdict": report["verdict"], "rollback": report["rollback_triggered"], "failing_count": len(report["failing_skus"])}))
    return 0 if report["verdict"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
