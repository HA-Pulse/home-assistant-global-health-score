"""Zombies: a configuration entity reading `unknown` on a working device is no zombie (b6).

Field finding: a speaker's configuration switch (entity category `config`, for example a crossfade toggle) reads
`unknown` since a Home Assistant restart while the speaker works (its media player and the other entities of the same
integration entry report). `unknown` counts for switches, so it was a zombie. With the change such an entity is no
zombie while its device has a sibling of the same integration entry that vouches for it, by the rule of the context
buttons (#316): an enabled entity in a zombie domain, not a button, that reports a real reading or changed less than
the regular grace period ago. It still counts in the denominator. Only `unknown` (an `unavailable` configuration entity
stays a zombie), only the `config` category (diagnostic entities and entities without a category keep the domain
rule), not a restored state (reason `not_provided`), and not without a device, an entry or a vouching sibling of that
entry. Buttons keep their rule. The panel (zombie page, action targets, Excluded rows, single and bulk previews) gives
the same answer as the sensor.

New symbols of the change are only reached inside the tests, so the guard tests also run on dev.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import coordinator as coordinator_module
from custom_components.haghs.const import CONF_IGNORE_LABELS
from custom_components.haghs.panel import actions_api, snapshot
from custom_components.haghs.panel.actions import ActionError
from tests import panel_fixtures as pf
from tests.factories import BACKUP_CONFIRMED_OPTIONS, make_coordinator

SPEAKER_ENTRY = "speaker_entry"
PLAYER = "media_player.speaker"
CROSSFADE = "switch.speaker_crossfade"
CONFIG = EntityCategory.CONFIG


def _owner(hass: HomeAssistant, entry_id: str = SPEAKER_ENTRY) -> MockConfigEntry:
    """A loaded integration entry (a loaded entry keeps the zombie reason `unavailable`)."""
    owner = hass.config_entries.async_get_entry(entry_id)
    if owner is None:
        owner = MockConfigEntry(
            domain="test_platform", entry_id=entry_id, data={}, state=ConfigEntryState.LOADED
        )
        owner.add_to_hass(hass)
    return owner


def _device(hass: HomeAssistant, name: str = "Speaker") -> dr.DeviceEntry:
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=_owner(hass).entry_id, identifiers={("t", name)}, name=name
    )


def _entity(
    hass: HomeAssistant,
    entity_id: str,
    state: str | None,
    *,
    device_id: str | None = None,
    entry_id: str | None = None,
    category: EntityCategory | None = None,
    minutes: float = 30,
    attributes: dict[str, Any] | None = None,
) -> None:
    """A registered entity (device first, then the entity with its device and entry) whose state last changed
    ``minutes`` ago. An entity of a device belongs to the speaker's entry unless ``entry_id`` names another one."""
    entry_id = entry_id or (SPEAKER_ENTRY if device_id is not None else None)
    domain, object_id = entity_id.split(".", 1)
    entry = er.async_get(hass).async_get_or_create(
        domain,
        "test_platform",
        f"uid_{entity_id}",
        suggested_object_id=object_id,
        device_id=device_id,
        config_entry=_owner(hass, entry_id) if entry_id is not None else None,
        entity_category=category,
    )
    assert entry.entity_id == entity_id
    assert entry.entity_category == category
    if state is not None:
        hass.states.async_set(entity_id, state, attributes or {})
        hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=minutes)


def _coordinator(hass: HomeAssistant, **kwargs: Any):
    coord = make_coordinator(hass, **kwargs)
    coord._registries_ready = True
    return coord


def _zombies(coord) -> tuple[list[str], int, int, dict[str, int]]:
    """(zombie list, penalty, count, per domain) of one zombie pass."""
    zombie_list, penalty, count, per_domain, *_ = coord._calc_zombies()
    return zombie_list, penalty, count, per_domain


def _preview_coord() -> Mock:
    """A coordinator for the single preview: every target past its grace, no sibling inside its grace."""
    return Mock(_past_grace=Mock(return_value=True), _within_regular_grace=Mock(return_value=False))


def _speaker(
    hass: HomeAssistant,
    player_state: str = "playing",
    crossfade_state: str = STATE_UNKNOWN,
    category: EntityCategory | None = CONFIG,
    **player: Any,
) -> str:
    """The field case: a speaker whose crossfade switch reads ``crossfade_state`` for 30 minutes (category
    ``category``), its media player in ``player_state``, plus an unrelated zombie without a device. Returns the
    device id."""
    speaker = _device(hass)
    _entity(hass, PLAYER, player_state, device_id=speaker.id, **player)
    _entity(hass, CROSSFADE, crossfade_state, device_id=speaker.id, category=category)
    _entity(hass, "sensor.gone", STATE_UNAVAILABLE)
    return speaker.id


