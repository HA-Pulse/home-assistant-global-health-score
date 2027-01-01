"""Q9 (v2.6.0b3, variant 1): recommendations without emoji, and `recommendation_keys` beside them.

The `recommendations` text carries no emoji in any language. `recommendation_keys` names the template key of
each line, in the same order and with the same length (a counted line names its key without `_one`, the
healthy line is `rec_all_clear`), so the dashboard card hides the lines it already shows as a linked status
line by key instead of by a leading emoji. The card still renders on an older HAGHS without the attribute.
"""

from __future__ import annotations

import json
import unicodedata
from pathlib import Path
from unittest.mock import AsyncMock, Mock

import pytest
import yaml
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant

from custom_components.haghs.const import CONFIG_AUDIT_MAX_BONUS, DOMAIN
from custom_components.haghs.sensor import HaghsSensor
from tests.factories import make_coordinator
from tests.one_check import REC_TEMPLATES, _ApplicationResult, _HardwareResult
from tests.test_cards_v14_rendering import _attributes, _render

ROOT = Path(__file__).resolve().parents[1]
INTEGRATION = ROOT / "custom_components" / "haghs"
CARDS = ROOT / "tests" / "fixtures" / "cards"
# The English lines, written out: no emoji, real singular and plural.
HEALTHY = "System optimized"
UPDATES_1 = "Maintenance: 1 update pending."
UPDATES_3 = "Maintenance: 3 updates pending."
ZOMBIES_1 = "Entities: 1 entity does not answer. Check before deleting: unavailable is not the same as unused."
POWER = "Power: Under-voltage detected: unstable power supply!"
CONFIG_AUDIT_10 = (
    "Config-Audit: 10 bonus points not earned (recorder keeps more than 10 days and HAGHS does not know how large the "
    "database is, a size sensor in MB in the HAGHS settings can tell; no entity filter)."
)
FALLBACK = (
    "Calculation: {pillars} failed or timed out; neutral fallback values are not measurements."
)
FAILED = (
    "Calculation: The update cycle failed; previous results or neutral initial values are shown."
)


def _is_emoji(char: str) -> bool:
    return (
        unicodedata.category(char) == "So"
        or char in "\N{VARIATION SELECTOR-16}\N{ZERO WIDTH JOINER}"
    )


def _emoji(text: str) -> list[str]:
    return sorted({f"U+{ord(char):04X}" for char in text if _is_emoji(char)})


@pytest.fixture
def cards():
    """The card configuration (tests/fixtures/cards/lite.yaml), read outside the event loop."""
    return {"Lite": yaml.safe_load((CARDS / "lite.yaml").read_text(encoding="utf-8"))}


@pytest.fixture(autouse=True)
def _reset_states(hass):
    """No integration was really loaded: avoid fake loaded states at teardown."""
    yield
    for entry in hass.config_entries.async_entries():
        if entry.domain != DOMAIN:
            object.__setattr__(entry, "state", ConfigEntryState.NOT_LOADED)


def _lines_and_keys(result: dict) -> tuple[list[str], object]:
    text = result["recommendations"]
    return (text.split("\n") if text else []), result.get("recommendation_keys")


async def _update(hass, hw: _HardwareResult, app: _ApplicationResult) -> dict:
    coord = make_coordinator(hass)
    coord._async_calc_hardware = AsyncMock(return_value=hw)
    coord._async_calc_application = AsyncMock(return_value=app)
    return await coord._async_update_data()


# --- the attribute -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("hw", "app", "expected_lines", "expected_keys"),
    [
        pytest.param(
            _HardwareResult(),
            _ApplicationResult(config_bonus=CONFIG_AUDIT_MAX_BONUS),
            [HEALTHY],
            ["rec_all_clear"],
            id="healthy",
        ),
        pytest.param(
            _HardwareResult(p_power=20),
            _ApplicationResult(
                config_bonus=CONFIG_AUDIT_MAX_BONUS, update_count=1, p_zombie=5, zombie_count=1
            ),
            [POWER, UPDATES_1, ZOMBIES_1],
            ["rec_power_unstable", "rec_updates_pending", "rec_zombies"],
            id="singular",
        ),
        pytest.param(
            _HardwareResult(),
            _ApplicationResult(update_count=3),
            [UPDATES_3, CONFIG_AUDIT_10],
            ["rec_updates_pending", "rec_config_audit"],
            id="plural",
        ),
    ],
)
async def test_keys_follow_the_lines_in_order(
    hass: HomeAssistant, hw, app, expected_lines, expected_keys
) -> None:
    lines, keys = _lines_and_keys(await _update(hass, hw, app))
    assert (lines, keys) == (expected_lines, expected_keys)


