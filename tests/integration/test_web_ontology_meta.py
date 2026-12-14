"""Web ontology metadata contract: `web/lib/ontology-meta.ts` must describe the
same graph the registry declares and the loader builds.

Home, the schema page, the object explorer and the graph legend all read that
file: the 22 class labels, how many nodes each has, and which classes a
relationship type joins. It is a hand-written mirror, so this test ties it to
`ontology/registry.py` and to the deterministic synthetic dataset. Without it
a regenerated dataset or a new registry rule would leave the UI showing stale
counts or a schema graph with a missing edge. The TypeScript file is read as
text (no Node needed).
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from data.load_graph import GraphBatches, build_graph
from data.synthetic.pipeline import generate_dataset
from ontology import registry as reg

META_TS = Path(__file__).resolve().parents[2] / "web" / "lib" / "ontology-meta.ts"

DOMAINS = {"bom", "supply", "standards", "quality", "ops"}


@pytest.fixture(scope="module")
def source() -> str:
    return META_TS.read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def graph(tmp_path_factory: pytest.TempPathFactory) -> GraphBatches:
    out = tmp_path_factory.mktemp("dataset")
    generate_dataset(out)
    return build_graph(out)


def _classes(source: str) -> list[tuple[str, str, int]]:
    """(label, domain, count) for every entry of `CLASSES`."""
    found = re.findall(
        r'\{ label: "(\w+)",[^\n]*?domain: "(\w+)",[^\n]*?count: ([\d_]+) \}', source
    )
    return [(label, domain, int(count.replace("_", ""))) for label, domain, count in found]


def _relations(source: str) -> list[tuple[str, str, str]]:
    body = source.split("export const RELATIONS", 1)[1].split("];", 1)[0]
    return re.findall(r'\["(\w+)", "(\w+)", "(\w+)"\]', body)


def _constant(source: str, name: str) -> int:
    match = re.search(rf"^export const {name} = ([\d_]+);", source, re.MULTILINE)
    assert match, f"{name} not found in {META_TS.name}"
    return int(match.group(1).replace("_", ""))


def test_classes_are_the_registry_labels(source: str) -> None:
    labels = [label for label, _domain, _count in _classes(source)]
    assert len(labels) == len(set(labels)), "duplicate class in ontology-meta.ts"
    assert set(labels) == set(reg.labels())


def test_every_class_has_a_known_domain(source: str) -> None:
    assert {domain for _label, domain, _count in _classes(source)} <= DOMAINS


def test_node_counts_match_the_dataset(source: str, graph: GraphBatches) -> None:
    web = {label: count for label, _domain, count in _classes(source)}
    assert web == graph.node_counts()


def test_edge_total_matches_the_dataset(source: str, graph: GraphBatches) -> None:
    assert _constant(source, "TOTAL_EDGES") == sum(graph.edge_counts().values())


def test_relation_type_count_matches_the_registry(source: str) -> None:
    assert _constant(source, "RELATION_TYPES") == len(reg.rel_types())


def test_relations_are_the_registry_rules(source: str) -> None:
    web = _relations(source)
    assert len(web) == len(set(web)), "duplicate relation in ontology-meta.ts"
    assert set(web) == {(e.src, e.rel, e.dst) for e in reg.EDGES}


def test_korean_class_names_match_the_registry(source: str) -> None:
    """`NodeSpec.ko` is what the API returns (CQ coverage, suggestions, the search
    index text); the web labels the same class from this file. They must agree."""
    web = dict(re.findall(r'\{ label: "(\w+)",\s+ko: "([^"]+)"', source))
    assert web == {n.label: n.ko for n in reg.NODES}