# 1: the field case


async def test_an_unknown_config_switch_of_a_working_device_is_no_zombie(
    hass: HomeAssistant,
) -> None:
    """The speaker plays, its crossfade switch reads `unknown`: no zombie (dev: 2 zombies), the denominator stays
    3 (player, switch, sensor.gone), the penalty is that of one zombie, and the preview agrees."""
    _speaker(hass)
    coord = _coordinator(hass)
    zombie_list, penalty, count, per_domain = _zombies(coord)
    assert (zombie_list, count, per_domain) == (["sensor.gone"], 1, {"sensor": 1})
    assert coord._zombie_denominator == 3
    assert penalty == coordinator_module.zombie_penalty(1, 3)
    assert CROSSFADE not in coord._attempt_zombies
    assert actions_api._would_count(hass, _preview_coord(), CROSSFADE) is False


async def test_every_unknown_config_entity_of_the_device_goes(hass: HomeAssistant) -> None:
    """Two configuration switches and a configuration light (both `unknown` domains) of the playing speaker: none
    is a zombie."""
    speaker = _speaker(hass)
    _entity(hass, "switch.speaker_loudness", STATE_UNKNOWN, device_id=speaker, category=CONFIG)
    _entity(hass, "light.speaker_status_led", STATE_UNKNOWN, device_id=speaker, category=CONFIG)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == (["sensor.gone"], 1)
    assert coord._zombie_denominator == 5


# 2-8: guards (green on dev too)


async def test_an_unavailable_config_switch_stays_a_zombie(hass: HomeAssistant) -> None:
    """Only `unknown`: an `unavailable` configuration switch of the playing speaker is a zombie (the integration
    cannot reach it)."""
    _speaker(hass, crossfade_state=STATE_UNAVAILABLE)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (sorted(zombie_list), count, per_domain) == (
        ["sensor.gone", CROSSFADE],
        2,
        {"sensor": 1, "switch": 1},
    )
    assert coord._attempt_zombies[CROSSFADE]["reason"] == "unavailable"
    assert actions_api._would_count(hass, _preview_coord(), CROSSFADE) is True


@pytest.mark.parametrize(
    "restored_state", [STATE_UNAVAILABLE, STATE_UNKNOWN], ids=["as_written", "guard"]
)
async def test_a_restored_config_switch_stays_a_zombie(
    hass: HomeAssistant, restored_state: str
) -> None:
    """Home Assistant only restored the switch's state (`restored: True`, the integration no longer provides it)
    while the speaker plays: it stays a zombie with the reason `not_provided`, in the sensor and in the preview.
    Home Assistant writes such a state as `unavailable`; the `unknown` case guards the `restored` check itself."""
    _speaker(hass)
    hass.states.async_set(CROSSFADE, restored_state, {"restored": True})
    hass.states.get(CROSSFADE).last_changed = dt_util.utcnow() - timedelta(minutes=30)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == (["sensor.gone", CROSSFADE], 2)
    assert coord._attempt_zombies[CROSSFADE]["reason"] == "not_provided"
    assert actions_api._would_count(hass, _preview_coord(), CROSSFADE) is True


@pytest.mark.parametrize("player_state", [STATE_UNAVAILABLE, STATE_UNKNOWN])
async def test_without_a_vouching_sibling_the_config_switch_stays_a_zombie(
    hass: HomeAssistant, player_state: str
) -> None:
    """The speaker's only other entity is `unavailable` or `unknown` for 30 minutes: nothing vouches, the switch is
    a zombie (and so is the player, `unknown` counts for media players)."""
    _speaker(hass, player_state=player_state)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == ([PLAYER, "sensor.gone", CROSSFADE], 3)
    assert per_domain == {"media_player": 1, "sensor": 1, "switch": 1}
    assert coord._zombie_denominator == 3
    assert actions_api._would_count(hass, _preview_coord(), CROSSFADE) is True


