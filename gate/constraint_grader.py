"""Deterministic schema validator and rule-based constraint grader for CI/CD release gating."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Set

REQUIRED_FIELDS = (
    "sku_id",
    "waterproof",
    "water_resistant",
    "fit",
    "care",
    "voltage",
    "material",
    "negated_constraints",
)
VALID_FITS = {"runs_small", "true_to_size", "runs_large", "not_applicable"}
VALID_CARE = {
    "hand_wash_only",
    "machine_wash_cold",
    "air_dry_only",
    "dry_clean_only",
    "wipe_clean",
}
SCALAR_SLOTS = ("waterproof", "water_resistant", "fit", "care", "voltage", "material")


@dataclass
class SkuGrade:
    sku_id: str
    constraint_slice: str
    schema_valid: bool
    exact_match: bool
    negation_f1: float
    slot_f1: float
    diffs: List[str] = field(default_factory=list)


def validate_output_schema(output: Dict[str, Any]) -> List[str]:
    """Validate candidate JSON output strictly against EcommerceConstraintExtraction schema."""
    errors: List[str] = []
    if not isinstance(output, dict):
        return ["Output payload is not a JSON object"]

    extra_keys = set(output.keys()) - set(REQUIRED_FIELDS)
    if extra_keys:
        errors.append(f"Unexpected properties: {sorted(extra_keys)}")

    for key in REQUIRED_FIELDS:
        if key not in output:
            errors.append(f"Missing required property: {key}")

    if "sku_id" in output and (not isinstance(output["sku_id"], str) or not output["sku_id"]):
        errors.append("sku_id must be a non-empty string")
    if "waterproof" in output and not isinstance(output["waterproof"], bool):
        errors.append("waterproof must be boolean")
    if "water_resistant" in output and not isinstance(output["water_resistant"], bool):
        errors.append("water_resistant must be boolean")
    if "fit" in output and output["fit"] not in VALID_FITS:
        errors.append(f"Invalid fit enum: {output['fit']}")
    if "care" in output and output["care"] not in VALID_CARE:
        errors.append(f"Invalid care enum: {output['care']}")
    if "voltage" in output and output["voltage"] is not None and not isinstance(output["voltage"], str):
        errors.append("voltage must be string or null")
    if "material" in output and (not isinstance(output["material"], str) or not output["material"]):
        errors.append("material must be a non-empty string")
    if "negated_constraints" in output:
        neg = output["negated_constraints"]
        if not isinstance(neg, list) or not all(isinstance(x, str) and x.strip() for x in neg):
            errors.append("negated_constraints must be a list of non-empty strings")
    return errors


def _set_f1(expected: Set[str], predicted: Set[str]) -> float:
    if not expected and not predicted:
        return 1.0
    if not expected or not predicted:
        return 0.0
    overlap = len(expected & predicted)
    if overlap == 0:
        return 0.0
    precision = overlap / len(predicted)
    recall = overlap / len(expected)
    return 2.0 * precision * recall / (precision + recall)


def grade_sku(
    expected: Dict[str, Any],
    predicted: Dict[str, Any],
    constraint_slice: str,
) -> SkuGrade:
    schema_errors = validate_output_schema(predicted)
    diffs = list(schema_errors)

    slot_hits = 0
    for slot in SCALAR_SLOTS:
        exp_val = expected.get(slot)
        pred_val = predicted.get(slot)
        if exp_val == pred_val:
            slot_hits += 1
        else:
            diffs.append(f"{slot}: expected={exp_val!r} got={pred_val!r}")

    exp_neg = {s.strip().lower() for s in expected.get("negated_constraints", [])}
    pred_neg_raw = predicted.get("negated_constraints", [])
    pred_neg = (
        {s.strip().lower() for s in pred_neg_raw if isinstance(s, str)}
        if isinstance(pred_neg_raw, list)
        else set()
    )

    neg_f1 = _set_f1(exp_neg, pred_neg)
    missing_neg = sorted(exp_neg - pred_neg)
    extra_neg = sorted(pred_neg - exp_neg)
    if missing_neg:
        diffs.append(f"missing_negated_constraints={missing_neg}")
    if extra_neg:
        diffs.append(f"spurious_negated_constraints={extra_neg}")

    slot_f1 = (slot_hits + neg_f1) / (len(SCALAR_SLOTS) + 1.0)
    exact = len(schema_errors) == 0 and slot_hits == len(SCALAR_SLOTS) and neg_f1 == 1.0
    return SkuGrade(
        sku_id=str(expected.get("sku_id", "")),
        constraint_slice=constraint_slice,
        schema_valid=len(schema_errors) == 0,
        exact_match=exact,
        negation_f1=round(neg_f1, 4),
        slot_f1=round(slot_f1, 4),
        diffs=diffs,
    )


def evaluate_candidate_report(
    grades: List[SkuGrade],
    *,
    kl_divergence: float,
    embedding_drift: float,
    p99_improvement_pct: float,
    tokens_per_watt_gain_pct: float,
    thresholds: Dict[str, float],
) -> Dict[str, Any]:
    """Compute final CI/CD gate verdict, per-check breakdown, and failing SKU artifact."""
    if not grades:
        raise ValueError("Cannot evaluate empty grade list")

    neg_scores = [g.negation_f1 for g in grades]
    slot_scores = [g.slot_f1 for g in grades]
    avg_neg_f1 = round(sum(neg_scores) / len(neg_scores), 4)
    avg_slot_f1 = round(sum(slot_scores) / len(slot_scores), 4)
    schema_violations = sum(1 for g in grades if not g.schema_valid)

    checks = [
        {
            "metric": "negation_f1",
            "actual": avg_neg_f1,
            "threshold": thresholds["min_negation_f1"],
            "operator": ">=",
            "passed": avg_neg_f1 >= thresholds["min_negation_f1"],
        },
        {
            "metric": "overall_slot_f1",
            "actual": avg_slot_f1,
            "threshold": thresholds["min_overall_slot_f1"],
            "operator": ">=",
            "passed": avg_slot_f1 >= thresholds["min_overall_slot_f1"],
        },
        {
            "metric": "kl_divergence",
            "actual": round(kl_divergence, 5),
            "threshold": thresholds["max_kl_divergence"],
            "operator": "<=",
            "passed": kl_divergence <= thresholds["max_kl_divergence"],
        },
        {
            "metric": "embedding_drift",
            "actual": round(embedding_drift, 5),
            "threshold": thresholds["max_embedding_drift"],
            "operator": "<=",
            "passed": embedding_drift <= thresholds["max_embedding_drift"],
        },
        {
            "metric": "schema_violations",
            "actual": schema_violations,
            "threshold": int(thresholds["max_schema_violations"]),
            "operator": "<=",
            "passed": schema_violations <= int(thresholds["max_schema_violations"]),
        },
        {
            "metric": "p99_improvement_pct",
            "actual": round(p99_improvement_pct, 2),
            "threshold": thresholds["min_p99_improvement_pct"],
            "operator": ">=",
            "passed": p99_improvement_pct >= thresholds["min_p99_improvement_pct"],
        },
        {
            "metric": "tokens_per_watt_gain_pct",
            "actual": round(tokens_per_watt_gain_pct, 2),
            "threshold": thresholds["min_tokens_per_watt_gain_pct"],
            "operator": ">=",
            "passed": tokens_per_watt_gain_pct >= thresholds["min_tokens_per_watt_gain_pct"],
        },
    ]

    all_passed = all(c["passed"] for c in checks)
    failing_skus = [
        {
            "sku_id": g.sku_id,
            "constraint_slice": g.constraint_slice,
            "schema_valid": g.schema_valid,
            "negation_f1": g.negation_f1,
            "slot_f1": g.slot_f1,
            "diffs": g.diffs,
        }
        for g in grades
        if not g.exact_match
    ]

    return {
        "verdict": "PASS" if all_passed else "BLOCKED",
        "rollback_triggered": not all_passed,
        "summary": {
            "negation_f1": avg_neg_f1,
            "overall_slot_f1": avg_slot_f1,
            "schema_violations": schema_violations,
            "kl_divergence": round(kl_divergence, 5),
            "embedding_drift": round(embedding_drift, 5),
            "p99_improvement_pct": round(p99_improvement_pct, 2),
            "tokens_per_watt_gain_pct": round(tokens_per_watt_gain_pct, 2),
        },
        "checks": checks,
        "failing_skus": failing_skus,
    }


def load_thresholds(path: Path) -> Dict[str, float]:
    """Minimal key:value parser for thresholds.yaml to avoid external runtime requirements."""
    thresholds: Dict[str, float] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        clean = line.strip()
        if not clean or clean.startswith("#"):
            continue
        key, value = clean.split(":", 1)
        thresholds[key.strip()] = float(value.strip())
    return thresholds


def load_golden_dataset(path: Path) -> List[Dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return list(data["skus"])
