"""FastAPI entry — registers all 12 scenario routers + auth middleware + CORS."""

from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from api.config import settings
from api.middleware_auth import CognitoBearerAuth

logging.basicConfig(level=settings.log_level)
log = logging.getLogger("mfg.api")

app = FastAPI(title="ontology-mfg api", version="0.8.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://mfg-ontology.whchoi.net", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(CognitoBearerAuth, exempt_paths=["/healthz", "/docs", "/openapi.json"])


# Routers that failed to import at startup. Their scenarios answer 404, so the task is
# not healthy: /healthz says so, the ALB health check fails and the ECS deployment
# circuit breaker rolls the release back instead of serving a partial API.
_failed_routers: list[str] = []


# Two paths, one answer: the ALB target group checks /healthz directly (no auth);
# CloudFront only routes /api/* to this service, so the web's validation page reads
# the same status at /api/healthz, behind the login like every other /api route.
@app.get("/healthz")
@app.get("/api/healthz", include_in_schema=False)
def healthz():
    if _failed_routers:
        return JSONResponse(
            {"status": "degraded", "version": app.version, "failed_routers": _failed_routers},
            status_code=503,
        )
    return {"status": "ok", "version": app.version}


def _try_register():
    for module_name in [
        "auth",
        "search",
        "chat",
        "insights",
        "spec_match",
        "compliance",
        "substitute",
        "price",
        "scm_lane",
        "supplier_rfm",
        "eight_d",
        "esg_cbam",
        "pdm",
        "objects",
        "ontology",
        "ops",
        "metrics",
        "cq",
        "rules",
    ]:
        try:
            mod = __import__(f"api.routers.{module_name}", fromlist=["router"])
            app.include_router(mod.router, prefix="/api")
        except Exception:
            log.exception("router %s failed to import — its routes are missing", module_name)
            _failed_routers.append(module_name)


_try_register()
