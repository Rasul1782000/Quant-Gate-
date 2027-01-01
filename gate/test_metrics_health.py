"""Unit tests for speedometer threshold classification and stale telemetry checks."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone


def classify_latency(control_p99: float, shadow_p99: float) -> str:
    if control_p99 <= 0:
        return "red"
    ratio = shadow_p99 / control_p99
    if ratio <= 0.85:
        return "green"
    if ratio <= 1.0:
        return "amber"
    return "red"


def classify_accuracy(pct: float) -> str:
    if pct >= 98.0:
        return "green"
    if pct >= 95.0:
        return "amber"
    return "red"


def is_stale(updated_at_iso: str, now: datetime) -> bool:
    ts = datetime.fromisoformat(updated_at_iso)
    return (now - ts).total_seconds() > 5.0


def test_latency_and_accuracy_zones() -> None:
    assert classify_latency(100.0, 80.0) == "green"
    assert classify_latency(100.0, 95.0) == "amber"
    assert classify_latency(100.0, 108.0) == "red"
    assert classify_accuracy(99.0) == "green"
    assert classify_accuracy(96.0) == "amber"
    assert classify_accuracy(92.0) == "red"


def test_stale_detection() -> None:
    now = datetime.now(timezone.utc)
    assert is_stale((now - timedelta(seconds=2)).isoformat(), now) is False
    assert is_stale((now - timedelta(seconds=7)).isoformat(), now) is True
