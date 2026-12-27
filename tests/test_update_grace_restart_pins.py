"""Without a restart nothing changes: score and every attribute equal the pins captured on dev before the store.

The pins in tests/data/update_grace_dev.json were captured on a clean checkout of dev ad42a7f (no store code) with the
clock frozen (one-off capture by the same scenario; the capture code is not kept).
"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path

from homeassistant.util import dt as dt_util

from tests.factories import (
    BACKUP_CONFIRMED_ELSEWHERE,
    BACKUP_CONFIRMED_OPTIONS,
    CORE_LAG_V26_UNSET,
    NO_PAUSES,
    deduction,
    make_coordinator,
    patch_disk,
    patch_psi,
)

PINNED = json.loads((Path(__file__).parent / "data" / "update_grace_dev.json").read_text())


async def test_cycle_without_restart_matches_dev(hass, freezer) -> None:
    freezer.move_to("2026-11-02T10:00:00+00:00")
    hass.states.async_set("update.fresh", "on", {"friendly_name": "Fresh", "latest_version": "1.1"})
    hass.states.async_set("update.old", "on", {"friendly_name": "Old"})
    hass.states.async_set("update.done", "off", {"friendly_name": "Done"})
    coordinator = make_coordinator(hass, options=BACKUP_CONFIRMED_OPTIONS)
    coordinator._update_first_seen["update.old"] = dt_util.utcnow() - timedelta(days=8)
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coordinator.async_refresh()
    result = json.loads(json.dumps(coordinator.data, default=str, sort_keys=True))
    # Backup Health keys added later (#218): exact values, everything else equals the dev capture.
    assert {
        key: result.pop(key) for key in BACKUP_CONFIRMED_ELSEWHERE
    } == BACKUP_CONFIRMED_ELSEWHERE
    # rec_core_lag_ignored added later (#256): no Core update entity, so False.
    assert {key: result.pop(key) for key in CORE_LAG_V26_UNSET} == CORE_LAG_V26_UNSET
    assert {key: result.pop(key) for key in NO_PAUSES} == NO_PAUSES
    # score_deductions added later: the one update pending for 8 days costs the 5 points of the pinned 95.
    assert result.pop("score_deductions") == [deduction("updates", "application", -5, 1)]
    # recommendation_keys added later (Q9): one key per pinned recommendation line.
    assert result.pop("recommendation_keys") == ["rec_updates_pending", "rec_config_audit"]
    assert result == PINNED
