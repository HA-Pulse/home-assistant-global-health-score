"""Pauses (v2.6): "off on purpose, until it is back", through the commands and over reloads."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import label_registry as lr
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.checks.backup import BackupCheck
from custom_components.haghs.checks.zombies import ZombiesCheck
from custom_components.haghs.panel.export import _exclusion
from custom_components.haghs.panel.export_names import Names
from custom_components.haghs.panel.snapshot import build_snapshot
from custom_components.haghs.pauses import Pause, Pauses, _read, pauses_store_key
from custom_components.haghs.scoring import term_points
from tests import panel_fixtures as pf
from tests.one_check import FirstSeen, changed
from tests.test_panel_actions_api import (
    ZOMBIE,
    _call,
    _log,
    _score,
    _setup,
    _snapshot,
    client,  # noqa: F401
    measured,  # noqa: F401
)

TABLET = [f"sensor.tablet_{index}" for index in range(4)]


async def _tablet(hass: HomeAssistant) -> tuple[MockConfigEntry, str]:
    """A loaded HAGHS and a tablet whose four values are gone."""
    entry = await _setup(hass)
    device = pf._device(hass, "tablet")
    for entity_id in TABLET:
        pf.zombie(hass, entity_id, device.id)
    await entry.runtime_data.async_refresh()
    return entry, device.id


async def _refresh(entry: MockConfigEntry) -> None:
    await entry.runtime_data.async_refresh()


def _cause(snapshot: dict[str, Any], kind: str) -> dict[str, Any]:
    return next(cause for cause in snapshot["causes"]["items"] if cause["kind"] == kind)


async def _pause(client: Any, entry: MockConfigEntry, cause: str) -> dict[str, Any]:  # noqa: F811
    preview = await _call(client, "pause", entry, cause=cause)
    assert preview["result"]["code"] == "confirm_required"
    done = await _call(client, "pause", entry, cause=cause, confirm=True)
    assert done["success"] is True, done
    return preview["result"]["preview"]


async def test_pause_and_resume_a_device(hass: HomeAssistant, client: Any) -> None:  # noqa: F811
    entry, device_id = await _tablet(hass)
    before = _score(entry)
    cause = _cause(await _snapshot(client, entry), "device")
    preview = await _pause(client, entry, cause["id"])
    assert preview["names"] == ["Tablet"]
    assert preview["score_before"] == before
    assert preview["score_after"] == before + cause["gain"] == _score(entry)
    assert not set(TABLET) & set(entry.runtime_data.cycle.zombies)
    assert ZOMBIE in entry.runtime_data.cycle.zombies

    snapshot = await _snapshot(client, entry)
    (row,) = [row for row in snapshot["exclusions"]["items"] if row["kind"] == "paused"]
    assert (row["name"], row["entity_ids"], row["would_count"]) == ("Tablet", sorted(TABLET), True)
    assert row["undo"] == {"kind": "resume", "pause": "device", "target": device_id}
    assert row["since"] is not None
    assert snapshot["exclusions"]["counts"]["paused"] == 1
    assert [record["action"] for record in _log(hass, entry)] == ["pause"]

    done = await _call(client, "resume", entry, pauses=[{"kind": "device", "target": device_id}])
    assert done["success"] is True, done
    assert _score(entry) == before
    assert set(TABLET) <= set(entry.runtime_data.cycle.zombies)
    again = await _call(client, "resume", entry, pauses=[{"kind": "device", "target": device_id}])
    assert again["error"]["code"] == "not_excluded"


async def test_the_sensor_says_how_much_is_paused(hass: HomeAssistant, client: Any) -> None:  # noqa: F811
    entry, _device_id = await _paused_tablet(hass, client)

    def paused() -> tuple[int, int]:
        data = entry.runtime_data.data
        return data["paused_count"], data["paused_entity_count"]

    assert paused() == (1, 4)
    update = er.async_get(hass).async_get_or_create(
        "update", "tablet", "firmware", device_id=_device_id
    )
    hass.states.async_set(update.entity_id, "on", {"latest_version": "2"})
    await _refresh(entry)
    assert paused() == (1, 5), "its pending update waits as well, as the panel lists it"
    hass.states.async_set(update.entity_id, "off")
    er.async_get(hass).async_update_entity(TABLET[0], labels={"haghs_ignore"})
    await _refresh(entry)
    assert paused() == (1, 3), "the label excludes it, with or without the pause"
    await entry.runtime_data.pauses.async_end([entry.runtime_data.pauses.all()[0].key])
    await _refresh(entry)
    assert paused() == (0, 0)


async def test_a_pause_ends_by_itself_once_the_device_answers_for_a_while(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
) -> None:
    entry, _device_id = await _tablet(hass)
    pauses = entry.runtime_data.pauses
    await _pause(client, entry, _cause(await _snapshot(client, entry), "device")["id"])

    hass.states.async_set(TABLET[0], "21.5")  # wakes up for a moment
    await _refresh(entry)
    freezer.tick(timedelta(minutes=2))
    hass.states.async_set(TABLET[0], "unavailable")
    await _refresh(entry)
    freezer.tick(timedelta(minutes=30))
    await _refresh(entry)
    assert len(pauses.all()) == 1, "a short sign of life does not end it"

    hass.states.async_set(TABLET[0], "21.5")
    await _refresh(entry)
    freezer.tick(timedelta(minutes=6))
    await _refresh(entry)
    await hass.async_block_till_done()
    assert pauses.all() == []
    # It counts like before: what is still missing on the device is found again.
    assert set(TABLET[1:]) <= set(entry.runtime_data.cycle.zombies)
    assert (await Store(hass, 1, pauses_store_key(entry.entry_id)).async_load()) == {"pauses": []}


async def test_a_pause_survives_a_reload_and_goes_with_its_entry(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    hass_storage: dict[str, Any],
) -> None:
    entry, _device_id = await _tablet(hass)
    await _pause(client, entry, _cause(await _snapshot(client, entry), "device")["id"])
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert [pause.name for pause in entry.runtime_data.pauses.all()] == ["Tablet"]
    assert not set(TABLET) & set(entry.runtime_data.cycle.zombies)
    key = pauses_store_key(entry.entry_id)
    assert key in hass_storage
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert key not in hass_storage
    assert not [name for name in hass_storage if name.endswith(entry.entry_id)]


async def test_a_deleted_device_takes_its_pause_with_it(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry, device_id = await _tablet(hass)
    await _pause(client, entry, _cause(await _snapshot(client, entry), "device")["id"])
    dr.async_get(hass).async_remove_device(device_id)
    await hass.async_block_till_done()
    await _refresh(entry)
    assert entry.runtime_data.pauses.all() == []


async def test_pause_a_failed_integration_entry(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
) -> None:
    entry = await _setup(hass)
    broken = MockConfigEntry(domain="fully", entry_id="tab", title="Kitchen tablet")
    broken.add_to_hass(hass)
    broken.mock_state(hass, ConfigEntryState.SETUP_RETRY, "timeout")
    await _refresh(entry)
    cause = _cause(await _snapshot(client, entry), "integration")
    assert (cause["name"], cause["entry_state"], cause["entry_reason"]) == (
        "Kitchen tablet",
        "setup_retry",
        "timeout",
    )
    preview = await _pause(client, entry, cause["id"])
    assert preview["names"] == ["Kitchen tablet"]
    assert "tab" not in entry.runtime_data.cycle.counted["integrations"]

    broken.mock_state(hass, ConfigEntryState.LOADED)
    await _refresh(entry)
    freezer.tick(timedelta(minutes=6))
    await _refresh(entry)
    assert entry.runtime_data.pauses.all() == []


async def test_pause_single_entities_survives_a_rename(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    await _pause(client, entry, f"entity:{ZOMBIE}")
    assert ZOMBIE not in entry.runtime_data.cycle.zombies
    er.async_get(hass).async_update_entity(ZOMBIE, new_entity_id="sensor.renamed")
    hass.states.async_set("sensor.renamed", "unavailable")
    state = hass.states.get("sensor.renamed")
    state.last_changed = dt_util.utcnow() - timedelta(hours=2)
    await _refresh(entry)
    assert "sensor.renamed" not in entry.runtime_data.cycle.zombies
    (row,) = [
        row
        for row in (await _snapshot(client, entry))["exclusions"]["items"]
        if row["kind"] == "paused"
    ]
    assert row["entity_id"] == "sensor.renamed"


async def test_only_what_can_come_back_is_paused(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    gone = await _call(client, "pause", entry, cause="device:nope", confirm=True)
    assert gone["error"]["code"] == "changed"
    coord = entry.runtime_data
    coord.cycle = changed(
        coord,
        ZombiesCheck,
        found=tuple(
            replace(zombie, reason="not_provided") if zombie.entity_id == ZOMBIE else zombie
            for zombie in coord.cycle.zombies.values()
        ),
    )
    leftover = _cause(await _snapshot(client, entry), "leftover")
    refused = await _call(client, "pause", entry, cause=leftover["id"], confirm=True)
    assert refused["error"]["code"] == "ha_refused"
    assert entry.runtime_data.pauses.all() == []


async def test_an_unreadable_store_counts_everything_and_is_never_written_over(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    caplog: pytest.LogCaptureFixture,
) -> None:
    original = Store.async_load

    async def load(self: Store[Any]) -> Any:
        if ".pauses." in self.key:
            raise OSError("disk")
        return await original(self)

    with patch.object(Store, "async_load", load):
        entry = await _setup(hass)
    assert "Could not read the pauses" in caplog.text
    assert ZOMBIE in entry.runtime_data.cycle.zombies
    refused = await _call(client, "pause", entry, cause=f"entity:{ZOMBIE}", confirm=True)
    assert refused["error"]["code"] == "ha_refused"
    assert refused["error"]["message"] == pauses_store_key(entry.entry_id), "no path of the server"


@pytest.mark.parametrize(
    "value",
    [
        None,
        {},
        {"kind": "area", "target": "x", "name": "n", "since": "2026-12-22T10:00:00+00:00"},
        {"kind": "device", "target": "", "name": "n", "since": "2026-12-22T10:00:00+00:00"},
        {"kind": "device", "target": "x", "name": "n", "since": "2026-12-22T10:00:00"},
        {"kind": "device", "target": "x", "name": "n", "since": "2026-99-22T10:00:00"},
        {"kind": "device", "target": "x", "name": "n"},
    ],
)
def test_a_stored_value_of_another_shape_is_skipped(value: Any) -> None:
    assert _read(value) is None


async def test_the_anonymized_report_hides_the_names_of_pauses(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry, device_id = await _tablet(hass)
    pauses = entry.runtime_data.pauses
    now = dt_util.utcnow()
    entity = er.async_get(hass).async_get(ZOMBIE)
    broken = MockConfigEntry(domain="fully", entry_id="tab", title="Secret hub")
    broken.add_to_hass(hass)
    broken.mock_state(hass, ConfigEntryState.SETUP_ERROR)
    await pauses.async_add(
        [
            Pause("device", device_id, "Secret tablet", now),
            Pause("entity", entity.id, "Secret garage", now),
            Pause("entry", "tab", "Secret hub", now),
        ]
    )
    await _refresh(entry)
    response = await _call(client, "haghs/export/report", entry, anonymize=True)
    assert response["success"] is True, response
    assert "paused" in str(response["result"])
    assert "Secret" not in str(response["result"])
    assert "garage" not in str(response["result"])


async def _paused_tablet(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> tuple[MockConfigEntry, str]:
    entry, device_id = await _tablet(hass)
    await _pause(client, entry, _cause(await _snapshot(client, entry), "device")["id"])
    return entry, device_id


async def _later(entry: MockConfigEntry, freezer: Any) -> None:
    """Longer than the grace period, with a cycle before and after it."""
    await _refresh(entry)
    freezer.tick(timedelta(minutes=6))
    await _refresh(entry)


async def test_only_the_device_itself_ends_its_pause(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
) -> None:
    """An update entity, a button, another integration's entity and an ignored one have a value while it is off."""
    entry, device_id = await _paused_tablet(hass, client)
    MockConfigEntry(domain="battery_notes", entry_id="notes").add_to_hass(hass)
    ent_reg = er.async_get(hass)
    for entity_id, options, state in (
        ("update.tablet_firmware", {}, "off"),
        ("button.tablet_restart", {}, "2026-12-22T10:00:00+00:00"),
        ("sensor.tablet_battery_type", {"config_entry_id": "notes"}, "2x AA"),
        ("sensor.tablet_last_seen", {"labels": {"haghs_ignore"}}, "2026-12-22T10:00:00+00:00"),
    ):
        pf.zombie(hass, entity_id, device_id, **options)
        hass.states.async_set(entity_id, state)
    assert ent_reg.async_get("sensor.tablet_battery_type").config_entry_id == "notes"
    await _later(entry, freezer)
    assert [pause.name for pause in entry.runtime_data.pauses.all()] == ["Tablet"]
    hass.states.async_set(TABLET[0], "21.5")
    await _later(entry, freezer)
    assert entry.runtime_data.pauses.all() == []


