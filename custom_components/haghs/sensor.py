"""HAGHS Sensor — CoordinatorEntity backed by HaghsDataUpdateCoordinator."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DEFAULT_NAME
from .coordinator import HaghsConfigEntry, HaghsDataUpdateCoordinator
from .cycle import published


async def async_setup_entry(
    hass: HomeAssistant,
    entry: HaghsConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up HAGHS sensor from a config entry."""
    async_add_entities([HaghsSensor(entry.runtime_data, entry)])


# HA declares available, native_value and extra_state_attributes as cached properties through its metaclass;
# overriding them with @property is the documented integration pattern, so pyright's override check is a false alarm.
class HaghsSensor(CoordinatorEntity[HaghsDataUpdateCoordinator], SensorEntity):  # pyright: ignore[reportIncompatibleVariableOverride]
    """Representation of the HAGHS Sensor."""

    # Capped lists and per-entity maps stay out of recorder history: together they can exceed the recorder's 16 KB
    # attribute limit, and HA then stores no attributes at all. Their counts and breakdowns stay recorded; the current
    # values stay in the state.
    _unrecorded_attributes = frozenset(item.name for item in published() if not item.recorded)

    def __init__(
        self,
        coordinator: HaghsDataUpdateCoordinator,
        entry: ConfigEntry,
    ) -> None:
        """Initialize the sensor."""
        super().__init__(coordinator)
        self._attr_name = DEFAULT_NAME
        self._attr_unique_id = f"{entry.entry_id}_score"
        self._attr_icon = "mdi:shield-check"
        self._attr_native_unit_of_measurement = "%"
        # Long-term statistics (mean, min, max) beyond the recorder history.
        self._attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def native_value(self) -> int | None:  # pyright: ignore[reportIncompatibleVariableOverride]
        """Return the current health score."""
        if self.coordinator.data is None:
            return None
        return self.coordinator.data["global_score"]

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:  # pyright: ignore[reportIncompatibleVariableOverride]
        """Return detailed score breakdown as attributes."""
        if self.coordinator.data is None:
            return None
        data = self.coordinator.data
        return {key: value for key, value in data.items() if key != "global_score"}
