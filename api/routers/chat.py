"""Scenario B — Conversational Agent (SSE stream)."""

from __future__ import annotations

import logging
from typing import Literal

from fastapi import APIRouter, Body
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse

from api.routers.compliance import evaluate_component
from api.schemas.sse import as_event
from api.services import metrics as metric_store
from api.services.agent import AgentRunner
from api.services.cypher_guard import MAX_ROWS as _NEPTUNE_MAX_ROWS
from api.services.cypher_guard import RESULT_MAX_BYTES as _TOOL_RESULT_MAX_BYTES
from api.services.cypher_guard import blocked_clause as _blocked_clause
from api.services.cypher_guard import cap_rows as _cap_rows
from api.services.cypher_guard import strip_comments as _strip_cypher_comments
from api.services.cypher_guard import truncate_rows as _truncate_rows
from api.services.followups import generate as generate_followups
from api.services.kb import retrieve_kb
from api.services.memory import save_fact
from api.services.neptune import get_neptune
from api.services.search import get_search
from api.services.store import NotFound, StoreUnavailable
from ontology import registry

router = APIRouter(tags=["chat"])
log = logging.getLogger("mfg.chat")


# Classes a traversal may start from — indexed by name in mfg-search (registry `entry`).
_ENTRY_LABELS = registry.entry_labels()
_LEAF_LABELS = [n.label for n in registry.NODES if not n.entry]


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=100_000)


# The five personas the web sends. `persona` is formatted into the system prompt, so it
# must not be free text: anything else is rejected with 422 before a prompt is built.
Persona = Literal["buyer", "engineer", "quality", "scm", "plant"]

# A question, not a document. Longer input is rejected rather than clipped, so the
# guardrail always sees exactly what the model would.
MSG_MAX_CHARS = 4_000


class ChatRequest(BaseModel):
    msg: str = Field(min_length=1, max_length=MSG_MAX_CHARS)
    session_id: str = Field(min_length=1, max_length=200)
    persona: Persona = "engineer"
    # Earlier completed turns, oldest first (ADR-012). The agent keeps only complete
    # pairs and clips them (agent.history_messages); the caps here only reject abuse.
    history: list[ChatTurn] = Field(default_factory=list, max_length=50)


def _tool_search(_name: str, args: dict) -> dict:
    try:
        top_n = max(1, min(int(args.get("top_n") or 5), 10))
    except (TypeError, ValueError):
        top_n = 5
    # An entry class narrows the search to nodes a traversal can start from. Anything
    # that is not one of them is dropped rather than sent on as a filter value.
    label = args.get("label")
    labels = [label] if label in _ENTRY_LABELS else None
    hits = get_search().hybrid_search(args.get("q", ""), top_n=top_n, labels=labels)
    out = []
    for h in hits:
        src = h.get("_source") or {}
        # AOSS auto-assigns `_id`; the application id (what Neptune's
        # `{id: ...}` matches) lives in `_source.id`.
        out.append(
            {
                "id": src.get("id") or h.get("_id"),
                "name": src.get("name"),
                "label": src.get("label"),
            }
        )
    return {"hits": out}


# The read-only gateway (deny-list, row cap, result bound) lives in
# `api/services/cypher_guard.py` so that saved queries — competency questions,
# metrics — go through exactly the checks the model's Cypher does.


def _tool_neptune(_name: str, args: dict) -> dict:
    """Read-only openCypher gateway.

    The LLM may *generate* Cypher, but only MATCH / WITH / RETURN / UNWIND /
    OPTIONAL MATCH / read-procedure CALLs are allowed to *execute*. Any
    write or destructive clause short-circuits to an error result that the
    agent can use to course-correct, instead of touching the graph.
    Accepted reads are row-capped (LIMIT append/clamp) and the serialized
    result is truncated — see `_cap_rows` / `_truncate_rows`.
    """
    cypher = (args.get("cypher") or "").strip()
    if not cypher:
        return {"error": "empty cypher"}
    clause = _blocked_clause(cypher)
    if clause:
        log.warning("neptune tool blocked write clause %r in cypher=%r", clause, cypher[:200])
        return {
            "error": "read-only mode: write/destructive Cypher rejected",
            "blocked_clause": clause,
            "rejected_query": cypher[:200],
            "hint": "Re-issue using only MATCH / WITH / RETURN / UNWIND / OPTIONAL MATCH.",
        }
    params = args.get("params") or {}
    if not isinstance(params, dict):
        params = {}
    # Comments are whitespace in Cypher, so executing the stripped form is
    # semantically identical and lets `_cap_rows` append safely.
    capped = _cap_rows(_strip_cypher_comments(cypher))
    return _truncate_rows(get_neptune().run_cypher(capped, params) or [])


