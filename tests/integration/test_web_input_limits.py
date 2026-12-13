"""Web input limits contract: `web/lib/input-limits.ts` must carry the same
`max_length` the API's request models enforce.

The forms set these as `maxLength`. If the API tightens a bound and the web
keeps the old one, an over-long value leaves the browser and comes back as a
raw 422 in the page; if the web is tighter than the API, users are cut short
for no reason. The TypeScript file is read as text (no Node needed).
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from pydantic import BaseModel

from api.routers.chat import ChatRequest
from api.routers.insights import InsightsRequest
from api.routers.search import SearchRequest
from api.routers.spec_match import SpecRequest

LIMITS_TS = Path(__file__).resolve().parents[2] / "web" / "lib" / "input-limits.ts"

# web constant → (request model, field)
CONTRACT: dict[str, tuple[type[BaseModel], str]] = {
    "CHAT_MSG_MAX": (ChatRequest, "msg"),
    "SEARCH_QUERY_MAX": (SearchRequest, "q"),
    "INSIGHTS_QUESTION_MAX": (InsightsRequest, "question"),
    "SPEC_REQUIREMENTS_MAX": (SpecRequest, "requirements"),
}


def _web_limits() -> dict[str, int]:
    found = re.findall(
        r"^export const (\w+)\s*=\s*([\d_]+);", LIMITS_TS.read_text(encoding="utf-8"), re.MULTILINE
    )
    return {name: int(value.replace("_", "")) for name, value in found}


def _api_max_length(model: type[BaseModel], field: str) -> int:
    for meta in model.model_fields[field].metadata:
        limit = getattr(meta, "max_length", None)
        if limit is not None:
            return limit
    raise AssertionError(f"{model.__name__}.{field} has no max_length")


@pytest.mark.parametrize("constant", sorted(CONTRACT))
def test_web_limit_matches_api_max_length(constant: str) -> None:
    model, field = CONTRACT[constant]
    assert _web_limits()[constant] == _api_max_length(model, field)


def test_every_web_limit_is_covered() -> None:
    """A constant added to input-limits.ts must be tied to an API field here."""
    assert set(_web_limits()) == set(CONTRACT)
