"""Runs the panel's JavaScript tests (`node --test tests/js`) inside the normal pytest run.

So CI and the pre-push check cover them without a separate step. Without `node` on the path the test is skipped,
except in GitHub Actions, where Node is part of the runner image and a missing `node` is a failure.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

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
