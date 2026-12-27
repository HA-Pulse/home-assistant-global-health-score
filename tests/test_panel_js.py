"""Runs the panel's JavaScript tests (`node --test tests/js`) inside the normal pytest run.

So CI and the pre-push check cover them without a separate step. Without `node` on the path the test is skipped,
except in GitHub Actions, where Node is part of the runner image and a missing `node` is a failure.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from custom_components.haghs.checks import CHECKS, sources
from custom_components.haghs.scoring import CAP_99, CAP_100, FLOOR_0

ROOT = Path(__file__).resolve().parents[1]


def test_panel_javascript() -> None:
    node = shutil.which("node")
    if node is None:
        if os.environ.get("GITHUB_ACTIONS") == "true":
            pytest.fail("node is missing on the CI runner")
        pytest.skip("node is not installed")
    tests = sorted(str(path) for path in (ROOT / "tests" / "js").glob("*.test.mjs"))
    assert tests, "no JavaScript tests found"
    result = subprocess.run(
        [node, "--test", *tests],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert result.returncode == 0, result.stdout[-4000:] + result.stderr[-2000:]


def test_panel_javascript_parses() -> None:
    """Every shipped module is valid JavaScript (node --check)."""
    node = shutil.which("node")
    if node is None:
        if os.environ.get("GITHUB_ACTIONS") == "true":
            pytest.fail("node is missing on the CI runner")
        pytest.skip("node is not installed")
    frontend = ROOT / "custom_components" / "haghs" / "panel" / "frontend"
    for path in sorted(frontend.glob("*.js")):
        result = subprocess.run(
            [node, "--check", "--input-type=module"],
            input=path.read_text(encoding="utf-8"),
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        assert result.returncode == 0, f"{path.name}: {result.stderr[-2000:]}"


@pytest.mark.parametrize(
    ("pillar", "formula"), [("hardware", [FLOOR_0]), ("application", [CAP_100, CAP_99, FLOOR_0])]
)
def test_the_panel_lists_the_sources_of_the_checks_in_their_order(
    pillar: str, formula: list[str]
) -> None:
    text = (ROOT / "custom_components/haghs/panel/frontend/view-model.js").read_text(
        encoding="utf-8"
    )
    found = re.search(rf"{pillar.upper()}_SOURCES = (\[[^\]]*\])", text)
    assert found is not None
    names = [source.name for check in CHECKS if check.pillar == pillar for source in check.sources]
    assert json.loads(re.sub(r",\s*\]", "]", found[1])) == [*names, *formula]


def test_every_source_has_words_for_the_history() -> None:
    """A source is either counted with names or measured; the panel has a sentence for each."""
    texts = json.loads(
        (ROOT / "custom_components/haghs/translations/en.json").read_text(encoding="utf-8")
    )["common"]
    for source in sources().values():
        word = "more_one" if source.named else "start"
        assert f"panel_event_{source.name}_{word}" in texts
        assert f"panel_source_{source.name}" in texts
