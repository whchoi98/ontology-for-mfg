"""What an openCypher query refers to, read statically.

`parse()` pulls the node labels, relationship types, directed
`(Src)-[:REL]->(Dst)` patterns and property reads out of a query with regular
expressions — no Cypher engine, no graph. `check()` compares them with
`ontology/registry.py`.

Two consumers share this one reader:

* `tests/integration/test_graph_contract.py` — every query the API ships must
  only touch what the loader writes.
* the API at runtime — a competency question or a metric saved by a user is
  checked the same way before it is stored or run (`api/services/cypher_guard.py`),
  and the names it uses are what links it to the ontology.

It is a reader of the patterns people write in practice, not a parser of the
language: an unlabeled or undirected pattern is skipped, never guessed at.
"""

from __future__ import annotations

import itertools
import re
from dataclasses import dataclass, field

from ontology import registry as reg

_IDENT = r"[A-Za-z_]\w*"
_MAP = r"\{[^{}]*\}"


def _node(p: str) -> str:
    """`(var:Label:Other {k: v})` with named groups <p>v / <p>l / <p>m."""
    return (
        r"\(\s*(?P<" + p + r"v>" + _IDENT + r")?\s*"
        r"(?P<" + p + r"l>(?::\s*`?" + _IDENT + r"`?\s*)*)"
        r"(?P<" + p + r"m>" + _MAP + r")?\s*\)"
    )


_REL = (
    r"(?P<lt><)?-\[\s*(?P<rv>" + _IDENT + r")?\s*"
    r"(?::\s*(?P<rt>`?" + _IDENT + r"`?(?:\s*\|\s*:?`?" + _IDENT + r"`?)*))?"
    r"(?P<rm>" + _MAP + r")?[^\]]*\]-(?P<gt>>)?"
)
NODE_RE = re.compile(_node("a"))
REL_RE = re.compile(_REL)
TRIPLE_RE = re.compile(r"(?=" + _node("a") + r"\s*" + _REL + r"\s*" + _node("b") + r")")
MAP_KEY_RE = re.compile(r"(" + _IDENT + r")\s*:")
_PROP_RE = re.compile(rf"(?<![\w$.])({_IDENT})\.({_IDENT})\b")
_PARAM_RE = re.compile(rf"\$({_IDENT})")
_STRING_RE = re.compile(r"'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"")


def _labels(group: str | None) -> list[str]:
    return re.findall(_IDENT, (group or "").replace("`", ""))


@dataclass
class CypherRefs:
    labels: set[str] = field(default_factory=set)
    rels: set[str] = field(default_factory=set)
    var_label: dict[str, set[str]] = field(default_factory=dict)
    var_rel: dict[str, set[str]] = field(default_factory=dict)
    triples: set[tuple[str, str, str]] = field(default_factory=set)  # (src, rel, dst)
    node_props: set[tuple[str, str]] = field(default_factory=set)  # (label, prop)
    rel_props: set[tuple[str, str]] = field(default_factory=set)  # (rel, prop)


def parse(text: str) -> CypherRefs:
    refs = CypherRefs()
    for m in NODE_RE.finditer(text):
        lbls = _labels(m.group("al"))
        refs.labels.update(lbls)
        if m.group("av") and lbls:
            refs.var_label.setdefault(m.group("av"), set()).update(lbls)
        for key in MAP_KEY_RE.findall(m.group("am") or ""):
            for lbl in lbls:
                refs.node_props.add((lbl, key))
    for m in REL_RE.finditer(text):
        types = _labels(m.group("rt"))
        refs.rels.update(types)
        if m.group("rv") and types:
            refs.var_rel.setdefault(m.group("rv"), set()).update(types)
        for key in MAP_KEY_RE.findall(m.group("rm") or ""):
            for t in types:
                refs.rel_props.add((t, key))
    for m in TRIPLE_RE.finditer(text):
        a_lbls = _labels(m.group("al")) or sorted(refs.var_label.get(m.group("av") or "", ()))
        b_lbls = _labels(m.group("bl")) or sorted(refs.var_label.get(m.group("bv") or "", ()))
        types = _labels(m.group("rt"))
        if not (a_lbls and b_lbls and types) or bool(m.group("lt")) == bool(m.group("gt")):
            continue  # unlabeled end, untyped or undirected: nothing to check
        if m.group("lt"):
            a_lbls, b_lbls = b_lbls, a_lbls
        for a, t, b in itertools.product(a_lbls, types, b_lbls):
            refs.triples.add((a, t, b))
    for m in _PROP_RE.finditer(text):
        var, prop = m.groups()
        for lbl in refs.var_label.get(var, ()):
            refs.node_props.add((lbl, prop))
        for rel in refs.var_rel.get(var, ()):
            refs.rel_props.add((rel, prop))
    return refs


def params(text: str) -> list[str]:
    """`$name` parameters a query takes, in order of first use (string literals skipped)."""
    seen: dict[str, None] = {}
    for name in _PARAM_RE.findall(_STRING_RE.sub("''", text)):
        seen.setdefault(name)
    return list(seen)


@dataclass
class RegistryCheck:
    """Names a query uses that the registry does not declare. Empty lists == answerable
    in shape; whether the data answers it is a separate question (run it)."""

    unknown_labels: list[str] = field(default_factory=list)
    unknown_rels: list[str] = field(default_factory=list)
    bad_patterns: list[str] = field(default_factory=list)
    unknown_rel_props: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not (
            self.unknown_labels or self.unknown_rels or self.bad_patterns or self.unknown_rel_props
        )


def declared_triples() -> set[tuple[str, str, str]]:
    return {(e.src, e.rel, e.dst) for e in reg.EDGES}


def check(refs: CypherRefs) -> RegistryCheck:
    known_labels = set(reg.labels())
    known_rels = set(reg.rel_types())
    declared = declared_triples()
    out = RegistryCheck(
        unknown_labels=sorted(refs.labels - known_labels),
        unknown_rels=sorted(refs.rels - known_rels),
    )
    for src, rel, dst in sorted(refs.triples):
        # A pattern over an unknown name is already reported above.
        if {src, dst} <= known_labels and rel in known_rels and (src, rel, dst) not in declared:
            out.bad_patterns.append(f"({src})-[:{rel}]->({dst})")
    for rel, prop in sorted(refs.rel_props):
        if rel in known_rels and prop not in reg.edge_props(rel):
            out.unknown_rel_props.append(f"{rel}.{prop}")
    return out
