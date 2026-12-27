"""Why an entity is not counted: the exclusion model behind every check and the panel's "Excluded" list.

`exclusion_for` looks in this order: disabled, pattern, entity label, device label, parent device label, area label. It
returns the first that applies, with what it found. A check asks only whether there is one (`Exclusions.ignored`); the
panel shows what it is.
"""

from __future__ import annotations

import fnmatch
import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector

from .const import (
    CONDITIONAL_IGNORE_DOMAINS,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    CONF_IGNORED_INTEGRATION_ENTRIES,
)
from .missing import zombie_domain
from .options import OPTIONS_FLOW, OptionSpec, Settings, labels, patterns
from .pauses import Pauses

_LOGGER = logging.getLogger(__name__)


def _helper() -> Any:
    return selector.EntitySelector(
        selector.EntitySelectorConfig(filter={"domain": list(CONDITIONAL_IGNORE_DOMAINS)})
    )


OPTIONS = (
    LABELS := OptionSpec(
        CONF_IGNORE_LABELS, "ignore", labels, order=40, nullable=True, is_list=True
    ),
    PATTERNS := OptionSpec(
        CONF_IGNORE_PATTERNS, "ignore", patterns, order=50, nullable=True, is_list=True
    ),
    CONDITIONAL_LABELS := OptionSpec(
        CONF_CONDITIONAL_IGNORE_LABELS,
        "ignore",
        labels,
        order=90,
        is_list=True,
        flows=OPTIONS_FLOW,
    ),
    CONDITIONAL_ENTITY := OptionSpec(
        CONF_CONDITIONAL_IGNORE_ENTITY, "ignore", _helper, order=100, flows=OPTIONS_FLOW
    ),
    # The choices are the integration entries of this Home Assistant, built per form.
    IGNORED_ENTRIES := OptionSpec(
        CONF_IGNORED_INTEGRATION_ENTRIES,
        "integrations",
        None,
        order=180,
        nullable=True,
        is_list=True,
        flows=OPTIONS_FLOW,
    ),
)

ExclusionKind = Literal[
    "label",
    "conditional_label",
    "pattern",
    "disabled_entity",
    "disabled_device",
    "disabled_config_entry",
    # v2.6: paused in the panel until it is back (pauses.py); checked last (`Exclusions.find`).
    "paused",
]
ExclusionVia = Literal["entity", "device", "parent_device", "area"]


@dataclass(frozen=True)
class IgnorePattern:
    """One ignore pattern as the user wrote it (a glob) and as it is matched."""

    glob: str
    regex: re.Pattern[str]


@dataclass(frozen=True)
class ExclusionContext:
    """What one check looks at: the active ignore labels (``conditional`` are the ones active only through the
    helper entity), the patterns and the helper entity."""

    labels: Sequence[str]
    patterns: Sequence[IgnorePattern] = ()
    conditional: frozenset[str] = frozenset()
    helper: str | None = None


@dataclass(frozen=True)
class Exclusion:
    """The first reason an entity is not counted."""

    kind: ExclusionKind
    via: ExclusionVia | None = None
    label_id: str | None = None
    pattern: str | None = None
    helper: str | None = None
    disabled_by: str | None = None
    # The device or area that carries the label (via device, parent_device or area).
    target_id: str | None = None
    extra: dict[str, Any] = field(default_factory=dict, compare=False)


def label_key(where: str, target_id: str, label_id: str) -> str:
    """One ignore label on one entity (its registry ID), device or area."""
    return f"label|{where}|{target_id}|{label_id}"


def pattern_key(glob: str) -> str:
    return f"pattern|{glob}"


def entry_key(entry_id: str) -> str:
    return f"entry|{entry_id}"


def exclusion_key(found: Exclusion, entity_entry: er.RegistryEntry | None) -> str | None:
    """What the user would take away to undo it (`exclusion_days.py`); None for what ends by itself or is disabled."""
    if found.kind == "pattern" and found.pattern is not None:
        return pattern_key(found.pattern)
    if found.kind != "label" or found.label_id is None:
        return None
    if found.via == "entity":
        return label_key("entity", entity_entry.id, found.label_id) if entity_entry else None
    where = "area" if found.via == "area" else "device"
    return label_key(where, str(found.target_id), found.label_id)


_DISABLED_KIND: dict[str, ExclusionKind] = {
    er.RegistryEntryDisabler.DEVICE.value: "disabled_device",
    er.RegistryEntryDisabler.CONFIG_ENTRY.value: "disabled_config_entry",
}


