# api/routers/pdm.py — Scenario L: PdM/IoT live thresholds
from __future__ import annotations

import logging
import random
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Body
from pydantic import BaseModel

from api.schemas import PdmResponse
from api.services.neptune import get_neptune

router = APIRouter(tags=["pdm"])
log = logging.getLogger("mfg.pdm")

_METRICS = [
    ("vibration_rms_g", "g"),
    ("temp_c", "°C"),
    ("current_a", "A"),
    ("voltage_v", "V"),
    ("pressure_kpa", "kPa"),
    ("rpm", "rpm"),
]


# Alarm threshold per metric, in the sensor's own unit. The graph holds sensor metadata
# only (Telemetry {sensor_id, metric, unit, plant_id}) — there is no reading to compare —
# so the alarm panel is a simulation around these thresholds and is flagged as one
# (`alerts_simulated`). Replace `_simulated_alerts` when telemetry carries real values.
_THRESHOLDS: dict[str, float] = {
    "vibration_rms_g": 1.2,
    "temp_c": 85.0,
    "current_a": 16.0,
    "voltage_v": 253.0,
    "pressure_kpa": 700.0,
    "rpm": 3600.0,
    "flow_lpm": 120.0,
    "humidity_pct": 70.0,
}
_DEFAULT_THRESHOLD = 1.2
# Each simulated reading is drawn as a ratio of its own metric's threshold, 0.67–1.33, so
# one draw works for every unit. `_DRAW_UNIT` only scales the draw (0.8–1.6 over 1.2 keeps
# the original sequence); it is not a threshold.
_DRAW_LOW, _DRAW_HIGH, _DRAW_UNIT = 0.8, 1.6, 1.2
# A reading within 4% of its threshold already alarms (WARNING); at or above it, CRITICAL.
_WARN_RATIO = 1.15 / _DRAW_UNIT


def _simulated_alerts(rows: list[dict]) -> list[dict]:
    """Deterministic demo alarms for the first sensors: 3–5 of 8 trip."""
    rng = random.Random(42)
    alerts: list[dict] = []
    for r in rows[:8]:
        ratio = rng.uniform(_DRAW_LOW, _DRAW_HIGH) / _DRAW_UNIT  # reading / threshold
        if ratio <= _WARN_RATIO:
            continue
        threshold = _THRESHOLDS.get(str(r.get("metric") or ""), _DEFAULT_THRESHOLD)
        value = round(threshold * ratio, 2)
        unit = r.get("unit") or ""
        over = value >= threshold
        alerts.append(
            {
                **r,
                "value": value,
                "threshold": threshold,
                "severity": "CRITICAL" if over else "WARNING",
                "message": (
                    f"{r.get('metric') or 'metric'} {value}{unit} — "
                    f"임계값 {threshold}{unit} {'초과' if over else '근접'}"
                ),
                "ts": (datetime.now(UTC) - timedelta(minutes=rng.randint(1, 60))).isoformat(),
                "simulated": True,
            }
        )
    return alerts


class PdmRequest(BaseModel):
    plant_id: str | None = None


def _synthesize_sensors(plant_id: str | None) -> list[dict]:
    n = 30
    out: list[dict] = []
    for i in range(1, n + 1):
        metric, unit = _METRICS[i % len(_METRICS)]
        out.append(
            {
                "sensor_id": f"AMZN-SENSOR-{i:05d}",
                "metric": metric,
                "unit": unit,
                "plant_id": plant_id or f"AMZN-PLANT-{(i % 12) + 1:03d}",
            }
        )
    return out


@router.post("/pdm", response_model=PdmResponse)
def pdm(req: PdmRequest = Body(...)) -> dict:
    rows: list[dict] = []
    try:
        # get_neptune() raises when NEPTUNE_ENDPOINT is unset — inside the try
        # so it falls back to synthetic sensors instead of a 500.
        rows = get_neptune().run_cypher(
            "MATCH (t:Telemetry)"
            + ("-[:FROM]->(p:Plant)" if req.plant_id else "")
            + " "
            + ("WHERE p.id = $id " if req.plant_id else "")
            + (
                "RETURN t.sensor_id AS sensor_id, t.metric AS metric, t.unit AS unit, p.id AS plant_id "
                if req.plant_id
                else "RETURN t.sensor_id AS sensor_id, t.metric AS metric, t.unit AS unit, t.plant_id AS plant_id "
            )
            + "LIMIT 50",
            {"id": req.plant_id} if req.plant_id else {},
        )
    except Exception as e:
        log.warning("PdM telemetry query failed, using synthetic sensors: %s", e)
        rows = []

    synthetic = False
    if not rows:
        rows = _synthesize_sensors(req.plant_id)
        synthetic = True

    return {
        "sensors": rows[:50],
        "alerts": _simulated_alerts(rows),
        # `_synthetic` is about the sensor list; the readings are simulated either way.
        "alerts_simulated": True,
        "_synthetic": synthetic,
    }