async def test_a_config_switch_without_a_device_or_entry_stays_a_zombie(
    hass: HomeAssistant,
) -> None:
    """A configuration switch without a device, and one with a device but registered without an integration entry
    next to a sibling likewise without one: nothing to compare, both stay zombies."""
    _entity(hass, "switch.lonely_crossfade", STATE_UNKNOWN, category=CONFIG)
    speaker = _device(hass)
    registry = er.async_get(hass)
    for entity_id, state, category in (
        ("switch.speaker_crossfade", STATE_UNKNOWN, CONFIG),
        (PLAYER, "playing", None),
    ):
        domain, object_id = entity_id.split(".", 1)
        registry.async_get_or_create(
            domain,
            "test_platform",
            f"uid_{entity_id}",
            suggested_object_id=object_id,
            entity_category=category,
        )
        registry.async_update_entity(entity_id, device_id=speaker.id)
        hass.states.async_set(entity_id, state)
        hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=30)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == (["switch.lonely_crossfade", CROSSFADE], 2)


async def test_a_sibling_of_another_integration_entry_does_not_vouch(
    hass: HomeAssistant,
) -> None:
    """Another integration attached an always available sensor to the speaker: it says nothing about the speaker's
    own integration, so the configuration switch is a zombie."""
    speaker = _device(hass)
    _entity(hass, CROSSFADE, STATE_UNKNOWN, device_id=speaker.id, category=CONFIG)
    _entity(hass, "sensor.speaker_battery_type", "AA", device_id=speaker.id, entry_id="other_entry")
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == ([CROSSFADE], 1)
    assert actions_api._would_count(hass, _preview_coord(), CROSSFADE) is True


@pytest.mark.parametrize(
    "category", [EntityCategory.DIAGNOSTIC, None], ids=["diagnostic", "no_category"]
)
async def test_an_unknown_switch_outside_the_config_category_stays_a_zombie(
    hass: HomeAssistant, category: EntityCategory | None
) -> None:
    """Only `config`: a diagnostic switch and a switch without a category reading `unknown` on the playing speaker
    keep the domain rule and are zombies, in the sensor and in the preview."""
    _speaker(hass, category=category)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (sorted(zombie_list), count, per_domain) == (
        ["sensor.gone", CROSSFADE],
        2,
        {"sensor": 1, "switch": 1},
    )
    assert actions_api._would_count(hass, _preview_coord(), CROSSFADE) is True


async def test_buttons_keep_their_rule(hass: HomeAssistant) -> None:
    """Buttons are unchanged: an unavailable button of the playing speaker is no zombie (#316), an `unknown`
    configuration button never was one. On a speaker that only has an `unknown` configuration switch left, nothing
    vouches: the switch does not vouch for the button (no reading past its grace), so both are zombies."""
    speaker = _speaker(hass, crossfade_state="on")
    _entity(hass, "button.speaker_reset", STATE_UNAVAILABLE, device_id=speaker)
    _entity(hass, "button.speaker_identify", STATE_UNKNOWN, device_id=speaker, category=CONFIG)
    quiet = _device(hass, "Quiet speaker")
    _entity(
        hass, "switch.quiet_speaker_crossfade", STATE_UNKNOWN, device_id=quiet.id, category=CONFIG
    )
    _entity(hass, "button.quiet_speaker_reset", STATE_UNAVAILABLE, device_id=quiet.id)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert sorted(zombie_list) == [
        "button.quiet_speaker_reset",
        "sensor.gone",
        "switch.quiet_speaker_crossfade",
    ]
    assert count == 3
    assert coord._zombie_denominator == 7


# 9: the grace of the siblings


async def test_a_sibling_inside_its_grace_keeps_the_config_switch_out(
    hass: HomeAssistant,
) -> None:
    """The speaker drops off the network: its player is unavailable for 2 minutes (inside the 5-minute grace), the
    crossfade switch `unknown` for 30. The switch is no zombie yet, in the sensor and in the preview; once the player
    is past its grace, the switch is a zombie too."""
    _speaker(hass, player_state=STATE_UNAVAILABLE, minutes=2)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == (["sensor.gone"], 1)
    assert actions_api._would_count(hass, coord, CROSSFADE) is False

    hass.states.get(PLAYER).last_changed = dt_util.utcnow() - timedelta(minutes=10)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == ([PLAYER, "sensor.gone", CROSSFADE], 3)
    assert actions_api._would_count(hass, coord, CROSSFADE) is True


# 10: score and every attribute


