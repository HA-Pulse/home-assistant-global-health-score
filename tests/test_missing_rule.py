"""What counts as missing, from plain values: the rules v2.7 made more exact, each with what must stay as it was."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import State

from custom_components.haghs.missing import Grace, MissingRule
from custom_components.haghs.system import System

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)


def missing(entity_id: str, value: str, platform: str = "test", **attributes: Any) -> bool:
    """Whether a registered entity without a device counts when it has been like this for an hour."""
    state = State(entity_id, value, attributes, last_changed=NOW - timedelta(hours=1))
    entry: Any = SimpleNamespace(
        id="registry_id",
        entity_id=entity_id,
        domain=state.domain,
        platform=platform,
        device_id=None,
        config_entry_id=None,
        entity_category=None,
        disabled_by=None,
    )
    system = System(NOW, states=[state], entities=[entry])
    rule = MissingRule(system, Grace(NOW - timedelta(days=1), 300, 3600, system.entity))
    return rule(state, entry)


def test_the_name_of_an_entity_says_nothing() -> None:
    """An entity ID with "integration_health" in it was never counted, whoever provides it. HAGHS has no such sensor."""
    assert missing("sensor.fronius_integration_health", "unavailable")


@pytest.mark.parametrize("entity_id", ["cover.radio_blind", "valve.garden", "switch.infrared_fan"])
def test_what_only_assumes_its_state_is_not_missing_while_nobody_used_it(entity_id: str) -> None:
    """A radio blind has no way back to Home Assistant: `unknown` until somebody moves it, for good if nobody does."""
    assert not missing(entity_id, "unknown", assumed_state=True)
    assert missing(entity_id, "unknown")
    assert missing(entity_id, "unavailable", assumed_state=True)


def test_a_group_does_not_count_next_to_its_members() -> None:
    """Three lamps that are gone are three, not four. A group that names no member has nobody who counts for it."""
    members = {"group_entities": ["light.one", "light.two"]}
    assert not missing("light.kitchen", "unavailable", platform="group")
    assert not missing("light.kitchen", "unavailable", platform="zha", **members)
    assert missing("light.kitchen", "unavailable", platform="zha")
    assert missing("light.kitchen", "unavailable", platform="zha", group_entities=[])