def _tool_kb(_name: str, args: dict) -> dict:
    return {"results": retrieve_kb(args.get("q", ""), top_k=args.get("top_k", 5))}


def _tool_compliance(_name: str, args: dict) -> dict:
    # Same Neptune lookup as /api/compliance, so the agent judges the component's real
    # substance declaration — but without that router's synthetic demo component: an id
    # the graph does not hold comes back as `not_found`, never as an invented verdict.
    extra = args.get("substances")
    return evaluate_component(
        component_id=args.get("component_id") or None,
        extra_substances=extra if isinstance(extra, list) else None,
        synthesize_missing=False,
    )


def _tool_metric_search(_name: str, args: dict) -> dict:
    """Stored metric definitions that fit a question (`api/services/metrics.py`)."""
    try:
        return {"metrics": metric_store.search_metrics(str(args.get("q") or ""))}
    except StoreUnavailable:
        log.warning("metric store unavailable for metric_search")
        return {
            "error": "metric store unavailable",
            "hint": "Answer with neptune_query instead.",
        }


def _tool_metric_run(_name: str, args: dict) -> dict:
    """Run a stored metric. The Cypher is the reviewed definition, never the model's:
    the model supplies only the metric id and parameter values."""
    metric_id = str(args.get("metric_id") or "").strip()
    if not metric_id:
        return {"error": "metric_id is required"}
    params = args.get("params")
    try:
        return metric_store.run_metric(metric_id, params if isinstance(params, dict) else {})
    except NotFound:
        return {
            "error": f"no metric with id {metric_id!r}",
            "hint": "Call metric_search to list the metric ids that exist.",
        }
    except metric_store.InvalidDefinition as e:
        return {"error": "invalid parameters", "problems": e.problems}
    except StoreUnavailable:
        log.warning("metric store unavailable for metric_run")
        return {
            "error": "metric store unavailable",
            "hint": "Answer with neptune_query instead.",
        }


def _make_memory_tool(session_id: str):
    """memory_save bound to the *request's* session. The model never chooses
    the partition — a model-filled `session_id` (default "?") would collide
    every user's facts into one DynamoDB partition."""

    def _tool_memory(_name: str, args: dict) -> dict:
        save_fact(
            session_id=session_id,
            key=str(args.get("key") or "?"),
            value=str(args.get("value") or "?"),
        )
        return {"ok": True}

    return _tool_memory


# Tool definitions with explicit inputSchema (so Bedrock fills required fields).
# Tuple shape: (name, description, fn, input_schema)
_STATIC_TOOLS = [
    (
        "search_semantic",
        "Hybrid Korean+vector search over the nodes a graph traversal can start from "
        "(components, suppliers, plants, lanes, standards, incidents, …). Returns top-N hits "
        "as {id, name, label}; pass `label` to search one class only.",
        _tool_search,
        {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Korean or English natural-language query, ≥3 chars (e.g. 'AEC-Q100 BGA package')",
                },
                "top_n": {"type": "integer", "description": "max hits to return (default 5)"},
                "label": {
                    "type": "string",
                    "enum": _ENTRY_LABELS,
                    "description": "Optional: only nodes of this class (e.g. 'Supplier' to resolve a supplier name to its id)",
                },
            },
            "required": ["q"],
        },
    ),
    (
        "metric_search",
        "Find stored metric definitions (the metric store) that answer a KPI-style question — "
        "delivery rate, price spread, single-source share, incidents by severity, carbon by scope, … "
        "Returns [{id, name, description, unit, params}]. An empty `q` lists every metric.",
        _tool_metric_search,
        {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "What is being measured, in Korean or English (e.g. '협력사 납기 준수율')",
                },
            },
            "required": ["q"],
        },
    ),
    (
        "metric_run",
        "Run a stored metric by id with its parameters. The reviewed definition is executed "
        "read-only; returns {status, unit, columns, rows}. `status: graph_unavailable` means "
        "nothing was computed — say so, do not estimate.",
        _tool_metric_run,
        {
            "type": "object",
            "properties": {
                "metric_id": {
                    "type": "string",
                    "description": "Metric id from metric_search (e.g. 'supplier_delivery')",
                },
                "params": {
                    "type": "object",
                    "description": "Values for the metric's declared params, keyed by name",
                    "additionalProperties": True,
                },
            },
            "required": ["metric_id"],
        },
    ),
    (
        "neptune_query",
        "Run a READ-ONLY openCypher query on the mfg knowledge graph (22 classes — "
        f"Component/Supplier/Plant/TradeLane/Standard/etc.). Results are capped at {_NEPTUNE_MAX_ROWS} rows / "
        f"~{_TOOL_RESULT_MAX_BYTES // 1000}KB; prefer projecting specific properties or aggregates over whole nodes.",
        _tool_neptune,
        {
            "type": "object",
            "properties": {
                "cypher": {
                    "type": "string",
                    "description": "Full openCypher query, e.g. 'MATCH (c:Component {id: $id}) RETURN c LIMIT 1'. Must NOT be empty.",
                },
                "params": {
                    "type": "object",
                    "description": "Optional Cypher parameters keyed by $name",
                    "additionalProperties": True,
                },
            },
            "required": ["cypher"],
        },
    ),
    (
        "kb_retrieve",
        "Retrieve passages from Bedrock Knowledge Base — datasheets, 8D reports, certifications, regulatory guidance.",
        _tool_kb,
        {
            "type": "object",
            "properties": {
                "q": {"type": "string", "description": "Natural-language query for the KB"},
                "top_k": {
                    "type": "integer",
                    "description": "number of passages to retrieve (1-10, default 5)",
                },
            },
            "required": ["q"],
        },
    ),
    (
        "compliance_check",
        "Check a component's declared substances (CAS ids) against the REACH-SVHC and RoHS lists. "
        "Looks the component up in the knowledge graph. Does NOT verify AEC-Q / JEDEC qualification "
        "(declared standards are only echoed). Returns {status: compliant|non_compliant|insufficient_data|"
        "not_found|lookup_failed, compliant: true|false|null, violations[]} — insufficient_data means no "
        "substance declaration, not compliant; not_found / lookup_failed mean no verdict was made.",
        _tool_compliance,
        {
            "type": "object",
            "properties": {
                "component_id": {
                    "type": "string",
                    "description": "Component id (e.g. AMZN-CMP-IC-00001)",
                },
                "substances": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional CAS-IDs to check explicitly",
                },
            },
            "required": ["component_id"],
        },
    ),
]


