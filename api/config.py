"""Centralized config — env-driven, validated at import."""

from __future__ import annotations

import os

from pydantic import BaseModel


class Settings(BaseModel):
    aws_region: str = os.environ.get("AWS_REGION", "ap-northeast-2")
    neptune_endpoint: str = os.environ.get("NEPTUNE_ENDPOINT", "")
    opensearch_host: str = os.environ.get("OPENSEARCH_HOST", "")
    opensearch_index: str = os.environ.get("OPENSEARCH_INDEX", "mfg-search")
    aurora_secret_arn: str = os.environ.get("AURORA_SECRET_ARN", "")
    bedrock_guardrail_id: str = os.environ.get("BEDROCK_GUARDRAIL_ID", "356xcbgyqcpq")
    bedrock_guardrail_version: str = os.environ.get("BEDROCK_GUARDRAIL_VERSION", "DRAFT")
    bedrock_kb_id: str = os.environ.get("BEDROCK_KB_ID", "")
    # Cross-region inference profiles. Claude Sonnet 5.5 is offered as a global.* profile only
    # (no apac.*). It rejects `temperature` and thinks by default — `sonnet_effort` (low|medium|
    # high|xhigh|max) is the knob; `low` keeps chat time-to-first-token down.
    sonnet_model: str = os.environ.get("MFG_SONNET_MODEL_ID", "global.anthropic.claude-sonnet-5-5")
    sonnet_effort: str = os.environ.get("MFG_SONNET_EFFORT", "low")
    # The Haiku tier: 8D writer, follow-up chips, CQ suggestion. Haiku 5.5 rejects `temperature`
    # and thinks by default — its callers send `HAIKU_REQUEST_FIELDS` (below) instead.
    haiku_model: str = os.environ.get("MFG_HAIKU_MODEL_ID", "global.anthropic.claude-haiku-5-5")
    embed_model: str = os.environ.get("MFG_EMBED_MODEL_ID", "amazon.titan-embed-text-v2:0")
    rerank_model: str = os.environ.get(
        "MFG_RERANK_MODEL_ID", ""
    )  # not available in ap-northeast-2 — RRF-only
    cognito_user_pool_id: str = os.environ.get("COGNITO_USER_POOL_ID", "us-east-1_zQZZJRYer")
    # App client that mints the mfg_id_token cookie — the ID token's `aud` must equal this.
    cognito_client_id: str = os.environ.get("COGNITO_CLIENT_ID", "422o42g8odcmv21860cu2jta4")
    cognito_region: str = "us-east-1"  # Edge stack region
    # Name prefix of this deployment's AWS resources (`<project>-<env>`); the infra status
    # page derives the ECS, Neptune and OpenSearch Serverless names from it.
    resource_prefix: str = os.environ.get("MFG_RESOURCE_PREFIX", "ontology-mfg-dev")
    # CloudFront distribution id. Empty: read from the SSM parameter EdgeStack writes
    # (`/<prefix>/edge/distribution-id`, us-east-1).
    cloudfront_distribution_id: str = os.environ.get("MFG_CLOUDFRONT_DISTRIBUTION_ID", "")
    log_level: str = os.environ.get("LOG_LEVEL", "INFO")


settings = Settings()

# `additionalModelRequestFields` of every Haiku-tier call. Each is a short structured output
# under a time budget, so thinking is off: on Haiku 5.5 it would count toward `maxTokens` and
# put a reasoning block before the text. Haiku 4.5 accepts the same field (both measured on
# bedrock-runtime, 2026-12-14), so `MFG_HAIKU_MODEL_ID` can name either generation.
HAIKU_REQUEST_FIELDS: dict = {"thinking": {"type": "disabled"}}
