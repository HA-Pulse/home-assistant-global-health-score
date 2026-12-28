"""Package Q3, review of PR #293: the Excluded list's "set in HAGHS" mark follows the label of an Unignore.

`ActionLog.active_targets` (the targets whose ignore or disable made in HAGHS still stands) ends an ignore only with
the unignore of the same label, as `undo_of` matches it.
"""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant

from custom_components.haghs.panel.action_log import ActionLog

ENTRY = "q3_review_entry"
NOW = "2026-12-12T10:00:00+00:00"


def _record(number: int, action: str, target: str, label: str | None) -> dict[str, Any]:
    return {
        "id": f"r{number}",
        "ts": NOW,
        "action": action,
        "target": target,
        "result": "ok",
        "after": {"labels": [label], "label_id": label} if label else None,
    }


async def test_an_unignore_of_another_label_leaves_the_ignore_set_in_haghs(
    hass: HomeAssistant, freezer: Any
) -> None:
    freezer.move_to(NOW)
    log = ActionLog(hass, ENTRY)
    for number, (action, target, label) in enumerate(
        (
            ("ignore", "sensor.a", "haghs_ignore"),
            ("unignore", "sensor.a", "other"),  # a label set in Home Assistant, undone in the panel
            ("ignore", "sensor.b", "haghs_ignore"),
            ("unignore", "sensor.b", "haghs_ignore"),  # the undo of exactly that ignore
            ("ignore", "sensor.c", "other"),
            ("ignore", "sensor.c", "haghs_ignore"),
            ("unignore", "sensor.c", "other"),  # haghs_ignore still stands
        )
    ):
        log.append(_record(number, action, target, label))
    assert log.active_targets() == {"sensor.a", "sensor.c"}
