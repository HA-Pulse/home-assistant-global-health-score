"""What the HAGHS dashboard card reads: one subscription, `haghs/card/subscribe`.

Unlike the panel's commands it is open to every user who may read the score sensor, so it can do less: it changes
nothing, takes no action, and an event holds only what the card draws. For the two biggest causes that is what their
row says, for every other one its kind and its points (the card's sentence and its last line need no more). IDs come
only to administrators, whose card links into the panel.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback, split_entity_id
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir

from ..const import DOMAIN
from .api import RevWatch
from .cause_facts import current_causes

if TYPE_CHECKING:
    from homeassistant.auth.models import User

    from ..coordinator import HaghsDataUpdateCoordinator
    from .causes import Cause

CARD_FORMAT = "haghs-card/1"
# The causes the card shows as rows.
CARD_ROWS = 2


def card_entry(hass: HomeAssistant, wanted: str | None) -> ConfigEntry | None:
    """The entry the card names, else the first one that is not disabled, in the order of the integration page.

    A card outlives its entry: after HAGHS was removed and added again it shows the new entry by itself. An entry that
    is only disabled stays the card's own, so it never shows the score of another system under its place.
    """
    entries = hass.config_entries.async_entries(DOMAIN)
    named = next((entry for entry in entries if entry.entry_id == wanted), None)
    return named or next((entry for entry in entries if entry.disabled_by is None), None)


def _repair(hass: HomeAssistant, cause: Cause) -> dict[str, Any] | None:
    """What Home Assistant's own repairs list gives every user for the title of a repair."""
    if cause.kind != "repair":
        return None
    (repair,) = cause.repairs
    issue = ir.async_get(hass).async_get_issue(repair.domain, repair.issue_id)
    if issue is None:
        return None
    placeholders = issue.translation_placeholders or {}
    return {
        "domain": repair.domain,
        "translation_key": issue.translation_key or repair.issue_id,
        "translation_placeholders": {str(k): str(v) for k, v in placeholders.items()},
    }


def _row(hass: HomeAssistant, cause: Cause, *, admin: bool) -> dict[str, Any]:
    """One of the biggest causes with what its row says."""
    # A device that misses a single value: the row names the value.
    value = cause.lost[0] if cause.kind == "partial" and len(cause.lost) == 1 else None
    return {
        "kind": cause.kind,
        "cost": cause.cost,
        "name": cause.name,
        "integration": cause.integration,
        "since": cause.since,
        "count": cause.count or len(cause.lost),
        "entities": len(cause.lost),
        "devices": len(cause.device_ids),
        "value": value.name if value else None,
        "value_domain": split_entity_id(value.entity_id)[0] if value else None,
        "entry_state": cause.entry.state if cause.entry is not None else None,
        "repair": _repair(hass, cause),
        "id": cause.id if admin else None,
    }


def card_payload(
    hass: HomeAssistant,
    entry: ConfigEntry | None,
    coord: HaghsDataUpdateCoordinator | None,
    *,
    admin: bool,
) -> dict[str, Any]:
    """`state`: "none" (no HAGHS set up), "disabled", "no_value" (no result, e.g. right after a start), "incomplete" (a
    score without a bill: a check of the last calculation did not finish) or "ok"."""
    state = "no_value"
    if entry is None or entry.disabled_by is not None:
        state = "none" if entry is None else "disabled"
    payload: dict[str, Any] = {
        "format": CARD_FORMAT,
        "state": state,
        "admin": admin,
        "entry_id": entry.entry_id if admin and entry is not None else None,
        "score": None,
        "causes": [],
    }
    if coord is None or not coord.data:
        return payload
    payload["score"] = int(coord.data["global_score"])
    found = current_causes(hass, coord)
    if found is None:
        return payload | {"state": "incomplete"}
    rows = [_row(hass, cause, admin=admin) for cause in found[:CARD_ROWS]]
    rest = [{"kind": cause.kind, "cost": cause.cost} for cause in found[CARD_ROWS:]]
    return payload | {"state": "ok", "causes": rows + rest}


def _readable(hass: HomeAssistant, entry: ConfigEntry, user: User) -> bool:
    """Whether the user may read the score sensor of the entry."""
    sensor = er.async_get(hass).async_get_entity_id("sensor", DOMAIN, f"{entry.entry_id}_score")
    if sensor is None:
        return bool(user.permissions.access_all_entities(POLICY_READ))
    return bool(user.permissions.check_entity(sensor, POLICY_READ))


class CardWatch(RevWatch):
    """Sends the card what it draws, at once and whenever that changes; follows the entry `card_entry` picks.

    The right to read is checked for every event, because the watch can move to another entry. Without it the card gets
    no value.
    """

    def _followed_entry(self) -> ConfigEntry | None:
        return card_entry(self._hass, self._entry_id)

    def _event(self, rev: int | None) -> dict[str, Any]:
        user, entry = self._connection.user, self._followed_entry()
        coord = self._coordinator
        if entry is not None and not _readable(self._hass, entry, user):
            coord = None
        return card_payload(self._hass, entry, coord, admin=user.is_admin)


@websocket_api.websocket_command(
    {vol.Required("type"): "haghs/card/subscribe", vol.Optional("entry_id"): vol.Any(None, str)}
)
@callback
def ws_card_subscribe(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Events with what the card draws (`haghs-card/1`), the first one at once."""
    watch = CardWatch(hass, connection, msg["id"], msg.get("entry_id") or "")
    connection.subscriptions[msg["id"]] = watch.async_stop
    connection.send_result(msg["id"])
    watch.async_start()


COMMANDS = (ws_card_subscribe,)
