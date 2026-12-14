"""Document store for what users define at runtime: competency questions and metrics.

One table, `(kind, id) -> jsonb`, on the Aurora PostgreSQL cluster the data stack
already runs (ADR-014). The two API tasks share it, so a definition saved through one
is visible through the other.

Without a reachable database the store is an in-process dict seeded with the built-in
definitions: the pages still render and a definition can be tried out, but it is lost
on restart and not shared between tasks. `backend` says which one answered — the API
passes it on (`store: "postgres" | "memory"`) so the UI never presents a memory write
as saved.

The graph is not written here or anywhere else in the API (ADR-002).
"""

from __future__ import annotations

import copy
import json
import logging
import os
import threading
import time
from collections.abc import Callable
from typing import Any, Protocol

from api.aws_clients import secretsmanager
from api.config import settings

log = logging.getLogger("mfg.store")

Doc = dict[str, Any]
Seed = list[tuple[str, Doc]]

_PROBE_INTERVAL_S = 60.0
_CONNECT_TIMEOUT_S = 5
# Every statement here touches one row or a few dozen. Anything slower is a lock
# held elsewhere or a sick database: fail the request instead of holding the
# process-wide connection.
_SESSION_OPTIONS = "-c statement_timeout=5000 -c lock_timeout=5000"


class StoreUnavailable(RuntimeError):
    """The database was in use and stopped answering. Nothing was written."""


class NotFound(KeyError):
    pass


