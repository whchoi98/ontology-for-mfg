"""`api/services/store.py` — the document store behind competency questions and metrics.

The same behaviour is asserted on the in-memory fallback and on PostgreSQL. The
PostgreSQL half runs only when `MFG_TEST_PG_DSN` points at a disposable database."""

from __future__ import annotations

import os
import uuid

import pytest

from api.services import store as st

PG_DSN = os.environ.get("MFG_TEST_PG_DSN", "")


@pytest.fixture(params=["memory", "postgres"])
def docs(request):
    if request.param == "memory":
        yield st.MemoryStore(), f"t{uuid.uuid4().hex[:8]}"
        return
    if not PG_DSN:
        pytest.skip("MFG_TEST_PG_DSN not set")
    store = st.PostgresStore(PG_DSN)
    kind = f"t{uuid.uuid4().hex[:8]}"
    yield store, kind
    for doc in store.list(kind):
        store.delete(kind, doc["id"])
    store.delete("_seed", kind)


def test_create_get_list_delete(docs):
    store, kind = docs
    store.create(kind, "b", {"id": "b", "n": 2})
    store.create(kind, "a", {"id": "a", "n": 1})
    assert store.get(kind, "a") == {"id": "a", "n": 1}
    assert [d["id"] for d in store.list(kind)] == ["a", "b"]  # ordered by id
    assert store.get(kind, "missing") is None
    assert store.delete(kind, "a") is True
    assert store.delete(kind, "a") is False
    assert [d["id"] for d in store.list(kind)] == ["b"]


def test_a_nul_character_is_dropped_the_same_way_on_both_backends(docs):
    """jsonb cannot hold U+0000: PostgreSQL would refuse the whole document."""
    store, kind = docs
    made = store.create(kind, "a", {"id": "a", "text": "a\x00b", "tags": ["x\x00", {"k\x00": 1}]})
    assert made == {"id": "a", "text": "ab", "tags": ["x", {"k": 1}]}
    assert store.get(kind, "a") == made

    changed = store.mutate(kind, "a", lambda doc: {**doc, "text": "\x00c\x00"})
    assert changed["text"] == "c" and store.get(kind, "a")["text"] == "c"


def test_kinds_do_not_see_each_other(docs):
    store, kind = docs
    store.create(kind, "x", {"id": "x"})
    assert store.list(kind + "z") == []
    assert store.get(kind + "z", "x") is None


def test_create_refuses_an_id_that_exists(docs):
    store, kind = docs
    store.create(kind, "a", {"id": "a", "n": 1})
    with pytest.raises(st.AlreadyExists):
        store.create(kind, "a", {"id": "a", "n": 2})
    assert store.get(kind, "a")["n"] == 1


def test_mutate_changes_one_document_and_fails_on_a_missing_one(docs):
    store, kind = docs
    store.create(kind, "a", {"id": "a", "n": 1})
    out = store.mutate(kind, "a", lambda d: {**d, "n": d["n"] + 1})
    assert out["n"] == 2 and store.get(kind, "a")["n"] == 2
    with pytest.raises(st.NotFound):
        store.mutate(kind, "missing", lambda d: d)


def test_an_exception_inside_mutate_leaves_the_document_untouched(docs):
    store, kind = docs
    store.create(kind, "a", {"id": "a", "n": 1})

    def refuse(doc):
        doc["n"] = 99
        raise ValueError("no")

    with pytest.raises(ValueError):
        store.mutate(kind, "a", refuse)
    assert store.get(kind, "a")["n"] == 1


