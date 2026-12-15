"""Infra status: what each read reports, why a read has no answer, and the kept result.
No AWS — the client factories are replaced with stubs."""

from __future__ import annotations

import datetime as dt
import json
import threading
from unittest.mock import MagicMock

import pytest
from botocore.exceptions import ClientError, ConnectTimeoutError, ReadTimeoutError

from api import aws_clients
from api.services import infra_status as infra

PREFIX = "ontology-mfg-dev"


@pytest.fixture(autouse=True)
def _fresh():
    infra.reset_cache()
    yield
    infra.reset_cache()


def _client_error(code: str, operation: str = "Describe") -> ClientError:
    return ClientError({"Error": {"Code": code, "Message": "nope"}}, operation)


def _use(monkeypatch, factory: str, client) -> None:
    monkeypatch.setattr(aws_clients, factory, lambda: client)


# ─── why a read has no answer ───────────────────────────────────────────────


@pytest.mark.parametrize(
    ("exc", "reason"),
    [
        (_client_error("AccessDeniedException"), "access_denied"),
        (_client_error("AccessDenied"), "access_denied"),
        (_client_error("DBClusterNotFoundFault"), "not_found"),
        (_client_error("ParameterNotFound"), "not_found"),
        (_client_error("NoSuchDistribution"), "not_found"),
        (_client_error("ThrottlingException"), "error"),
        (ConnectTimeoutError(endpoint_url="https://ecs"), "unreachable"),
        (ReadTimeoutError(endpoint_url="https://ecs"), "unreachable"),
        (infra._Skip("not_configured"), "not_configured"),
        (RuntimeError("boom"), "error"),
    ],
)
def test_reason_of_a_failed_read(exc, reason):
    assert infra._reason(exc) == reason


def test_opensearch_client_failures_are_named_too():
    # opensearch-py exception classes, matched by name (the count goes through that client).
    assert infra._reason(type("AuthorizationException", (Exception,), {})()) == "access_denied"
    assert infra._reason(type("ConnectionTimeout", (Exception,), {})()) == "unreachable"


# ─── compute ────────────────────────────────────────────────────────────────


def _service(name: str, **over) -> dict:
    return {
        "serviceName": name,
        "status": "ACTIVE",
        "desiredCount": 2,
        "runningCount": 2,
        "pendingCount": 0,
        "deployments": [
            {
                "status": "PRIMARY",
                "rolloutState": "COMPLETED",
                "taskDefinition": f"arn:aws:ecs:ap-northeast-2:111111111111:task-definition/{name}:11",
                "updatedAt": dt.datetime(
                    2026, 12, 15, 9, 30, 55, tzinfo=dt.timezone(dt.timedelta(hours=9))
                ),
            }
        ],
        **over,
    }


def test_ecs_services_by_name_in_api_web_order(monkeypatch):
    ecs = MagicMock()
    ecs.describe_services.return_value = {
        "services": [_service(f"{PREFIX}-web"), _service(f"{PREFIX}-api")]
    }
    _use(monkeypatch, "ecs", ecs)

    status = infra._compute()

    ecs.describe_services.assert_called_once_with(
        cluster=f"{PREFIX}-cluster", services=[f"{PREFIX}-api", f"{PREFIX}-web"]
    )
    assert status.error is None and status.cluster == f"{PREFIX}-cluster"
    assert [s.name for s in status.services] == [f"{PREFIX}-api", f"{PREFIX}-web"]
    api = status.services[0]
    assert (api.running, api.desired, api.rollout_state) == (2, 2, "COMPLETED")
    # No ARN leaves the module, and the time is UTC.
    assert api.task_definition == f"{PREFIX}-api:11"
    assert api.deployed_at == "2026-12-15T00:30:55+00:00"


def test_ecs_rollout_reports_the_deployment_being_rolled_out(monkeypatch):
    rolling = _service(f"{PREFIX}-api")
    rolling["deployments"] = [
        {"status": "ACTIVE", "rolloutState": "COMPLETED", "taskDefinition": "td/x:10"},
        {"status": "PRIMARY", "rolloutState": "IN_PROGRESS", "taskDefinition": "td/x:11"},
    ]
    ecs = MagicMock()
    ecs.describe_services.return_value = {"services": [rolling]}
    _use(monkeypatch, "ecs", ecs)

    service = infra._compute().services[0]

    assert (service.rollout_state, service.task_definition) == ("IN_PROGRESS", "x:11")


