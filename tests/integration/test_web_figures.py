"""Web figures contract: a figure the web serves is the one under `docs/images/`.

`/cq` shows the two CQ figures from `web/public/figures/`. The files are copies:
the docker context leaves `docs/` out (`.dockerignore`), so the web image cannot
take them from where they are built. A figure rebuilt under `docs/images/` and
not copied would leave the page showing the old one, and a page that names a
file nobody copied would show a broken image. Both fail here instead. The page
is read as text (no Node needed).
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs" / "images"
SERVED = ROOT / "web" / "public" / "figures"
CQ_PAGE = ROOT / "web" / "app" / "cq" / "page.tsx"

SERVED_NAMES = sorted(p.name for p in SERVED.glob("*.png"))


def test_the_web_serves_the_cq_figures():
    assert SERVED_NAMES == ["cq-cycle-ko-dark.png", "cq-ontology-link-ko-dark.png"]


@pytest.mark.parametrize("name", SERVED_NAMES)
def test_a_served_figure_is_a_copy_of_the_docs_figure(name: str):
    source = DOCS / name
    assert source.is_file(), f"{name} is served by the web and missing from docs/images/"
    same = (SERVED / name).read_bytes() == source.read_bytes()
    assert same, f"web/public/figures/{name} differs from docs/images/{name}: copy the rebuilt file"


def test_the_cq_page_names_only_figures_that_are_served():
    named = set(re.findall(r'"/figures/([^"/]+)"', CQ_PAGE.read_text(encoding="utf-8")))
    assert named == set(SERVED_NAMES)
