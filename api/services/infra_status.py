"""Infrastructure status — what GET /api/ops/resources reports.

One read per AWS resource the demo runs on: the two ECS services, the Neptune and the
Aurora cluster, the OpenSearch Serverless collection, the CloudFront distribution and the
Cognito user pool. The Bedrock group is the API's own configuration, not a read.

Each group answers on its own. A read that failed says why in `error` and leaves its
fields empty — a status this page did not get is never shown as one it did. The reads
run in parallel under one deadline, and the result is kept for `CACHE_TTL_S` per task, so
a refresh button is not a stream of AWS calls.

Only names and states leave this module: no ARN, no endpoint, and nothing from the
distribution's origin configuration (it holds the X-Origin-Verify header value).
"""

from __future__ import annotations

import concurrent.futures
import datetime as _dt
import functools
import json
import logging
import threading
import time
from collections.abc import Callable
from typing import Any, Literal

from botocore.exceptions import ClientError, HTTPClientError
from botocore.exceptions import ConnectionError as BotoConnectionError
from pydantic import BaseModel

from api import aws_clients
from api.config import settings
from api.services.search import get_search

log = logging.getLogger("mfg.infra_status")

CACHE_TTL_S = 30
# All reads together. Each call is bounded on its own (aws_clients._STATUS_CONFIG); this
# keeps the answer inside CloudFront's 30 s origin timeout when several are slow at once.
_DEADLINE_S = 12

# Why a read has no answer. `not_configured`: the API was not told where the resource is
# (no endpoint / secret / id in its environment), so nothing was asked.
ProbeError = Literal["access_denied", "not_configured", "not_found", "unreachable", "error"]


class EcsService(BaseModel):
    name: str
    status: str | None = None
    desired: int | None = None
    running: int | None = None
    pending: int | None = None
    # Of the deployment the service is moving to (the only one once a rollout is complete).
    rollout_state: str | None = None
    task_definition: str | None = None  # family:revision
    deployed_at: str | None = None  # ISO 8601, UTC


class ComputeStatus(BaseModel):
    cluster: str | None = None
    services: list[EcsService] = []
    error: ProbeError | None = None


class ClusterStatus(BaseModel):
    """A serverless database cluster: Neptune (NCU) or Aurora PostgreSQL (ACU)."""

    identifier: str | None = None
    engine: str | None = None
    engine_version: str | None = None
    status: str | None = None
    capacity_unit: Literal["NCU", "ACU"]
    min_capacity: float | None = None
    max_capacity: float | None = None
    # Latest one-minute average from CloudWatch. A second read with its own reason:
    # the cluster can answer while the metric cannot.
    current_capacity: float | None = None
    current_capacity_error: ProbeError | None = None
    iam_auth: bool | None = None
    encrypted: bool | None = None
    error: ProbeError | None = None


class SearchStatus(BaseModel):
    collection: str | None = None
    status: str | None = None
    type: str | None = None
    standby_replicas: str | None = None
    index: str | None = None
    # Read through the collection's data plane, not its control plane: its own reason.
    doc_count: int | None = None
    doc_count_error: ProbeError | None = None
    error: ProbeError | None = None


class EdgeStatus(BaseModel):
    status: str | None = None
    enabled: bool | None = None
    domain_name: str | None = None
    aliases: list[str] = []
    price_class: str | None = None
    http_version: str | None = None
    error: ProbeError | None = None


class AuthStatus(BaseModel):
    pool_id: str | None = None
    pool_name: str | None = None
    estimated_users: int | None = None
    mfa: str | None = None
    error: ProbeError | None = None


class AiStatus(BaseModel):
    """What the API is configured to call. Nothing here was asked of Bedrock."""

    chat_model: str
    chat_effort: str
    haiku_model: str
    embed_model: str
    rerank_model: str | None = None
    guardrail_id: str | None = None
    guardrail_version: str | None = None
    kb_id: str | None = None


class InfraStatus(BaseModel):
    checked_at: str  # ISO 8601, UTC — when the reads ran, not when this copy was served
    cache_ttl_s: int
    compute: ComputeStatus
    graph: ClusterStatus
    documents: ClusterStatus
    search: SearchStatus
    edge: EdgeStatus
    auth: AuthStatus
    ai: AiStatus


