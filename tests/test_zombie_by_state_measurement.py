"""Zombie detection by state (Q1d, variant B): reproduction of the measurement on Deniz' instance.

Source: state/reports/zombie-messung-20261212 (template v1 totals and v2 rows of 2026-12-12,
analyse-deniz.txt). Every domain total is rebuilt, and every unavailable or unknown row with
its ignore label (on the entity or on its device). The 100 Homematic event rows were folded
into two lines by the measurement and are expanded here. The script's result for variant B:
denominator 958, 2 zombies (the two unlabelled device trackers), penalty 2, as today.
"""

from __future__ import annotations

import math
from datetime import timedelta

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import CONF_IGNORE_LABELS
from tests.factories import make_coordinator

MINUTES_SINCE_START = 1519  # every row: unchanged since the last HA start

# TOTALS domain;all of template v1.
TOTALS = {
    "ai_task": 1,
    "alarm_control_panel": 1,
    "automation": 53,
    "binary_sensor": 103,
    "button": 25,
    "camera": 5,
    "climate": 1,
    "conversation": 2,
    "counter": 1,
    "cover": 8,
    "device_tracker": 5,
    "event": 102,
    "image": 8,
    "input_boolean": 4,
    "input_datetime": 9,
    "input_number": 3,
    "input_select": 2,
    "input_text": 4,
    "lawn_mower": 1,
    "light": 13,
    "media_player": 6,
    "notify": 6,
    "number": 42,
    "person": 2,
    "remote": 1,
    "script": 5,
    "select": 48,
    "sensor": 482,
    "stt": 2,
    "sun": 1,
    "switch": 100,
    "timer": 2,
    "tts": 4,
    "update": 64,
    "weather": 1,
    "zone": 1,
}

# ROWS of template v2: (entity_id, state, ignore label on the entity, ignore label on the device).
U, K = STATE_UNAVAILABLE, STATE_UNKNOWN
ROWS: list[tuple[str, str, bool, bool]] = [
    *[
        (f"button.{name}", K, False, False)
        for name in (
            "ccu_anlernmodus_bidcos_rf_aktivieren",
            "ccu_anlernmodus_hmip_rf_aktivieren",
            "ccu_backup_erstellen",
            "galaxy_tab_a9_bewegungsaktivitat_auslosen",
            "galaxy_tab_a9_browser_cache_leeren",
            "galaxy_tab_a9_browser_neu_starten",
            "galaxy_tab_a9_gerat_neu_starten",
            "galaxy_tab_a9_in_den_hintergrund_rucken",
            "galaxy_tab_a9_in_den_vordergrund_rucken",
            "galaxy_tab_a9_start_url_laden",
            "homeassistant_reload",
            "homeassistant_restart",
            "ignore_all_issues",
            "rauchmelder_waschkuche_selftest",
            "smart_plug_minipc_identify",
            "snapmaker_u1_cancel_print",
            "snapmaker_u1_emergency_stop",
            "snapmaker_u1_home_all_axes",
            "snapmaker_u1_home_x_axis",
            "snapmaker_u1_home_y_axis",
            "snapmaker_u1_home_z_axis",
            "snapmaker_u1_pause_print",
            "snapmaker_u1_resume_print",
            "unignore_all_issues",
        )
    ],
    ("device_tracker.galaxy_tab_a9", K, True, False),
    ("device_tracker.iphone", K, False, True),
    ("device_tracker.pixel_10_pro_l", K, False, False),
    ("device_tracker.xiaomi_17", K, False, False),
    *[(f"event.hm_rcv_50_bidcos_rf_ch{index}", K, False, False) for index in range(1, 51)],
    *[(f"event.hmip_rcv_50_hmip_rcv_1_ch{index}", K, False, False) for index in range(1, 51)],
    ("input_text.licht_an_vor_alarm", K, False, False),
    ("media_player.fernsehraum", U, True, False),
    ("notify.galaxy_tab_a9_overlay_nachricht", K, False, False),
    ("notify.galaxy_tab_a9_text_zu_sprache", K, False, False),
    ("notify.iphone", K, False, True),
    ("number.galaxy_tab_a9_bildschirmschoner_helligkeit", K, True, False),
    ("person.deniz", K, False, False),
    ("person.laura", K, False, False),
    *[
        (f"select.{name}", K, True, False)
        for name in (
            "esstischlampe_effect",
            "kuchenspot_links_hinten_effect",
            "kuchenspot_links_vorne_effect",
            "kuchenspot_mitte_hinten_effect",
            "kuchenspot_mitte_vorne_effect",
            "kuchenspot_rechts_hinten_effect",
            "kuchenspot_rechts_vorne_effect",
            "unterschrankbeleuchtung_kuche_effect",
            "wohnzimmerlampe_effect",
            "wohnzimmerlampe_power_on_behavior",
        )
    ],
    ("sensor.galaxy_tab_a9_vordergrund_app", U, True, False),
    *[
        (f"sensor.iphone_{name}", U, False, True)
        for name in (
            "activity",
            "average_active_pace",
            "current_cadence",
            "current_pace",
            "distance",
            "floors_ascended",
            "floors_descended",
            "pressure",
            "steps",
        )
    ],
    *[
        (f"sensor.lichtschalter_{name}_linkquality", U, False, True)
        for name in (
            "kuche_oben",
            "kuche_unten",
            "kucheninsel_links",
            "kucheninsel_rechts",
            "wohnen_oben",
            "wohnen_unten",
        )
    ],
    *[
        (f"sensor.{name}", K, True, False)
        for name in (
            "reolink_duo_review_status",
            "rlc_1212a_review_status",
            "snapmaker_u1_extruder_offset_calibration_temperature",
            "snapmaker_u1_print_eta",
            "snapmaker_u1_stepper_x_temp",
            "snapmaker_u1_stepper_y_temp",
            "zigbee2mqtt_bridge_network_map",
        )
    ],
    ("stt.google_ai_stt", K, False, False),
    ("stt.home_assistant_cloud", K, False, False),
    ("switch.garage_wifi_switch", U, False, True),
    ("tts.google_ai_tts", K, False, False),
]