def test_ecs_without_services_is_not_found(monkeypatch):
    ecs = MagicMock()
    ecs.describe_services.return_value = {"services": [], "failures": [{"reason": "MISSING"}]}
    _use(monkeypatch, "ecs", ecs)

    status = infra._compute()

    assert status.error == "not_found" and status.services == []


def test_ecs_denied_keeps_the_cluster_name_and_says_why(monkeypatch):
    ecs = MagicMock()
    ecs.describe_services.side_effect = _client_error("AccessDeniedException")
    _use(monkeypatch, "ecs", ecs)

    status = infra._compute()

    assert status.error == "access_denied"
    assert status.cluster == f"{PREFIX}-cluster" and status.services == []


# ─── databases ──────────────────────────────────────────────────────────────


def _rds(cluster: dict | None = None) -> MagicMock:
    rds = MagicMock()
    rds.describe_db_clusters.return_value = {
        "DBClusters": [
            cluster
            or {
                "Engine": "neptune",
                "EngineVersion": "1.4.8.1",
                "Status": "available",
                "ServerlessV2ScalingConfiguration": {"MinCapacity": 1.0, "MaxCapacity": 8.0},
                "IAMDatabaseAuthenticationEnabled": True,
                "StorageEncrypted": True,
                "Endpoint": "internal.cluster-abc.ap-northeast-2.neptune.amazonaws.com",
            }
        ]
    }
    return rds


def _cloudwatch(values: list[float]) -> MagicMock:
    cloudwatch = MagicMock()
    cloudwatch.get_metric_data.return_value = {"MetricDataResults": [{"Values": values}]}
    return cloudwatch


def test_graph_cluster_state_and_latest_capacity(monkeypatch):
    rds, cloudwatch = _rds(), _cloudwatch([2.5416, 2.0])
    _use(monkeypatch, "rds", rds)
    _use(monkeypatch, "cloudwatch", cloudwatch)

    status = infra._graph()

    rds.describe_db_clusters.assert_called_once_with(DBClusterIdentifier=f"{PREFIX}-neptune")
    metric = cloudwatch.get_metric_data.call_args.kwargs["MetricDataQueries"][0]["MetricStat"][
        "Metric"
    ]
    assert metric["Namespace"] == "AWS/Neptune"
    assert metric["Dimensions"] == [{"Name": "DBClusterIdentifier", "Value": f"{PREFIX}-neptune"}]
    assert status.error is None
    assert (status.engine, status.engine_version, status.status) == (
        "neptune",
        "1.4.8.1",
        "available",
    )
    assert (status.min_capacity, status.max_capacity, status.capacity_unit) == (1.0, 8.0, "NCU")
    assert status.current_capacity == 2.54 and status.current_capacity_error is None
    assert status.iam_auth is True and status.encrypted is True
    assert "neptune.amazonaws.com" not in status.model_dump_json()  # no endpoint


def test_cluster_denied_reports_no_state_and_skips_the_metric(monkeypatch):
    rds, cloudwatch = MagicMock(), _cloudwatch([1.0])
    rds.describe_db_clusters.side_effect = _client_error("AccessDenied")
    _use(monkeypatch, "rds", rds)
    _use(monkeypatch, "cloudwatch", cloudwatch)

    status = infra._graph()

    assert status.error == "access_denied"
    assert status.identifier == f"{PREFIX}-neptune"
    assert status.status is None and status.current_capacity is None
    cloudwatch.get_metric_data.assert_not_called()


def test_metric_denied_keeps_the_cluster_state(monkeypatch):
    cloudwatch = MagicMock()
    cloudwatch.get_metric_data.side_effect = _client_error("AccessDenied")
    _use(monkeypatch, "rds", _rds())
    _use(monkeypatch, "cloudwatch", cloudwatch)

    status = infra._graph()

    assert status.error is None and status.status == "available"
    assert status.current_capacity is None
    assert status.current_capacity_error == "access_denied"


