"""The dashboard card's subscription (`haghs/card/subscribe`): open to every reader of the score sensor, read only, and
no more than the card draws."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from homeassistant.auth.const import GROUP_ID_READ_ONLY
from homeassistant.auth.permissions import PolicyPermissions
from homeassistant.auth.permissions.models import PermissionLookup
from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir

from custom_components.haghs.const import DOMAIN
from custom_components.haghs.panel import api, card_api
from tests import panel_fixtures as pf
from tests.test_panel_actions_api import (
    ZOMBIE,
    _score,
    _setup,
    _setup_second,
    _snapshot,
    client,  # noqa: F401
    measured,  # noqa: F401
)
from tests.test_translations import LANGUAGES

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "custom_components/haghs/panel/frontend"


async def _open(client: Any, **params: Any) -> dict[str, Any]:  # noqa: F811
    """Subscribes and returns the first event."""
    await client.send_json_auto_id({"type": "haghs/card/subscribe", **params})
    answer = await client.receive_json()
    assert answer["success"] is True, answer
    return (await client.receive_json())["event"]


async def _user_client(
    hass_ws_client: Any, hass_read_only_access_token: str, hass: HomeAssistant
) -> Any:
    return await hass_ws_client(hass, hass_read_only_access_token)


async def test_an_administrator_gets_the_two_biggest_causes_with_their_links(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    pf.restart_repair(hass, "restart_required_1", "Browser Mod")
    pf.restart_repair(hass, "removed_4", "Dropped")
    await entry.runtime_data.async_refresh()
    panel = (await _snapshot(client, entry))["causes"]
    card = await _open(client)
    assert (card["format"], card["state"], card["score"]) == ("haghs-card/1", "ok", _score(entry))
    assert (card["admin"], card["entry_id"]) == (True, entry.entry_id)
    assert [(c["kind"], c["cost"]) for c in card["causes"]] == [
        (c["kind"], c["cost"]) for c in panel["items"]
    ]
    assert len(card["causes"]) > card_api.CARD_ROWS
    for shown, cause in zip(card["causes"], panel["items"][: card_api.CARD_ROWS], strict=False):
        assert (shown["id"], shown["name"], shown["since"], shown["count"]) == (
            cause["id"],
            cause["name"],
            cause["since"],
            cause["count"],
        )
        assert (shown["entities"], shown["devices"]) == (
            len(cause["entity_ids"]),
            len(cause["device_ids"]),
        )
    for other in card["causes"][card_api.CARD_ROWS :]:
        assert set(other) == {"kind", "cost"}, "the card needs no more of these"


async def test_everybody_else_reads_the_same_without_any_id(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    hass_ws_client: Any,
    hass_read_only_access_token: str,
) -> None:
    entry = await _setup(hass)
    hass.states.async_set(ZOMBIE, "unavailable", {"friendly_name": "Garage door"})
    await entry.runtime_data.async_refresh()
    admin = await _open(client)
    user = await _open(await _user_client(hass_ws_client, hass_read_only_access_token, hass))
    assert (user["admin"], user["entry_id"]) == (False, None)
    assert user["score"] == admin["score"]
    ids = {"id": None}
    assert user["causes"] == [c | ids if "id" in c else c for c in admin["causes"]]
    text = json.dumps(user)
    assert ZOMBIE not in text
    assert entry.entry_id not in text


async def test_only_the_subscription_is_open(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    hass_ws_client: Any,
    hass_read_only_access_token: str,
) -> None:
    """Every other command of HAGHS stays with administrators, so the card's own command is the only door."""
    entry = await _setup(hass)
    user = await _user_client(hass_ws_client, hass_read_only_access_token, hass)
    commands = [
        command._ws_command
        for command in (*api._COMMANDS, *api._SHELL_COMMANDS, *api.package_commands())
    ]
    assert len(commands) > 10
    opened = []
    for command in commands:
        await user.send_json_auto_id({"type": command, "entry_id": entry.entry_id})
        answer = await user.receive_json()
        if answer["success"]:
            opened.append(command)
            await user.receive_json()  # its first event
        else:
            # A command that checks its fields first says so; none of them runs.
            assert answer["error"]["code"] in ("unauthorized", "invalid_format"), (command, answer)
    assert opened == ["haghs/card/subscribe"]


async def test_a_user_without_the_score_sensor_gets_nothing(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    hass_ws_client: Any,
    hass_read_only_access_token: str,
    hass_read_only_user: Any,
) -> None:
    await _setup(hass)
    hass_read_only_user.groups = [
        group for group in hass_read_only_user.groups if group.id != GROUP_ID_READ_ONLY
    ]
    hass_read_only_user.invalidate_cache()
    user = await _open(await _user_client(hass_ws_client, hass_read_only_access_token, hass))
    assert (user["state"], user["score"], user["causes"]) == ("no_value", None, [])


async def test_the_right_to_read_holds_for_the_entry_the_card_moves_to(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    hass_ws_client: Any,
    hass_read_only_access_token: str,
    hass_read_only_user: Any,
) -> None:
    """Somebody who may read one score only gets nothing of the other one when the first entry goes."""
    first = await _setup(hass)
    second = await _setup_second(hass)
    registry = er.async_get(hass)
    own = registry.async_get_entity_id("sensor", DOMAIN, f"{first.entry_id}_score")
    hass_read_only_user.groups = []
    hass_read_only_user.permissions = PolicyPermissions(
        {"entities": {"entity_ids": {own: {"read": True}}}}, PermissionLookup(registry, None)
    )
    user = await _user_client(hass_ws_client, hass_read_only_access_token, hass)
    assert (await _open(user))["score"] == _score(first)
    assert await hass.config_entries.async_remove(first.entry_id)
    await hass.async_block_till_done()
    assert _score(second) is not None
    await user.send_json_auto_id({"type": "ping"})
    events = []
    while (message := await user.receive_json())["type"] != "pong":
        events.append(message["event"])
    assert events
    assert all(event["score"] is None and event["causes"] == [] for event in events)


