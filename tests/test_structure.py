"""What keeps the code easy to change (ARCHITECTURE.md): small files, and checks that know neither the coordinator
nor each other. The complexity of a single function is Ruff's part (pyproject.toml)."""

from __future__ import annotations

import ast
from collections.abc import Iterator
from pathlib import Path

import pytest

PACKAGE = Path(__file__).resolve().parents[1] / "custom_components" / "haghs"
CHECKS = PACKAGE / "checks"
# What a check may use of the rest: the snapshot, the rules several parts share, and how options and points are written.
SHARED = {
    "const",
    "database_size",
    "device_names",
    "exclusions",
    "memory",
    "missing",
    "options",
    "scoring",
    "system",
}
MAX_LINES = 600
MAX_COORDINATOR = 500
# Only words, one line per key.
WORDS = {"texts.js"}


@pytest.mark.parametrize("pattern", ["*.py", "*.js"])
def test_no_file_is_too_long(pattern: str) -> None:
    """Split by what belongs together, not by line count: a file that is too long has more than one job."""
    lengths = {
        str(path.relative_to(PACKAGE)): len(path.read_text(encoding="utf-8").splitlines())
        for path in PACKAGE.rglob(pattern)
        if path.name not in WORDS
    }
    assert lengths, pattern
    assert {name: length for name, length in lengths.items() if length > MAX_LINES} == {}


def test_the_coordinator_only_runs_the_cycle() -> None:
    lines = (PACKAGE / "coordinator.py").read_text(encoding="utf-8").splitlines()
    assert len(lines) <= MAX_COORDINATOR


def _imports(path: Path) -> Iterator[str]:
    """Every imported module of HAGHS, as a dotted name below the package."""
    package = path.relative_to(PACKAGE).parent.parts
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.ImportFrom) and node.level:
            base = package[: len(package) - (node.level - 1)]
            module = [*base, *(node.module.split(".") if node.module else [])]
            if node.module:
                yield ".".join(module)
            else:
                yield from (".".join([*module, alias.name]) for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and (node.module or "").startswith(
            "custom_components.haghs"
        ):
            yield (node.module or "").removeprefix("custom_components.haghs").lstrip(".")


def _folders() -> list[Path]:
    return [path for path in sorted(CHECKS.iterdir()) if (path / "__init__.py").is_file()]


@pytest.mark.parametrize("folder", _folders(), ids=lambda folder: folder.name)
def test_a_check_knows_only_what_it_is_given(folder: Path) -> None:
    allowed = {"checks.base", *SHARED}
    own = f"checks.{folder.name}"
    for path in folder.rglob("*.py"):
        foreign = {
            name for name in _imports(path) if name not in allowed and not name.startswith(own)
        }
        assert foreign == set(), path.relative_to(PACKAGE)


@pytest.mark.parametrize("folder", _folders(), ids=lambda folder: folder.name)
def test_a_check_only_reads(folder: Path) -> None:
    """No service call, no state, no registry change: what it wants done stands in its report."""
    forbidden = (
        "async_call",
        "async_set",
        "async_create_issue",
        "async_delete_issue",
        "async_save",
    )
    for path in folder.rglob("*.py"):
        called = {
            node.func.attr
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
        }
        assert called.isdisjoint(forbidden), path.relative_to(PACKAGE)


def test_shared_modules_do_not_know_the_checks() -> None:
    """The arrows go one way: checks use the shared parts, never the other way round."""
    for name in SHARED:
        used = {
            module for module in _imports(PACKAGE / f"{name}.py") if module.startswith("checks")
        }
        assert used == set(), name