def test_no_datapoint_is_no_capacity_and_no_error(monkeypatch):
    _use(monkeypatch, "rds", _rds())
    _use(monkeypatch, "cloudwatch", _cloudwatch([]))

    status = infra._graph()

    assert status.current_capacity is None and status.current_capacity_error is None


def test_documents_without_a_secret_asks_nothing(monkeypatch):
    rds = MagicMock()
    _use(monkeypatch, "rds", rds)
    monkeypatch.setattr(infra.settings, "aurora_secret_arn", "")

    status = infra._documents()

    assert status.error == "not_configured" and status.capacity_unit == "ACU"
    rds.describe_db_clusters.assert_not_called()


# Stands in for the credential the store's secret also holds. A placeholder, not a value:
# the test only needs something it can look for in the response.
_CREDENTIAL = "<credential-of-the-store-secret>"


@pytest.mark.parametrize(
    "secret",
    [
        {"dbClusterIdentifier": "mfg-aurora-abc", "host": "other.cluster-x.rds.amazonaws.com"},
        {"host": "mfg-aurora-abc.cluster-x.ap-northeast-2.rds.amazonaws.com"},
    ],
)
def test_documents_cluster_is_named_by_the_store_secret(monkeypatch, secret):
    secrets = MagicMock()
    secrets.get_secret_value.return_value = {
        "SecretString": json.dumps({**secret, "password": _CREDENTIAL})
    }
    aurora = {
        "Engine": "aurora-postgresql",
        "EngineVersion": "15.17",
        "Status": "available",
        "ServerlessV2ScalingConfiguration": {"MinCapacity": 0.5, "MaxCapacity": 2.0},
        "IAMDatabaseAuthenticationEnabled": False,
        "StorageEncrypted": True,
    }
    rds, cloudwatch = _rds(aurora), _cloudwatch([0.5])
    _use(monkeypatch, "secretsmanager", secrets)
    _use(monkeypatch, "rds", rds)
    _use(monkeypatch, "cloudwatch", cloudwatch)
    monkeypatch.setattr(infra.settings, "aurora_secret_arn", "arn:aws:secretsmanager:x:y:secret:z")

    first, second = infra._documents(), infra._documents()

    rds.describe_db_clusters.assert_called_with(DBClusterIdentifier="mfg-aurora-abc")
    metric = cloudwatch.get_metric_data.call_args.kwargs["MetricDataQueries"][0]["MetricStat"][
        "Metric"
    ]
    assert metric["Namespace"] == "AWS/RDS"
    assert (first.identifier, first.engine, first.current_capacity) == (
        "mfg-aurora-abc",
        "aurora-postgresql",
        0.5,
    )
    assert _CREDENTIAL not in first.model_dump_json()
    # The identifier is read once; the cluster is asked every time.
    assert secrets.get_secret_value.call_count == 1
    assert second.identifier == "mfg-aurora-abc"


# ─── search ─────────────────────────────────────────────────────────────────


def _collections() -> MagicMock:
    aoss = MagicMock()
    aoss.batch_get_collection.return_value = {
        "collectionDetails": [
            {
                "name": f"{PREFIX}-search",
                "status": "ACTIVE",
                "type": "VECTORSEARCH",
                "standbyReplicas": "ENABLED",
                "arn": "arn:aws:aoss:ap-northeast-2:111111111111:collection/abc",
                "collectionEndpoint": "https://abc.ap-northeast-2.aoss.amazonaws.com",
            }
        ]
    }
    return aoss


def test_search_collection_by_name_and_index_count(monkeypatch):
    aoss, search = _collections(), MagicMock()
    search.client.count.return_value = {"count": 7421}
    _use(monkeypatch, "opensearch_serverless", aoss)
    monkeypatch.setattr(infra, "get_search", lambda: search)
    monkeypatch.setattr(infra.settings, "opensearch_host", "abc.ap-northeast-2.aoss.amazonaws.com")

    status = infra._search()

    # By name: the IAM grant is conditioned on the collection name.
    aoss.batch_get_collection.assert_called_once_with(names=[f"{PREFIX}-search"])
    assert (status.collection, status.status, status.type, status.standby_replicas) == (
        f"{PREFIX}-search",
        "ACTIVE",
        "VECTORSEARCH",
        "ENABLED",
    )
    assert (status.index, status.doc_count, status.doc_count_error) == ("mfg-search", 7421, None)
    assert "aoss.amazonaws.com" not in status.model_dump_json()  # no endpoint, no ARN


