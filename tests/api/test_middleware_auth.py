# tests/api/test_middleware_auth.py
import threading
import time
from unittest.mock import patch

import jwt
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from api import middleware_auth
from api.middleware_auth import CognitoBearerAuth
from tests.api.jwt_helpers import KID, id_token, jwks_response, new_key

SIGNING_KEY = new_key()


@pytest.fixture(autouse=True)
def fresh_jwks_cache(monkeypatch):
    # The verifier caches JWKS for an hour; isolate each test from the others.
    if hasattr(middleware_auth, "CognitoJwtVerifier"):
        monkeypatch.setattr(middleware_auth, "verifier", middleware_auth.CognitoJwtVerifier())


def _client() -> TestClient:
    app = FastAPI()
    app.add_middleware(CognitoBearerAuth, exempt_paths=["/healthz"])

    @app.get("/api/private")
    def private(request: Request):
        return {"email": request.state.user_email, "groups": request.state.user_groups}

    return TestClient(app)


def _get_with_cookie(token: str):
    client = _client()
    client.cookies.set("mfg_id_token", token)
    return client.get("/api/private")


@patch("api.middleware_auth.requests.get")
def test_auth_rejects_missing_bearer(_mock_get):
    app = FastAPI()
    app.add_middleware(CognitoBearerAuth, exempt_paths=["/healthz"])
    client = TestClient(app)
    r = client.get("/api/private")
    assert r.status_code == 401
    # Accept either old or new error message
    err = r.json().get("error", "")
    assert "token" in err.lower() or "auth" in err.lower()


@patch("api.middleware_auth.requests.get")
def test_auth_allows_exempt_paths(_mock_get):
    app = FastAPI()
    app.add_middleware(CognitoBearerAuth, exempt_paths=["/healthz"])

    @app.get("/healthz")
    def hz():
        return {"ok": True}

    client = TestClient(app)
    assert client.get("/healthz").status_code == 200


@patch("api.middleware_auth.requests.get")
def test_valid_id_token_cookie_is_accepted(mock_get):
    mock_get.return_value = jwks_response(SIGNING_KEY)
    r = _get_with_cookie(id_token(SIGNING_KEY))
    assert r.status_code == 200
    assert r.json() == {"email": "demo@whchoi.net", "groups": ["engineers"]}


@patch("api.middleware_auth.requests.get")
def test_valid_bearer_token_is_accepted(mock_get):
    mock_get.return_value = jwks_response(SIGNING_KEY)
    r = _client().get("/api/private", headers={"Authorization": f"Bearer {id_token(SIGNING_KEY)}"})
    assert r.status_code == 200


@patch("api.middleware_auth.requests.get")
def test_jwks_is_cached_across_requests(mock_get):
    mock_get.return_value = jwks_response(SIGNING_KEY)
    client = _client()
    client.cookies.set("mfg_id_token", id_token(SIGNING_KEY))
    assert client.get("/api/private").status_code == 200
    assert client.get("/api/private").status_code == 200
    assert mock_get.call_count == 1


@pytest.mark.parametrize(
    "token_factory",
    [
        pytest.param(
            lambda: id_token(SIGNING_KEY, iat=int(time.time()) - 7200, exp=int(time.time()) - 3600),
            id="expired",
        ),
        pytest.param(lambda: id_token(new_key()), id="forged-signature-same-kid"),
        pytest.param(lambda: id_token(SIGNING_KEY, kid="rotated-away"), id="unknown-kid"),
        pytest.param(
            lambda: jwt.encode(
                {"email": "x@evil", "exp": int(time.time()) + 3600},
                key="",
                algorithm="none",
                headers={"kid": KID},
            ),
            id="alg-none",
        ),
        pytest.param(
            lambda: id_token(
                SIGNING_KEY, iss="https://cognito-idp.us-east-1.amazonaws.com/us-east-1_OtherPool"
            ),
            id="wrong-issuer",
        ),
        pytest.param(
            lambda: id_token(SIGNING_KEY, aud="some-other-app-client"), id="wrong-audience"
        ),
        pytest.param(lambda: id_token(SIGNING_KEY, token_use="access"), id="access-token"),
        pytest.param(lambda: "not-a-jwt", id="garbage"),
    ],
)
@patch("api.middleware_auth.requests.get")
def test_invalid_tokens_are_rejected(mock_get, token_factory):
    mock_get.return_value = jwks_response(SIGNING_KEY)
    r = _get_with_cookie(token_factory())
    assert r.status_code == 401
    # Do not echo verifier internals back to the client.
    assert r.json() == {"error": "invalid token"}


# ─── JWKS cache: outages and key rotation ──────────────────────────────────


@patch("api.middleware_auth.requests.get")
def test_cached_keys_survive_a_failed_refresh(mock_get):
    """An hour-old cache plus a JWKS outage used to mean 401 for everyone (and a 5 s
    blocking fetch per request). The cached keys keep working."""
    mock_get.return_value = jwks_response(SIGNING_KEY)
    client = _client()
    client.cookies.set("mfg_id_token", id_token(SIGNING_KEY))
    assert client.get("/api/private").status_code == 200

    v = middleware_auth.verifier
    v._fetched_at -= middleware_auth._JWKS_TTL_S + 1  # the cache is now stale
    v._attempted_at -= middleware_auth._JWKS_TTL_S + 1
    mock_get.side_effect = ConnectionError("cognito unreachable")

    assert client.get("/api/private").status_code == 200
    assert client.get("/api/private").status_code == 200
    # One failed refresh, then no further attempt inside the retry gap.
    assert mock_get.call_count == 2


