"""The score history of the panel (SPEC item 5, `haghs-history/1`): one point per move, with its reasons.

Recorded at the end of every complete cycle (no fallback, no failed cycle, registries ready) into the entry's own
Store `haghs.history.<entry_id>`: when the global score differs from the last stored point, a move with the
per-source difference of `score_deductions` as its reasons and a kind:

- ``exclusion``: a rise while entities that were zombies or counted updates in the cycle before are now excluded
  (label, pattern, disabled by the user: the entity itself, or its device or config entry disabled by the user), or
  an Ignore/Disable in the panel: an action counts from when its result was written (one written while a cycle
  computes can already mark that cycle's move); it marks only the move it explains, a move it did not explain does
  not use it up, and it leaves the window once a cycle that started after it was taken: "rise by excluding", the
  devices are still offline. A device or entry that Home Assistant or an integration disabled is no exclusion: that
  rise is a plain move;
- ``setting``: the entry's options changed since the cycle before (panel or options flow; the reload marks it);
- ``move``: anything else.

A plain move caused only by CPU, RAM, I/O and failed integrations (marked `volatile` or `settles` in their check; a
cap or floor of the formula may come along) is debounced: it is recorded only once the score has stayed away from the last point for longer than 10 minutes, with the score and reasons of the
cycle that passed the 10 minutes; a flip back before that records nothing. A score that keeps changing for these
reasons without any value holding is recorded once it stayed away from the last point for longer than one hour
(`DEBOUNCE_MAX`), with that cycle's score and reasons. Any other reason (also mixed with debounced ones), an exclusion
or a setting is recorded at once. The pending move lives in memory only: a restart drops it. Only the recording is
debounced, never the score.

A restart is no move: after Home Assistant starts, nothing is recorded while a settling window counted from the start
is open (zombie and battery grace, the stale threshold while watch labels are set but at most 60 minutes, the backup
start grace). The first complete result after that is compared with the last point before the restart: equal gives
one ``restart`` marker, different a normal move at once (a difference of the load sources CPU, RAM and I/O only gives
the marker too and starts a pending move; a difference of integrations is a move at once here, as before b4). An entry
reload is no restart (Home Assistant's start time is unchanged). A recalculation is no move by itself (SPEC §14
decision 10): it only shows a change that already happened. Plus one keep-alive point a day, so the chart reaches
today. Newest 500 moves, nothing older than 365 days; the Store version carries migrations.

Names (b5, store minor version 2): a reason of a source that lists what it counts (marked `named`: zombies, failed
integrations, counted updates, repairs, watched stale entities) also says what changed for it between the last point
and this cycle: ``added`` and ``removed``, the display names of what came and went (at most `NAMES_CAP` each, sorted
by name) with ``added_count`` and ``removed_count``, the full numbers. A field is there only when its count is above 0
and both sides are known: the item lists of the last point are kept with the baseline (``baseline_items``, a source
with more than `BASELINE_ITEMS_CAP` items is left out), and a source whose list in the cycle is capped (fewer items
than its count) is unknown. An unknown side gives no names, never a guess: a move recorded before b5, the first move
after the update to b5 and a source above the cap keep the reason without names. The reason of the entries without a
value also carries the devices behind them (v2.6, `history_devices.py`). The names are read from the result
the coordinator already computed (read-only); they change neither the score, the moves, their kinds nor the debounce.

The panel reads it with `haghs/history/list` (`days` 7, 30 or 365) together with the panel actions of the action
log as markers; the export reads it through `async_report_history`. Never an attribute, never the recorder.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.util import dt as dt_util

from .action_log import ActionLog
from .api import async_entry_context
from .history_devices import places_of
from .history_entry import DATA_HISTORY, HISTORY_DAYS, EntryHistory, async_get_history
from .history_moves import parse_time
from .history_results import (
    ACTION_FIELDS,
    BULK_FIELD,
    actions_since,
    cycle_of,
    excluded_now,
    loaded_log,
    options_hash,
    settling_of,
)

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator


_LOGGER = logging.getLogger(__name__)

HISTORY_FORMAT = "haghs-history/1"


@callback
def _async_observe(
    hass: HomeAssistant, history: EntryHistory, coord: HaghsDataUpdateCoordinator
) -> None:
    """After every result of the coordinator (also the one it had when the history started to follow it)."""
    runtime = history.runtime
    if runtime.last_rev == coord.result_rev:
        return
    runtime.last_rev = coord.result_rev
    try:
        cycle = cycle_of(coord)
        if cycle is None:
            return
        previous = runtime.previous_counted or frozenset()
        gone = (previous | runtime.gone_while_settling) - cycle.counted
        excluded = any(excluded_now(hass, coord, entity_id) for entity_id in gone)
        # Actions whose result was written after the last taken cycle started (the ones before it were used up by it,
        # moved or not; one finished while it was computing may still show only now), without those that already
        # classified a recorded move; the first cycle of a run takes none (an Ignore or options change before the restart was already
        # reflected, or not, by the results before it).
        since = runtime.last_started_at or runtime.first_cycle_at
        window = actions_since(loaded_log(hass, history.entry_id), since)
        # Only actions of the window can come again: the rest of the used ones is forgotten.
        runtime.used_actions &= {entry.get("id") for entry in window}
        actions = [entry for entry in window if entry.get("id") not in runtime.used_actions]
        history.observe(
            cycle,
            settling_of(coord),
            excluded=excluded,
            actions=actions,
            places=lambda entity_ids: places_of(coord, entity_ids),
        )
        if runtime.first_cycle_at is None:
            runtime.first_cycle_at = cycle.t
        runtime.previous_counted = cycle.counted
        # Still settling: keep what left the counted set, so the cycle that ends the settling can classify it.
        runtime.gone_while_settling = gone if runtime.restart_pending else frozenset()
    except Exception:  # the history must never break the coordinator's listeners
        _LOGGER.exception("HAGHS: The panel history could not record a result")


async def async_follow(
    hass: HomeAssistant, entry: ConfigEntry, coord: HaghsDataUpdateCoordinator
) -> tuple[EntryHistory, CALLBACK_TYPE]:
    """Record every result of ``coord`` (and the one it has now) into the entry's history; returns the history and
    the callback that stops following."""
    history = await async_get_history(hass, entry.entry_id)
    history.detach()
    history.start(boot=coord.boot_time, options=options_hash(entry))
    remove = coord.async_add_listener(lambda: _async_observe(hass, history, coord))
    history.runtime.detach = remove

    @callback
    def _stop() -> None:
        if history.runtime.detach is remove:  # a newer coordinator of the entry is followed already
            history.detach()

    _async_observe(hass, history, coord)  # the result the setup already computed
    return history, _stop


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Follow the entry's coordinator (called by the panel after every setup and reload of the entry)."""
    coord: HaghsDataUpdateCoordinator | None = getattr(entry, "runtime_data", None)
    if coord is None:
        return
    _history, stop = await async_follow(hass, entry, coord)
    entry.async_on_unload(stop)


