[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Dashboard cards

Installation, entity ID and what the card shows; the HAGHS panel, where its links lead, has its own page: [The HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md). The card configuration is [docs/cards/lite.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/lite.yaml): open the file, copy its content into a manual card (Edit dashboard → Add card → Manual; see the [dashboard docs](https://www.home-assistant.io/dashboards/cards/)).

## UI Integration

HAGHS provides all data as sensor attributes. The dashboard card below is a Lovelace configuration: the sensor computes, the card only shows; since v2.6.0 HAGHS also brings its own page, see [The HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md). It shows the score and, for administrators, holds the HAGHS settings (the gear of a loaded HAGHS entry opens them while the panel is registered, see [Settings](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#settings)), recalculates on request, pauses what is off on purpose (see [Pauses](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#pauses)) and, after a confirmation, can ignore or disable a zombie entity and undo that (see [Actions](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#actions)), delete a zombie entity or device, install an update or start a backup (see [Delete, install, back up](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#delete-install-back-up)).

The card is wired to the entity ID `sensor.system_ha_global_health_score`. If your sensor has a different ID (the ID comes from the sensor name "System: HA - Global Health Score"; it differs when you renamed the entity or another entity already had that ID), replace it everywhere it appears: the `entity:` line of the gauge card and the `{% set e = ... %}` line at the top of the markdown card.

The card shows little on purpose; its links lead into the HAGHS panel: "Open HAGHS" at the top (always shown) and each status line to the matching page (zombies to `/haghs/zombies`, updates to `/haghs/updates`, repairs to `/haghs/repairs`, dead and empty devices to `/haghs/devices`, integration entries and backup to Today, `/haghs`). The panel is for administrators only: on a dashboard for users who are not administrators, show the card only to administrators with Home Assistant's "User" condition (the card's Visibility tab or a conditional card; the Visibility tab is not offered for cards inside a stack, so set it on the whole card).

The card leaves out the recommendation lines it already shows as a status line; it finds them by the sensor attribute `recommendation_keys` (the v1.5 card needs HAGHS v2.6.0 or newer; with an older HAGHS it shows every line and no "System healthy"). A card copied from HAGHS v2.5 or older shows these lines twice from v2.6.0 on: copy the card again.

### HAGHS Lite v1.5 (Quick Check)

A compact card for a fast overview: score, sub-scores, status lines and links into the HAGHS panel.

<img width="492" height="439" alt="HAGHS Lite v1.5 dashboard card" src="https://raw.githubusercontent.com/HA-Pulse/home-assistant-global-health-score/main/docs/images/dashboard-lite.png" />

Configuration: [docs/cards/lite.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/lite.yaml)

### What the card shows

| Shown | How |
|---|---|
| Gauge with score | Yes |
| Hardware / Application score | One line |
| Calculation failure (failed pillar, failed update cycle) | Status line |
| Advisor recommendations (CPU, RAM, I/O, ...) | Inline |
| Pending updates | Count + panel link |
| Stale backup | Status line + panel link |
| No backup detected, no automatic backup schedule, no successful automatic backup reported, or a silent external backup sensor | Status line + panel link |
| Zombies | Count by reason + link to the panel's zombie list |
| Stale reporting (watched) | Advisor line |
| Repairs & unhealthy integrations | Count + panel link |
| Dead devices (informational) | Count + panel link |
| Empty devices (informational) | Count + panel link |
| Database size + warning | Warning line |
| Recorder health (purge + filter) | Tips + docs link |
| Metric source (PSI vs. Classic, CPU/RAM not measured) | Yes (detailed) |

## The HAGHS panel

The HAGHS panel has its own page: [docs/panel.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
