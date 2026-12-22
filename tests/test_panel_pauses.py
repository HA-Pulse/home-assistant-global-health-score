"""Pauses (v2.6): "off on purpose, until it is back", through the commands and over reloads."""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.pauses import Pause, _read, pauses_store_key
from tests import panel_fixtures as pf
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
    assert not set(TABLET) & set(entry.runtime_data.cycle_zombies)
    assert ZOMBIE in entry.runtime_data.cycle_zombies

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
    assert set(TABLET) <= set(entry.runtime_data.cycle_zombies)
    again = await _call(client, "resume", entry, pauses=[{"kind": "device", "target": device_id}])
    assert again["error"]["code"] == "not_excluded"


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
    assert set(TABLET[1:]) <= set(entry.runtime_data.cycle_zombies)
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
    assert not set(TABLET) & set(entry.runtime_data.cycle_zombies)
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
    assert "tab" not in entry.runtime_data.cycle_failed_entries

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
    assert ZOMBIE not in entry.runtime_data.cycle_zombies
    er.async_get(hass).async_update_entity(ZOMBIE, new_entity_id="sensor.renamed")
    hass.states.async_set("sensor.renamed", "unavailable")
    state = hass.states.get("sensor.renamed")
    state.last_changed = dt_util.utcnow() - timedelta(hours=2)
    await _refresh(entry)
    assert "sensor.renamed" not in entry.runtime_data.cycle_zombies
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
    entry.runtime_data.cycle_zombies[ZOMBIE]["reason"] = "not_provided"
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
    assert ZOMBIE in entry.runtime_data.cycle_zombies
    refused = await _call(client, "pause", entry, cause=f"entity:{ZOMBIE}", confirm=True)
    assert refused["error"]["code"] == "ha_refused"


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