async def test_a_new_result_a_reload_and_a_removal_reach_the_open_card(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass)
    before = (await _open(client))["score"]
    hass.states.async_set(ZOMBIE, "1")
    await entry.runtime_data.async_refresh()
    better = (await client.receive_json())["event"]
    assert better["score"] > before

    assert await hass.config_entries.async_unload(entry.entry_id)
    gone = (await client.receive_json())["event"]
    assert (gone["state"], gone["score"], gone["causes"]) == ("no_value", None, [])
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    back = (await client.receive_json())["event"]
    while back["state"] == "no_value":
        back = (await client.receive_json())["event"]
    assert back["score"] == better["score"]

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    states = [(await client.receive_json())["event"]["state"] for _ in range(2)]
    assert states == ["no_value", "none"], "removed while the card is open: no promise of a value"


async def test_the_card_finds_its_entry(hass: HomeAssistant, client: Any) -> None:  # noqa: F811
    """The first entry by itself, the chosen one by its ID, and the new one after HAGHS was added again."""
    first = await _setup(hass)
    second = await _setup_second(hass)
    # The sensor's own ID plays no part: a renamed one changes nothing.
    registry = er.async_get(hass)
    sensor = registry.async_get_entity_id("sensor", DOMAIN, f"{first.entry_id}_score")
    registry.async_update_entity(sensor, new_entity_id="sensor.my_house")
    await hass.async_block_till_done()
    assert (await _open(client))["entry_id"] == first.entry_id
    assert (await _open(client, entry_id=second.entry_id))["entry_id"] == second.entry_id
    assert (await _open(client, entry_id=None))["entry_id"] == first.entry_id
    assert (await _open(client, entry_id="deleted"))["entry_id"] == first.entry_id


async def test_a_disabled_entry_never_shows_another_house(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    await _setup(hass)
    second = await _setup_second(hass)
    await hass.config_entries.async_set_disabled_by(second.entry_id, ConfigEntryDisabler.USER)
    await hass.async_block_till_done()
    card = await _open(client, entry_id=second.entry_id)
    assert (card["entry_id"], card["state"]) == (second.entry_id, "disabled")
    assert card_api.card_entry(hass, None).entry_id != second.entry_id


async def test_without_haghs_and_without_a_bill_it_says_so(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entry = await _setup(hass)
    coordinator = entry.runtime_data
    monkeypatch.setattr(coordinator, "score_inputs", type(coordinator.score_inputs)(complete=False))
    unfinished = card_api.card_payload(hass, entry, coordinator, admin=True)
    assert (unfinished["state"], unfinished["score"]) == ("incomplete", _score(entry))
    assert unfinished["causes"] == [], "no guessed bill"
    monkeypatch.setattr(coordinator, "data", None)
    assert card_api.card_payload(hass, entry, coordinator, admin=True)["state"] == "no_value"
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    empty = await _open(client)
    assert (empty["state"], empty["entry_id"]) == ("none", None)


async def test_a_repair_and_a_single_missing_value_bring_what_their_title_needs(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
) -> None:
    entry = await _setup(hass, zombies=())
    ir.async_create_issue(
        hass,
        "hue",
        "bridge_1",
        is_fixable=False,
        severity=ir.IssueSeverity.ERROR,
        translation_key="bridge",
        translation_placeholders={"name": "Hall"},
    )
    await entry.runtime_data.async_refresh()
    (row,) = [c for c in (await _open(client))["causes"] if c["kind"] == "repair"]
    assert row["repair"] == {
        "domain": "hue",
        "translation_key": "bridge",
        "translation_placeholders": {"name": "Hall"},
    }
    ir.async_delete_issue(hass, "hue", "bridge_1")
    found = card_api.card_payload(hass, entry, entry.runtime_data, admin=False)
    (row,) = [c for c in found["causes"] if c["kind"] == "repair"]
    assert row["repair"] is None, "solved since the calculation: the title falls back to the name"


def test_the_loader_speaks_every_translated_language() -> None:
    """card.js has two texts inside: for the picker, and for when the module with the texts did not load."""
    source = (FRONTEND / "card.js").read_text(encoding="utf-8")
    for key in ("panel_card_reload", "panel_card_description"):
        english = None
        for name in ("en", *LANGUAGES):
            path = ROOT / f"custom_components/haghs/translations/{name}.json"
            text = json.loads(path.read_text(encoding="utf-8"))["common"][key]
            english = english or text
            if name == "en" or text != english:
                spelled = f'"{name}"' if "-" in name else name
                assert f'{spelled}: "{text}"' in source, (name, key)


def test_the_card_never_loads_what_acts() -> None:
    """A dashboard loads the card's own modules: no dialogs, no lists, no actions of the panel."""
    seen: set[str] = set()
    todo = ["card-view.js"]
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        path = FRONTEND / name
        for line in path.read_text(encoding="utf-8").splitlines():
            if ' from ".' in line:
                target = line.split('from "')[1].split('"')[0]
                todo.append(str((path.parent / target).resolve().relative_to(FRONTEND)))
    assert seen <= {
        "card-view.js",
        "cause-parts.js",
        "causes-model.js",
        "dom.js",
        "id-text.js",
        "integration-names.js",
        "issue-titles.js",
        "pages/export-model.js",
        "sources.js",
        "texts.js",
        "theme.js",
        "view-model.js",
        "ws.js",
    }
