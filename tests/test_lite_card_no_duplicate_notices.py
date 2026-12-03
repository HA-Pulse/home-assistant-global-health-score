"""Lite card (since v2.5): a notice shown as a status line is not repeated as a recommendation.

"CPU/RAM not measured" (📊) and the calculation notices (failed pillar, failed update cycle) have a
language-independent status line under the scores; the Lite advisor list hides the matching
recommendation. Other ⚠️ recommendations (disk space, power) stay visible.
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs.const import REC_CPU_RAM_UNMEASURED, REC_TEMPLATES
from custom_components.haghs.sensor import HaghsSensor
from tests.factories import make_coordinator, patch_disk, patch_psi
from tests.test_cards_v14_rendering import _attributes, _render, cards  # noqa: F401 - fixture

NONE_LINE = "📊 CPU/RAM not measured (no PSI, no sensor selected)"
PART_LINE = "📊 CPU/RAM partly measured (no PSI, one sensor missing)"
DISK = REC_TEMPLATES["rec_disk_ssd_low"].format(free_gb=3.0)
FALLBACK = REC_TEMPLATES["rec_pillar_fallback"].format(pillars="Hardware")
FAILED = REC_TEMPLATES["rec_update_failed"]
STATUS_FALLBACK = "Calculation incomplete: Hardware"
STATUS_FAILED = "The last update cycle failed"
TRANSLATIONS = Path(__file__).resolve().parents[1] / "custom_components" / "haghs" / "translations"


def _all_texts() -> dict[tuple[str, str], str]:
    """(language, key) -> text for the English defaults in const.py and every translation file."""
    texts = {("const", key): text for key, text in REC_TEMPLATES.items()}
    for path in sorted(TRANSLATIONS.glob("*.json")):
        common = json.loads(path.read_text(encoding="utf-8"))["common"]
        texts.update({(path.stem, key): text for key, text in common.items()})
    return texts


def test_only_the_cpu_ram_recommendation_starts_with_the_chart_emoji() -> None:
    """The Lite card hides 📊 recommendations next to its CPU/RAM status line; no other text may use 📊."""
    texts = _all_texts()
    chart = sorted({key for (_, key), text in texts.items() if text.startswith("📊")})
    assert chart == ["rec_cpu_ram_unmeasured"]
    assert {language for language, _ in texts} >= {"const", "de", "en", "ja", "pt-BR"}


def test_calculation_notices_start_with_the_warning_emoji_in_every_language() -> None:
    """The Lite filter finds the calculation notices by their leading ⚠️ (U+26A0 U+FE0F)."""
    texts = _all_texts()
    languages = {language for language, _ in texts}
    keys = ("rec_pillar_fallback", "rec_update_failed")
    missing = sorted(
        (language, key)
        for language in languages
        for key in keys
        if not texts[(language, key)].startswith("⚠️")
    )
    assert missing == []


@pytest.mark.parametrize(("source", "status"), [("none", NONE_LINE), ("partial", PART_LINE)])
async def test_cpu_ram_notice_once_on_lite(
    hass: HomeAssistant,
    cards,  # noqa: F811
    source,
    status,
) -> None:
    attrs, _ = await _attributes(hass)
    attrs.update(
        cpu_ram_source=source,
        psi_available=False,
        recommendations="\n".join([REC_CPU_RAM_UNMEASURED, DISK]),
    )
    lite = _render(hass, cards["Lite"], attrs)
    pro = _render(hass, cards["Pro"], attrs)
    assert (lite.count(status), lite.count(REC_CPU_RAM_UNMEASURED), lite.count(DISK)) == (1, 0, 1)
    # Pro unchanged: status line in the score card, recommendation in its advisor card.
    assert (pro.count(status), pro.count(REC_CPU_RAM_UNMEASURED)) == (1, 1)


async def test_cpu_ram_recommendation_shown_without_its_status_line(
    hass: HomeAssistant,
    cards,  # noqa: F811
) -> None:
    attrs, _ = await _attributes(hass)
    attrs.update(cpu_ram_source="psi", psi_available=True, recommendations=REC_CPU_RAM_UNMEASURED)
    lite = _render(hass, cards["Lite"], attrs)
    assert lite.count(REC_CPU_RAM_UNMEASURED) == 1


async def test_failed_pillar_notice_once_other_warnings_stay(
    hass: HomeAssistant,
    cards,  # noqa: F811
) -> None:
    attrs, _ = await _attributes(hass)
    attrs.update(
        pillar_fallbacks=["hardware"],
        update_cycle_failed=False,
        recommendations="\n".join([DISK, FALLBACK]),
    )
    lite = _render(hass, cards["Lite"], attrs)
    assert (lite.count(STATUS_FALLBACK), lite.count(FALLBACK), lite.count(DISK)) == (1, 0, 1)


async def test_failed_cycle_notices_once(
    hass: HomeAssistant,
    cards,  # noqa: F811
) -> None:
    attrs, _ = await _attributes(hass)
    other = REC_TEMPLATES["rec_cpu_load_psi"].format(cpu_pct=95)  # a non-⚠️ line is never hidden
    attrs.update(
        pillar_fallbacks=["hardware"],
        update_cycle_failed=True,
        recommendations="\n".join([FALLBACK, FAILED, other]),
    )
    lite = _render(hass, cards["Lite"], attrs)
    counts = (
        lite.count(STATUS_FALLBACK),
        lite.count(STATUS_FAILED),
        lite.count(FALLBACK),
        lite.count(FAILED),
        lite.count(other),
    )
    assert counts == (1, 1, 0, 0, 1)


async def test_coordinator_appends_the_failed_pillar_notice_last(
    hass: HomeAssistant,
    cards,  # noqa: F811
    monkeypatch,
) -> None:
    """The Lite filter relies on this order: other advice first, the failed-pillar notice last."""
    coord = make_coordinator(hass)
    coord._registries_ready = True
    monkeypatch.setattr(
        coord, "_async_calc_application", AsyncMock(side_effect=RuntimeError("boom"))
    )
    with patch_psi(cpu=95.0, memory=1.0, io=1.0), patch_disk():  # high CPU: one ⚡ advice line
        coord.data = await coord._async_update_data()
    lines = coord.data["recommendations"].splitlines()
    assert coord.data["update_cycle_failed"] is False
    assert coord.data["pillar_fallbacks"] == ["application"]
    assert len(lines) >= 2
    assert lines[-1].startswith("⚠️ Calculation:")
    assert not any(line.startswith("⚠️ Calculation:") for line in lines[:-1])
    attrs = dict(
        HaghsSensor(coord, hass.config_entries.async_entries("haghs")[0]).extra_state_attributes
    )
    lite = _render(hass, cards["Lite"], attrs)
    assert lite.count("Calculation incomplete: Application") == 1
    assert lite.count(lines[-1]) == 0
    assert all(
        lite.count(line) == 1
        for line in lines[:-1]
        if not line.startswith(("📦", "🧟", "🔌", "🗂️", "🛠️", "🧩", "🚨", "💾"))
    )
