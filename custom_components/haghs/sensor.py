"""HAGHS Sensor — CoordinatorEntity backed by HaghsDataUpdateCoordinator."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DEFAULT_NAME, REC_FLAG_KEYS
from .coordinator import HaghsConfigEntry, HaghsDataUpdateCoordinator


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

    # Capped lists and per-entity maps stay out of recorder history: together they can exceed
    # the recorder's 16 KB attribute limit, and HA then stores no attributes at all. Their counts
    # and breakdowns stay recorded; the current values stay in the state.
    # recommendation_keys only mirrors the recorded recommendations text, so it stays out too.
    _unrecorded_attributes = frozenset(
        {
            "stale_candidates",
            "stale_watch_entities",
            "zombie_since",
            "zombie_reasons",
            "zombie_entities",
            "unregistered_entities",
            "dead_devices",
            "dead_device_ids",
            "repairs",
            "pending_updates",
            "integration_unhealthy_entries",
            "empty_devices",
            "empty_device_ids",
            "backup_last_success",
            "backup_age_hours",
            "backup_missing_since",
            "backup_external_last_success",
            "backup_external_age_hours",
            "recommendation_keys",
        }
    )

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
        return {
            "hardware_score": data["hardware_score"],
            "application_score": data["application_score"],
            "score_deductions": data["score_deductions"],
            "stale_candidate_count": data["stale_candidate_count"],
            "stale_candidates": data["stale_candidates"],
            "stale_watch_count": data["stale_watch_count"],
            "stale_watch_entities": data["stale_watch_entities"],
            "stale_penalty": data["stale_penalty"],
            "stale_threshold_hours": data["stale_threshold_hours"],
            "zombie_count": data["zombie_count"],
            "zombie_entities": data["zombie_entities"],
            "zombie_count_per_domain": data["zombie_count_per_domain"],
            "zombie_count_per_integration": data["zombie_count_per_integration"],
            "zombie_since": data["zombie_since"],
            "zombie_count_per_reason": data["zombie_count_per_reason"],
            "zombie_reasons": data["zombie_reasons"],
            "unregistered_count": data["unregistered_count"],
            "unregistered_entities": data["unregistered_entities"],
            "unregistered_count_per_domain": data["unregistered_count_per_domain"],
            "dead_device_count": data["dead_device_count"],
            "dead_devices": data["dead_devices"],
            "dead_device_ids": data["dead_device_ids"],
            "empty_device_count": data["empty_device_count"],
            "empty_devices": data["empty_devices"],
            "empty_device_ids": data["empty_device_ids"],
            "backup_source": data["backup_source"],
            "backup_status": data["backup_status"],
            "backup_last_success": data["backup_last_success"],
            "backup_age_hours": data["backup_age_hours"],
            "backup_max_age_hours": data["backup_max_age_hours"],
            "backup_missing_since": data["backup_missing_since"],
            "backup_external_last_success": data["backup_external_last_success"],
            "backup_external_age_hours": data["backup_external_age_hours"],
            "backup_external_max_age_hours": data["backup_external_max_age_hours"],
            "db_size_mb": data["db_size_mb"],
            "psi_available": data["psi_available"],
            "cpu_ram_source": data["cpu_ram_source"],
            "recorder_keep_days": data["recorder_keep_days"],
            "recorder_filter_active": data["recorder_filter_active"],
            "conditional_ignore_active": data["conditional_ignore_active"],
            "integration_unhealthy_count": data["integration_unhealthy_count"],
            "integration_unhealthy_entries": data["integration_unhealthy_entries"],
            "config_audit_bonus": data["config_audit_bonus"],
            "repair_count": data["repair_count"],
            "repairs": data["repairs"],
            "pending_updates": data["pending_updates"],
            "recommendations": data["recommendations"],
            "recommendation_keys": data["recommendation_keys"],
            "pillar_fallback_count": data["pillar_fallback_count"],
            "pillar_fallbacks": data["pillar_fallbacks"],
            "update_cycle_failed": data["update_cycle_failed"],
            **{k: data[k] for k in REC_FLAG_KEYS},
        }