async def _full_cycle(
    hass: HomeAssistant, crossfade_state: str, category: EntityCategory | None = CONFIG
) -> dict[str, Any]:
    """One complete cycle of a fresh HAGHS entry: 60 healthy sensors, the playing speaker (crossfade switch in
    ``crossfade_state`` with category ``category``) and an unrelated zombie."""
    if hass.states.get(CROSSFADE) is None:
        _speaker(hass, crossfade_state=crossfade_state, category=category, minutes=120)
        hass.states.get(CROSSFADE).last_changed = dt_util.utcnow() - timedelta(minutes=120)
        hass.states.get("sensor.gone").last_changed = dt_util.utcnow() - timedelta(minutes=120)
        for index in range(60):
            hass.states.async_set(f"sensor.healthy_{index:04d}", "1")
    else:
        er.async_get(hass).async_update_entity(CROSSFADE, entity_category=category)
        since = hass.states.get(CROSSFADE).last_changed
        hass.states.async_set(CROSSFADE, crossfade_state)
        hass.states.get(CROSSFADE).last_changed = since
    coord = make_coordinator(hass, options=dict(BACKUP_CONFIRMED_OPTIONS))
    coord._registries_ready = True
    return await pf.cycle(coord)


async def test_score_and_attributes_equal_the_cycle_without_that_zombie(
    hass: HomeAssistant, freezer
) -> None:
    """With the rule the whole result equals the same instance where the crossfade switch simply reads `on` (no
    zombie on dev either, same denominator): score, pillars, deductions, recommendations, every attribute."""
    freezer.move_to(pf.FROZEN)
    with_rule = await _full_cycle(hass, STATE_UNKNOWN)
    switch_on = await _full_cycle(hass, "on")
    assert with_rule["zombie_entities"] == ["sensor.gone"]
    assert with_rule == switch_on


async def test_only_the_zombie_values_differ_from_a_switch_without_category(
    hass: HomeAssistant, freezer
) -> None:
    """The same cycle where the `unknown` switch has no category (the domain rule, as every `unknown` switch on
    dev) differs exactly in the zombie values and the points they cost: one zombie more, 20 instead of 12 points of
    63 entities, the score and its explanations follow; every other attribute is equal."""
    freezer.move_to(pf.FROZEN)
    with_rule = await _full_cycle(hass, STATE_UNKNOWN)
    plain = await _full_cycle(hass, STATE_UNKNOWN, category=None)
    # The denominator is 63 both times (60 healthy, the player, the switch, sensor.gone).
    assert coordinator_module.zombie_penalty(1, 63) == 12
    assert coordinator_module.zombie_penalty(2, 63) == 20
    assert with_rule["application_score"] == 100 - 12
    assert with_rule["global_score"] == 91
    assert with_rule["score_deductions"] == [
        {"source": "cpu", "pillar": "hardware", "points": -2.5, "count": None},
        {"source": "zombies", "pillar": "application", "points": -12, "count": 1},
    ]
    assert "1 zombie detected" in with_rule["recommendations"]
    since = with_rule["zombie_since"]["sensor.gone"]
    assert plain == {
        **with_rule,
        "zombie_count": 2,
        "zombie_entities": [CROSSFADE, "sensor.gone"],
        "zombie_count_per_domain": {"sensor": 1, "switch": 1},
        "zombie_count_per_integration": {"test_platform": 2},
        "zombie_count_per_reason": {"unavailable": 2},
        "zombie_reasons": {"sensor.gone": "unavailable", CROSSFADE: "unavailable"},
        "zombie_since": {"sensor.gone": since, CROSSFADE: since},
        "application_score": 100 - 20,
        "global_score": 87,
        "score_deductions": [
            {"source": "cpu", "pillar": "hardware", "points": -2.5, "count": None},
            {"source": "zombies", "pillar": "application", "points": -20, "count": 2},
        ],
        "recommendations": with_rule["recommendations"].replace(
            "1 zombie detected", "2 zombies detected"
        ),
    }


# 11: the panel follows the sensor


async def _panel_instance(hass: HomeAssistant, label: str | None = None):
    """The playing speaker on the panel's test instance (crossfade switch `unknown` for two hours, category
    config) and a switch without a category on a device without siblings, `unknown` as well; with ``label`` both
    switches carry the ignore label."""
    options = {CONF_IGNORE_LABELS: [label]} if label else None
    coord = await pf._instance(hass, healthy=20, options=options)
    speaker = pf._device(hass, "speaker")
    update = {"labels": {label}} if label else {}
    pf.zombie(hass, CROSSFADE, device_id=speaker.id, entity_category=CONFIG, **update)
    pf.zombie(hass, "switch.plug", **update)
    for entity_id in (CROSSFADE, "switch.plug"):
        since = hass.states.get(entity_id).last_changed
        hass.states.async_set(entity_id, STATE_UNKNOWN)
        hass.states.get(entity_id).last_changed = since
    er.async_get(hass).async_get_or_create(
        "media_player",
        "test_platform",
        f"uid_{PLAYER}",
        suggested_object_id="speaker",
        device_id=speaker.id,
        config_entry=hass.config_entries.async_get_entry(pf.SOURCE_ENTRY),
    )
    hass.states.async_set(PLAYER, "playing")
    return coord


