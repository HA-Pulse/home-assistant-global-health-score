"""The repairs HAGHS raises itself, kept in step with what its checks say.

Each HAGHS entry has its own (#217). They count for nothing in the score, and Home Assistant hears of them only when
something changed. A failing issue registry never stops the cycle: one warning per failure streak, and the next cycle
tries again.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from .checks.base import OwnRepair
from .const import DOMAIN, IssueIds, entry_issue_id

_LOGGER = logging.getLogger(__name__)


class OwnRepairs:
    """The own repairs of one HAGHS entry."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._hass = hass
        self._entry_id = entry_id
        # What Home Assistant shows (None: nothing); an issue not in here was not touched since the entry was loaded.
        self._shown: dict[IssueIds, str | None] = {}
        self._failing: set[IssueIds] = set()

    def sync(self, wanted: Mapping[IssueIds, OwnRepair | None]) -> None:
        for issue, repair in wanted.items():
            key = repair.key if repair is not None else None
            if issue not in self._shown or self._shown[issue] != key:
                try:
                    self._show(issue, repair)
                except Exception:
                    _LOGGER.log(
                        logging.DEBUG if issue in self._failing else logging.WARNING,
                        "HAGHS: Could not update its repair %s; the score is not affected and the next update tries"
                        " again",
                        issue,
                        exc_info=True,
                    )
                    self._failing.add(issue)
                    continue
                self._shown[issue] = key
            self._failing.discard(issue)

    def _show(self, issue: IssueIds, repair: OwnRepair | None) -> None:
        issue_id = entry_issue_id(issue, self._entry_id)
        if repair is None:
            ir.async_delete_issue(self._hass, DOMAIN, issue_id)
            return
        ir.async_create_issue(
            self._hass,
            DOMAIN,
            issue_id,
            data={"entry_id": self._entry_id} if repair.fixable else None,
            is_fixable=repair.fixable,
            is_persistent=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key=issue,
            translation_placeholders=repair.placeholders,
        )
