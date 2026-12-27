"""What is excluded and why, with the way back: the page Excluded and the pauses."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterator, Mapping
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from ..checks.updates import core_update_entity
from ..const import CONF_IGNORE_PATTERNS, CONF_IGNORED_INTEGRATION_ENTRIES
from ..device_names import device_label, device_name, device_place
from ..exclusion_days import UNNEEDED_AFTER_DAYS
from ..exclusions import Exclusion, entry_key, exclusion_key, pattern_key
from ..missing import zombie_domain
from ..system import System
from .labels import shown_name
from .restarts import restart_name, restart_repairs

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator
    from .action_log import ActionLog

# Exclusions listed in one row per device or integration entry.
_GROUPED = ("disabled_device", "disabled_config_entry")
EXCLUSION_ITEMS_CAP = 2000


def _undo(exclusion: Exclusion, entry: er.RegistryEntry | None) -> dict[str, Any]:
    """How the row can be undone: in the panel (P4/P5), or a link to the place in HA."""
    kind = exclusion.kind
    if kind in ("label", "conditional_label"):
        if exclusion.via == "entity":
            return {"kind": "remove_label", "label_id": exclusion.label_id}
        if exclusion.via in ("device", "parent_device"):
            return {"kind": "link", "path": f"/config/devices/device/{exclusion.target_id}"}
        return {"kind": "link", "path": f"/config/areas/area/{exclusion.target_id}"}
    if kind == "pattern":
        return {"kind": "options", "key": "ignore_patterns"}
    if kind == "disabled_entity" and exclusion.disabled_by == "user":
        return {
            "kind": "enable_entity"
        }  # only what the user disabled; P4's Enable refuses the rest
    if kind == "disabled_device" and entry is not None and entry.device_id:
        return {"kind": "link", "path": f"/config/devices/device/{entry.device_id}"}
    if kind == "disabled_config_entry" and entry is not None:
        return {"kind": "link", "path": f"/config/integrations/integration/{entry.platform}"}
    return {"kind": "none", "reason": kind}


class _Rows:
    """Builds the rows of one snapshot; every kind has the same fields (None where a field does not apply)."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        coord: HaghsDataUpdateCoordinator,
        log: ActionLog | None,
    ) -> None:
        self.hass = hass
        self.coord = coord
        self.log = log
        self.options = {**entry.data, **entry.options}
        self.entities = er.async_get(hass)
        self.devices = dr.async_get(hass)
        self.labels = lr.async_get(hass)
        self.missing = coord.missing_now()
        self.days = coord.memory.exclusion_days
        # The exclusions nothing needed for a month, by their key: what the page offers for tidying up.
        self.unneeded: set[str] = set()
        self.set_by_haghs = log.active_targets() if log is not None else set()
        data = coord.data or {}
        self.system = System.of(hass)
        core = core_update_entity(self.system)
        # The Core lag that an ignore rule switched off, and (C-2) the one of a version skipped in Home Assistant: that
        # entity is "off", so never a pending update.
        self.ignored_core = core if data.get("rec_core_lag_ignored") else None
        self.skipped_core = core if data.get("rec_core_lag_skipped") else None

    def row(
        self,
        kind: str,
        name: str,
        undo: dict[str, Any],
        *,
        found: Exclusion | None = None,
        entity_ids: list[str] | None = None,
        target_id: str | None = None,
        would_count: bool = False,
        set_by: str | None = None,
        device_name: str | None = None,
        device_place: str | None = None,
        integration: str | None = None,
        since: str | None = None,
        key: str | None = None,
    ) -> dict[str, Any]:
        """``set_by``: the target in the action log. ``device_name`` and ``integration`` (the domain) only feed the
        page's search (#290), like the zombie rows' fields of that name; a disabled device's row names every integration
        of its entities, sorted and separated by spaces. ``since``: only a pause knows it. ``key``: the
        exclusion behind the row (`exclusion_key`), for `unneeded`."""
        unneeded = key is not None and self.days.unneeded(key)
        if unneeded:
            self.unneeded.add(str(key))
        entity_ids = entity_ids or []
        label_id = found.label_id if found is not None else None
        label = self.labels.async_get_label(label_id) if label_id else None
        return {
            "kind": kind,
            "via": found.via if found is not None else None,
            "entity_id": entity_ids[0] if len(entity_ids) == 1 else None,
            "entity_ids": entity_ids,
            "name": name,
            "label_id": label_id,
            "label_name": label.name if label is not None else None,
            "pattern": found.pattern if found is not None else None,
            "helper": found.helper if found is not None else None,
            "target_id": target_id,
            "would_count": would_count,
            "set_by": "haghs" if set_by in self.set_by_haghs else "home_assistant",
            "undo": undo,
            "device_name": device_name,
            "device_place": device_place,
            "integration": integration,
            "since": since,
            "unneeded": unneeded,
        }

    def would_count(self, entity_id: str) -> bool:
        return self.missing(self.hass.states.get(entity_id), self.entities.async_get(entity_id))

    def _candidates(self) -> list[tuple[str, er.RegistryEntry | None]]:
        """What could be excluded: the registered entities of the zombie domains, the states without a registry entry
        (patterns can match them) and the pending updates; the Core lag has its own row."""
        states = self.hass.states
        found: list[tuple[str, er.RegistryEntry | None]] = [
            (reg_entry.entity_id, reg_entry)
            for reg_entry in self.entities.entities.values()
            if zombie_domain(reg_entry.domain)
        ]
        found += [
            (state.entity_id, None)
            for state in states.async_all()
            if zombie_domain(state.domain) and self.entities.async_get(state.entity_id) is None
        ]
        found += [
            (state.entity_id, self.entities.async_get(state.entity_id))
            for state in states.async_all("update")
            if state.state == "on" and state.entity_id != self.ignored_core
        ]
        return sorted(found, key=lambda pair: pair[0])

    def all(self) -> list[dict[str, Any]]:
        """Grouped and special rows first, so the cap at EXCLUSION_ITEMS_CAP only ever cuts single-entity rows."""
        single: list[dict[str, Any]] = []
        grouped: dict[tuple[str, str], dict[str, Any]] = {}
        paused: dict[tuple[str, str], list[str]] = {}
        for entity_id, reg_entry in self._candidates():
            found = self.coord.exclusions.find(entity_id, reg_entry)
            if found is None:
                continue
            if found.kind == "paused":
                paused.setdefault((found.extra["pause"], str(found.target_id)), []).append(
                    entity_id
                )
            elif found.kind == "disabled_entity" and found.disabled_by != "user":
                continue  # an integration's default, not the user's choice
            elif found.kind in _GROUPED and reg_entry is not None:
                self._add_to_group(grouped, found, entity_id, reg_entry)
            else:
                single.append(self._entity(found, entity_id, reg_entry))
        return [
            *grouped.values(),
            *self._pauses(paused),
            *self._integration_entries(),
            *self._idle_patterns(),
            *self._restarts(),
            *self._core_lag(),
            *single,
        ]

    def _add_to_group(
        self,
        grouped: dict[tuple[str, str], dict[str, Any]],
        found: Exclusion,
        entity_id: str,
        reg_entry: er.RegistryEntry,
    ) -> None:
        """One row per disabled device or integration entry, listing its entities."""
        of_device = found.kind == "disabled_device"
        target = reg_entry.device_id if of_device else reg_entry.config_entry_id
        group = grouped.get((found.kind, str(target)))
        if group is None:
            if of_device:
                device = (
                    device_label(self.system, self.devices.async_get(target)) if target else None
                )
                name, domain = device or str(target), reg_entry.platform
            else:
                device = None
                entry = self.hass.config_entries.async_get_entry(target) if target else None
                name = (entry.title or entry.domain) if entry else str(target)
                domain = entry.domain if entry else reg_entry.platform
            group = grouped[(found.kind, str(target))] = self.row(
                found.kind,
                name,
                _undo(found, reg_entry),
                target_id=target,
                device_name=device,
                integration=domain,
            )
        group["entity_ids"].append(entity_id)
        group["entity_id"] = group["entity_ids"][0] if len(group["entity_ids"]) == 1 else None
        if of_device:
            domains = set((group["integration"] or "").split()) | {reg_entry.platform}
            group["integration"] = " ".join(sorted(domains))
        group["would_count"] = group["would_count"] or self.would_count(entity_id)

    def _entity(
        self, found: Exclusion, entity_id: str, reg_entry: er.RegistryEntry | None
    ) -> dict[str, Any]:
        """One excluded entity. A pending update would count (after its grace period); a registered entity while it is
        missing; an unregistered one never (it only shows as unregistered, #98)."""
        return self.row(
            found.kind,
            shown_name(self.hass.states.get(entity_id), reg_entry, entity_id),
            _undo(found, reg_entry),
            found=found,
            entity_ids=[entity_id],
            target_id=found.target_id,
            would_count=entity_id.startswith("update.")
            or (reg_entry is not None and self.would_count(entity_id)),
            set_by=entity_id,
            key=exclusion_key(found, reg_entry),
            **self._place(reg_entry),
        )

    def _place(self, reg_entry: er.RegistryEntry | None) -> dict[str, str | None]:
        if reg_entry is None:
            return {}
        device_id = reg_entry.device_id
        device = self.devices.async_get(device_id) if device_id else None
        return {
            "device_name": device_name(device),
            "device_place": device_place(self.system, device),
            "integration": reg_entry.platform,
        }

    def _pauses(self, paused: Mapping[tuple[str, str], list[str]]) -> Iterator[dict[str, Any]]:
        """One row per pause (v2.6), also when nothing of it would count right now."""
        for pause in self.coord.pauses.all():
            entity_ids = paused.get(pause.key, [])
            yield {
                **self.row(
                    "paused",
                    pause.name,
                    {"kind": "resume", "pause": pause.kind, "target": pause.target},
                    entity_ids=entity_ids,
                    target_id=pause.target,
                    would_count=any(self.would_count(entity_id) for entity_id in entity_ids),
                    since=pause.since.isoformat(),
                ),
                "set_by": "haghs",
            }

    def _integration_entries(self) -> Iterator[dict[str, Any]]:
        for entry_id in self.options.get(CONF_IGNORED_INTEGRATION_ENTRIES) or []:
            entry = self.hass.config_entries.async_get_entry(entry_id)
            if entry is not None:
                yield self.row(
                    "ignored_integration_entry",
                    entry.title or entry.domain,
                    {"kind": "options", "key": CONF_IGNORED_INTEGRATION_ENTRIES},
                    target_id=entry_id,
                    set_by=entry_id,
                    integration=entry.domain,
                    key=entry_key(entry_id),
                )

    def _idle_patterns(self) -> Iterator[dict[str, Any]]:
        """Patterns that match nothing at all any more: only listed once they can go, they have no entry to show."""
        for pattern in self.coord.exclusions.patterns:
            key = pattern_key(pattern.glob)
            if not self.days.unneeded(key) or self._matches(pattern.regex):
                continue
            yield self.row(
                "pattern",
                pattern.glob,
                {"kind": "options", "key": CONF_IGNORE_PATTERNS},
                found=Exclusion("pattern", pattern=pattern.glob),
                key=key,
            )

    def _matches(self, regex: re.Pattern[str]) -> bool:
        ids = (*self.entities.entities, *self.hass.states.async_entity_ids())
        return any(regex.match(entity_id) for entity_id in ids)

    def _restarts(self) -> Iterator[dict[str, Any]]:
        """The ignored restart repairs (v2.6.1): one row for all of them, like the one cause they are while they
        count."""
        ignored = restart_repairs(self.hass, ignored=True)
        if not ignored:
            return
        repairs = [{"domain": issue.domain, "issue_id": issue.issue_id} for issue in ignored]
        by_haghs = self.log is not None and not self.log.ignored_restarts().isdisjoint(
            (issue.domain, issue.issue_id) for issue in ignored
        )
        yield {
            **self.row(
                "ignored_restart",
                ", ".join(dict.fromkeys(restart_name(issue) for issue in ignored)),
                {"kind": "count_restart", "repairs": repairs},
                target_id="restart",
            ),
            "set_by": "haghs" if by_haghs else "home_assistant",
        }

    def _core_lag(self) -> Iterator[dict[str, Any]]:
        states = self.hass.states
        if (core := self.ignored_core) is not None:
            reg_entry = self.entities.async_get(core)
            found = self.coord.exclusions.find(core, reg_entry)
            yield self.row(
                "core_lag_ignored",
                shown_name(states.get(core), reg_entry, core),
                _undo(found, reg_entry) if found else {"kind": "none", "reason": "core"},
                found=found,
                entity_ids=[core],
                target_id=found.target_id if found is not None else None,
                would_count=True,
                set_by=core,
                **self._place(reg_entry),
            )
        if (core := self.skipped_core) is not None:
            # Set in Home Assistant, not by a HAGHS rule: no undo here; the link opens the entity, where the skip shows
            # and can be cleared (the updates page hides skipped updates by default).
            yield self.row(
                "core_lag_skipped",
                shown_name(states.get(core), self.entities.async_get(core), core),
                {"kind": "more_info", "entity_id": core},
                entity_ids=[core],
                would_count=True,
            )


def exclusions(
    hass: HomeAssistant,
    entry: ConfigEntry,
    coord: HaghsDataUpdateCoordinator,
    log: ActionLog | None,
) -> dict[str, Any]:
    """What is not counted and why (SPEC B): entities of the zombie domains and pending updates that ignore labels
    or patterns exclude, what the user disabled, ignored integration entries, ignored restart repairs and an ignored
    Core lag. Disabled by an integration and hidden entities are not listed."""
    rows = _Rows(hass, entry, coord, log)
    items = rows.all()
    if len(items) > EXCLUSION_ITEMS_CAP:
        items.sort(
            key=lambda item: not item["unneeded"]
        )  # the page offers them for tidying up, so they are sent
    return {
        "counts": dict(Counter(item["kind"] for item in items)),
        "items": items[:EXCLUSION_ITEMS_CAP],
        "truncated": len(items) > EXCLUSION_ITEMS_CAP,
        # Exclusions, not rows: a label on a device is one, however many entries it covers.
        "unneeded": {"count": len(rows.unneeded), "days": UNNEEDED_AFTER_DAYS},
    }