def test_seed_runs_once_per_version_and_keeps_edits_and_deletions(docs):
    store, kind = docs
    built_in = [("a", {"id": "a", "n": 1}), ("b", {"id": "b", "n": 1})]
    store.seed(kind, built_in, 1)
    store.mutate(kind, "a", lambda d: {**d, "n": 5})
    store.delete(kind, "b")

    store.seed(kind, built_in, 1)  # same version: nothing happens
    assert [d["id"] for d in store.list(kind)] == ["a"]
    assert store.get(kind, "a")["n"] == 5

    store.seed(kind, [*built_in, ("c", {"id": "c", "n": 1})], 2)  # new version adds what is missing
    assert [d["id"] for d in store.list(kind)] == ["a", "b", "c"]
    assert store.get(kind, "a")["n"] == 5  # the edit survives


def test_a_returned_document_is_a_copy(docs):
    store, kind = docs
    store.create(kind, "a", {"id": "a", "tags": ["x"]})
    store.get(kind, "a")["tags"].append("y")
    assert store.get(kind, "a")["tags"] == ["x"]


# ─── backend choice ────────────────────────────────────────────────────────


def test_without_a_database_the_store_is_memory():
    assert st.get_store().backend == "memory"
    assert st.get_store() is st.get_store()


def test_an_unreachable_database_falls_back_to_memory_and_is_probed_again(monkeypatch):
    monkeypatch.setenv("MFG_STORE_DSN", "postgresql://nobody@127.0.0.1:1/none")
    attempts = []

    class Unreachable:
        def __init__(self, dsn):
            attempts.append(dsn)
            raise OSError("connection refused")

    monkeypatch.setattr(st, "PostgresStore", Unreachable)
    first = st.get_store()
    assert first.backend == "memory" and len(attempts) == 1
    assert st.get_store() is first and len(attempts) == 1  # not on every call

    monkeypatch.setattr(st, "_next_probe", 0.0)  # the probe interval has passed
    st.get_store()
    assert len(attempts) == 2


def test_once_on_the_database_the_store_never_goes_back_to_memory(monkeypatch):
    monkeypatch.setenv("MFG_STORE_DSN", "postgresql://example")

    class Connected:
        backend = "postgres"

        def __init__(self, dsn):
            self.dsn = dsn

    monkeypatch.setattr(st, "PostgresStore", Connected)
    first = st.get_store()
    assert first.backend == "postgres"
    monkeypatch.setattr(st, "PostgresStore", lambda dsn: (_ for _ in ()).throw(OSError("down")))
    monkeypatch.setattr(st, "_next_probe", 0.0)
    assert st.get_store() is first


def test_a_later_probe_does_not_hold_up_other_callers(monkeypatch):
    """Only the first probe is waited for. A re-probe can take seconds (secret read,
    connect timeout); meanwhile everyone else keeps answering from memory."""
    import threading

    monkeypatch.setenv("MFG_STORE_DSN", "postgresql://example")
    entered, release = threading.Event(), threading.Event()

    class Slow:
        backend = "postgres"

        def __init__(self, dsn):
            entered.set()
            assert release.wait(5)

    monkeypatch.setattr(st, "PostgresStore", lambda dsn: (_ for _ in ()).throw(OSError("down")))
    memory = st.get_store()
    assert memory.backend == "memory"

    monkeypatch.setattr(st, "PostgresStore", Slow)
    monkeypatch.setattr(st, "_next_probe", 0.0)
    found: list = []
    prober = threading.Thread(target=lambda: found.append(st.get_store()))
    prober.start()
    assert entered.wait(5)

    answered: list = []
    other = threading.Thread(target=lambda: answered.append(st.get_store()))
    other.start()
    other.join(2)
    assert answered == [memory]  # did not wait for the probe in flight

    release.set()
    prober.join(5)
    assert found[0].backend == "postgres" and st.get_store() is found[0]


