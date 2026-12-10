"""One table of HAGHS options: it builds the setup and options flow forms, the panel's settings schema, and the one
validation both entry points use (SPEC C).

The order of the table is the order of the forms. A new option is one row here; the flow, the panel and the
validation follow from it.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import UnitOfTime
from homeassistant.helpers import selector

from .const import (
    BACKUP_EXTERNAL_DOMAINS,
    BACKUP_EXTERNAL_MAX_AGE_DAYS_MAX,
    CONDITIONAL_IGNORE_DOMAINS,
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_BACKUP_OUTSIDE_HA,
    CONF_BATTERY_GRACE_MINUTES,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_CPU_SENSOR,
    CONF_DB_SENSOR,
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    CONF_IGNORED_INTEGRATION_ENTRIES,
    CONF_RAM_SENSOR,
    CONF_SHOW_PANEL_IN_SIDEBAR,
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STALE_WATCH_LABELS,
    CONF_STORAGE_TYPE,
    CONF_UPDATE_INTERVAL,
    CONF_ZOMBIE_GRACE_MINUTES,
    DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    DEFAULT_BATTERY_GRACE_MINUTES,
    DEFAULT_SHOW_PANEL_IN_SIDEBAR,
    DEFAULT_STALE_THRESHOLD_HOURS,
    DEFAULT_STORAGE_TYPE,
    DEFAULT_UPDATE_INTERVAL,
    DEFAULT_ZOMBIE_GRACE_MINUTES,
    STALE_THRESHOLD_MAX_HOURS,
    STORAGE_TYPES,
)

Flow = Literal["setup", "options"]
Section = Literal["ignore", "zombies_stale", "backup", "measurement", "integrations", "panel"]
SECTIONS: tuple[Section, ...] = (
    "ignore",
    "zombies_stale",
    "backup",
    "measurement",
    "integrations",
    "panel",
)
_NO_DEFAULT = object()
_BOTH: frozenset[Flow] = frozenset({"setup", "options"})
_OPTIONS: frozenset[Flow] = frozenset({"options"})


def _sensor() -> Any:
    return selector.EntitySelector(selector.EntitySelectorConfig(filter={"domain": "sensor"}))


def _labels() -> Any:
    return selector.LabelSelector(selector.LabelSelectorConfig(multiple=True))


def _number(low: int, high: int, unit: str) -> Callable[[], Any]:
    def build() -> Any:
        return selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=low,
                max=high,
                step=1,
                unit_of_measurement=unit,
                mode=selector.NumberSelectorMode.BOX,
            )
        )

    return build


def _storage_type() -> Any:
    return selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=STORAGE_TYPES, mode=selector.SelectSelectorMode.DROPDOWN
        )
    )


def _patterns() -> Any:
    return selector.TextSelector(selector.TextSelectorConfig(multiple=True))


def _conditional_helper() -> Any:
    return selector.EntitySelector(
        selector.EntitySelectorConfig(filter={"domain": list(CONDITIONAL_IGNORE_DOMAINS)})
    )


def _backup_sensor() -> Any:
    return selector.EntitySelector(
        selector.EntitySelectorConfig(
            filter=[
                {"domain": "sensor", "device_class": "timestamp"},
                {"domain": "input_datetime"},
            ]
        )
    )


def _boolean() -> Any:
    return selector.BooleanSelector()


@dataclass(frozen=True)
class OptionSpec:
    """One option: where it is shown and how it is checked.

    ``nullable``: the user must be able to clear it; an empty value is stored as None (or [] for ``is_list``) so the
    ``{**data, **options}`` merge never brings back the value from the entry data.
    """

    key: str
    section: Section
    build: Callable[[], Any] | None
    default: Any = _NO_DEFAULT
    required: bool = False
    nullable: bool = False
    is_list: bool = False
    flows: frozenset[Flow] = _BOTH

    @property
    def has_default(self) -> bool:
        """Whether the form fills an empty field with a default."""
        return self.default is not _NO_DEFAULT


OPTIONS: tuple[OptionSpec, ...] = (
    OptionSpec(CONF_CPU_SENSOR, "measurement", _sensor, nullable=True),
    OptionSpec(CONF_RAM_SENSOR, "measurement", _sensor, nullable=True),
    OptionSpec(
        CONF_STORAGE_TYPE, "measurement", _storage_type, default=DEFAULT_STORAGE_TYPE, required=True
    ),
    OptionSpec(CONF_IGNORE_LABELS, "ignore", _labels, nullable=True, is_list=True),
    OptionSpec(CONF_IGNORE_PATTERNS, "ignore", _patterns, nullable=True, is_list=True),
    OptionSpec(CONF_DB_SENSOR, "measurement", _sensor, nullable=True),
    OptionSpec(
        CONF_STALE_THRESHOLD_HOURS,
        "zombies_stale",
        _number(1, STALE_THRESHOLD_MAX_HOURS, UnitOfTime.HOURS),
        default=DEFAULT_STALE_THRESHOLD_HOURS,
        flows=_OPTIONS,
    ),
    OptionSpec(CONF_STALE_WATCH_LABELS, "zombies_stale", _labels, is_list=True, flows=_OPTIONS),
    OptionSpec(CONF_CONDITIONAL_IGNORE_LABELS, "ignore", _labels, is_list=True, flows=_OPTIONS),
    OptionSpec(CONF_CONDITIONAL_IGNORE_ENTITY, "ignore", _conditional_helper, flows=_OPTIONS),
    OptionSpec(
        CONF_UPDATE_INTERVAL,
        "measurement",
        _number(10, 3600, UnitOfTime.SECONDS),
        default=DEFAULT_UPDATE_INTERVAL,
        flows=_OPTIONS,
    ),
    OptionSpec(
        CONF_ZOMBIE_GRACE_MINUTES,
        "zombies_stale",
        _number(1, 240, UnitOfTime.MINUTES),
        default=DEFAULT_ZOMBIE_GRACE_MINUTES,
        flows=_OPTIONS,
    ),
    OptionSpec(
        CONF_BATTERY_GRACE_MINUTES,
        "zombies_stale",
        _number(1, 240, UnitOfTime.MINUTES),
        default=DEFAULT_BATTERY_GRACE_MINUTES,
        flows=_OPTIONS,
    ),
    # Backup Health v2.6 (#254): backups made outside Home Assistant.
    OptionSpec(
        CONF_BACKUP_EXTERNAL_SENSOR, "backup", _backup_sensor, nullable=True, flows=_OPTIONS
    ),
    OptionSpec(
        CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
        "backup",
        _number(1, BACKUP_EXTERNAL_MAX_AGE_DAYS_MAX, "d"),
        default=DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS,
        flows=_OPTIONS,
    ),
    OptionSpec(CONF_BACKUP_OUTSIDE_HA, "backup", _boolean, default=False, flows=_OPTIONS),
    OptionSpec(
        CONF_SHOW_PANEL_IN_SIDEBAR,
        "panel",
        _boolean,
        default=DEFAULT_SHOW_PANEL_IN_SIDEBAR,
        flows=_OPTIONS,
    ),
    # The choices are the config entries of this instance, built per form.
    OptionSpec(
        CONF_IGNORED_INTEGRATION_ENTRIES,
        "integrations",
        None,
        nullable=True,
        is_list=True,
        flows=_OPTIONS,
    ),
)
_BY_KEY: dict[str, OptionSpec] = {spec.key: spec for spec in OPTIONS}
# The CPU/RAM fields on their own: the repair flow for "CPU/RAM not measured" shows just these (#123).
FALLBACK_SENSORS_SCHEMA: dict[str, Any] = {
    key: _BY_KEY[key].build()
    for key in (CONF_CPU_SENSOR, CONF_RAM_SENSOR)  # type: ignore[misc]
}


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


def build_schema(flow: Flow, entries: Sequence[ConfigEntry] = ()) -> vol.Schema:
    """The form of the setup or the options flow, in table order."""
    fields: dict[Any, Any] = {}
    for spec in OPTIONS:
        if flow not in spec.flows:
            continue
        marker = vol.Required if spec.required else vol.Optional
        key = (
            marker(spec.key)
            if spec.default is _NO_DEFAULT
            else marker(spec.key, default=spec.default)
        )
        fields[key] = spec.build() if spec.build is not None else _integration_entries(entries)
    return vol.Schema(fields)


def normalize_optional(user_input: dict[str, Any]) -> dict[str, Any]:
    """Store every clearable field as an explicit None / [] (see `OptionSpec.nullable`)."""
    for spec in OPTIONS:
        if spec.nullable and user_input.get(spec.key) in (None, "", []):
            user_input[spec.key] = [] if spec.is_list else None
    return user_input


def _whole_number_in(value: Any, low: int, high: int) -> bool:
    return (
        not isinstance(value, bool)
        and isinstance(value, (int, float))
        and low <= value <= high
        and value == int(value)
    )


def validate_options(
    user_input: Mapping[str, Any], entry_ids: Iterable[str]
) -> tuple[dict[str, Any] | None, dict[str, str]]:
    """Check a submitted options form: (the values to store, None) or (None, the errors per field).

    The same checks for the options flow and the panel; the error keys are the flow's translation keys.
    """
    errors: dict[str, str] = {}
    threshold = user_input.get(CONF_STALE_THRESHOLD_HOURS, DEFAULT_STALE_THRESHOLD_HOURS)
    if not _whole_number_in(threshold, 1, STALE_THRESHOLD_MAX_HOURS):
        errors[CONF_STALE_THRESHOLD_HOURS] = "invalid_stale_threshold"
    max_age = user_input.get(
        CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS, DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS
    )
    if not _whole_number_in(max_age, 1, BACKUP_EXTERNAL_MAX_AGE_DAYS_MAX):
        errors[CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS] = "invalid_backup_max_age"
    external = user_input.get(CONF_BACKUP_EXTERNAL_SENSOR) or None
    if external is not None and external.split(".", 1)[0] not in BACKUP_EXTERNAL_DOMAINS:
        errors[CONF_BACKUP_EXTERNAL_SENSOR] = "invalid_backup_sensor"
    labels = list(user_input.get(CONF_CONDITIONAL_IGNORE_LABELS) or [])
    helper = user_input.get(CONF_CONDITIONAL_IGNORE_ENTITY) or None
    if bool(labels) != bool(helper):
        errors[CONF_CONDITIONAL_IGNORE_ENTITY] = "conditional_ignore_incomplete"
    if errors:
        return None, errors
    known = set(entry_ids)
    values = dict(user_input)
    values[CONF_CONDITIONAL_IGNORE_LABELS] = labels
    values[CONF_CONDITIONAL_IGNORE_ENTITY] = helper
    values[CONF_STALE_THRESHOLD_HOURS] = int(threshold)
    values[CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS] = int(max_age)
    values[CONF_STALE_WATCH_LABELS] = list(user_input.get(CONF_STALE_WATCH_LABELS) or [])
    values[CONF_IGNORED_INTEGRATION_ENTRIES] = [
        entry_id
        for entry_id in user_input.get(CONF_IGNORED_INTEGRATION_ENTRIES) or []
        if entry_id in known
    ]
    return normalize_optional(values), {}


def current_values(entry: ConfigEntry, entry_ids: Iterable[str]) -> dict[str, Any]:
    """The values the options form shows: options over data, ignored entries that still exist."""
    known = set(entry_ids)
    current = {**entry.data, **entry.options}
    current[CONF_IGNORED_INTEGRATION_ENTRIES] = [
        entry_id
        for entry_id in current.get(CONF_IGNORED_INTEGRATION_ENTRIES) or []
        if entry_id in known
    ]
    return current


def panel_values(entry: ConfigEntry, entry_ids: Iterable[str]) -> dict[str, Any]:
    """`current_values` with the defaults filled in, for every option of the options flow."""
    current = current_values(entry, entry_ids)
    values: dict[str, Any] = {}
    for spec in OPTIONS:
        if "options" not in spec.flows:
            continue
        if spec.key in current:
            values[spec.key] = current[spec.key]
        elif spec.default is not _NO_DEFAULT:
            values[spec.key] = spec.default
        else:
            values[spec.key] = [] if spec.is_list else None
    return values


def panel_schema(entries: Sequence[ConfigEntry]) -> dict[str, Any]:
    """The options form for the panel: one field per option in table order, with the selector as HA's frontend
    renders it (``Selector.serialize()``, the same shape data-entry flows send), plus the sections."""
    fields = []
    for spec in OPTIONS:
        if "options" not in spec.flows:
            continue
        built = spec.build() if spec.build is not None else _integration_entries(entries)
        field: dict[str, Any] = {
            "name": spec.key,
            "required": spec.required,
            "section": spec.section,
            "nullable": spec.nullable,
            "list": spec.is_list,
            "selector": built.serialize()["selector"],
        }
        if spec.default is not _NO_DEFAULT:
            field["default"] = spec.default
        fields.append(field)
    return {
        "schema": fields,
        "sections": [
            {
                "id": section,
                "keys": [s.key for s in OPTIONS if s.section == section and "options" in s.flows],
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
    """The table row of one option."""
    return _BY_KEY[key]