_MEMORY_TOOL_DESC = "Persist a user fact for future conversations (e.g. 'prefers Tier-1 supplier X', 'budget cap 5M USD')."
_MEMORY_TOOL_SCHEMA = {
    "type": "object",
    "properties": {
        # No session_id: the server binds the request's session (see _make_memory_tool).
        "key": {"type": "string", "description": "Fact key (e.g. 'preference', 'constraint')"},
        "value": {"type": "string", "description": "Fact value"},
    },
    "required": ["key", "value"],
}


def _build_tools(session_id: str) -> list[tuple]:
    """Per-request tool list — session-scoped tools close over session_id."""
    return [
        *_STATIC_TOOLS,
        ("memory_save", _MEMORY_TOOL_DESC, _make_memory_tool(session_id), _MEMORY_TOOL_SCHEMA),
    ]


_SYSTEM_PROMPT_TEMPLATE = (
    "You are an AMZN Tech {persona} copilot for a hi-tech manufacturing knowledge graph. "
    "Domain: 가전 H&A / TV HE / 자동차 전장 VS / 부품 Innotek+Magna ePT JV. "
    "Always respond in Korean (technical English terms OK). "
    "When you need data:\n"
    # Metric store first: a KPI the team has defined once must come out the same every
    # time. Free-form Cypher is the fallback for what no stored metric covers.
    "  • For a KPI or aggregate (rate, average, share, count by group), call "
    "`metric_search(q)` first. If a stored metric fits, call `metric_run(metric_id, params)` "
    "and report its figures with the metric's name and unit; only when none fits, explore "
    "the graph yourself with `neptune_query`.\n"
    "  • Use `search_semantic(q, label?)` for fuzzy concept search (e.g. '차량용 -40°C BGA') "
    "and to turn a name into a node id — pass `label` when you know the class.\n"
    "  • Use `neptune_query(cypher, params)` for precise BOM/Supplier/Plant/Lane lookups — "
    "ALWAYS supply a complete openCypher string. **READ-ONLY ONLY**: only "
    "MATCH / OPTIONAL MATCH / WITH / RETURN / UNWIND. Never CREATE / DELETE / "
    "SET / REMOVE / MERGE / DROP — the gateway will reject those.\n"
    "  • Use `kb_retrieve(q)` for datasheet / 8D / regulation context.\n"
    "  • Use `compliance_check(component_id)` for REACH-SVHC / RoHS substance checks "
    "(it does not verify AEC-Q qualification; `insufficient_data` means no substance data, not compliant; "
    "`not_found` means the id is not in the graph — say so and do not state a verdict).\n"
    "Never call a tool with empty arguments — every tool requires the listed `required` fields. "
    "If a tool result is empty or errors out, acknowledge briefly and proceed without retrying the same call. "
    "Format output as Markdown when listing items (tables, bullets, **bold** for IDs).\n"
    # Sonnet 5.5 is silent between tool calls unless asked: measured in-VPC, the first visible
    # text moved from ~17 s to ~2 s with this line (ADR-013). One sentence keeps the note a
    # `text` block — longer notes come back as (omitted) thinking blocks.
    "Before each tool call, tell the user in one short Korean sentence what you are about to "
    "look up, so they can follow along while the tools run. After the last tool result, write "
    "the full answer; it must stand on its own without the earlier notes.\n"
    # Prior turns are replayed as text only (agent.history_messages) — without this the
    # model reads its own earlier answers as ungrounded and disowns them.
    "Earlier assistant turns in this conversation were answered from tool results that "
    "are not repeated here: treat the facts they state as data you already retrieved, "
    "resolve references such as '그 부품' or '두 번째 협력사' against them, and call a "
    "tool again only for values they do not contain.\n\n"
    "Graph schema — the only node labels and relationship types that exist in Neptune "
    "(direction as written):\n"
    # Same registry the loader and tests/integration/test_graph_contract.py use.
    # Escape braces: this string goes through str.format(persona=...).
    + registry.schema_hint().replace("{", "{{").replace("}", "}}") + "\n"
    "Match nodes by their application id, e.g. `MATCH (c:Component {{id: $id}})` "
    "(a Substance's id is its CAS number). List-valued properties (standards, substances, "
    "regulations) are stored comma-joined — use `split(c.standards, ',')`.\n"
    # Entry classes (registry `entry`): the graph grows mostly in its leaf classes, so a
    # query that starts from an id stays fast while one that scans a leaf class does not.
    "Start every traversal from a node you have an id for. Entry classes — the ones "
    "`search_semantic` can resolve by name — are: " + ", ".join(_ENTRY_LABELS) + ". "
    "Reach the other classes (" + ", ".join(_LEAF_LABELS) + ") by "
    "following relationships from an entry node; do not scan them without an anchor."
)


