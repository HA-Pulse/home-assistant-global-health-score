"""What only says that Home Assistant needs a restart: repairs (v2.6.1) and Home Assistant's own notice (v2.7).

HACS and Home Assistant's Marketplace raise one repair for every integration they installed, updated or removed until
Home Assistant restarts. For the person in front of the panel that is one thing to do, so the panel shows them as one
cause. Which repair is one of them says its ID: both integrations choose the "restart now" fix by the same prefix.

From Home Assistant 2027.1 on the Marketplace raises no repair any more. Home Assistant shows one notice in its settings
instead, with everything that waits. It is no repair, so it costs no points: the panel only says so on Today.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import MAJOR_VERSION, MINOR_VERSION
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from ..checks.integrations import IntegrationsCheck

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

# Home Assistant 2026.11 and 2026.12 keep the notice, too, but show it nowhere.
NOTICE_SINCE = (2027, 1)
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


def restart_notice(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> list[str]:
    """The integrations Home Assistant's own notice names, without those the panel has as something else already: a
    restart repair, open or ignored, or a counted entry that did not unload. Empty too once an administrator put it
    off, and without the helper (an optional line must not take the page with it)."""
    if (MAJOR_VERSION, MINOR_VERSION) < NOTICE_SINCE:
        return []
    try:
        from homeassistant.helpers import system_state  # not in the oldest supported version

        state = system_state.async_get(hass)
        if state.home_assistant_restart_dismissed:
            return []
        waiting = state.home_assistant_restart_sources
    except (AttributeError, ImportError):
        return []
    known = {
        name
        for ignored in (False, True)
        for issue in restart_repairs(hass, ignored=ignored)
        for name in (issue.domain, issue.issue_domain)
    }
    for failed in coord.cycle.found(IntegrationsCheck).failed:
        entry = hass.config_entries.async_get_entry(failed.entry_id)
        if entry is not None and entry.state is ConfigEntryState.FAILED_UNLOAD:
            known.add(entry.domain)
    return sorted(waiting - known)
