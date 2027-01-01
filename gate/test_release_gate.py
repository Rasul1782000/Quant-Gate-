"""Automated CI/CD pytest release gate for QuantGate quantized candidates."""

from __future__ import annotations

from pathlib import Path

from gate.constraint_grader import (
    evaluate_candidate_report,
    grade_sku,
    load_golden_dataset,
    load_thresholds,
    validate_output_schema,
)

GATE_DIR = Path(__file__).resolve().parent


def test_schema_validation_passes_for_all_golden_skus() -> None:
    skus = load_golden_dataset(GATE_DIR / "golden_dataset.json")
    assert len(skus) >= 8
    for item in skus:
        errors = validate_output_schema(item["expected"])
        assert errors == [], f"{item['sku_id']} failed schema validation: {errors}"


def test_release_gate_passes_valid_fp8_candidate() -> None:
    skus = load_golden_dataset(GATE_DIR / "golden_dataset.json")
    thresholds = load_thresholds(GATE_DIR / "thresholds.yaml")
    grades = [
        grade_sku(item["expected"], dict(item["expected"]), item["constraint_slice"])
        for item in skus
    ]
    report = evaluate_candidate_report(
        grades,
        kl_divergence=0.014,
        embedding_drift=0.011,
        p99_improvement_pct=34.2,
        tokens_per_watt_gain_pct=72.7,
        thresholds=thresholds,
    )
    assert report["verdict"] == "PASS"
    assert report["rollback_triggered"] is False
    assert report["failing_skus"] == []


def test_release_gate_blocks_negation_flip_and_emits_artifact() -> None:
    skus = load_golden_dataset(GATE_DIR / "golden_dataset.json")
    thresholds = load_thresholds(GATE_DIR / "thresholds.yaml")
    grades = []
    for item in skus:
        pred = dict(item["expected"])
        if item["sku_id"] == "SKU-88412":
            # Simulate INT4 quantization dropping "not waterproof" negation
            pred["waterproof"] = True
            pred["negated_constraints"] = ["hand-wash only"]
        grades.append(grade_sku(item["expected"], pred, item["constraint_slice"]))

    report = evaluate_candidate_report(
        grades,
        kl_divergence=0.068,
        embedding_drift=0.049,
        p99_improvement_pct=41.0,
        tokens_per_watt_gain_pct=95.0,
        thresholds=thresholds,
    )
    assert report["verdict"] == "BLOCKED"
    assert report["rollback_triggered"] is True
    assert any(s["sku_id"] == "SKU-88412" for s in report["failing_skus"])