def _label_exclusion(
    ctx: ExclusionContext, found: set[str] | Any, via: ExclusionVia, target_id: str | None
) -> Exclusion | None:
    for label in ctx.labels:
        if label in found:
            if label in ctx.conditional:
                return Exclusion(
                    "conditional_label", via, label_id=label, helper=ctx.helper, target_id=target_id
                )
            return Exclusion("label", via, label_id=label, target_id=target_id)
    return None


def exclusion_for(
    hass: HomeAssistant,
    entity_id: str,
    entity_entry: er.RegistryEntry | None,
    ctx: ExclusionContext,
) -> Exclusion | None:
    """The first exclusion that applies to the entity, or None when it is counted.

    Order (cheapest first): disabled in the entity registry, ignore pattern on the
    entity id, ignore label on the entity, on its device, on that device's parent (child devices, #219), on the
    effective area. Hidden entities are not excluded (hidden is a dashboard choice, not "do not count").
    """
    if entity_entry is not None and entity_entry.disabled_by is not None:
        disabler = entity_entry.disabled_by.value
        return Exclusion(_DISABLED_KIND.get(disabler, "disabled_entity"), disabled_by=disabler)

    for pattern in ctx.patterns:
        if pattern.regex.match(entity_id):
            return Exclusion("pattern", pattern=pattern.glob)

    if not ctx.labels or entity_entry is None:
        return None

    dev_reg = dr.async_get(hass)
    device_entry = dev_reg.async_get(entity_entry.device_id) if entity_entry.device_id else None
    # A label on the parent covers its child devices too (#219).
    parent = parent_of(dev_reg, device_entry) if device_entry else None
    return (
        _label_exclusion(ctx, entity_entry.labels or set(), "entity", None)
        or _device_exclusion(ctx, device_entry, "device")
        or _device_exclusion(ctx, parent, "parent_device")
        or _area_exclusion(hass, ctx, entity_entry, device_entry)
    )


def _device_exclusion(ctx: ExclusionContext, device: Any, via: str) -> Exclusion | None:
    if device is None:
        return None
    return _label_exclusion(ctx, device.labels or set(), via, getattr(device, "id", None))


def _area_exclusion(
    hass: HomeAssistant, ctx: ExclusionContext, entity_entry: er.RegistryEntry, device_entry: Any
) -> Exclusion | None:
    # Use HA's own inheritance rules where available. Older supported cores only provide explicit entity and
    # device area assignments.
    resolve_area = getattr(er, "async_get_effective_area_id", None)
    if resolve_area is not None:
        area_id = resolve_area(hass, entity_entry)
    else:
        area_id = entity_entry.area_id or (device_entry.area_id if device_entry else None)
    if area_id is None:
        return None
    area_entry = ar.async_get(hass).async_get_area(area_id)
    if area_entry is None:
        return None
    return _label_exclusion(ctx, area_entry.labels, "area", area_id)


def parent_of(dev_reg: dr.DeviceRegistry, device: Any) -> Any:
    """The parent device of a child device (#219), ``None`` for a main device or older HA versions."""
    parent_id = getattr(device, "parent_device_id", None)
    return dev_reg.async_get(parent_id) if parent_id else None


def compile_patterns(raw: Sequence[str] | None) -> list[IgnorePattern]:
    """The valid ignore patterns, each with the glob the user wrote (the panel shows it).

    Invalid patterns are dropped with a warning rather than raising: a single typo must not break zombie or update
    detection for the whole instance.
    """
    compiled = []
    for glob in raw or []:
        if not glob:
            continue
        try:
            compiled.append(IgnorePattern(glob, re.compile(fnmatch.translate(glob))))
        except re.error as err:
            # Defense-in-depth: fnmatch.translate escapes most malformed glob input (e.g. unclosed character classes),
            # so re.compile rarely raises in practice.
            _LOGGER.warning("HAGHS: Invalid ignore pattern %r (%s) — skipping", glob, err)
    return compiled