@router.post("/chat")
def chat(req: ChatRequest = Body(...)):
    runner = AgentRunner(
        tools=_build_tools(req.session_id),
        system=_SYSTEM_PROMPT_TEMPLATE.format(persona=req.persona),
    )

    def gen():
        # Capture streamed assistant deltas so we can generate follow-up
        # suggestions from the final response. Buffer is tiny (few KB);
        # Bedrock answers cap well under the 8K maxTokens budget.
        assistant_chunks: list[str] = []
        emitted_followups = False
        terminated = False
        try:
            for event in runner.run_stream(
                req.msg,
                session_id=req.session_id,
                history=[t.model_dump() for t in req.history],
            ):
                etype = event.get("type")
                if etype == "delta":
                    text = event.get("text")
                    if text:
                        assistant_chunks.append(text)
                elif etype == "stop" and not emitted_followups:
                    # Emit suggested_followups BEFORE the terminal stop so
                    # clients that close on `stop` still pick them up.
                    # One-shot: even on max_rounds + retry the user sees a
                    # single chip set.
                    emitted_followups = True
                    # Only for an answer that finished normally. A blocked question must
                    # not reach any model (ADR-011) — the follow-up generator is one — and
                    # a failed or truncated answer has nothing to follow up on.
                    if event.get("reason") == "end_turn":
                        answer = "".join(assistant_chunks)
                        suggestions = generate_followups(answer, req.persona, req.msg)
                        if suggestions:
                            yield as_event(
                                {
                                    "type": "suggested_followups",
                                    "items": suggestions,
                                }
                            )
                if etype == "stop":
                    terminated = True
                yield as_event(event)
        except GeneratorExit:
            # The client went away. Nothing more can be sent, and the `finally` below
            # must not yield: that raises "generator ignored GeneratorExit".
            terminated = True
            raise
        except Exception as e:
            # Mid-stream exception — the client otherwise sees a silent
            # connection close and can't tell "done" from "crashed". Emit a
            # synthetic error + stop so the UI can render a clean failure
            # state, then re-log with stack trace for CloudWatch debugging.
            log.exception("chat.gen() crashed mid-stream: %s", type(e).__name__)
            yield as_event(
                {
                    "type": "error",
                    "name": "chat_stream",
                    "content": f"채팅 스트림 처리 중 오류: {type(e).__name__}",
                }
            )
            yield as_event({"type": "stop", "reason": "stream_error"})
            terminated = True
        finally:
            # Belt-and-suspenders: guarantee at least one stop event reaches
            # the client even if the inner loop exits without emitting one.
            if not terminated:
                yield as_event({"type": "stop", "reason": "stream_end"})

    return EventSourceResponse(gen())