async def test_the_zombie_page_and_the_action_targets_follow_the_sensor(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await _panel_instance(hass)
    data = await pf.cycle(coord)
    page = snapshot.zombies(hass, coord)
    assert data["zombie_entities"] == ["switch.plug"]
    assert {item["entity_id"] for item in page["items"]} == {"switch.plug"}
    assert page["denominator"] == 23
    # Ignore and Disable only target zombies of the cycle: the configuration switch is none.
    with pytest.raises(ActionError) as refused:
        actions_api._current_zombie(hass, coord, CROSSFADE)
    assert refused.value.code == "not_a_zombie"
    assert actions_api._current_zombie(hass, coord, "switch.plug") == er.async_get(hass).async_get(
        "switch.plug"
    )


async def test_excluded_rows_and_the_preview_say_would_not_count(
    hass: HomeAssistant, freezer
) -> None:
    """An ignored `unknown` configuration switch of the playing speaker would not count if included (Excluded chip
    and Unignore preview agree); the ignored switch without a category would. Once the player stops reporting
    (unavailable for 10 minutes), both say it would count."""
    freezer.move_to(pf.FROZEN)
    label = lr.async_get(hass).async_create("Ignore").label_id
    coord = await _panel_instance(hass, label)
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)

    def rows() -> dict[str, bool]:
        return {
            row["entity_id"]: row["would_count"]
            for row in snapshot.exclusions(hass, entry, coord, None)["items"]
            if row["kind"] == "label"
        }

    assert rows() == {CROSSFADE: False, "switch.plug": True}
    assert actions_api._would_count(hass, coord, CROSSFADE) is False
    assert actions_api._would_count(hass, coord, "switch.plug") is True

    hass.states.async_set(PLAYER, STATE_UNAVAILABLE)
    hass.states.get(PLAYER).last_changed = dt_util.utcnow() - timedelta(minutes=10)
    assert rows() == {CROSSFADE: True, "switch.plug": True}
    assert actions_api._would_count(hass, coord, CROSSFADE) is True


async def test_a_bulk_preview_agrees_and_builds_the_device_set_once(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """Unignore of two ignored `unknown` configuration switches of the playing speaker and an ignored `unknown`
    switch without a category in one bulk preview: one device pass for all rows; the configuration switches would
    not count, the plain switch would."""
    from tests.test_panel import _patches
    from tests.test_panel_actions_api import _setup
    from tests.test_panel_api import _client
    from tests.test_panel_q8_support import preview

    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        client = await _client(hass, hass_ws_client)
        entry = await _setup(hass, zombies=())
        speaker = pf._device(hass, "speaker")
        switches = ["switch.speaker_crossfade", "switch.speaker_loudness"]
        for switch in switches:
            pf.zombie(
                hass, switch, device_id=speaker.id, entity_category=CONFIG, labels={"haghs_ignore"}
            )
        pf.zombie(hass, "switch.plug", labels={"haghs_ignore"})
        for entity_id in [*switches, "switch.plug"]:
            since = hass.states.get(entity_id).last_changed
            hass.states.async_set(entity_id, STATE_UNKNOWN)
            hass.states.get(entity_id).last_changed = since
        er.async_get(hass).async_get_or_create(
            "media_player",
            "test_platform",
            f"uid_{PLAYER}",
            suggested_object_id="speaker",
            device_id=speaker.id,
            config_entry=hass.config_entries.async_get_entry(pf.SOURCE_ENTRY),
        )
        hass.states.async_set(PLAYER, "playing")
        devices = Mock(wraps=coordinator_module.devices_with_available_entity)
        with patch.object(coordinator_module, "devices_with_available_entity", devices):
            found = await preview(client, entry, "undo", [*switches, "switch.plug"])
    assert sorted(
        (row["entity_id"], row["action"], row["would_count"]) for row in found["eligible"]
    ) == [
        ("switch.plug", "unignore", True),
        ("switch.speaker_crossfade", "unignore", False),
        ("switch.speaker_loudness", "unignore", False),
    ]
    assert found["would_count"] == 1
    assert devices.call_count == 1