async def test_the_failed_pillar_notice_reports_its_key_last(hass: HomeAssistant) -> None:
    coord = make_coordinator(hass)
    coord._async_calc_hardware = AsyncMock(return_value=_HardwareResult(p_power=20))
    coord._async_calc_application = AsyncMock(side_effect=RuntimeError("boom"))
    lines, keys = _lines_and_keys(await coord._async_update_data())
    assert keys == ["rec_power_unstable", "rec_pillar_fallback"]
    assert len(lines) == len(keys)
    assert lines[0] == POWER
    assert lines[1] == FALLBACK.format(pillars="Application")


@pytest.mark.parametrize("broken_text", [False, True])
async def test_a_failed_cycle_reports_the_notice_keys(hass: HomeAssistant, broken_text) -> None:
    """Also on the emergency path, where the text lookup itself is broken and const.py is used."""
    coord = make_coordinator(hass)
    coord._async_calc_hardware = AsyncMock(side_effect=RuntimeError("boom"))
    coord._async_calc_application = AsyncMock(return_value=_ApplicationResult())
    coord._build_result = Mock(side_effect=RuntimeError("outer failure"))
    if broken_text:
        coord._rec = Mock(return_value=None)
    lines, keys = _lines_and_keys(await coord._async_update_data())
    assert keys == ["rec_pillar_fallback", "rec_update_failed"]
    assert lines == [
        FALLBACK.format(pillars="Hardware"),
        FAILED,
    ]


async def test_the_neutral_result_has_no_lines_and_no_keys(hass: HomeAssistant) -> None:
    result = make_coordinator(hass)._neutral_result()
    assert (result["recommendations"], result.get("recommendation_keys")) == ("", [])


async def test_every_key_is_a_template_key_without_the_singular_suffix(hass: HomeAssistant) -> None:
    app = _ApplicationResult(
        update_count=1, p_zombie=5, zombie_count=1, p_repairs=5, repair_count=1
    )
    _, keys = _lines_and_keys(await _update(hass, _HardwareResult(p_power=20), app))
    assert keys == [
        "rec_power_unstable",
        "rec_updates_pending",
        "rec_zombies",
        "rec_config_audit",
        "rec_repairs",
    ]
    assert all(key in REC_TEMPLATES and not key.endswith("_one") for key in keys)


async def test_the_sensor_publishes_the_keys_unrecorded(hass: HomeAssistant) -> None:
    coord = make_coordinator(hass)
    coord.data = await _update(
        hass, _HardwareResult(), _ApplicationResult(config_bonus=CONFIG_AUDIT_MAX_BONUS)
    )
    attributes = HaghsSensor(
        coord, hass.config_entries.async_entries(DOMAIN)[0]
    ).extra_state_attributes
    assert attributes.get("recommendation_keys") == ["rec_all_clear"]
    assert "recommendation_keys" in HaghsSensor._unrecorded_attributes
    assert "recommendations" not in HaghsSensor._unrecorded_attributes


def test_the_attribute_row_is_documented() -> None:
    table = (ROOT / "docs" / "attributes.md").read_text(encoding="utf-8")
    rows = [line for line in table.splitlines() if line.startswith("| `recommendation_keys` |")]
    assert len(rows) == 1
    assert "| list |" in rows[0]
    assert "rec_all_clear" in rows[0]
    assert "not recorded" in rows[0].lower() or "recorder" in rows[0].lower()


# --- no emoji ------------------------------------------------------------------------------------


def test_no_emoji_in_any_recommendation_text() -> None:
    texts = {("const", key): text for key, text in REC_TEMPLATES.items()}
    for name in (
        "strings.json",
        *(f"translations/{lang}.json" for lang in ("en", "de", "pt-BR", "ja")),
    ):
        common = json.loads((INTEGRATION / name).read_text(encoding="utf-8"))["common"]
        texts.update({(name, key): text for key, text in common.items() if key.startswith("rec_")})
    assert len(texts) > 5 * 30
    assert {where: _emoji(text) for where, text in texts.items() if _emoji(text)} == {}


