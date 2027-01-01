"""Async Kafka producer emitting shadow telemetry events for replay and offline auditing."""

from __future__ import annotations

import json
import logging
from typing import Optional

from aiokafka import AIOKafkaProducer

from app.models import ShadowTelemetryRecord

logger = logging.getLogger(__name__)


class ShadowEventProducer:
    def __init__(self, bootstrap_servers: str, topic: str) -> None:
        self._bootstrap_servers = bootstrap_servers
        self._topic = topic
        self._producer: Optional[AIOKafkaProducer] = None

    async def start(self) -> None:
        self._producer = AIOKafkaProducer(
            bootstrap_servers=self._bootstrap_servers,
            value_serializer=lambda v: json.dumps(v, default=str).encode("utf-8"),
        )
        await self._producer.start()

    async def stop(self) -> None:
        if self._producer is not None:
            await self._producer.stop()
            self._producer = None

    async def publish(self, record: ShadowTelemetryRecord) -> None:
        if self._producer is None:
            logger.debug("Kafka producer not started; skipping publish for %s", record.request_id)
            return
        await self._producer.send_and_wait(
            self._topic,
            value=record.model_dump(mode="json"),
            key=record.sku_id.encode("utf-8"),
        )
