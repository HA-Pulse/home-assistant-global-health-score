"""b6: every pending update the snapshot sends says from when it counts (`counts_from`, #26).

A counted update has `counts_from: null`; an update in its grace period has the time HAGHS first saw that version
offered plus UPDATE_GRACE_DAYS, as ISO 8601 in UTC. A newer offered version starts a new window (existing behaviour),
and the date follows it. Reading the date changes no count, no first-seen time and no sensor attribute.
"""

from __future__ import annotations

import copy
from datetime import timedelta
from typing import Any

import jsonschema
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.haghs.const import UPDATE_GRACE_DAYS
from custom_components.haghs.panel import snapshot
from tests import panel_fixtures as pf
from tests.one_check import fail_pillars

NOW = dt_util.parse_datetime(pf.FROZEN)


def _updates(hass: HomeAssistant, coord: Any) -> dict[str, dict[str, Any]]:
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    payload = snapshot.build_snapshot(hass, entry, coord)
    jsonschema.Draft202012Validator(pf.schema_for("snapshot")).validate(payload)
    return {row["entity_id"]: row for row in payload["updates"]}


async def test_counted_row_has_none_waiting_row_has_first_seen_plus_grace(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    pf.pending_update(hass, "update.old", "1.0", "1.1", coord)  # first seen 30 days ago: counted
    pf.pending_update(hass, "update.new", "2.0", "2.1", coord, days=2)  # 2 days: waiting
    await pf.cycle(coord)
    rows = _updates(hass, coord)
    assert (rows["update.old"]["counted"], rows["update.old"]["counts_from"]) == (True, None)
    assert rows["update.new"]["counted"] is False
    assert rows["update.new"]["counts_from"] == "2026-12-14T12:00:00+00:00"
    assert UPDATE_GRACE_DAYS == 7
    assert dt_util.parse_datetime(rows["update.new"]["counts_from"]) == NOW - timedelta(
        days=2
    ) + timedelta(days=UPDATE_GRACE_DAYS)


async def test_an_update_seen_for_the_first_time_counts_in_seven_days(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    hass.states.async_set(
        "update.fresh",
        "on",
        {"title": "Fresh", "installed_version": "1.0", "latest_version": "1.1"},
    )
    await pf.cycle(coord)
    row = _updates(hass, coord)["update.fresh"]
    assert (row["counted"], row["counts_from"]) == (False, "2026-12-16T12:00:00+00:00")
    assert coord.cycle.updates["update.fresh"].counts_from == NOW + timedelta(
        days=UPDATE_GRACE_DAYS
    )
    assert "update.unknown" not in coord.cycle.updates


async def test_a_newer_version_restarts_the_window_and_the_date_follows(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    pf.pending_update(hass, "update.waiting", "1.0", "1.1", coord, days=3)
    pf.pending_update(hass, "update.counted", "2.0", "2.1", coord)
    await pf.cycle(coord)
    rows = _updates(hass, coord)
    assert rows["update.waiting"]["counts_from"] == "2026-12-13T12:00:00+00:00"
    assert rows["update.counted"]["counts_from"] is None

    freezer.tick(timedelta(days=1))
    for entity_id, latest in (("update.waiting", "1.2"), ("update.counted", "2.2")):
        state = hass.states.get(entity_id)
        hass.states.async_set(entity_id, "on", {**state.attributes, "latest_version": latest})
    await pf.cycle(coord)
    rows = _updates(hass, coord)
    # Both are new updates now: a new window from today, the counted one waits again (existing behaviour).
    for entity_id in ("update.waiting", "update.counted"):
        assert (rows[entity_id]["counted"], rows[entity_id]["counts_from"]) == (
            False,
            "2026-12-17T12:00:00+00:00",
        ), entity_id


async def test_the_date_belongs_to_the_result_like_the_counted_flag(
    hass: HomeAssistant, freezer
) -> None:
    """A first-seen time that changes after the result (an attempt whose result is not kept) does not move the
    date the panel shows: `counts_from` comes with the same result as `counted`."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    pf.pending_update(hass, "update.new", "2.0", "2.1", coord, days=2)
    await pf.cycle(coord)
    coord._update_first_seen["update.new"] = NOW  # changed after the result, not in it
    assert _updates(hass, coord)["update.new"]["counts_from"] == "2026-12-14T12:00:00+00:00"
    # A result without the application pillar's lists has no dates either.
    coord.cycle = fail_pillars(coord, "application")
    assert "update.new" not in coord.cycle.updates


async def test_reading_the_dates_changes_nothing(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    pf.pending_update(hass, "update.new", "2.0", "2.1", coord, days=2)
    await pf.cycle(coord)
    data = copy.deepcopy(coord.data)
    first_seen = dict(coord._update_first_seen)
    counted = {key: found.counted for key, found in coord.cycle.updates.items()}
    _updates(hass, coord)
    assert coord.data == data
    assert dict(coord._update_first_seen) == first_seen
    after = {key: found.counted for key, found in coord.cycle.updates.items()}
    assert after == counted == {"update.new": False}