def test_search_count_and_collection_fail_on_their_own(monkeypatch):
    aoss, search = MagicMock(), MagicMock()
    aoss.batch_get_collection.side_effect = _client_error("AccessDeniedException")
    search.client.count.return_value = {"count": 12}
    _use(monkeypatch, "opensearch_serverless", aoss)
    monkeypatch.setattr(infra, "get_search", lambda: search)
    monkeypatch.setattr(infra.settings, "opensearch_host", "abc.aoss.amazonaws.com")

    denied = infra._search()

    assert denied.error == "access_denied" and denied.status is None
    assert denied.doc_count == 12 and denied.doc_count_error is None

    _use(monkeypatch, "opensearch_serverless", _collections())
    search.client.count.side_effect = type("ConnectionTimeout", (Exception,), {})()

    no_count = infra._search()

    assert no_count.error is None and no_count.status == "ACTIVE"
    assert no_count.doc_count is None and no_count.doc_count_error == "unreachable"


def test_search_count_without_a_host_asks_nothing(monkeypatch):
    _use(monkeypatch, "opensearch_serverless", _collections())
    monkeypatch.setattr(infra, "get_search", MagicMock(side_effect=AssertionError("not asked")))
    monkeypatch.setattr(infra.settings, "opensearch_host", "")

    status = infra._search()

    assert status.doc_count is None and status.doc_count_error == "not_configured"


# ─── edge and auth ──────────────────────────────────────────────────────────


def _distribution() -> dict:
    return {
        "Distribution": {
            "Id": "E0000000000000",
            "Status": "Deployed",
            "DomainName": "d111111abcdef8.cloudfront.net",
            "DistributionConfig": {
                "Enabled": True,
                "PriceClass": "PriceClass_All",
                "HttpVersion": "http2",
                "Aliases": {"Quantity": 1, "Items": ["mfg-ontology.example.com"]},
                "Origins": {
                    "Items": [
                        {
                            "DomainName": "alb.example.com",
                            "CustomHeaders": {
                                "Items": [
                                    {
                                        "HeaderName": "X-Origin-Verify",
                                        "HeaderValue": "origin-secret-value",
                                    }
                                ]
                            },
                        }
                    ]
                },
            },
        }
    }


def test_edge_reads_the_id_once_and_never_returns_the_origin_header(monkeypatch):
    ssm, cloudfront = MagicMock(), MagicMock()
    ssm.get_parameter.return_value = {"Parameter": {"Value": "E0000000000000"}}
    cloudfront.get_distribution.return_value = _distribution()
    _use(monkeypatch, "ssm_edge", ssm)
    _use(monkeypatch, "cloudfront", cloudfront)
    monkeypatch.setattr(infra.settings, "cloudfront_distribution_id", "")

    first, _second = infra._edge(), infra._edge()

    ssm.get_parameter.assert_called_once_with(Name=f"/{PREFIX}/edge/distribution-id")
    cloudfront.get_distribution.assert_called_with(Id="E0000000000000")
    assert cloudfront.get_distribution.call_count == 2
    assert (first.status, first.enabled, first.price_class, first.http_version) == (
        "Deployed",
        True,
        "PriceClass_All",
        "http2",
    )
    assert first.aliases == ["mfg-ontology.example.com"]
    assert first.domain_name == "d111111abcdef8.cloudfront.net"
    dumped = first.model_dump_json()
    assert "origin-secret-value" not in dumped and "alb.example.com" not in dumped


def test_edge_id_from_the_environment_skips_the_parameter(monkeypatch):
    ssm, cloudfront = MagicMock(), MagicMock()
    cloudfront.get_distribution.return_value = _distribution()
    _use(monkeypatch, "ssm_edge", ssm)
    _use(monkeypatch, "cloudfront", cloudfront)
    monkeypatch.setattr(infra.settings, "cloudfront_distribution_id", "EENVIRONMENT00")

    assert infra._edge().error is None

    ssm.get_parameter.assert_not_called()
    cloudfront.get_distribution.assert_called_once_with(Id="EENVIRONMENT00")