@patch("api.middleware_auth.requests.get")
def test_no_keys_and_no_jwks_is_503_not_401(mock_get):
    """Nothing cached and Cognito unreachable is our outage, not a bad token: 401 would
    send every browser into the login redirect."""
    mock_get.side_effect = ConnectionError("cognito unreachable")
    client = _client()
    client.cookies.set("mfg_id_token", id_token(SIGNING_KEY))
    r = client.get("/api/private")
    assert r.status_code == 503
    assert r.headers["retry-after"] == str(middleware_auth._JWKS_COLD_RETRY_S)
    # The next request inside the gap fails fast instead of waiting on another timeout.
    assert client.get("/api/private").status_code == 503
    assert mock_get.call_count == 1


@patch("api.middleware_auth.requests.get")
def test_rotated_signing_key_is_picked_up_without_waiting_for_the_ttl(mock_get):
    old, new = SIGNING_KEY, new_key()
    mock_get.return_value = jwks_response(old)
    client = _client()
    client.cookies.set("mfg_id_token", id_token(old))
    assert client.get("/api/private").status_code == 200

    # Cognito rotates: tokens now carry a kid the cache has never seen.
    mock_get.return_value = jwks_response(new, kid="rotated")
    middleware_auth.verifier._attempted_at -= middleware_auth._JWKS_RETRY_S + 1
    client.cookies.set("mfg_id_token", id_token(new, kid="rotated"))
    assert client.get("/api/private").status_code == 200
    assert mock_get.call_count == 2


@patch("api.middleware_auth.requests.get")
def test_unknown_kid_does_not_refetch_on_every_request(mock_get):
    """A forged `kid` must not turn each request into an outbound JWKS fetch."""
    mock_get.return_value = jwks_response(SIGNING_KEY)
    client = _client()
    client.cookies.set("mfg_id_token", id_token(SIGNING_KEY))
    assert client.get("/api/private").status_code == 200  # warm the cache (1 fetch)

    client.cookies.set("mfg_id_token", id_token(new_key(), kid="made-up"))
    for _ in range(3):
        assert client.get("/api/private").status_code == 401
    assert mock_get.call_count == 1  # inside the retry gap: no extra fetch


@patch("api.middleware_auth.requests.get")
def test_refresh_in_flight_does_not_block_requests_the_cache_can_serve(mock_get):
    """The JWKS download takes up to 5 s. While one thread refreshes a stale cache, a
    request whose key is cached must be verified at once, not queued behind the download."""
    mock_get.return_value = jwks_response(SIGNING_KEY)
    v = middleware_auth.verifier
    token = id_token(SIGNING_KEY)
    assert v.verify(token)["email"]  # warm the cache

    v._fetched_at -= middleware_auth._JWKS_TTL_S + 1  # stale: the next verify refreshes
    v._attempted_at -= middleware_auth._JWKS_TTL_S + 1
    downloading, release = threading.Event(), threading.Event()

    def slow_jwks(*_a, **_kw):
        downloading.set()
        assert release.wait(5), "the download was never released"
        return jwks_response(SIGNING_KEY)

    mock_get.side_effect = slow_jwks
    refresher = threading.Thread(target=v.verify, args=(token,))
    refresher.start()
    try:
        assert downloading.wait(5)
        done = threading.Event()
        other = threading.Thread(target=lambda: (v.verify(token), done.set()))
        other.start()
        # Verified from the cache while the refresh is still downloading.
        assert done.wait(2), "a cached key waited for the JWKS download"
        other.join(2)
    finally:
        release.set()
        refresher.join(5)
    assert mock_get.call_count == 2  # the warm-up and the one refresh — no second download


@patch("api.middleware_auth.requests.get")
def test_cold_start_requests_wait_for_the_fetch_in_flight(mock_get):
    """With nothing cached, a second request must wait for the download another thread
    started — not answer 503 because the cache is still empty."""
    downloading, release = threading.Event(), threading.Event()

    def slow_jwks(*_a, **_kw):
        downloading.set()
        assert release.wait(5), "the download was never released"
        return jwks_response(SIGNING_KEY)

    mock_get.side_effect = slow_jwks
    v = middleware_auth.verifier
    token = id_token(SIGNING_KEY)
    results: list[object] = []

    def run():
        try:
            results.append(v.verify(token)["email"])
        except Exception as e:  # noqa: BLE001 — the assertion below reports it
            results.append(e)

    first = threading.Thread(target=run)
    first.start()
    assert downloading.wait(5)
    second = threading.Thread(target=run)
    second.start()
    second.join(0.3)
    assert second.is_alive(), "the second request did not wait for the download"
    release.set()
    first.join(5)
    second.join(5)
    assert len(results) == 2 and all(isinstance(r, str) for r in results), results
    assert mock_get.call_count == 1  # one download served both
