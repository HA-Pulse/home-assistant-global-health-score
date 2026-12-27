"""Repairs that only say that Home Assistant needs a restart (v2.6.1).

HACS and Home Assistant's Marketplace raise one repair for every integration they installed, updated or removed until
Home Assistant restarts. For the person in front of the panel that is one thing to do, so the panel shows them as one
cause. Which repair is one of them says its ID: both integrations choose the "restart now" fix by the same prefix.
"""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

RESTART_REPAIR_DOMAINS = frozenset({"hacs", "marketplace"})
RESTART_REPAIR_PREFIX = "restart_required"


def is_restart_repair(domain: str, issue_id: str) -> bool:
    return domain in RESTART_REPAIR_DOMAINS and issue_id.startswith(RESTART_REPAIR_PREFIX)


def restart_repairs(hass: HomeAssistant, *, ignored: bool) -> list[ir.IssueEntry]:
    """The restart repairs Home Assistant has right now, open ones or the ignored ones, in a fixed order."""
    return sorted(
        (
            issue
            for issue in ir.async_get(hass).issues.values()
            if issue.active
            and (issue.dismissed_version is not None) is ignored
            and is_restart_repair(issue.domain, issue.issue_id)
        ),
        key=lambda issue: (issue.domain, issue.issue_id),
    )


def restart_name(issue: ir.IssueEntry) -> str:
    """What waits for the restart, as the repair names it ("Browser Mod")."""
    name = (issue.translation_placeholders or {}).get("name")
    return str(name or issue.issue_domain or issue.domain)