def test_edge_without_the_parameter_is_not_found_and_is_asked_again(monkeypatch):
    ssm = MagicMock()
    ssm.get_parameter.side_effect = _client_error("ParameterNotFound")
    _use(monkeypatch, "ssm_edge", ssm)
    _use(monkeypatch, "cloudfront", MagicMock())
    monkeypatch.setattr(infra.settings, "cloudfront_distribution_id", "")

    assert infra._edge().error == "not_found"
    assert infra._edge().error == "not_found"

    assert ssm.get_parameter.call_count == 2  # a failure is not kept


def test_auth_pool_name_and_estimated_users(monkeypatch):
    cognito = MagicMock()
    cognito.describe_user_pool.return_value = {
        "UserPool": {
            "Name": "mfg-pool",
            "EstimatedNumberOfUsers": 2,
            "MfaConfiguration": "OPTIONAL",
        }
    }
    _use(monkeypatch, "cognito_idp", cognito)
    monkeypatch.setattr(infra.settings, "cognito_user_pool_id", "us-east-1_TESTPOOL")

    status = infra._auth()

    cognito.describe_user_pool.assert_called_once_with(UserPoolId="us-east-1_TESTPOOL")
    assert (status.pool_id, status.pool_name, status.estimated_users, status.mfa) == (
        "us-east-1_TESTPOOL",
        "mfg-pool",
        2,
        "OPTIONAL",
    )


def test_auth_denied_keeps_the_pool_id(monkeypatch):
    cognito = MagicMock()
    cognito.describe_user_pool.side_effect = _client_error("AccessDeniedException")
    _use(monkeypatch, "cognito_idp", cognito)
    monkeypatch.setattr(infra.settings, "cognito_user_pool_id", "us-east-1_TESTPOOL")

    status = infra._auth()

    assert status.error == "access_denied" and status.pool_id == "us-east-1_TESTPOOL"
    assert status.estimated_users is None


# ─── the page ───────────────────────────────────────────────────────────────


def _stub_probes(monkeypatch, **override):
    """Every group answers at once; `override` replaces a read."""
    calls = {"n": 0}

    def counted(empty):
        def read():
            calls["n"] += 1
            return empty(None)

        return read

    for name, (_read, empty) in list(infra._PROBES.items()):
        monkeypatch.setitem(infra._PROBES, name, (override.get(name) or counted(empty), empty))
    return calls


def test_collect_reports_every_group_and_the_configured_models(monkeypatch):
    _stub_probes(monkeypatch)
    monkeypatch.setattr(infra.settings, "haiku_model", "global.anthropic.claude-haiku-5-5")

    status = infra.collect()

    assert status.cache_ttl_s == infra.CACHE_TTL_S
    assert dt.datetime.fromisoformat(status.checked_at).utcoffset() == dt.timedelta(0)
    assert status.graph.capacity_unit == "NCU" and status.documents.capacity_unit == "ACU"
    assert status.ai.haiku_model == "global.anthropic.claude-haiku-5-5"
    assert status.ai.chat_model == infra.settings.sonnet_model


def test_collect_keeps_the_result_then_reads_again(monkeypatch):
    calls = _stub_probes(monkeypatch)

    first = infra.collect()
    assert infra.collect() is first and calls["n"] == len(infra._PROBES)

    monkeypatch.setattr(infra, "CACHE_TTL_S", 0)  # the kept result is now too old
    assert infra.collect() is not first and calls["n"] == 2 * len(infra._PROBES)


def test_a_read_that_raises_leaves_the_other_groups(monkeypatch):
    def broken():
        raise RuntimeError("bug in a read")

    _stub_probes(monkeypatch, edge=broken)

    status = infra.collect()

    assert status.edge.error == "error"
    assert status.compute.error is None and status.auth.error is None


def test_a_read_past_the_deadline_is_unreachable(monkeypatch):
    release = threading.Event()

    def stuck():
        release.wait(5)
        return infra.AuthStatus()

    _stub_probes(monkeypatch, auth=stuck)
    monkeypatch.setattr(infra, "_DEADLINE_S", 0.05)
    try:
        status = infra.collect()
    finally:
        release.set()

    assert status.auth.error == "unreachable"
    assert status.compute.error is None