class _Skip(Exception):
    """A read that knows why it has no answer."""

    def __init__(self, reason: ProbeError):
        super().__init__(reason)
        self.reason = reason


def _reason(exc: Exception) -> ProbeError:
    if isinstance(exc, _Skip):
        return exc.reason
    if isinstance(exc, ClientError):
        code = str(exc.response.get("Error", {}).get("Code", ""))
        if "AccessDenied" in code or "Unauthorized" in code or code == "AuthorizationError":
            return "access_denied"
        if "NotFound" in code or code.startswith("NoSuch"):
            return "not_found"
        return "error"
    if isinstance(exc, (BotoConnectionError, HTTPClientError)):
        return "unreachable"
    # opensearch-py (the index count): 401 / 403, 404, transport failures.
    name = type(exc).__name__
    if name in ("AuthorizationException", "AuthenticationException"):
        return "access_denied"
    if name == "NotFoundError":
        return "not_found"
    if name in ("ConnectionError", "ConnectionTimeout"):
        return "unreachable"
    return "error"


def _try[T](what: str, read: Callable[[], T]) -> tuple[T | None, ProbeError | None]:
    """The value `read` returned, or the reason it returned none."""
    try:
        return read(), None
    except Exception as exc:  # a failed read is a state of the page, not a failed request
        reason = _reason(exc)
        if reason != "not_configured":
            log.warning("infra status: %s failed (%s): %s", what, reason, exc)
        return None, reason


def _with[M: BaseModel](base: M, **fields: Any) -> M:
    return type(base).model_validate({**base.model_dump(), **fields})


def _read[M: BaseModel](what: str, base: M, read: Callable[[], dict[str, Any]]) -> M:
    """`base` with the fields `read` returned, or `base` with the reason there are none."""
    fields, reason = _try(what, read)
    return _with(base, **fields) if fields is not None else _with(base, error=reason)


def _iso(when: _dt.datetime | None) -> str | None:
    if when is None:
        return None
    return when.astimezone(_dt.UTC).isoformat(timespec="seconds")


# For the other ops read (services/store_contents.py): a failed read there gets the
# same reason, decided the same way.
Skip = _Skip
reason_of = _reason


# ─── compute ────────────────────────────────────────────────────────────────


def _ecs_service(svc: dict[str, Any]) -> EcsService:
    deployments = svc.get("deployments") or []
    primary = next(
        (d for d in deployments if d.get("status") == "PRIMARY"),
        deployments[0] if deployments else {},
    )
    task_definition = primary.get("taskDefinition") or svc.get("taskDefinition") or ""
    return EcsService(
        name=svc.get("serviceName") or "",
        status=svc.get("status"),
        desired=svc.get("desiredCount"),
        running=svc.get("runningCount"),
        pending=svc.get("pendingCount"),
        rollout_state=primary.get("rolloutState"),
        task_definition=task_definition.rsplit("/", 1)[-1] or None,
        deployed_at=_iso(primary.get("updatedAt")),
    )


def _compute() -> ComputeStatus:
    prefix = settings.resource_prefix
    base = ComputeStatus(cluster=f"{prefix}-cluster")
    names = [f"{prefix}-api", f"{prefix}-web"]

    def read() -> dict[str, Any]:
        resp = aws_clients.ecs().describe_services(cluster=base.cluster, services=names)
        found = {svc.get("serviceName"): svc for svc in resp.get("services") or []}
        if not found:
            raise _Skip("not_found")
        return {"services": [_ecs_service(found[name]) for name in names if name in found]}

    return _read("ecs services", base, read)


# ─── databases ──────────────────────────────────────────────────────────────


def _serverless_capacity(namespace: str, cluster_id: str) -> float | None:
    """Latest one-minute average of ServerlessDatabaseCapacity, or None when CloudWatch
    holds no datapoint from the last 15 minutes."""
    end = _dt.datetime.now(_dt.UTC)
    resp = aws_clients.cloudwatch().get_metric_data(
        MetricDataQueries=[
            {
                "Id": "capacity",
                "MetricStat": {
                    "Metric": {
                        "Namespace": namespace,
                        "MetricName": "ServerlessDatabaseCapacity",
                        "Dimensions": [{"Name": "DBClusterIdentifier", "Value": cluster_id}],
                    },
                    "Period": 60,
                    "Stat": "Average",
                },
            }
        ],
        StartTime=end - _dt.timedelta(minutes=15),
        EndTime=end,
        ScanBy="TimestampDescending",
    )
    values = (resp.get("MetricDataResults") or [{}])[0].get("Values") or []
    return round(float(values[0]), 2) if values else None