class Exclusions:
    """What the user excluded, for one HAGHS entry: ignore labels, patterns, the labels that count only while a helper
    is on, and the pauses."""

    def __init__(self, hass: HomeAssistant, settings: Settings, pauses: Pauses) -> None:
        self.hass = hass
        self.pauses = pauses
        self.base_labels: list[str] = list(LABELS.of(settings) or [])
        # The active ones of this cycle: the configured labels, and the conditional ones while the helper is "on".
        self.labels: list[str] = list(self.base_labels)
        self.conditional_labels: list[str] = list(CONDITIONAL_LABELS.of(settings) or [])
        self.conditional_entity: str | None = CONDITIONAL_ENTITY.of(settings) or None
        self.conditional_active = False
        self.patterns = compile_patterns(PATTERNS.of(settings))
        # The integration entries whose failure never counts.
        self.ignored_entries: set[str] = set(IGNORED_ENTRIES.of(settings) or [])
        # The exclusions without which something would have counted in this cycle (`exclusion_key`).
        self.needed: set[str] = set()

    def start_cycle(self) -> None:
        """Set the active ignore labels for this cycle; nothing was needed in it yet.

        The conditional labels join the configured ones only while the helper entity is exactly "on". "off",
        "unavailable", "unknown" or a missing entity (deleted or renamed helper) leave them out, so nothing is hidden
        by an unknown state.
        """
        state = self.hass.states.get(self.conditional_entity) if self.conditional_entity else None
        self.conditional_active = bool(
            self.conditional_labels and state is not None and state.state == STATE_ON
        )
        extra = [label for label in self.conditional_labels if label not in self.base_labels]
        self.labels = self.base_labels + (extra if self.conditional_active else [])
        self.needed = set()

    def find(
        self,
        entity_id: str,
        entity_entry: er.RegistryEntry | None,
        *,
        for_good: bool = False,
        pauses: bool = True,
    ) -> Exclusion | None:
        """Why the entity is not counted (`exclusion_for`), or None when it is.

        ``for_good`` asks what the user configured for good: without the conditional labels and the pauses.
        ``pauses=False`` leaves only the pauses out: Backup Health reads a paused backup sensor as before and the Core
        lag counts, so a pause never hides that backups are missing or that Home Assistant itself is outdated.

        Hidden entities count: they still work, the user only hid them from dashboards. Home Assistant has no service
        to set labels at runtime; the Spook custom integration brings ``homeassistant.add_label_to_entity``.
        """
        if for_good:
            context = ExclusionContext(labels=self.base_labels, patterns=self.patterns)
        else:
            context = ExclusionContext(
                labels=self.labels,
                patterns=self.patterns,
                conditional=frozenset(set(self.conditional_labels) - set(self.base_labels))
                if self.conditional_active
                else frozenset(),
                helper=self.conditional_entity,
            )
        found = exclusion_for(self.hass, entity_id, entity_entry, context)
        if found is None and pauses and not for_good:
            pause = self.pauses.covering(entity_entry)
            if pause is not None:
                return Exclusion("paused", target_id=pause.target, extra={"pause": pause.kind})
        return found

    def ignored(
        self,
        entity_id: str,
        entity_entry: er.RegistryEntry | None,
        *,
        for_good: bool = False,
        pauses: bool = True,
    ) -> bool:
        """Whether something excludes the entity (see `find`)."""
        return self.find(entity_id, entity_entry, for_good=for_good, pauses=pauses) is not None

    def asked(
        self,
        entity_id: str,
        entity_entry: er.RegistryEntry | None,
        *,
        for_good: bool = False,
        pauses: bool = True,
        costs: bool = True,
    ) -> bool:
        """`ignored`, asked by a check about something that would count otherwise: the exclusion is needed.
        ``costs=False``: it would only be listed."""
        found = self.find(entity_id, entity_entry, for_good=for_good, pauses=pauses)
        if found is None:
            return False
        if costs:
            if found.kind == "conditional_label":  # what else excludes it is needed as well
                found = self.find(entity_id, entity_entry, for_good=True) or found
            if key := exclusion_key(found, entity_entry):
                self.needed.add(key)
        return True

    def paused(self) -> tuple[int, int]:
        """How many pauses there are, and how many entities do not count because of them: the ones the panel lists there.
        Something else can exclude an entity of a paused device already."""
        entities = er.async_get(self.hass).entities.values() if self.pauses.all() else ()
        hidden = sum(
            1
            for entry in entities
            if (zombie_domain(entry.domain) or self._pending_update(entry))
            and self.pauses.covering(entry) is not None
            and (found := self.find(entry.entity_id, entry)) is not None
            and found.kind == "paused"
        )
        return len(self.pauses.all()), hidden

    def _pending_update(self, entry: er.RegistryEntry) -> bool:
        state = self.hass.states.get(entry.entity_id) if entry.domain == "update" else None
        return state is not None and state.state == STATE_ON

    def counts_without_pause(self, entity_entry: er.RegistryEntry) -> bool | None:
        """Whether the entity would count without the pauses, so its reading can end one. An update entity says nothing
        about its device, and one the user ignores can have a value while the device is off, for example the time it was
        last seen. None: never; False: only a conditional label hides it now."""
        if not zombie_domain(entity_entry.domain):
            return None
        entity_id = entity_entry.entity_id
        if not self.ignored(entity_id, entity_entry, pauses=False):
            return True
        return None if self.ignored(entity_id, entity_entry, for_good=True) else False