def test_changes_made_in_memory_are_reported_when_the_database_takes_over(monkeypatch, caplog):
    monkeypatch.setenv("MFG_STORE_DSN", "postgresql://example")
    monkeypatch.setattr(st, "PostgresStore", lambda dsn: (_ for _ in ()).throw(OSError("down")))
    memory = st.get_store()
    memory.seed("k", [("seeded", {"id": "seeded"})], 1)  # seeding is not a user's change
    memory.create("k", "a", {"id": "a"})
    memory.mutate("k", "a", lambda doc: {**doc, "n": 1})
    memory.delete("k", "a")

    class Connected:
        backend = "postgres"

        def __init__(self, dsn):
            pass

    monkeypatch.setattr(st, "PostgresStore", Connected)
    monkeypatch.setattr(st, "_next_probe", 0.0)
    with caplog.at_level("INFO", logger=st.log.name):
        assert st.get_store().backend == "postgres"
    assert "3 change(s) made in memory are discarded" in caplog.text


def test_the_dsn_comes_from_the_cluster_secret(monkeypatch):
    monkeypatch.setattr(st.settings, "aurora_secret_arn", "arn:aws:secretsmanager:x:1:secret:s")

    class Secrets:
        def get_secret_value(self, SecretId):  # noqa: N803 — boto3's argument name
            assert SecretId.endswith(":secret:s")
            return {
                "SecretString": '{"host": "db.internal", "port": 5432, "username": "u", '
                '"password": "p w", "dbname": "mfg"}'
            }

    monkeypatch.setattr(st, "secretsmanager", lambda: Secrets())
    dsn = st._dsn()
    assert "host=db.internal" in dsn and "dbname=mfg" in dsn and "sslmode=require" in dsn
    assert "password='p w'" in dsn  # quoted by make_conninfo, never hand-joined


def test_a_cluster_secret_without_a_field_says_which_one_and_nothing_else(monkeypatch, caplog):
    monkeypatch.setattr(st.settings, "aurora_secret_arn", "arn:aws:secretsmanager:x:1:secret:s")

    class Secrets:
        def get_secret_value(self, SecretId):  # noqa: N803 — boto3's argument name
            return {"SecretString": '{"port": 5432, "username": "", "password": "s3cret-value"}'}

    monkeypatch.setattr(st, "secretsmanager", lambda: Secrets())
    with pytest.raises(st.SecretIncomplete, match="host, username"):
        st._dsn()

    with caplog.at_level("WARNING", logger=st.log.name):
        assert st.get_store().backend == "memory"
    assert "SecretIncomplete: cluster secret has no host, username" in caplog.text
    assert "s3cret-value" not in caplog.text


def test_any_other_connection_failure_is_logged_by_type_only(monkeypatch, caplog):
    monkeypatch.setenv("MFG_STORE_DSN", "postgresql://nobody@db.internal:5432/none")

    def unreachable(dsn):
        raise OSError("could not connect to db.internal")

    monkeypatch.setattr(st, "PostgresStore", unreachable)
    with caplog.at_level("WARNING", logger=st.log.name):
        assert st.get_store().backend == "memory"
    assert "database unreachable (OSError)" in caplog.text
    assert "db.internal" not in caplog.text


def test_a_statement_that_waits_on_a_lock_fails_instead_of_hanging():
    """The store has one connection per process. A row another session holds must
    not park it: the session's lock_timeout turns the wait into `StoreUnavailable`."""
    if not PG_DSN:
        pytest.skip("MFG_TEST_PG_DSN not set")
    import psycopg

    store = st.PostgresStore(PG_DSN)
    kind = f"t{uuid.uuid4().hex[:8]}"
    store.create(kind, "a", {"id": "a", "n": 1})
    try:
        with psycopg.connect(PG_DSN) as other:  # holds the row until the block ends
            other.execute(
                "SELECT body FROM mfg_docs WHERE kind = %s AND id = %s FOR UPDATE", (kind, "a")
            )
            # Shorten the wait for the test; production keeps the 5 s default.
            store._connection().execute("SET lock_timeout = 300")
            with pytest.raises(st.StoreUnavailable):
                store.mutate(kind, "a", lambda d: {**d, "n": 2})
        assert store.get(kind, "a")["n"] == 1  # nothing was written; the session still works
    finally:
        store.delete(kind, "a")
