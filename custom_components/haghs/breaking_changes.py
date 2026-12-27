"""The changes of Home Assistant that can break something, checked for HAGHS and shipped with it (v2.7).

`breaking_changes.json` has one list per monthly version of Home Assistant that was checked: which integrations a change
is about, one sentence in English and German, and the link to the release notes. A version that is not in the file was
not checked, and HAGHS says so instead of guessing. Nothing is ever fetched: the list comes with an update of HAGHS.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant

_LOGGER = logging.getLogger(__name__)

FILE = Path(__file__).with_name("breaking_changes.json")

Month = tuple[int, int]


@dataclass(frozen=True)
class BreakingChange:
    """One change. ``domains``: the integrations it is about; ``text``: the sentence by language."""

    version: str
    domains: frozenset[str]
    text: Mapping[str, str]
    link: str


@cache
def checked_changes() -> Mapping[Month, tuple[BreakingChange, ...]]:
    """The whole file, read once per run, in the executor (`async_load`). Without a readable one nothing was checked."""
    try:
        return _read(json.loads(FILE.read_text(encoding="utf-8")))
    except (OSError, AttributeError, KeyError, TypeError, ValueError):
        _LOGGER.warning("HAGHS: Could not read %s; HAGHS was not installed completely", FILE)
        return {}


async def async_load(hass: HomeAssistant) -> None:
    await hass.async_add_executor_job(checked_changes)


def _read(stored: Any) -> dict[Month, tuple[BreakingChange, ...]]:
    found = {}
    for version, items in stored["versions"].items():
        month = month_of(version)
        if month is None:
            raise ValueError(f"{version!r} is no version of Home Assistant")
        found[month] = tuple(
            BreakingChange(version, frozenset(item["domains"]), item["text"], item["link"])
            for item in items
        )
    return found


def month_of(version: Any) -> Month | None:
    """2026.12.3 as (2026, 12)."""
    parts = str(version or "").split(".")
    try:
        return int(parts[0]), int(parts[1])
    except (IndexError, ValueError):
        return None


def months_between(installed: Month, offered: Month) -> list[Month]:
    """Every monthly version after the installed one, up to the offered one."""
    first, last = (year * 12 + month - 1 for year, month in (installed, offered))
    return [(number // 12, number % 12 + 1) for number in range(first + 1, last + 1)]


def changes_for(
    installed: Month, offered: Month, domains: Collection[str]
) -> tuple[list[BreakingChange], list[Month]]:
    """The changes between two versions that are about one of the integrations, and the versions nobody checked: also the
    installed one, when only a patch of it is waiting."""
    checked = checked_changes()
    changes: list[BreakingChange] = []
    unchecked = [] if offered in checked or offered > installed else [offered]
    for month in months_between(installed, offered):
        if month not in checked:
            unchecked.append(month)
            continue
        changes += [change for change in checked[month] if not change.domains.isdisjoint(domains)]
    return changes, unchecked
