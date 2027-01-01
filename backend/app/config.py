"""Environment configuration for the FastAPI shadow-traffic gateway."""

from __future__ import annotations

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="QUANTGATE_", case_sensitive=False)

    app_name: str = "QuantGate Shadow-Traffic Gateway"
    postgres_dsn: str = "postgresql://quantgate:quantgate@postgres:5432/quantgate"
    redis_url: str = "redis://redis:6379/0"
    kafka_bootstrap_servers: str = "kafka:9092"
    kafka_shadow_topic: str = "quantgate.shadow.telemetry"

    baseline_runtime_url: str = "http://baseline-migraphx:8080/infer"
    candidate_runtime_url: str = "http://candidate-migraphx:8080/infer"

    default_mirror_fraction: float = Field(default=0.15, ge=0.0, le=1.0)
    shadow_timeout_ms: int = Field(default=250, ge=25, le=5000)
    max_concurrent_shadows: int = Field(default=64, ge=1, le=2048)
    profiler_source: str = "rocprof"


settings = Settings()
