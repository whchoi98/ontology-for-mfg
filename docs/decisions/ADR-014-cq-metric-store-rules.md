# ADR-014 — Competency questions, a metric store and ontology rules on the read-only graph

- **Status**: Accepted
- **Date**: 2026-12-14
- **Related**: ADR-002 (read-only Cypher gateway), ADR-008 (22 classes),
  ADR-012 (the API keeps no state between the two tasks)

## Context

Five questions came up with a customer evaluating the demo kit:

1. Is there a tool for the competency-question (CQ) cycle — define, share,
   verify?
2. Can a CQ be linked to the ontology, with the entities and relationships
   it needs suggested?
3. How are rules applied when the knowledge graph is virtual (Ontop over a
   relational source) and SHACL validation is not available?
4. What is a "metric store" (Palantir's Action Type / Function), does it
   need a structured database, can functions be added, changed and deleted,
   and how does it sit next to the ontology?
5. How does the agent keep finding the right entry node as classes and
   relationships grow?

Nothing in the repository covered them: no CQ record, no rule beyond the
loader's own invariants, no named metric, and the search index held
components only.

Constraints that shaped the answer:

- The graph is read-only for the API (ADR-002). The task role has
  `neptune-db:ReadDataViaQuery` + `GetQueryStatus` and nothing else.
- Two API tasks run without stickiness, so anything a user saves must live
  outside the process (ADR-012).
- The data stack already runs an Aurora PostgreSQL Serverless v2 cluster
  (`mfg` database) that no code used; the API task already has its secret
  ARN, a security-group rule to port 5432 and `secretsmanager:GetSecretValue`.
- `memory_save` shows what the alternative costs: a DynamoDB table that is
  not in CDK and an IAM grant nobody made, so the tool fails.

## Decision

### One core: a named, registry-checked, read-only query

A CQ and a metric are the same object with different extras:

| | query | plus |
|---|---|---|
| competency question | verification Cypher + parameter values | an expectation on the result, a review status, comments, run history |
| metric | parameterised Cypher | declared parameters (type, default), a unit, keywords |
| rule | Cypher that returns violations | SPARQL and SHACL renderings, severity |

All three go through `api/services/cypher_guard.py` (the gateway lifted out
of `chat.py`): `blocked_clause()` (deny-list), `analyze()` (which classes
and relationships the query names and whether `ontology/registry.py`
declares them, via `ontology/cypher_refs.py`), `run_readonly()` (deny-list,
row cap, bounded result). `ontology/cypher_refs.py` is the reader the graph
contract test already used; it now has one home.

The link between a CQ and the ontology is therefore not a hand-kept
mapping: it is read out of the query. `coverage()` turns that into "which
classes and relationships are exercised by a CQ, which by none, and which
concepts CQs ask for that the ontology lacks".

### CQ cycle (`api/services/cq.py`, `/api/cq`, `/cq`)

- **Define** — question, persona, verification query, parameter values,
  expectation (`min_rows` / `max_rows` / `contains`), free-text gaps.
- **Share** — `draft → review → approved → retired` with comments. Editing
  an approved CQ returns it to review. Edits carry the version they started
  from; a mismatch is a 409, never a silent overwrite.
- **Verify** — two stages. *Ontology*: static, no graph — the query may only
  name what the registry declares. *Data*: the query runs read-only and the
  rows are held against the expectation. Without a graph the data stage is
  `skipped`, never `pass`. The gateway's bounds apply (100 rows / 32 KB), so
  the judgement is made on what they leave decidable: row counts use the
  number the graph returned, a text search that misses on a result cut at
  32 KB is `skipped`, and "at most 100 rows" is refused when the CQ is
  saved (100 rows read cannot tell 100 from more).
- A CQ may be saved before the ontology can answer it. That is what a
  requirement is; a write clause is the only thing that is always refused.
- **Suggest** (`api/services/cq_suggest.py`) — Haiku with a forced tool call
  proposes classes, relationships, an entry class, gaps and a draft query.
  Everything the registry does not declare is moved to gaps, a draft with a
  write clause is dropped, and the draft's own names are added to the
  suggestion. With no model (or after 20 s) a rule-based route answers:
  Korean / English aliases for the classes, then the shortest path through
  the registry's relationships to join them. The question passes the INPUT
  guardrail first, as a chat question does (ADR-011): blocked means the
  model is not called and the rule-based route answers
  (`guardrail_blocked: true`); a check that cannot be made fails open.

### Metric store (`api/services/metrics.py`, `/api/metrics`, `/metrics`)

A metric is a definition, not a stored value: id, name, unit, keywords,
Cypher, declared parameters. Saving checks that it is a read, that every
name is in the registry, that it names at least one class, and that the
declared parameters are exactly the `$params` the Cypher uses. Create,
update and delete are ordinary document operations. A trailing
`LIMIT $param` (a "top N") is bound to the caller's value and never above
the gateway's 100.

The chat agent gets two tools: `metric_search(q)` returns the definitions
that fit (contract only — no Cypher), `metric_run(metric_id, params)` runs
the stored definition. The system prompt puts them first for KPI-style
questions and keeps `neptune_query` as the fallback, so a figure the team
defined once comes out the same every time instead of being re-derived
from a new query per conversation.

This is the read half of what Palantir calls Functions. Action Types that
*write* to the ontology are out of scope: the graph stays read-only.

### Rules without a SHACL engine (`ontology/rules.py`, `/api/rules`, `/rules`)

A rule is declared once and rendered three ways:

- **openCypher** — what runs against Neptune (through `run_readonly`).
- **SPARQL** — a `SELECT` that returns the violating nodes. This is the form
  for a virtual graph: a SPARQL endpoint over relational data answers it
  with no validation engine. Only `OPTIONAL`, `MINUS` and `GROUP BY …
  HAVING` are used.
- **SHACL** — `ontology/shapes.ttl` (generated; `python -m
  ontology.build_shacl`, staleness is a test failure), for stores that do
  validate.

48 rules: one range rule per relationship type (27, derived from the
registry), 19 cardinalities checked against the generated dataset, and two
hand-written business rules (Cypher only). Severity is `violation` or
`warning`; the one warning is "a component has at least two suppliers"
(1,014 components have one).

When Neptune cannot be asked, the range and cardinality rules are evaluated
in memory on the generated dataset and the response says so (`graph:
"synthetic"`); the hand-written rules are `skipped`.

No Ontop service is deployed. The repository shows the rule mechanism, not
the virtualisation; standing up Ontop means a third ECS service, loading
the dataset into Aurora tables and an R2RML mapping.

### Entry classes (`NodeSpec.entry`, `data/load_search.py`, chat prompt)

15 of the 22 classes are marked as entry classes — the ones a question
names (component, supplier, plant, lane, standard, incident, …). The other
seven (Telemetry, MaintenanceEvent, CarbonScope, …) are where volume grows
and are reached from an entry node.

- The search index holds one document per node of every entry class (4,370
  instead of 2,958 component documents). `hybrid_search(labels=…)` filters
  both BM25 and k-NN; k-NN is a post-filter with a larger `k`, which works
  on every engine (the index mapping does not pin one).
- `search_semantic` takes an optional `label` (enum of the entry classes),
  so the agent resolves "BlueOcean 협력사" to an id and starts its Cypher
  there.
- The prompt names the entry classes and tells the model not to scan the
  others without an anchor.
- `/search` and `/spec-match` pass `labels=["Component"]`: their behaviour
  does not change when the index grows.

### Storage (`api/services/store.py`)

One table on the existing Aurora cluster: `mfg_docs(kind, id, body jsonb,
updated_at)`, created on first use. Documents, not a relational model: the
two kinds have different shapes, are read whole and number in the tens.
`mutate()` reads `FOR UPDATE` and writes in one transaction; seeding takes
a marker row as its lock so two tasks starting together seed once.

Without a reachable database the store is an in-process dict with the
built-in definitions, and every response says `store: "memory"` so the UI
never presents such a write as saved. The database is probed again every
60 s; when it answers, the task moves to it and what was written to memory
is discarded (logged with a count) rather than copied — the other task may
already hold different documents under the same ids. Once on the database
there is no way back to memory: an outage is a 503, not a second,
diverging copy.

## Alternatives considered

- **DynamoDB** — needs a table and an IAM grant in CDK; Aurora needs
  neither and is already paid for.
- **Store CQs and metrics in Neptune** — would need a write grant on the
  graph (ADR-002) and mixes definitions with the data they describe.
- **A SHACL engine in the API** (pySHACL over an RDF export) — validates a
  copy, not the graph, and does nothing for the virtual case the question
  was about.
- **Deploy Ontop now** — the largest piece of work for the least shown; the
  SPARQL rendering carries the point. Open as a follow-up.
- **`knn.filter` (efficient filtering)** — engine-dependent; a post-filter
  with `k = 200` is enough at 4,370 documents.

## Consequences

- Deploy order: **API first, then reload the search index.** The current
  index holds only `label: Component` documents, so the new API works on
  it; an old API on the new index would mix suppliers and plants into
  component search.
- A new runtime dependency, `psycopg[binary]` (no compiler in the image).
- The API connects with the cluster's **master** secret — the only
  credential that exists. It needs one table; a dedicated role limited to
  `mfg_docs` is a follow-up (a CDK / SQL change, to be reviewed as a
  privilege change).
- One connection per task, statements bounded at 5 s (`statement_timeout`,
  `lock_timeout`): a held lock or a sick database becomes a 503 on these
  routes, and never touches the 12 scenarios.
- `/api/cq`, `/api/metrics` and `/api/rules` are open to every signed-in
  user, like the rest of the API. There is no reviewer or admin role:
  "approved" records who approved, it does not restrict who may. What the
  API does enforce without a role model:
  - a definition a user created (metric, CQ) is changed and deleted only
    by that user — anyone else gets a 403; reviewing a CQ (comments,
    status, verification) stays open to everyone;
  - a seeded definition is never deleted (the seed is written once, so it
    would be gone for every user and not come back) — a seeded CQ is
    retired instead.
  What remains open: anyone signed in may **edit** a seeded metric or CQ.
  The edit is versioned and attributed, and the chat agent runs the edited
  metric. Reserving that for a role belongs with the admin gate for
  `/api/ops/*`, which this API does not have yet.
- Rule runs are not stored; the last run is cached per task for 10 minutes.
- Entry classes are a registry decision. A new class has to be marked (or
  not) when it is added.

## Verification

Measured on 2026-12-14:

- `pytest`: 610 + 9 skipped without a database (the 9 store tests need
  `MFG_TEST_PG_DSN`). CI runs those on a PostgreSQL 15 service container
  and skips the 4 full-dataset tests, which need `make data` output:
  615 + 4 skipped. Web:
  `tsc`, vitest 191, eslint (0 errors), `next build`.
- The API on PostgreSQL 15: seeding from six threads at once, eight
  concurrent CQ creations (ids sequential, no duplicate), a stale save
  answered 409, a definition saved through one store object visible
  through a fresh one.
- Every `violation` rule holds on the generated dataset (10,844 nodes /
  31,119 edges); every SPARQL rendering parses and two are executed on a
  small rdflib graph with planted violations; `shapes.ttl` parses (46
  shapes).
- Seed CQ and metric Cypher is covered by
  `tests/integration/test_graph_contract.py` (labels, relationships,
  direction, properties against the loader's output).
- The suggestion's model route was called once against Bedrock from the dev
  host and returned a registry-clean mapping. The 8 seed questions and 3
  regulation-flavoured ones were sent to the deployed guardrail's INPUT
  check: 0 blocked (2 detected in monitor mode).
- The three pages in a real browser (Chromium) against the API on
  PostgreSQL 15 and on the memory store, at 1440 and 1024 px: create,
  refuse (422), update, verify, review to approval, comment, a forced 409
  with reload, delete; a metric run without a graph; a rule run on the
  generated dataset (45 pass, 1 warning, 2 skipped).

Not verified (needs the VPC): the seed queries and the 48 rule queries on
the real Neptune cluster, the Aurora connection with the task role, and
search quality on the reloaded 15-class index. Whether Ontop's SPARQL
engine accepts the generated queries as they are was not tested.

## References

- Code: `ontology/cypher_refs.py`, `ontology/rules.py`,
  `ontology/build_shacl.py`, `ontology/shapes.ttl`,
  `api/services/{cypher_guard,store,cq,cq_suggest,metrics,rule_check}.py`,
  `api/routers/{cq,metrics,rules}.py`, `api/routers/chat.py` (tools,
  prompt), `api/services/search.py`, `data/load_search.py`,
  `web/app/{cq,metrics,rules}/page.tsx`
- Tests: `tests/ontology/test_{cypher_refs,rules}.py`,
  `tests/api/services/test_{cypher_guard,store,cq,cq_suggest,metrics,rule_check}.py`,
  `tests/api/routers/test_metrics_cq_rules.py`,
  `tests/api/routers/test_chat_tools.py`, `tests/data/test_load_search.py`
- Ontop documentation consulted for lenses and SPARQL rules:
  <https://ontop-vkg.org/guide/advanced/lenses>,
  <https://ontop.inf.unibz.it/guide/releases>
