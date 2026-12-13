# api/routers/esg_cbam.py — Scenario K
from __future__ import annotations

import logging
import random

from fastapi import APIRouter, Body
from pydantic import BaseModel

from api.services.carbon_calc import cbam_calc
from api.services.neptune import get_neptune

router = APIRouter(tags=["esg_cbam"])
log = logging.getLogger("mfg.esg")


class EsgRequest(BaseModel):
    plant_id: str | None = None


def _synthesize_summary(plants: list[dict]) -> dict:
    summary: dict = {}
    for p in plants:
        pid = p.get("plant_id") or p.get("id") or "AMZN-PLANT-?"
        rng = random.Random(pid)
        summary[pid] = {
            "region": p.get("region", "KR"),
            "scope_1": round(rng.uniform(80, 800), 1),
            "scope_2": round(rng.uniform(150, 1500), 1),
            "scope_3": round(rng.uniform(40, 400), 1),
        }
    return summary


@router.post("/esg")
def esg(req: EsgRequest = Body(...)) -> dict:
    plant_filter = "{id: $id}" if req.plant_id else ""
    rows: list[dict] = []
    try:
        # get_neptune() raises when NEPTUNE_ENDPOINT is unset — keep it inside
        # the try so that degrades to the synthetic path instead of a 500.
        rows = get_neptune().run_cypher(
            f"MATCH (p:Plant{plant_filter})-[:EMITS]->(c:CarbonScope) "
            "RETURN p.id AS plant_id, p.region AS region, c.scope AS scope, c.co2e_tons AS tons "
            "ORDER BY p.id, c.scope",
            {"id": req.plant_id} if req.plant_id else {},
        )
    except Exception as e:
        log.warning("ESG carbon-scope query failed: %s", e)
        rows = []

    summary: dict = {}
    if rows:
        for r in rows:
            pid = r["plant_id"]
            summary.setdefault(
                pid, {"region": r["region"], "scope_1": 0, "scope_2": 0, "scope_3": 0}
            )
            summary[pid][f"scope_{r['scope']}"] = r["tons"]

    synthetic = False
    if not summary:
        # Fallback: synthesize from Plant nodes (loader skipped EMITS edges)
        try:
            plants_q = (
                "MATCH (p:Plant{id: $id}) RETURN p.id AS plant_id, p.region AS region"
                if req.plant_id
                else "MATCH (p:Plant) RETURN p.id AS plant_id, p.region AS region LIMIT 12"
            )
            params = {"id": req.plant_id} if req.plant_id else {}
            plants = get_neptune().run_cypher(plants_q, params)
        except Exception as e:
            log.warning("ESG plant query failed, using synthetic plants: %s", e)
            plants = []
        if not plants:
            # Hard fallback so the UI always renders
            plants = [
                {
                    "plant_id": f"AMZN-PLANT-{i:03d}",
                    "region": ["KR", "CN", "VN", "MX", "PL", "US", "IN"][i % 7],
                }
                for i in range(1, 13)
            ]
        summary = _synthesize_summary(plants)
        synthetic = True

    return {
        "plants": summary,
        "cbam_steel_per_100t_eur": cbam_calc(cn_code="7208", tons=100),
        "_synthetic": synthetic,
    }
