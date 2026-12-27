"""The options forms: the setup, the options flow and the panel's settings, and the one validation they share (SPEC C).

Every option is described where it is used: the general ones here and in `exclusions.py` and `missing.py`, all others at
their check. This module puts them in order (`OptionSpec.order`) and builds the forms from them.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import UnitOfTime
from homeassistant.helpers import selector

from . import checks, exclusions, missing
from .checks.hardware import CPU_SENSOR, RAM_SENSOR
from .const import (
    CONF_SHOW_PANEL_IN_SIDEBAR,
    CONF_UPDATE_INTERVAL,
    DEFAULT_SHOW_PANEL_IN_SIDEBAR,
    DEFAULT_UPDATE_INTERVAL,
)
from .exclusions import CONDITIONAL_ENTITY, CONDITIONAL_LABELS, IGNORED_ENTRIES
from .options import OptionSpec, Section, boolean, number

SECTIONS: tuple[Section, ...] = (
    "ignore",
    "zombies_stale",
    "backup",
    "measurement",
    "integrations",
    "panel",
)

INTERVAL = OptionSpec(
    CONF_UPDATE_INTERVAL,
    "measurement",
    number(10, 3600, UnitOfTime.SECONDS),
    order=110,
    default=DEFAULT_UPDATE_INTERVAL,
)
SIDEBAR = OptionSpec(
    CONF_SHOW_PANEL_IN_SIDEBAR,
    "panel",
    boolean,
    order=170,
    default=DEFAULT_SHOW_PANEL_IN_SIDEBAR,
)


def options() -> list[OptionSpec]:
    """Every option in the order of the forms."""
    specs = [INTERVAL, SIDEBAR, *exclusions.OPTIONS, *missing.OPTIONS]
    specs += [spec for check in checks.CHECKS for spec in check.options]
    return sorted(specs, key=lambda spec: spec.order)


def fallback_sensors() -> dict[str, Any]:
    """The fields for processor and memory alone, for the repair that they are not measured (#123)."""
    return {spec.key: spec.build() for spec in (CPU_SENSOR, RAM_SENSOR) if spec.build is not None}


def _integration_entries(entries: Sequence[ConfigEntry]) -> Any:
    return selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=[
                selector.SelectOptionDict(
                    value=entry.entry_id,
                    label=f"{entry.title or entry.domain} ({entry.domain}, {entry.entry_id})",
                )
                for entry in entries
            ],
            multiple=True,
            custom_value=False,
            mode=selector.SelectSelectorMode.DROPDOWN,
        )
    )


def sorted_entries(entries: Iterable[ConfigEntry]) -> list[ConfigEntry]:
    """The config entries in the order the forms list them."""
    return sorted(entries, key=lambda entry: (entry.title, entry.domain, entry.entry_id))


def setup_schema(psi_available: bool) -> vol.Schema:
    """The setup: only what HAGHS cannot find out by itself. The rest has a default and is in the settings."""
    unneeded = {CPU_SENSOR.key, RAM_SENSOR.key} if psi_available else set()
    return _form(spec for spec in options() if spec.in_setup and spec.key not in unneeded)


def build_schema(entries: Sequence[ConfigEntry] = ()) -> vol.Schema:
    """The options flow, with every option."""
    return _form(options(), entries)


def _form(specs: Iterable[OptionSpec], entries: Sequence[ConfigEntry] = ()) -> vol.Schema:
    fields: dict[Any, Any] = {}
    for spec in specs:
        marker = vol.Required if spec.required else vol.Optional
        key = marker(spec.key) if not spec.has_default else marker(spec.key, default=spec.default)
        fields[key] = spec.build() if spec.build is not None else _integration_entries(entries)
    return vol.Schema(fields)


def normalize_optional(user_input: dict[str, Any]) -> dict[str, Any]:
    """Store every clearable field as an explicit None / [] (see `OptionSpec.nullable`)."""
    for spec in options():
        if spec.nullable and user_input.get(spec.key) in (None, "", []):
            user_input[spec.key] = [] if spec.is_list else None
    return user_input