async def test_deniz_measurement_variant_b(hass: HomeAssistant) -> None:
    """2 zombies (the unlabelled device trackers, unknown) of 958 entities: penalty 2.

    The unknown buttons, events, notify entities and sensors no longer are candidates; the
    excluded domains (person, input_text, stt, tts, automation, update, ...) neither count nor
    dilute. Formula: ceil(2 / 958 * 100 * 7) = ceil(1.46) = 2, the 2 points of today.
    """
    label = lr.async_get(hass).async_create("haghs_ignore").label_id
    owner = MockConfigEntry(domain="test_platform", data={})
    owner.add_to_hass(hass)
    labelled_device = dr.async_get(hass).async_get_or_create(
        config_entry_id=owner.entry_id, identifiers={("t", "labelled")}, name="Labelled"
    )
    dr.async_get(hass).async_update_device(labelled_device.id, labels={label})
    registry = er.async_get(hass)
    since = dt_util.utcnow() - timedelta(minutes=MINUTES_SINCE_START)
    per_domain: dict[str, int] = {}
    for entity_id, state, entity_label, device_label in ROWS:
        domain, object_id = entity_id.split(".", 1)
        per_domain[domain] = per_domain.get(domain, 0) + 1
        registry.async_get_or_create(
            domain,
            "test_platform",
            f"uid_{entity_id}",
            suggested_object_id=object_id,
            device_id=labelled_device.id if device_label else None,
        )
        if entity_label:
            registry.async_update_entity(entity_id, labels={label})
        hass.states.async_set(entity_id, state)
        hass.states.get(entity_id).last_changed = since
    for domain, total in TOTALS.items():  # the rest of each domain works
        for index in range(total - per_domain.get(domain, 0)):
            hass.states.async_set(f"{domain}.working_{index}", "on")
    assert len(hass.states.async_all()) == sum(TOTALS.values())

    coord = make_coordinator(
        hass,
        options={CONF_IGNORE_LABELS: [label]},
        boot_age_minutes=MINUTES_SINCE_START,
    )
    coord._registries_ready = True
    zombie_list, penalty, count, zombie_per_domain, unregistered, *_ = coord._calc_zombies()

    assert zombie_list == ["device_tracker.pixel_10_pro_l", "device_tracker.xiaomi_17"]
    assert (count, zombie_per_domain) == (2, {"device_tracker": 2})
    assert unregistered == []
    assert coord._zombie_denominator == 958
    assert penalty == math.ceil(2 / 958 * 100 * 7) == 2