class Forbidden(PermissionError):
    """The caller may not change this document. Who may is the services' rule
    (`metrics`, `cq`); `reason` is the sentence shown to the caller."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class SecretIncomplete(RuntimeError):
    """The cluster secret lacks a field the connection needs. The message names
    the missing fields and nothing else, so it is safe to log."""


class AlreadyExists(ValueError):
    pass


class DocStore(Protocol):
    backend: str

    def list(self, kind: str) -> list[Doc]: ...

    def get(self, kind: str, doc_id: str) -> Doc | None: ...

    def create(self, kind: str, doc_id: str, body: Doc) -> Doc: ...

    def mutate(self, kind: str, doc_id: str, fn: Callable[[Doc], Doc]) -> Doc:
        """Read, change and write one document atomically. `fn` gets a copy and
        returns the new body; raising inside it leaves the document untouched."""
        ...

    def delete(self, kind: str, doc_id: str) -> bool: ...

    def seed(self, kind: str, docs: Seed, version: int) -> None:
        """Insert the built-in documents once per `version` (existing ids are kept,
        so an edited built-in survives; a deleted one returns only with a new version)."""
        ...


class MemoryStore:
    backend = "memory"

    def __init__(self) -> None:
        self._docs: dict[tuple[str, str], Doc] = {}
        self._seeded: dict[str, int] = {}
        self._lock = threading.RLock()

    def list(self, kind: str) -> list[Doc]:
        with self._lock:
            return [copy.deepcopy(v) for (k, _), v in sorted(self._docs.items()) if k == kind]

    def get(self, kind: str, doc_id: str) -> Doc | None:
        with self._lock:
            doc = self._docs.get((kind, doc_id))
            return copy.deepcopy(doc) if doc is not None else None

    def create(self, kind: str, doc_id: str, body: Doc) -> Doc:
        with self._lock:
            if (kind, doc_id) in self._docs:
                raise AlreadyExists(doc_id)
            self._docs[(kind, doc_id)] = copy.deepcopy(body)
            return copy.deepcopy(body)

    def mutate(self, kind: str, doc_id: str, fn: Callable[[Doc], Doc]) -> Doc:
        with self._lock:
            current = self._docs.get((kind, doc_id))
            if current is None:
                raise NotFound(doc_id)
            updated = fn(copy.deepcopy(current))
            self._docs[(kind, doc_id)] = copy.deepcopy(updated)
            return updated

    def delete(self, kind: str, doc_id: str) -> bool:
        with self._lock:
            return self._docs.pop((kind, doc_id), None) is not None

    def seed(self, kind: str, docs: Seed, version: int) -> None:
        with self._lock:
            if self._seeded.get(kind, 0) >= version:
                return
            for doc_id, body in docs:
                self._docs.setdefault((kind, doc_id), copy.deepcopy(body))
            self._seeded[kind] = version


_DDL = """
CREATE TABLE IF NOT EXISTS mfg_docs (
    kind        text        NOT NULL,
    id          text        NOT NULL,
    body        jsonb       NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (kind, id)
)
"""
_SEED_KIND = "_seed"


class PostgresStore:
    """One connection per process behind a lock — the routes that use it are admin
    screens and two chat tools, not a hot path. A dropped connection is reopened once."""

    backend = "postgres"

    def __init__(self, dsn: str):
        import psycopg  # the import is local so a missing driver falls back to memory

        self._psycopg = psycopg
        self._dsn = dsn
        self._conn: Any = None
        self._lock = threading.RLock()
        with self._lock:
            conn = self._connection()
            try:
                conn.execute(_DDL)
            except psycopg.errors.UniqueViolation:
                # IF NOT EXISTS is not atomic across sessions: two tasks starting
                # together can both pass the existence check, and the loser's row in
                # pg_type then fails on pg_type_typname_nsp_index. The table is there.
                pass

    def _connection(self) -> Any:
        if self._conn is None or self._conn.closed:
            self._conn = self._psycopg.connect(
                self._dsn,
                autocommit=True,
                connect_timeout=_CONNECT_TIMEOUT_S,
                options=_SESSION_OPTIONS,
            )
        return self._conn

    def _drop_connection(self) -> None:
        try:
            if self._conn is not None:
                self._conn.close()
        except Exception:  # already broken — that is why it is being dropped
            pass
        self._conn = None

    def _run(self, work: Callable[[Any], Any]) -> Any:
        lost = (self._psycopg.OperationalError, self._psycopg.InterfaceError)
        # A timeout is not a lost connection (both are OperationalError subclasses, so
        # this is caught first): the session is fine and waiting again would only
        # double the time the caller is held.
        timed_out = (self._psycopg.errors.QueryCanceled, self._psycopg.errors.LockNotAvailable)
        with self._lock:
            for attempt in (1, 2):
                try:
                    return work(self._connection())
                except timed_out as e:
                    raise StoreUnavailable(type(e).__name__) from e
                except lost as e:
                    self._drop_connection()
                    if attempt == 2:
                        raise StoreUnavailable(type(e).__name__) from e
        raise AssertionError("unreachable")

    def _jsonb(self, body: Doc) -> Any:
        return self._psycopg.types.json.Jsonb(body)

    def list(self, kind: str) -> list[Doc]:
        def work(conn: Any) -> list[Doc]:
            cur = conn.execute("SELECT body FROM mfg_docs WHERE kind = %s ORDER BY id", (kind,))
            return [row[0] for row in cur.fetchall()]

        return self._run(work)

    def get(self, kind: str, doc_id: str) -> Doc | None:
        def work(conn: Any) -> Doc | None:
            cur = conn.execute(
                "SELECT body FROM mfg_docs WHERE kind = %s AND id = %s", (kind, doc_id)
            )
            row = cur.fetchone()
            return row[0] if row else None

        return self._run(work)

    def create(self, kind: str, doc_id: str, body: Doc) -> Doc:
        def work(conn: Any) -> Doc:
            cur = conn.execute(
                "INSERT INTO mfg_docs (kind, id, body) VALUES (%s, %s, %s) "
                "ON CONFLICT (kind, id) DO NOTHING",
                (kind, doc_id, self._jsonb(body)),
            )
            if cur.rowcount == 0:
                raise AlreadyExists(doc_id)
            return body

        return self._run(work)

    def mutate(self, kind: str, doc_id: str, fn: Callable[[Doc], Doc]) -> Doc:
        def work(conn: Any) -> Doc:
            with conn.transaction():
                cur = conn.execute(
                    "SELECT body FROM mfg_docs WHERE kind = %s AND id = %s FOR UPDATE",
                    (kind, doc_id),
                )
                row = cur.fetchone()
                if row is None:
                    raise NotFound(doc_id)
                updated = fn(row[0])
                conn.execute(
                    "UPDATE mfg_docs SET body = %s, updated_at = now() WHERE kind = %s AND id = %s",
                    (self._jsonb(updated), kind, doc_id),
                )
                return updated

        return self._run(work)

    def delete(self, kind: str, doc_id: str) -> bool:
        def work(conn: Any) -> bool:
            cur = conn.execute("DELETE FROM mfg_docs WHERE kind = %s AND id = %s", (kind, doc_id))
            return cur.rowcount > 0

        return self._run(work)

    def seed(self, kind: str, docs: Seed, version: int) -> None:
        def work(conn: Any) -> None:
            with conn.transaction():
                # The marker row is the lock: of two tasks starting together, the second
                # waits here and then finds the version already recorded.
                conn.execute(
                    "INSERT INTO mfg_docs (kind, id, body) VALUES (%s, %s, %s) "
                    "ON CONFLICT (kind, id) DO NOTHING",
                    (_SEED_KIND, kind, self._jsonb({"version": 0})),
                )
                cur = conn.execute(
                    "SELECT body FROM mfg_docs WHERE kind = %s AND id = %s FOR UPDATE",
                    (_SEED_KIND, kind),
                )
                if int(cur.fetchone()[0].get("version", 0)) >= version:
                    return  # leaving the block commits the marker row and frees the lock
                for doc_id, body in docs:
                    conn.execute(
                        "INSERT INTO mfg_docs (kind, id, body) VALUES (%s, %s, %s) "
                        "ON CONFLICT (kind, id) DO NOTHING",
                        (kind, doc_id, self._jsonb(body)),
                    )
                conn.execute(
                    "UPDATE mfg_docs SET body = %s, updated_at = now() WHERE kind = %s AND id = %s",
                    (self._jsonb({"version": version}), _SEED_KIND, kind),
                )

        self._run(work)


def _dsn() -> str | None:
    """Connection string: `MFG_STORE_DSN` (local / tests) or the cluster's secret."""
    explicit = os.environ.get("MFG_STORE_DSN", "")
    if explicit:
        return explicit
    if not settings.aurora_secret_arn:
        return None
    from psycopg.conninfo import make_conninfo

    secret = json.loads(
        secretsmanager().get_secret_value(SecretId=settings.aurora_secret_arn)["SecretString"]
    )
    missing = [key for key in ("host", "username", "password") if not secret.get(key)]
    if missing:
        raise SecretIncomplete(f"cluster secret has no {', '.join(missing)}")
    return make_conninfo(
        host=secret["host"],
        port=secret.get("port", 5432),
        user=secret["username"],
        password=secret["password"],
        dbname=secret.get("dbname") or "mfg",
        sslmode="require",
    )