def _cluster(base: ClusterStatus, identifier: Callable[[], str], namespace: str) -> ClusterStatus:
    cluster_id, reason = _try("cluster identifier", identifier)
    if cluster_id is None:
        return _with(base, error=reason)
    base = _with(base, identifier=cluster_id)

    def read() -> dict[str, Any]:
        resp = aws_clients.rds().describe_db_clusters(DBClusterIdentifier=cluster_id)
        clusters = resp.get("DBClusters") or []
        if not clusters:
            raise _Skip("not_found")
        cluster = clusters[0]
        scaling = cluster.get("ServerlessV2ScalingConfiguration") or {}
        return {
            "engine": cluster.get("Engine"),
            "engine_version": cluster.get("EngineVersion"),
            "status": cluster.get("Status"),
            "min_capacity": scaling.get("MinCapacity"),
            "max_capacity": scaling.get("MaxCapacity"),
            "iam_auth": cluster.get("IAMDatabaseAuthenticationEnabled"),
            "encrypted": cluster.get("StorageEncrypted"),
        }

    status = _read(f"{cluster_id} cluster", base, read)
    if status.error:
        return status
    capacity, capacity_reason = _try(
        f"{cluster_id} capacity", lambda: _serverless_capacity(namespace, cluster_id)
    )
    return _with(status, current_capacity=capacity, current_capacity_error=capacity_reason)


def _graph() -> ClusterStatus:
    return _cluster(
        ClusterStatus(capacity_unit="NCU"),
        lambda: f"{settings.resource_prefix}-neptune",
        "AWS/Neptune",
    )


@functools.lru_cache(maxsize=1)
def _aurora_cluster_id() -> str:
    """CloudFormation names the Aurora cluster, so its identifier is read from the secret
    the document store connects with. Kept once read (a failure is not kept)."""
    if not settings.aurora_secret_arn:
        raise _Skip("not_configured")
    secret = json.loads(
        aws_clients.secretsmanager().get_secret_value(SecretId=settings.aurora_secret_arn)[
            "SecretString"
        ]
    )
    cluster_id = secret.get("dbClusterIdentifier") or str(secret.get("host") or "").split(".")[0]
    if not cluster_id:
        raise _Skip("not_configured")
    return str(cluster_id)


def _documents() -> ClusterStatus:
    return _cluster(ClusterStatus(capacity_unit="ACU"), _aurora_cluster_id, "AWS/RDS")


# ─── search ─────────────────────────────────────────────────────────────────


def _doc_count() -> int:
    if not settings.opensearch_host:
        raise _Skip("not_configured")
    counted = get_search().client.count(index=settings.opensearch_index, request_timeout=4)
    return int(counted.get("count", 0))


def _search() -> SearchStatus:
    base = SearchStatus(
        collection=f"{settings.resource_prefix}-search", index=settings.opensearch_index
    )

    def read() -> dict[str, Any]:
        # By name: the task role's grant is conditioned on `aoss:collection`, the name.
        resp = aws_clients.opensearch_serverless().batch_get_collection(names=[base.collection])
        details = resp.get("collectionDetails") or []
        if not details:
            raise _Skip("not_found")
        detail = details[0]
        return {
            "status": detail.get("status"),
            "type": detail.get("type"),
            "standby_replicas": detail.get("standbyReplicas"),
        }

    status = _read("search collection", base, read)
    count, count_reason = _try("search index count", _doc_count)
    return _with(status, doc_count=count, doc_count_error=count_reason)


# ─── edge and auth (us-east-1) ──────────────────────────────────────────────


@functools.lru_cache(maxsize=1)
def _distribution_id() -> str:
    """The distribution's id: the environment, else the parameter EdgeStack writes.
    Kept once read (a failure is not kept)."""
    if settings.cloudfront_distribution_id:
        return settings.cloudfront_distribution_id
    name = f"/{settings.resource_prefix}/edge/distribution-id"
    return str(aws_clients.ssm_edge().get_parameter(Name=name)["Parameter"]["Value"])