@pytest.mark.parametrize("change", ["disabled", "ignored"])
async def test_a_device_with_nothing_left_that_counts_has_nothing_to_wait_for(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    change: str,
) -> None:
    entry, device_id = await _paused_tablet(hass, client)
    pf.zombie(hass, "update.tablet_firmware", device_id)
    for entity_id in TABLET:
        er.async_get(hass).async_update_entity(
            entity_id,
            **(
                {"disabled_by": er.RegistryEntryDisabler.USER}
                if change == "disabled"
                else {"labels": {"haghs_ignore"}}
            ),
        )
    await _refresh(entry)
    assert entry.runtime_data.pauses.all() == []


async def test_a_conditional_label_hides_the_device_and_leaves_its_pause(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
) -> None:
    """Paused, then holiday mode: when it is over, the tablet that is still off does not count all at once."""
    entry, _device_id = await _paused_tablet(hass, client)
    lr.async_get(hass).async_create("holiday")
    for entity_id in TABLET:
        er.async_get(hass).async_update_entity(entity_id, labels={"holiday"})
    with patch.object(entry.runtime_data.exclusions, "labels", ["haghs_ignore", "holiday"]):
        assert entry.runtime_data.exclusions.counts_without_pause(
            er.async_get(hass).async_get(TABLET[0])
        ) is (False)
        entry.runtime_data.pauses.end_returned(
            dt_util.utcnow(),
            0,
            lambda _state: False,
            lambda _state: True,
            entry.runtime_data.exclusions.counts_without_pause,
            lambda _device: set(),
        )
    assert [pause.name for pause in entry.runtime_data.pauses.all()] == ["Tablet"]