_store: DocStore | None = None
_next_probe = 0.0
_store_lock = threading.Lock()


def get_store() -> DocStore:
    """The database when it answers, else the in-process fallback.

    A failed first connection is retried every `_PROBE_INTERVAL_S` — a task that
    started before the database was reachable moves over on its own. Once on the
    database there is no way back to memory: a later outage raises `StoreUnavailable`
    instead of quietly diverging from the other task.
    """
    global _store, _next_probe
    with _store_lock:
        if _store is not None and _store.backend == "postgres":
            return _store
        now = time.monotonic()
        if now >= _next_probe:
            _next_probe = now + _PROBE_INTERVAL_S
            try:
                dsn = _dsn()
                if dsn:
                    _store = PostgresStore(dsn)
                    log.info("document store: postgres")
                    return _store
            except Exception as e:
                # The message can carry the host name; the type is enough to act on.
                # `SecretIncomplete` only names the fields that are absent, so it is shown.
                reason = type(e).__name__
                if isinstance(e, SecretIncomplete):
                    reason = f"{reason}: {e}"
                log.warning("document store: database unreachable (%s) — using memory", reason)
        if _store is None:
            _store = MemoryStore()
        return _store


def reset_store() -> None:
    """Forget the chosen backend (tests; nothing in the API calls this)."""
    global _store, _next_probe
    with _store_lock:
        _store = None
        _next_probe = 0.0
