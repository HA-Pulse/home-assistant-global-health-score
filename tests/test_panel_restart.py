"""Repairs that only ask for a restart are one cause, ignored and shown again the way Home Assistant does it."""

from __future__ import annotations

import dataclasses
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import REPAIR_LIST_CAP
from custom_components.haghs.panel.export import _exclusion
from custom_components.haghs.panel.export_names import Names
from tests import panel_fixtures as pf
from tests.test_panel_actions_api import (
    _call,
    _log,
    _score,
    _setup,
    _snapshot,
    client,  # noqa: F401
    measured,  # noqa: F401
)

ONE, TWO, GONE = "restart_required_1_v2", "restart_required_2_v1", "restart_required_3_uninstall"


async def _waiting(hass: HomeAssistant) -> MockConfigEntry:
    """A loaded HAGHS, three changes that wait for a restart and one repair about something else."""
    entry = await _setup(hass)
    pf.restart_repair(hass, ONE, "Browser Mod")
    pf.restart_repair(hass, TWO, "Mushroom")
    pf.restart_repair(hass, GONE, "Old Card", domain="marketplace")
    pf.restart_repair(hass, "removed_4", "Dropped")  # HACS: "repository removed", no restart helps
    await entry.runtime_data.async_refresh()
    return entry


def _causes(snapshot: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {cause["id"]: cause for cause in snapshot["causes"]["items"]}


def _dismissed(hass: HomeAssistant) -> set[str]:
    return {
        issue_id
        for (_domain, issue_id), issue in ir.async_get(hass).issues.items()
        if issue.dismissed_version is not None
    }


async def test_every_restart_repair_is_one_cause_and_the_bill_adds_up(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _waiting(hass)
    snapshot = await _snapshot(client, entry)
    causes = _causes(snapshot)
    restart = causes["restart"]
    assert (restart["kind"], restart["count"], restart["name"]) == ("restart", 3, None)
    assert {item["issue_id"] for item in restart["repairs"]} == {ONE, TWO, GONE}
    assert "repair:hacs/removed_4" in causes
    assert sum(cause["cost"] for cause in causes.values()) == 100 - _score(entry)


async def test_ignore_and_count_again(hass: HomeAssistant, client: Any) -> None:  # noqa: F811
    entry = await _waiting(hass)
    before = _score(entry)
    preview = await _call(client, "ignore_restart", entry)
    assert preview["result"]["code"] == "confirm_required"
    assert preview["result"]["preview"] == {"names": ["Browser Mod", "Mushroom", "Old Card"]}
    assert _dismissed(hass) == set(), "a preview changes nothing"

    done = await _call(client, "ignore_restart", entry, confirm=True)
    assert done["success"] is True, done
    assert _dismissed(hass) == {ONE, TWO, GONE}
    assert _score(entry) > before
    snapshot = await _snapshot(client, entry)
    assert "restart" not in _causes(snapshot)
    (row,) = [row for row in snapshot["exclusions"]["items"] if row["kind"] == "ignored_restart"]
    assert (row["name"], row["set_by"]) == ("Browser Mod, Mushroom, Old Card", "haghs")
    assert row["undo"]["kind"] == "count_restart"
    report = _exclusion(hass, row, Names(anonymize=False))
    assert report["name"] == row["name"]
    hidden = _exclusion(hass, row, Names(anonymize=True))
    assert "Mushroom" not in str(hidden)

    nothing = await _call(client, "ignore_restart", entry, confirm=True)
    assert nothing["error"]["code"] == "changed"

    # A later update raises a new repair: it counts, the ignored ones stay ignored.
    pf.restart_repair(hass, "restart_required_1_v3", "Browser Mod")
    await entry.runtime_data.async_refresh()
    assert _causes(await _snapshot(client, entry))["restart"]["count"] == 1
    ir.async_delete_issue(hass, "hacs", "restart_required_1_v3")

    done = await _call(client, "count_restart", entry, repairs=row["undo"]["repairs"])
    assert done["success"] is True, done
    assert _dismissed(hass) == set()
    assert _score(entry) == before
    assert [record["action"] for record in _log(hass, entry) if record["result"] == "ok"] == [
        "ignore_restart",
        "count_restart",
    ]
    again = await _call(client, "count_restart", entry, repairs=row["undo"]["repairs"])
    assert again["error"]["code"] == "not_excluded"


async def test_the_next_change_counts_again_after_the_restart(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    """HACS names the repair of a repository without versions after its branch: the same ID every time."""
    entry = await _setup(hass)
    here, elsewhere = "restart_required_1_main", "restart_required_2_main"
    pf.restart_repair(hass, here, "Browser Mod")
    await entry.runtime_data.async_refresh()
    await _call(client, "ignore_restart", entry, confirm=True)
    pf.restart_repair(hass, elsewhere, "Mushroom")
    ir.async_ignore_issue(hass, "hacs", elsewhere, True)  # in Home Assistant, not in the panel
    registry = ir.async_get(hass)

    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert _dismissed(hass) == {here, elsewhere}, "still waiting for the restart: the Ignore stays"

    for key, issue in list(registry.issues.items()):  # what a start of Home Assistant leaves
        registry.issues[key] = dataclasses.replace(issue, active=False)
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert _dismissed(hass) == {elsewhere}, "only what the panel ignored"

    pf.restart_repair(hass, here, "Browser Mod")
    pf.restart_repair(hass, elsewhere, "Mushroom")
    await entry.runtime_data.async_refresh()
    snapshot = await _snapshot(client, entry)
    assert _causes(snapshot)["restart"]["repairs"] == [{"domain": "hacs", "issue_id": here}]
    (row,) = [row for row in snapshot["exclusions"]["items"] if row["kind"] == "ignored_restart"]
    assert (row["name"], row["set_by"]) == ("Mushroom", "home_assistant")


async def test_ignore_leaves_other_repairs_and_count_again_refuses_them(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _waiting(hass)
    ir.async_ignore_issue(hass, "hacs", "removed_4", True)
    await _call(client, "ignore_restart", entry, confirm=True)
    other = [{"domain": "hacs", "issue_id": "removed_4"}]
    refused = await _call(client, "count_restart", entry, repairs=other)
    assert refused["error"]["code"] == "ha_refused"
    assert "removed_4" in _dismissed(hass)


async def test_ignore_also_takes_the_repairs_beyond_the_list(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    for number in range(REPAIR_LIST_CAP + 5):
        pf.restart_repair(hass, f"restart_required_{number:03d}_v1", f"Card {number}")
    await entry.runtime_data.async_refresh()
    causes = _causes(await _snapshot(client, entry))
    assert causes["restart"]["count"] == REPAIR_LIST_CAP
    assert causes["repairs_more"]["count"] == 5
    await _call(client, "ignore_restart", entry, confirm=True)
    causes = _causes(await _snapshot(client, entry))
    assert not {"restart", "repairs_more"} & set(causes)


async def test_only_an_administrator_may_ignore(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    hass_admin_user: Any,
) -> None:
    entry = await _waiting(hass)
    hass_admin_user.groups = []
    for command, params in (
        ("ignore_restart", {"confirm": True}),
        ("count_restart", {"repairs": [{"domain": "hacs", "issue_id": ONE}]}),
    ):
        answer = await _call(client, command, entry, **params)
        assert answer["error"]["code"] == "unauthorized"
    assert _dismissed(hass) == set()
