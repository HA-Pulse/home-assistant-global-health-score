"""Q9 addendum (v2.6.0b3): the Lite card, copied into dashboards up to v2.6.0, links into the HAGHS panel.

Every status line links its panel page (zombies, updates, repairs, dead and empty devices their list pages,
integration entries and backup the overview `/haghs`), "Open HAGHS" is always there, no link leads to Home Assistant's settings any more, the YAML
cards are gone from the documentation (HAGHS brings its own card), and docs/cards.md says who sees what.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant

from tests.test_cards_v14_rendering import _attributes, _links, _render, cards  # noqa: F401 - fixture

ROOT = Path(__file__).resolve().parents[1]
OPEN = "[Open HAGHS](/haghs)"
RECORDER_DOCS = "https://www.home-assistant.io/integrations/recorder/"
# Each status line of the card and the page its link opens.
LINE_TARGETS = {
    "1 update pending": "/haghs/updates",
    "1 zombie": "/haghs/zombies",
    "1 dead device": "/haghs/devices",
    "1 empty device": "/haghs/devices",
    "1 repair open": "/haghs/repairs",
    "1 integration entry in error": "/haghs",
    "Backup is stale": "/haghs",
    "No automatic backup schedule": "/haghs",
}
# Historical files keep the name of the former card.
HISTORICAL = {"CHANGELOG.md", "ROADMAP.md", "docs/changelog.md"}
PRO_CARD = re.compile(r"Pro card|pro\.yaml|dashboard-pro|HAGHS Pro\b|Lite and Pro|Lite or Pro")


async def _unhealthy(hass: HomeAssistant) -> dict:
    """Every linked status line of the card at once."""
    attrs, _ = await _attributes(hass)
    attrs.update(
        pending_updates=["ESPHome 2026.10"],
        zombie_count=1,
        dead_device_count=1,
        empty_device_count=1,
        repair_count=1,
        integration_unhealthy_count=1,
        rec_backup_stale=True,
        rec_backup_unverified=True,
        backup_status="not_configured",
        recorder_keep_days=30,
        recorder_filter_active=False,
    )
    return attrs


async def test_every_link_goes_into_the_panel_or_the_recorder_docs(
    hass: HomeAssistant,
    cards,  # noqa: F811 - fixture
) -> None:
    links = _links(_render(hass, cards["Lite"], await _unhealthy(hass)))
    assert [link for link in links if "/config" in link] == []
    assert sorted(set(links)) == [
        "/haghs",
        "/haghs/devices",
        "/haghs/repairs",
        "/haghs/updates",
        "/haghs/zombies",
        RECORDER_DOCS,
    ]
    lite = ROOT / "tests" / "fixtures" / "cards" / "lite.yaml"
    assert "/config" not in lite.read_text(encoding="utf-8")


async def test_each_status_line_links_its_panel_page(
    hass: HomeAssistant,
    cards,  # noqa: F811 - fixture
) -> None:
    rendered = _render(hass, cards["Lite"], await _unhealthy(hass))
    lines = rendered.splitlines()
    targets = {}
    for start, _target in LINE_TARGETS.items():
        line = next(line for line in lines if line.strip().startswith(start))
        targets[start] = _links(line)
    assert targets == {start: [target] for start, target in LINE_TARGETS.items()}


@pytest.mark.parametrize("case", ["healthy", "unhealthy", "offline"])
async def test_open_haghs_is_always_shown_once(
    hass: HomeAssistant,
    cards,  # noqa: F811 - fixture
    case,
) -> None:
    if case == "unhealthy":
        rendered = _render(hass, cards["Lite"], await _unhealthy(hass))
    else:
        attrs, _ = await _attributes(hass)
        attrs.update(
            pending_updates=[],
            zombie_count=0,
            dead_device_count=0,
            empty_device_count=0,
            repair_count=0,
            integration_unhealthy_count=0,
            rec_backup_stale=False,
            rec_backup_unverified=False,
            recommendations="System optimized",
            recommendation_keys=["rec_all_clear"],
        )
        state = "unavailable" if case == "offline" else "100"
        rendered = _render(hass, cards["Lite"], attrs, state=state)
        assert ("System healthy. No recommendations." in rendered) is (case == "healthy")
    assert rendered.count(OPEN) == 1
    # Above the scores, so it is the first thing under the gauge.
    assert rendered.strip().startswith(OPEN)


def test_the_yaml_cards_are_gone_from_the_documentation() -> None:
    """v2.6.1: HAGHS brings its own card; the Lite card's YAML stays as a fixture, because copies must keep working."""
    assert not (ROOT / "docs" / "cards").exists()
    for name in ("dashboard-pro.png", "dashboard-lite.png"):
        assert not (ROOT / "docs" / "images" / name).exists()
    files = [ROOT / "README.md", ROOT / "CONTRIBUTING.md", *sorted((ROOT / "docs").rglob("*.md"))]
    mentions = {}
    for path in files:
        name = path.relative_to(ROOT).as_posix()
        if name in HISTORICAL:
            continue
        found = PRO_CARD.findall(path.read_text(encoding="utf-8"))
        if found:
            mentions[name] = found
    assert mentions == {}


def test_the_card_docs_say_who_sees_what_and_that_copies_keep_working() -> None:
    text = " ".join((ROOT / "docs" / "cards.md").read_text(encoding="utf-8").split())
    assert "the panel is for administrators only" in text
    assert "Everybody who may see the score sensor can read the card" in text
    assert "keeps working, because the sensor attributes it reads are unchanged" in text
    assert "```yaml" not in text
