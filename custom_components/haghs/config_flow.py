"""Config flow and options flow for HAGHS integration."""

from __future__ import annotations

from typing import Any

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from .checks.hardware.psi import async_read_psi
from .checks.hardware.storage import async_storage_type
from .const import (
    _CONFIG_VERSION,
    CONF_IGNORE_LABELS,
    CONF_IGNORED_INTEGRATION_ENTRIES,
    CONF_STORAGE_TYPE,
    DEFAULT_IGNORE_LABEL_NAME,
    DOMAIN,
    SYSTEM_MONITOR_UNIQUE_IDS,
)
from .options_schema import (
    build_schema,
    current_values,
    normalize_optional,
    setup_schema,
    sorted_entries,
    validate_options,
)


def system_monitor_suggestion(hass: HomeAssistant) -> dict[str, str]:
    """System Monitor's processor and memory use sensors, as suggested CPU/RAM fields.

    Only a suggestion for a form the user submits; HAGHS never writes it into the options by itself (#123,
    DEVELOPMENT_GUIDELINES "Setup & Configuration"). The registry key (domain, platform, unique id) is unique.
    """
    registry = er.async_get(hass)
    found = {}
    for option, unique_id in SYSTEM_MONITOR_UNIQUE_IDS.items():
        entity_id = registry.async_get_entity_id("sensor", "systemmonitor", unique_id)
        entry = registry.async_get(entity_id) if entity_id else None
        if entry is not None and entry.disabled_by is None:
            found[option] = entity_id
    return found


def _ensure_default_label(hass) -> str | None:
    """Ensure the default ignore label exists and return its label_id."""
    label_reg = lr.async_get(hass)
    for label_id, label_entry in label_reg.labels.items():
        if label_entry.name.lower() == DEFAULT_IGNORE_LABEL_NAME.lower():
            return label_id
    try:
        created = label_reg.async_create(DEFAULT_IGNORE_LABEL_NAME)
        return created.label_id
    except ValueError:
        for label_id, label_entry in label_reg.labels.items():
            if label_entry.name.lower() == DEFAULT_IGNORE_LABEL_NAME.lower():
                return label_id
    return None


class HaghsConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle a config flow for HAGHS."""

    VERSION = _CONFIG_VERSION.major
    MINOR_VERSION = _CONFIG_VERSION.minor

    @staticmethod
    def async_get_options_flow(
        config_entry: config_entries.ConfigEntry,
    ) -> HaghsOptionsFlowHandler:
        """Return the options flow handler."""
        return HaghsOptionsFlowHandler(config_entry)

    async def async_step_user(
        self, user_input: dict[str, str] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Handle the initial step."""

        if user_input is not None:
            label = _ensure_default_label(self.hass)
            return self.async_create_entry(
                title="Global Health Score",
                data=normalize_optional(
                    {**user_input, CONF_IGNORE_LABELS: [label] if label else []}
                ),
                description_placeholders={"panel_url": "/haghs"},
            )
        psi = await async_read_psi(self.hass)
        suggested: dict[str, Any] = {} if psi.available else system_monitor_suggestion(self.hass)
        if storage := await async_storage_type(self.hass):
            suggested[CONF_STORAGE_TYPE] = storage
        return self.async_show_form(
            step_id="user",
            # Two voluptuous type sources (stub and package) in the environment; same class at runtime.
            data_schema=self.add_suggested_values_to_schema(
                setup_schema(psi.available),  # pyright: ignore[reportArgumentType]
                suggested,
            ),
        )


class HaghsOptionsFlowHandler(config_entries.OptionsFlow):
    """Handle HAGHS options — storage type, ignore label, update interval."""

    def __init__(self, config_entry: config_entries.ConfigEntry) -> None:
        """Initialize options flow."""
        self._config_entry = config_entry

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Manage the options."""
        entries = sorted_entries(self.hass.config_entries.async_entries())
        entry_ids = {entry.entry_id for entry in entries}
        errors: dict[str, str] = {}
        if user_input is not None:
            values, errors = validate_options(user_input, entry_ids)
            if values is not None:
                return self.async_create_entry(title="", data=values)

        # Current values: options take priority, then data, then defaults
        current = current_values(self._config_entry, entry_ids)
        if user_input is not None:
            current.update(user_input)
        current[CONF_IGNORED_INTEGRATION_ENTRIES] = [
            entry_id
            for entry_id in current.get(CONF_IGNORED_INTEGRATION_ENTRIES) or []
            if entry_id in entry_ids
        ]
        psi = await async_read_psi(self.hass)
        schema = build_schema(entries)

        if not psi.available:
            for option, entity_id in system_monitor_suggestion(self.hass).items():
                if not current.get(option):
                    current[option] = entity_id
        return self.async_show_form(
            step_id="init",
            errors=errors,
            description_placeholders={
                # `?entry=`: a bare `?config_entry=` is Home Assistant's gear link, which opens Settings.
                "panel_url": f"/haghs?entry={self._config_entry.entry_id}"
            },
            # Two voluptuous type sources (stub and package) in the environment; same class at runtime.
            data_schema=self.add_suggested_values_to_schema(
                schema,  # pyright: ignore[reportArgumentType]
                current,
            ),
        )