def _edge() -> EdgeStatus:
    def read() -> dict[str, Any]:
        distribution = aws_clients.cloudfront().get_distribution(Id=_distribution_id())[
            "Distribution"
        ]
        config = distribution.get("DistributionConfig") or {}
        # Field by field: `config["Origins"]` carries the X-Origin-Verify value.
        return {
            "status": distribution.get("Status"),
            "enabled": config.get("Enabled"),
            "domain_name": distribution.get("DomainName"),
            "aliases": (config.get("Aliases") or {}).get("Items") or [],
            "price_class": config.get("PriceClass"),
            "http_version": config.get("HttpVersion"),
        }

    return _read("cloudfront distribution", EdgeStatus(), read)


def _auth() -> AuthStatus:
    base = AuthStatus(pool_id=settings.cognito_user_pool_id or None)

    def read() -> dict[str, Any]:
        if not base.pool_id:
            raise _Skip("not_configured")
        pool = aws_clients.cognito_idp().describe_user_pool(UserPoolId=base.pool_id)["UserPool"]
        return {
            "pool_name": pool.get("Name"),
            "estimated_users": pool.get("EstimatedNumberOfUsers"),
            "mfa": pool.get("MfaConfiguration"),
        }

    return _read("cognito user pool", base, read)


# ─── ai ─────────────────────────────────────────────────────────────────────


def _ai() -> AiStatus:
    return AiStatus(
        chat_model=settings.sonnet_model,
        chat_effort=settings.sonnet_effort,
        haiku_model=settings.haiku_model,
        embed_model=settings.embed_model,
        rerank_model=settings.rerank_model or None,
        guardrail_id=settings.bedrock_guardrail_id or None,
        guardrail_version=settings.bedrock_guardrail_version or None,
        kb_id=settings.bedrock_kb_id or None,
    )


# ─── the page ───────────────────────────────────────────────────────────────

# Field of InfraStatus → its read, and what the field holds when the read gave no answer.
_PROBES: dict[str, tuple[Callable[[], BaseModel], Callable[[ProbeError], BaseModel]]] = {
    "compute": (_compute, lambda reason: ComputeStatus(error=reason)),
    "graph": (_graph, lambda reason: ClusterStatus(capacity_unit="NCU", error=reason)),
    "documents": (_documents, lambda reason: ClusterStatus(capacity_unit="ACU", error=reason)),
    "search": (_search, lambda reason: SearchStatus(error=reason)),
    "edge": (_edge, lambda reason: EdgeStatus(error=reason)),
    "auth": (_auth, lambda reason: AuthStatus(error=reason)),
}

_pool = concurrent.futures.ThreadPoolExecutor(
    max_workers=len(_PROBES), thread_name_prefix="infra-status"
)
_cache_lock = threading.Lock()
_cache: tuple[float, InfraStatus] | None = None


def _collect() -> InfraStatus:
    checked_at = _dt.datetime.now(_dt.UTC)
    futures = {name: _pool.submit(read) for name, (read, _) in _PROBES.items()}
    deadline = time.monotonic() + _DEADLINE_S
    groups: dict[str, BaseModel] = {}
    for name, future in futures.items():
        empty = _PROBES[name][1]
        try:
            groups[name] = future.result(timeout=max(0.0, deadline - time.monotonic()))
        except TimeoutError:
            log.warning("infra status: %s gave no answer within %s s", name, _DEADLINE_S)
            groups[name] = empty("unreachable")
        except Exception:  # a bug in one read must not take the other groups with it
            log.exception("infra status: %s raised", name)
            groups[name] = empty("error")
    return InfraStatus(
        checked_at=_iso(checked_at) or "",
        cache_ttl_s=CACHE_TTL_S,
        ai=_ai(),
        **groups,  # type: ignore[arg-type]
    )


def collect() -> InfraStatus:
    """Every group, read now or at most `CACHE_TTL_S` ago. One caller reads; a caller
    that arrives meanwhile waits for that result instead of asking AWS again."""
    global _cache
    with _cache_lock:
        if _cache is not None and time.monotonic() - _cache[0] < CACHE_TTL_S:
            return _cache[1]
        status = _collect()
        _cache = (time.monotonic(), status)
        return status


def reset_cache() -> None:
    """Forget the kept result and the identifiers read once (tests)."""
    global _cache
    with _cache_lock:
        _cache = None
    _aurora_cluster_id.cache_clear()
    _distribution_id.cache_clear()