@pytest.mark.parametrize("domain", ["button", "event"])
async def test_a_device_with_only_buttons_is_back_once_they_are_available(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
    domain: str,
) -> None:
    entry = await _setup(hass)
    device = pf._device(hass, "gate")
    pf.zombie(hass, f"{domain}.gate_open", device.id)
    await _refresh(entry)
    await _pause(client, entry, f"device:{device.id}")
    await _later(entry, freezer)
    assert [pause.name for pause in entry.runtime_data.pauses.all()] == ["Gate"]
    hass.states.async_set(f"{domain}.gate_open", "unknown")
    await _later(entry, freezer)
    assert entry.runtime_data.pauses.all() == []


async def test_a_pause_that_cannot_be_saved_does_not_count(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry, device_id = await _tablet(hass)
    pauses = entry.runtime_data.pauses
    cause = _cause(await _snapshot(client, entry), "device")["id"]

    async def fail(_self: Store[Any], _data: Any) -> None:
        raise OSError("disk full")

    with patch.object(Store, "async_save", fail):
        refused = await _call(client, "pause", entry, cause=cause, confirm=True)
    assert refused["success"] is False
    assert pauses.all() == []
    await _pause(client, entry, cause)
    with patch.object(Store, "async_save", fail):
        refused = await _call(
            client, "resume", entry, pauses=[{"kind": "device", "target": device_id}]
        )
    assert refused["success"] is False
    assert [pause.name for pause in pauses.all()] == ["Tablet"], "it stays, as in the file"


async def test_an_entity_deleted_since_the_calculation_cannot_be_paused(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    er.async_get(hass).async_remove(ZOMBIE)
    refused = await _call(client, "pause", entry, cause=f"entity:{ZOMBIE}", confirm=True)
    assert refused["error"]["code"] == "changed"


@pytest.mark.parametrize(
    ("entity_id", "attributes", "state", "back"),
    [
        ("button.gate", {}, "unknown", True),
        ("sensor.gate", {}, "unknown", True),
        ("light.gate", {}, "unknown", False),
        ("light.gate", {}, "off", True),
        ("binary_sensor.gate", {"device_class": "connectivity"}, "off", False),
        ("binary_sensor.gate", {"device_class": "connectivity"}, "on", True),
    ],
)
@pytest.mark.parametrize("with_device", [False, True])
async def test_a_paused_entry_is_back_once_the_zombie_check_misses_nothing(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
    entity_id: str,
    attributes: dict[str, str],
    state: str,
    back: bool,
    with_device: bool,
) -> None:
    """`unknown` is a value of a sensor or a button, not of a light; `off` of a connectivity sensor means away."""
    entry = await _setup(hass)
    device = pf._device(hass, "gate") if with_device else None
    pf.zombie(hass, entity_id, device.id if device else None)
    await _refresh(entry)
    await _pause(client, entry, f"device:{device.id}" if device else f"entity:{entity_id}")
    hass.states.async_set(entity_id, state, attributes)
    await _later(entry, freezer)
    assert (entry.runtime_data.pauses.all() == []) is back


async def test_an_idle_sensor_does_not_bring_a_lamp_back(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
) -> None:
    entry = await _setup(hass)
    device = pf._device(hass, "lamp")
    for entity_id in ("light.lamp", "sensor.lamp_power"):
        pf.zombie(hass, entity_id, device.id)
    await _refresh(entry)
    await _pause(client, entry, f"device:{device.id}")
    hass.states.async_set("sensor.lamp_power", "unknown")
    await _later(entry, freezer)
    assert len(entry.runtime_data.pauses.all()) == 1
    hass.states.async_set("light.lamp", "off")
    await _later(entry, freezer)
    assert entry.runtime_data.pauses.all() == []


def _backup(coord: Any) -> Any:
    return BackupCheck().look(coord._context(), None)


async def test_a_pause_leaves_backup_health_alone(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    """A paused NAS with the external backup sensor: its last backup is still read, and its silence still shows."""
    entry = await _setup(hass, options={"backup_external_sensor": "sensor.nas_backup"})
    coord = entry.runtime_data
    device = pf._device(hass, "nas")
    pf.zombie(hass, "sensor.nas_backup", device.id)
    await _refresh(entry)
    silent = _backup(coord)
    await coord.pauses.async_add([Pause("device", device.id, "NAS", dt_util.utcnow())])
    await _refresh(entry)
    assert "sensor.nas_backup" not in coord.cycle.zombies
    assert _backup(coord) == silent
    hass.states.async_set("sensor.nas_backup", dt_util.utcnow().isoformat())
    assert _backup(coord).status == "ok"


async def test_the_preview_says_the_score_the_pause_brings(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    """A repair of the same integration keeps counting while its entry is paused."""
    entry = await _setup(hass)
    broken = MockConfigEntry(domain="fully", entry_id="tab", title="Kitchen tablet")
    broken.add_to_hass(hass)
    broken.mock_state(hass, ConfigEntryState.SETUP_RETRY, "timeout")
    ir.async_create_issue(
        hass,
        "fully",
        "old",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="old",
    )
    await _refresh(entry)
    cause = _cause(await _snapshot(client, entry), "integration")
    assert cause["repairs"]
    preview = await _pause(client, entry, cause["id"])
    assert preview["score_after"] == _score(entry) < preview["score_before"] + cause["gain"]


async def test_the_preview_counts_what_other_causes_lose_with_the_pause(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    """A battery note on the tablet belongs to another integration, which failed: a cause of its own, but it stops
    counting with the tablet's pause."""
    entry, device_id = await _tablet(hass)
    notes = MockConfigEntry(domain="battery_notes", entry_id="notes", title="Battery notes")
    notes.add_to_hass(hass)
    notes.mock_state(hass, ConfigEntryState.SETUP_RETRY, "timeout")
    ent_reg = er.async_get(hass)
    for index in range(3):
        note = ent_reg.async_get_or_create(
            "sensor", "battery_notes", f"note{index}", config_entry=notes, device_id=device_id
        )
        pf.zombie(hass, note.entity_id, device_id)
    await _refresh(entry)
    snapshot = await _snapshot(client, entry)
    assert _cause(snapshot, "integration")["entity_ids"]
    preview = await _pause(client, entry, _cause(snapshot, "device")["id"])
    assert preview["score_after"] == _score(entry) > preview["score_before"]


async def test_a_paused_entity_that_is_also_ignored_keeps_its_name_in_the_report(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    entity = er.async_get(hass).async_get(ZOMBIE)
    await entry.runtime_data.pauses.async_add(
        [Pause("entity", entity.id, "Secret garage", dt_util.utcnow())]
    )
    # Until the next calculation ends it.
    er.async_get(hass).async_update_entity(ZOMBIE, labels={"haghs_ignore"})
    snapshot = build_snapshot(hass, entry, entry.runtime_data)
    (row,) = [row for row in snapshot["exclusions"]["items"] if row["kind"] == "paused"]
    assert row["entity_ids"] == []
    for anonymize, name in ((True, "Entity 001"), (False, "Secret garage")):
        assert _exclusion(hass, row, Names(anonymize))["name"] == name


async def test_a_stored_pause_that_cannot_be_read_is_logged(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    hass_storage[pauses_store_key("one")] = {"version": 1, "data": {"pauses": [{"kind": "area"}]}}
    pauses = Pauses(hass, "one")
    await pauses.async_load()
    assert pauses.all() == []
    assert "1 of 1 stored pauses could not be read" in caplog.text


async def test_a_file_that_cannot_be_removed_does_not_stop_the_removal(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    entry = await _setup(hass)
    original = Store.async_remove

    async def remove(self: Store[Any]) -> None:
        if ".pauses." in self.key:
            raise OSError("disk")
        await original(self)

    with patch.object(Store, "async_remove", remove):
        await hass.config_entries.async_remove(entry.entry_id)
    assert "Could not remove" in caplog.text
    assert not hass.config_entries.async_entries("haghs")


@pytest.mark.parametrize("change", ["disabled", "ignored", "deleted"])
async def test_an_entity_that_never_counts_again_has_nothing_to_wait_for(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    change: str,
) -> None:
    entry = await _setup(hass)
    await _pause(client, entry, f"entity:{ZOMBIE}")
    ent_reg = er.async_get(hass)
    if change == "disabled":
        ent_reg.async_update_entity(ZOMBIE, disabled_by=er.RegistryEntryDisabler.USER)
    elif change == "ignored":
        ent_reg.async_update_entity(ZOMBIE, labels={"haghs_ignore"})
    else:
        ent_reg.async_remove(ZOMBIE)
    await _refresh(entry)
    assert entry.runtime_data.pauses.all() == []


@pytest.mark.parametrize("change", ["disabled", "ignored", "deleted"])
async def test_an_integration_entry_that_never_counts_again_has_nothing_to_wait_for(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    change: str,
) -> None:
    entry = await _setup(hass)
    broken = MockConfigEntry(domain="fully", entry_id="tab", title="Kitchen tablet")
    broken.add_to_hass(hass)
    broken.mock_state(hass, ConfigEntryState.SETUP_RETRY, "timeout")
    pf.zombie(hass, "sensor.fully_battery", config_entry_id="tab")
    await _refresh(entry)
    await _pause(client, entry, _cause(await _snapshot(client, entry), "integration")["id"])
    if change == "disabled":
        broken.mock_state(hass, ConfigEntryState.NOT_LOADED)
        object.__setattr__(broken, "disabled_by", ConfigEntryDisabler.USER)
    elif change == "ignored":
        entry.runtime_data.exclusions.ignored_entries.add("tab")
        await _refresh(entry)
        assert len(entry.runtime_data.pauses.all()) == 1, "its entities would count"
        er.async_get(hass).async_update_entity("sensor.fully_battery", labels={"haghs_ignore"})
    else:
        broken.mock_state(hass, ConfigEntryState.NOT_LOADED)
        await hass.config_entries.async_remove("tab")
    await _refresh(entry)
    assert entry.runtime_data.pauses.all() == []


async def test_a_conditional_label_leaves_the_pause_of_an_integration_entry(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    """The integration loads again without its device while holiday mode hides everything it has: nobody knows yet
    whether it is back. When the holiday is over, the entities decide."""
    entry = await _setup(hass)
    broken = MockConfigEntry(domain="fully", entry_id="tab", title="Kitchen tablet")
    broken.add_to_hass(hass)
    broken.mock_state(hass, ConfigEntryState.SETUP_RETRY, "timeout")
    pf.zombie(hass, "sensor.fully_battery", config_entry_id="tab")
    await _refresh(entry)
    await _pause(client, entry, _cause(await _snapshot(client, entry), "integration")["id"])
    broken.mock_state(hass, ConfigEntryState.LOADED)
    coord = entry.runtime_data

    def end(counts: Any) -> list[str]:
        ended = coord.pauses.end_returned(
            dt_util.utcnow(), 0, lambda _state: False, lambda _state: True, counts, lambda _: set()
        )
        return [pause.name for pause in ended]

    lr.async_get(hass).async_create("holiday")
    er.async_get(hass).async_update_entity("sensor.fully_battery", labels={"holiday"})
    with patch.object(coord.exclusions, "labels", ["haghs_ignore", "holiday"]):
        assert end(coord.exclusions.counts_without_pause) == []
    assert end(coord.exclusions.counts_without_pause) == [], "it counts again and is still away"
    assert end(lambda _entity: None) == ["Kitchen tablet"], (
        "nothing to read: a loaded entry is all there is"
    )


async def test_a_device_without_a_state_yet_is_not_back(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    freezer: Any,
) -> None:
    entry, _device_id = await _paused_tablet(hass, client)
    for entity_id in TABLET:
        hass.states.async_remove(entity_id)
    await _later(entry, freezer)
    assert [pause.name for pause in entry.runtime_data.pauses.all()] == ["Tablet"]


async def test_a_pause_never_hides_an_outdated_core(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    coord = entry.runtime_data
    device = pf._device(hass, "core")
    core = "update.home_assistant_core_update"
    pf.zombie(hass, core, device.id)
    pf.zombie(hass, "sensor.core_cpu", device.id)
    versions = {"installed_version": "2026.8.1", "latest_version": "2026.12.3"}
    hass.states.async_set(core, "on", versions)
    await _refresh(entry)
    assert term_points(coord.score_inputs.app.terms)["core_lag"] == 20
    await coord.pauses.async_add([Pause("device", device.id, "Core", dt_util.utcnow())])
    await _refresh(entry)
    assert "sensor.core_cpu" not in coord.cycle.zombies
    assert term_points(coord.score_inputs.app.terms)["core_lag"] == 20
    assert coord.data["rec_core_lag_ignored"] is False
    assert core not in coord.cycle.counted["updates"]
    er.async_get(hass).async_update_entity(core, labels={"haghs_ignore"})
    await _refresh(entry)
    # An ignore label still does.
    assert "core_lag" not in term_points(coord.score_inputs.app.terms)


async def test_ended_pauses_that_cannot_be_saved_are_logged(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    caplog: pytest.LogCaptureFixture,
) -> None:
    entry, device_id = await _paused_tablet(hass, client)
    original = Store.async_save

    async def save(self: Store[Any], data: Any) -> None:
        if ".pauses." in self.key:
            raise OSError("disk full")
        await original(self, data)

    dr.async_get(hass).async_remove_device(device_id)
    with patch.object(Store, "async_save", save):
        await _refresh(entry)
        await hass.async_block_till_done()
    assert "Could not save the ended pauses" in caplog.text
    assert entry.runtime_data.pauses.all() == []


async def test_an_update_counts_after_the_pause_as_before_it(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    """Pausing and Undo do not start its 7 days anew."""
    entry, device_id = await _tablet(hass)
    coord = entry.runtime_data
    firmware = "update.tablet_firmware"
    pf.zombie(hass, firmware, device_id)
    hass.states.async_set(firmware, "on", {"installed_version": "1", "latest_version": "2"})
    await _refresh(entry)
    FirstSeen(hass, entry.entry_id)[firmware] -= timedelta(days=8)
    await _refresh(entry)
    before = _score(entry)
    assert coord.cycle.updates[firmware].counted is True
    await _pause(client, entry, _cause(await _snapshot(client, entry), "device")["id"])
    assert firmware not in coord.cycle.updates
    target = {"kind": "device", "target": device_id}
    assert (await _call(client, "resume", entry, pauses=[target]))["success"] is True
    assert coord.cycle.updates[firmware].counted is True
    assert _score(entry) == before
