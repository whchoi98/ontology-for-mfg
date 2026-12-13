"""Cognito JWT bearer middleware. Verifies the ID token's RS256 signature against the
user pool's JWKS public keys, plus its iss / aud / token_use / exp claims. Group claim
(`cognito:groups`) is exposed via request.state.user_groups so downstream
router-level guards can authorize per persona.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Iterable

import jwt
import requests
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from api.config import settings

log = logging.getLogger("mfg.auth")

_JWKS_TTL_S = 3600
# Least time between two JWKS fetches. With keys cached, a failed refresh or an unknown
# `kid` (a forged token, or a key rotation) must not become one fetch per request; with
# none cached, requests during an outage fail fast instead of each waiting on a timeout.
_JWKS_RETRY_S = 60
_JWKS_COLD_RETRY_S = 5
# Tolerates clock skew between Cognito and the task — PyJWT rejects an `iat` in the future.
_LEEWAY_S = 30


class JwksUnavailable(Exception):
    """The pool's signing keys could not be fetched and none are cached.

    An infrastructure failure, not a bad token: the middleware answers 503, because a 401
    would send every browser into the login redirect while Cognito is unreachable."""


class CognitoJwtVerifier:
    """Verifies ID tokens that the pool minted for our app client (the mfg_id_token cookie)."""

    def __init__(self) -> None:
        self._keys: dict[str, jwt.PyJWK] = {}
        self._fetched_at: float = 0.0  # last successful fetch
        self._attempted_at: float = 0.0  # last fetch attempt, successful or not
        # Held only while the JWKS is being downloaded (verify() runs in the threadpool).
        self._fetch_lock = threading.Lock()

    @property
    def issuer(self) -> str:
        return (
            f"https://cognito-idp.{settings.cognito_region}.amazonaws.com"
            f"/{settings.cognito_user_pool_id}"
        )

    def _fetch_keys(self) -> None:
        resp = requests.get(f"{self.issuer}/.well-known/jwks.json", timeout=5)
        resp.raise_for_status()
        # One assignment: a reader on another thread sees the old cache or the new one.
        self._keys = {k["kid"]: jwt.PyJWK(k) for k in resp.json().get("keys", [])}
        self._fetched_at = time.time()

    def _refresh_due(self, kid: str | None) -> bool:
        """Fetch when there is nothing cached, the cache is an hour old, or the token names
        a key we have not seen (Cognito rotated) — but not more often than the retry gap."""
        now = time.time()
        wanted = (
            not self._keys
            or now - self._fetched_at >= _JWKS_TTL_S
            or (kid is not None and kid not in self._keys)
        )
        gap = _JWKS_RETRY_S if self._keys else _JWKS_COLD_RETRY_S
        return wanted and now - self._attempted_at >= gap

    def _refresh(self) -> None:
        self._attempted_at = time.time()
        try:
            self._fetch_keys()
        except Exception as e:
            if not self._keys:
                raise JwksUnavailable(f"{type(e).__name__}: {e}") from e
            # Keep the cached keys: they rarely change, and a failed refresh must not
            # sign every user out.
            log.warning(
                "auth: JWKS refresh failed, keeping %d cached key(s): %s", len(self._keys), e
            )

    def _signing_key(self, kid: str | None) -> jwt.PyJWK:
        if kid is not None and kid in self._keys:
            # The cache can serve this request, so it never waits for another thread's
            # download (up to 5 s). When a refresh is due and nobody is doing it, this
            # request does it.
            if self._refresh_due(kid) and self._fetch_lock.acquire(blocking=False):
                try:
                    if self._refresh_due(kid):
                        self._refresh()
                finally:
                    self._fetch_lock.release()
        else:
            # Not cached (cold start, rotated key): take the lock first, so a download in
            # flight is waited for instead of being mistaken for one that just failed.
            with self._fetch_lock:
                if self._refresh_due(kid):
                    self._refresh()
        keys = self._keys
        if not keys:
            raise JwksUnavailable("JWKS fetch failed moments ago; not retried yet")
        key = keys.get(kid) if kid else None
        if key is None:
            raise jwt.InvalidTokenError("kid not in JWKS")
        return key

    def verify(self, token: str) -> dict:
        kid = jwt.get_unverified_header(token).get("kid")
        claims = jwt.decode(
            token,
            self._signing_key(kid).key,
            algorithms=["RS256"],
            audience=settings.cognito_client_id,
            issuer=self.issuer,
            leeway=_LEEWAY_S,
            options={"require": ["exp", "iat", "iss", "aud", "token_use"]},
        )
        # An access token from the same pool is signed by the same keys but carries no `aud`
        # and is not what the cookie holds — accept ID tokens only.
        if claims["token_use"] != "id":
            raise jwt.InvalidTokenError(f"token_use={claims['token_use']!r}, expected 'id'")
        return claims


verifier = CognitoJwtVerifier()


class CognitoBearerAuth(BaseHTTPMiddleware):
    def __init__(self, app, exempt_paths: Iterable[str] = ()):
        super().__init__(app)
        self.exempt = set(exempt_paths) | {"/healthz", "/docs", "/openapi.json", "/api/auth"}

    async def dispatch(self, request: Request, call_next):
        if any(request.url.path.startswith(p) for p in self.exempt):
            return await call_next(request)
        # Accept either Authorization: Bearer <token> OR mfg_id_token cookie
        auth = request.headers.get("authorization", "")
        token: str | None = None
        if auth.lower().startswith("bearer "):
            token = auth[7:].strip()
        if not token:
            token = request.cookies.get("mfg_id_token")
        if not token:
            log.warning(
                "auth: no token for %s %s (cookies: %s)",
                request.method,
                request.url.path,
                list(request.cookies.keys()),
            )
            return JSONResponse({"error": "authentication required"}, status_code=401)
        try:
            # In the threadpool: a JWKS refresh is a blocking HTTP call (up to 5 s) and
            # this coroutine runs on the event loop that serves every other request.
            claims = await run_in_threadpool(verifier.verify, token)
        except jwt.PyJWTError as e:
            log.warning("auth: jwt error for %s %s — %s", request.method, request.url.path, e)
            return JSONResponse({"error": "invalid token"}, status_code=401)
        except JwksUnavailable as e:
            log.error(
                "auth: signing keys unavailable for %s %s — %s", request.method, request.url.path, e
            )
            return JSONResponse(
                {"error": "authentication service unavailable"},
                status_code=503,
                headers={"Retry-After": str(_JWKS_COLD_RETRY_S)},
            )
        except Exception as e:
            log.error(
                "auth: unexpected error for %s %s — %s: %s",
                request.method,
                request.url.path,
                type(e).__name__,
                e,
            )
            return JSONResponse({"error": "authentication error"}, status_code=401)
        request.state.user_email = claims.get("email")
        request.state.user_groups = claims.get("cognito:groups", []) or []
        return await call_next(request)
