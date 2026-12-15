"""boto3 client factories — cached for reuse across requests.

Always go through these factories instead of calling `boto3.client(...)`
inline: boto3 client *creation* is not thread-safe (ops eval fans out on 8
threads), and a client per call re-resolves credentials every time.
"""

from __future__ import annotations

import functools
import threading

import boto3
from botocore.config import Config

from api.config import settings

# lru_cache does not serialise a cache *miss*, so two threads hitting a cold
# factory would build clients concurrently on boto3's shared default session.
_CREATE_LOCK = threading.Lock()


def _client(service: str, region: str | None = None, **kwargs):
    with _CREATE_LOCK:
        return boto3.client(service, region_name=region or settings.aws_region, **kwargs)


# Bedrock calls are bounded in-process at 25s (`_BEDROCK_BUDGET_S`), but that
# only abandons the *wait* — without an explicit Config the worker thread
# keeps blocking on botocore's defaults (read_timeout=60s, legacy retry mode
# with 5 attempts → minutes per call). read_timeout is per socket read: for
# converse_stream that is the gap between chunks, for blocking converse
# (8D writer, 6–10s) it is the whole generation, so it must stay above the
# 25s budget. Standard mode + 2 attempts still absorbs one throttle.
_BEDROCK_CONFIG = Config(
    connect_timeout=5,
    read_timeout=30,
    retries={"mode": "standard", "max_attempts": 2},
)


@functools.lru_cache(maxsize=8)
def bedrock_runtime():
    return _client("bedrock-runtime", config=_BEDROCK_CONFIG)


@functools.lru_cache(maxsize=8)
def bedrock_agent_runtime():
    return _client("bedrock-agent-runtime", config=_BEDROCK_CONFIG)


# The document store reads the Aurora secret while holding its connect lock
# (api/services/store.py). botocore's defaults (60 s per attempt, 5 attempts)
# would park every request that needs the store behind one unreachable endpoint.
_SECRETS_CONFIG = Config(
    connect_timeout=3,
    read_timeout=5,
    retries={"mode": "standard", "max_attempts": 2},
)


@functools.lru_cache(maxsize=8)
def secretsmanager():
    return _client("secretsmanager", config=_SECRETS_CONFIG)


@functools.lru_cache(maxsize=8)
def s3():
    return _client("s3")


@functools.lru_cache(maxsize=8)
def dynamodb():
    return _client("dynamodb")


@functools.lru_cache(maxsize=8)
def cloudwatch_logs():
    return _client("logs")


# Infra status page (api/services/infra_status.py): one describe call per resource, each
# on its own thread under a shared deadline. No retry — the page is refreshed by hand, and
# a retry would only make a blackholed endpoint outlast that deadline.
_STATUS_CONFIG = Config(
    connect_timeout=2,
    read_timeout=4,
    retries={"mode": "standard", "max_attempts": 1},
)


@functools.lru_cache(maxsize=8)
def ecs():
    return _client("ecs", config=_STATUS_CONFIG)


@functools.lru_cache(maxsize=8)
def rds():
    """Management API of both the Aurora and the Neptune cluster (Neptune shares it)."""
    return _client("rds", config=_STATUS_CONFIG)


@functools.lru_cache(maxsize=8)
def cloudwatch():
    return _client("cloudwatch", config=_STATUS_CONFIG)


@functools.lru_cache(maxsize=8)
def opensearch_serverless():
    return _client("opensearchserverless", config=_STATUS_CONFIG)


# EdgeStack lives in us-east-1: the distribution, the user pool and the parameter that
# names the distribution.
@functools.lru_cache(maxsize=8)
def cloudfront():
    return _client("cloudfront", region=settings.cognito_region, config=_STATUS_CONFIG)


@functools.lru_cache(maxsize=8)
def cognito_idp():
    return _client("cognito-idp", region=settings.cognito_region, config=_STATUS_CONFIG)


@functools.lru_cache(maxsize=8)
def ssm_edge():
    return _client("ssm", region=settings.cognito_region, config=_STATUS_CONFIG)
