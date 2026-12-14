"""`loader/run.sh` runs the steps it is asked for, and only those.

The loader image's ENTRYPOINT is the script, so an ECS `command` override
reaches it as arguments. The graph step empties the graph before loading, so
"index only" must not run it, and a mistyped argument must stop the task
rather than fall through to the full reload.
"""

import os
import stat
import subprocess
from pathlib import Path

import pytest

RUN_SH = Path(__file__).resolve().parents[2] / "loader" / "run.sh"

SCHEMA = "-m ontology.upload"
GRAPH = "-m data.load_graph --reset"
SEARCH = "-m data.load_search"


def _run(tmp_path: Path, *args: str) -> tuple[int, list[str], str]:
    """Run the script with a `python3` that records its arguments and does nothing."""
    calls = tmp_path / "calls.txt"
    fake = tmp_path / "bin" / "python3"
    fake.parent.mkdir()
    fake.write_text(f'#!/bin/sh\necho "$*" >> "{calls}"\n')
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    env = {
        "PATH": f"{fake.parent}{os.pathsep}{os.environ['PATH']}",
        "NEPTUNE_HOST": "neptune.invalid",
        "OPENSEARCH_HOST": "search.invalid",
    }
    done = subprocess.run(
        ["bash", str(RUN_SH), *args], env=env, capture_output=True, text=True, timeout=30
    )
    ran = calls.read_text().splitlines() if calls.exists() else []
    return done.returncode, ran, done.stderr


def _steps(ran: list[str]) -> list[str]:
    return [step for line in ran for step in (SCHEMA, GRAPH, SEARCH) if line.startswith(step)]


def test_no_argument_runs_schema_graph_search_in_order(tmp_path):
    code, ran, _ = _run(tmp_path)
    assert code == 0
    assert _steps(ran) == [SCHEMA, GRAPH, SEARCH]
    assert len(ran) == 3


def test_search_alone_leaves_the_graph_alone(tmp_path):
    code, ran, _ = _run(tmp_path, "search")
    assert code == 0
    assert _steps(ran) == [SEARCH]
    assert len(ran) == 1


def test_steps_run_in_load_order_whatever_order_they_are_named_in(tmp_path):
    code, ran, _ = _run(tmp_path, "search", "schema")
    assert code == 0
    assert _steps(ran) == [SCHEMA, SEARCH]


@pytest.mark.parametrize(
    "args",
    [
        ("serch",),
        ("search", "--reset"),
        # What an ECS command override written for a plain `python3` image would send.
        ("python3", "-m", "data.load_search"),
    ],
)
def test_an_unknown_argument_runs_nothing(tmp_path, args):
    code, ran, err = _run(tmp_path, *args)
    assert code == 2
    assert ran == []
    assert "nothing was run" in err