def validate_options(
    user_input: Mapping[str, Any], entry_ids: Iterable[str]
) -> tuple[dict[str, Any] | None, dict[str, str]]:
    """Check a submitted options form: (the values to store, None) or (None, the errors per field).

    The same checks for the options flow and the panel; the error keys are the flow's translation keys.
    """
    errors: dict[str, str] = {}
    values = dict(user_input)
    for spec in options():
        value = user_input.get(spec.key, spec.default if spec.has_default else None)
        if spec.whole is not None:
            if spec.whole.allows(value):
                values[spec.key] = int(value)
            else:
                errors[spec.key] = spec.whole.error
        elif error := spec.refuse(value):
            errors[spec.key] = error
        elif spec.is_list and not spec.nullable:
            values[spec.key] = list(value or [])
    # The labels and the helper that switches them on belong together.
    helper = user_input.get(CONDITIONAL_ENTITY.key) or None
    if bool(user_input.get(CONDITIONAL_LABELS.key)) != bool(helper):
        errors[CONDITIONAL_ENTITY.key] = "conditional_ignore_incomplete"
    if errors:
        return None, errors
    values[CONDITIONAL_ENTITY.key] = helper
    values[IGNORED_ENTRIES.key] = _existing(user_input, entry_ids)
    return normalize_optional(values), {}


def _existing(values: Mapping[str, Any], entry_ids: Iterable[str]) -> list[str]:
    """The ignored integration entries that still exist."""
    known = set(entry_ids)
    return [entry_id for entry_id in values.get(IGNORED_ENTRIES.key) or [] if entry_id in known]


def current_values(entry: ConfigEntry, entry_ids: Iterable[str]) -> dict[str, Any]:
    """The values the options form shows: options over data, ignored entries that still exist."""
    current = {**entry.data, **entry.options}
    current[IGNORED_ENTRIES.key] = _existing(current, entry_ids)
    return current


def panel_values(entry: ConfigEntry, entry_ids: Iterable[str]) -> dict[str, Any]:
    """`current_values` with the defaults filled in, for every option of the options flow."""
    current = current_values(entry, entry_ids)
    values: dict[str, Any] = {}
    for spec in options():
        if spec.key in current:
            values[spec.key] = current[spec.key]
        elif spec.has_default:
            values[spec.key] = spec.default
        else:
            values[spec.key] = [] if spec.is_list else None
    return values


def panel_schema(entries: Sequence[ConfigEntry]) -> dict[str, Any]:
    """The options form for the panel: one field per option in the order of the forms, with the selector as HA's frontend
    renders it (``Selector.serialize()``, the same shape data-entry flows send), plus the sections."""
    fields = []
    specs = options()
    for spec in specs:
        built = spec.build() if spec.build is not None else _integration_entries(entries)
        field: dict[str, Any] = {
            "name": spec.key,
            "required": spec.required,
            "section": spec.section,
            "nullable": spec.nullable,
            "list": spec.is_list,
            "selector": built.serialize()["selector"],
        }
        if spec.has_default:
            field["default"] = spec.default
        fields.append(field)
    return {
        "schema": fields,
        "sections": [
            {
                "id": section,
                "keys": [s.key for s in specs if s.section == section],
            }
            for section in SECTIONS
        ],
    }


OPTIONS_FORMAT = "haghs-options/1"


def options_payload(entry: ConfigEntry, entries: Sequence[ConfigEntry]) -> dict[str, Any]:
    """What the panel's settings read (`haghs-options/1`): the values, the fields and the sections."""
    values = panel_values(entry, [other.entry_id for other in entries])
    return {"format": OPTIONS_FORMAT, "values": values, **panel_schema(entries)}


def option(key: str) -> OptionSpec:
    """One option by its key."""
    return next(spec for spec in options() if spec.key == key)
