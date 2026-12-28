"""Open repairs of other integrations (#97): what Home Assistant itself asks the user to fix.

HAGHS's own repairs do not count: they describe what HAGHS needs, and the score must not depend on its own diagnosis. A
repair the user ignored in Home Assistant does not count either.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, ClassVar

from ...const import DOMAIN, REPAIR_LIST_CAP, REPAIR_PENALTY_CAP, REPAIR_PENALTY_PER_ISSUE
from ...options import Settings
from ...scoring import Term
from ..base import Advice, Attribute, Check, Context, Report, Source, Tile

_LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class Repairs:
    """The open repairs as "domain/issue_id", sorted."""

    issues: list[str] = field(default_factory=list)


class RepairsCheck(Check[Repairs]):
    name = "repairs"
    sources = (Source("repairs", fix="/config/repairs", named=True, grouped=True, immediate=True),)
    attributes = (Attribute("repair_count"), Attribute("repairs", recorded=False))
    flags = ("rec_repairs",)
    tiles = ("repairs",)
    texts: ClassVar = {
        "rec_repairs": "Repairs: {count} open repair issues detected.",
        "rec_repairs_one": "Repairs: {count} open repair issue detected.",
    }

    def look(self, context: Context, measured: Any) -> Repairs:
        try:
            return Repairs(
                sorted(
                    f"{issue.domain}/{issue.issue_id}"
                    for issue in context.system.issues
                    if issue.active and issue.dismissed_version is None and issue.domain != DOMAIN
                )
            )
        except Exception:
            _LOGGER.warning("HAGHS: Failed to read the issue registry", exc_info=True)
            return Repairs()

    def nothing(self, measured: Any) -> Repairs:
        return Repairs()

    def report(self, found: Repairs, settings: Settings) -> Report:
        count = len(found.issues)
        return Report(
            attributes={"repair_count": count, "repairs": found.issues[:REPAIR_LIST_CAP]},
            flags={"rec_repairs": count > 0},
            advice=(Advice(190, "rec_repairs", count),) if count else (),
            terms=(
                Term(
                    "repairs",
                    count,
                    each=REPAIR_PENALTY_PER_ISSUE,
                    cap=REPAIR_PENALTY_CAP,
                    holds_99=True,
                ),
            ),
            # The panel shows a repair as "domain: issue_id".
            counted={"repairs": {issue: issue for issue in found.issues}},
            tiles={"repairs": Tile("measured")},
        )