def test_no_emoji_and_no_bracket_plural_in_the_cards() -> None:
    card = (CARDS / "lite.yaml").read_text(encoding="utf-8")
    assert _emoji(card) == []
    plurals = ("(s)", "(ies)", "(es)")
    assert [plural for plural in plurals if plural in card] == []


# --- the card ------------------------------------------------------------------------------------


async def test_cards_hide_linked_lines_by_key_and_show_the_rest_once(
    hass: HomeAssistant, cards
) -> None:
    attrs, _ = await _attributes(hass)
    attrs.update(
        pending_updates=["ESPHome"],
        recommendations="\n".join([POWER, UPDATES_1, ZOMBIES_1]),
        recommendation_keys=["rec_power_unstable", "rec_updates_pending", "rec_zombies"],
    )
    rendered = _render(hass, cards["Lite"], attrs)
    assert (rendered.count(POWER), rendered.count(UPDATES_1), rendered.count(ZOMBIES_1)) == (
        1,
        0,
        0,
    )
    assert "1 update pending" in rendered  # the linked status line, singular
    assert "System healthy" not in rendered
    assert _emoji(rendered) == []


async def test_cards_find_the_healthy_case_by_its_key(hass: HomeAssistant, cards) -> None:
    attrs, _ = await _attributes(hass)
    attrs.update(recommendations=HEALTHY, recommendation_keys=["rec_all_clear"])
    rendered = _render(hass, cards["Lite"], attrs)
    assert rendered.count("System healthy. No recommendations.") == 1
    assert HEALTHY not in rendered
    assert _emoji(rendered) == []


@pytest.mark.parametrize("keys", ["missing", "other_length"])
async def test_cards_show_every_line_without_matching_keys(
    hass: HomeAssistant, cards, keys
) -> None:
    """An older HAGHS (emoji lines, no recommendation_keys): the card renders and shows every line.

    Keys that do not match the lines one to one are not trusted either.
    """
    attrs, _ = await _attributes(hass)
    old_update = "\N{PACKAGE} Maintenance: 1 update pending."
    old_healthy = "\N{WHITE HEAVY CHECK MARK} System optimized"
    attrs.update(pending_updates=["ESPHome"], recommendations=f"{old_update}\n{POWER}")
    attrs.pop("recommendation_keys", None)
    if keys == "other_length":
        attrs["recommendation_keys"] = ["rec_updates_pending"]
    rendered = _render(hass, cards["Lite"], attrs)
    assert (rendered.count(old_update), rendered.count(POWER)) == (1, 1)
    attrs.update(recommendations=old_healthy)
    if keys == "other_length":
        attrs["recommendation_keys"] = ["rec_all_clear", "rec_zombies"]
    rendered = _render(hass, cards["Lite"], attrs)
    assert rendered.count(old_healthy) == 1
    assert "System healthy" not in rendered


@pytest.mark.parametrize("case", ["line_separator", "next_line", "trailing_empty"])
async def test_cards_split_the_lines_like_the_coordinator_joins_them(
    hass: HomeAssistant, cards, case
) -> None:
    """The coordinator joins the lines with "\\n" only, so the card splits on "\\n" only.

    A line break character inside one line (a name or a translation) or an empty last line keeps the lines and
    the keys one to one, so the linked line stays hidden.
    """
    attrs, _ = await _attributes(hass)
    power, keys = POWER, ["rec_power_unstable", "rec_updates_pending"]
    if case == "line_separator":
        power = POWER.replace(": unstable", ":\N{LINE SEPARATOR}unstable")
    elif case == "next_line":
        power = POWER.replace(": unstable", ":\N{NEXT LINE}unstable")
    lines = [power, UPDATES_1]
    if case == "trailing_empty":
        lines.append("")
        keys.append("rec_disk_low")
    attrs.update(
        pending_updates=["ESPHome"],
        recommendations="\n".join(lines),
        recommendation_keys=keys,
    )
    rendered = _render(hass, cards["Lite"], attrs)
    assert rendered.count(UPDATES_1) == 0  # shown once, as the linked status line
    assert rendered.count("1 update pending, [Open in HAGHS](/haghs/updates)") == 1
    assert rendered.count(power) == 1