async def async_remove_entry(hass: HomeAssistant, entry_id: str) -> None:
    """A deleted entry takes its history with it."""
    history = hass.data.get(DATA_HISTORY, {}).pop(entry_id, None)
    await (history or EntryHistory(hass, entry_id)).async_remove()


async def async_report_history(
    hass: HomeAssistant, entry_id: str, days: int
) -> dict[str, list[dict[str, Any]]] | None:
    """Points and moves of the last ``days`` days for the export, None without any. The export keeps only the
    `haghs-history/1` reason fields (its own field list): the b5 names and marks never reach a report."""
    history = await async_get_history(hass, entry_id)
    if not history.points and not history.moves:
        return None
    return history.window(days, dt_util.utcnow())


def history_payload(
    history: EntryHistory, log: ActionLog | None, days: int, now: datetime
) -> dict[str, Any]:
    """What `haghs/history/list` answers: points, moves and the panel actions of the window as markers. `read_only`
    only when the stored history could not be read, so the panel does not announce a history that will not start."""
    cutoff = now - timedelta(days=days)
    actions = [
        {key: entry.get(key) for key in ACTION_FIELDS}
        | ({BULK_FIELD: entry[BULK_FIELD]} if entry.get(BULK_FIELD) else {})
        for entry in (log.entries() if log is not None else [])
        if (when := parse_time(entry.get("ts"))) is not None and when >= cutoff
    ]
    return {
        "format": HISTORY_FORMAT,
        "days": days,
        **history.window(days, now),
        "actions": actions,
        **({"read_only": True} if history.read_only else {}),
    }


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/history/list",
        vol.Required("entry_id"): str,
        vol.Optional("days", default=30): vol.In(HISTORY_DAYS),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_history_list(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """The entry's history of the last 7, 30 or 365 days; also while the entry is not loaded (it is stored)."""
    context = await async_entry_context(hass, connection, msg, require_loaded=False)
    if context is None:
        return
    history = await async_get_history(hass, context.entry.entry_id)
    connection.send_result(
        msg["id"], history_payload(history, context.log, msg["days"], dt_util.utcnow())
    )


COMMANDS: tuple[Callable[..., Any], ...] = (ws_history_list,)
