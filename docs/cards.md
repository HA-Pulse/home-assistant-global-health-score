[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Dashboard cards

Installation, entity ID and the Lite vs. Pro comparison. The card configurations are [docs/cards/lite.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/lite.yaml) and [docs/cards/pro.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/pro.yaml): open the file, copy its content into a manual card (Edit dashboard → Add card → Manual; see the [dashboard docs](https://www.home-assistant.io/dashboards/cards/)).

## UI Integration

HAGHS provides all data as sensor attributes. The dashboard cards below are Lovelace configurations, keeping a clean separation between backend (sensor) and frontend (UI); since v2.6.0 HAGHS also brings its own page, see [The HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md). It shows the score and, for administrators, holds the HAGHS settings (the gear of the integration opens them, see [Settings](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#settings)), recalculates on request and, after a confirmation, can ignore or disable a zombie entity and undo that (see [Actions](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#actions)), delete a zombie entity or device, install an update or start a backup (see [Delete, install, back up](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#delete-install-back-up)).

Below are two ready-to-use card configurations:

Both configurations are wired to the entity ID `sensor.system_ha_global_health_score`. If your sensor has a different ID (the ID comes from the sensor name "System: HA - Global Health Score"; it differs when you renamed the entity or another entity already had that ID), replace it everywhere it appears: the `entity:` line of the gauge card and the `{% set e = ... %}` line at the top of each markdown card.

Both cards leave out the recommendation lines they already show as a linked status line; they find them by the sensor attribute `recommendation_keys` (HAGHS v2.6.0 or newer; with an older HAGHS they show every line). A card copied from HAGHS v2.5 or older shows these lines twice from v2.6.0 on: copy the card again.

A link to a single entity opens its more-info dialog directly on Home Assistant 2026.9 to 2026.12 (checked in a browser before each release). On 2026.6, the oldest supported version, the same link opens the entity list without the dialog; 2026.7 and 2026.8 were not checked. All other card links behaved the same on all checked versions.

### HAGHS Lite v1.4 (Quick Check)

A compact card for a fast overview, score, sub-scores, and actionable links.

<img width="492" height="403" alt="HAGHS Lite v1.4 dashboard card" src="https://raw.githubusercontent.com/HA-Pulse/home-assistant-global-health-score/main/docs/images/dashboard-lite.png" />

Configuration: [docs/cards/lite.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/lite.yaml)

### HAGHS Pro v1.4 (Command Center)

A comprehensive dashboard with full score breakdown, grouped zombies, database monitoring, recorder health, and deep-links.

<img width="328" height="1165" alt="HAGHS Pro v1.4 dashboard card" src="https://raw.githubusercontent.com/HA-Pulse/home-assistant-global-health-score/main/docs/images/dashboard-pro.png" />

Configuration: [docs/cards/pro.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/pro.yaml)

### Lite vs. Pro Comparison

| Feature | Lite | Pro |
|---|:---:|:---:|
| Gauge with score | Yes | Yes |
| Hardware / Application score | One line | One line + live formula |
| Calculation failure (failed pillar, failed update cycle) | Status line | Status line |
| Conditional ignore labels active | No | Status line |
| Advisor recommendations (CPU, RAM, I/O, ...) | Inline | Dedicated card |
| Pending updates (by name) | Count + link | Full list + deep-link |
| Stale backup | Status line + link | Status line + link |
| No backup detected, no automatic backup schedule, no successful automatic backup reported, or a silent external backup sensor (links to the HAGHS options) | Status line + link | Status line + link |
| Zombie details | Count by reason + link | Grouped by domain, reason and "for" per entity, breakdown by reason and integration |
| Stale reporting (watched and passive) | Advisor line (watched only) | Watched list with a link per entity, passive list expandable |
| Repairs & unhealthy integrations | Count + link | Count + list + deep-link per integration |
| Dead devices (informational) | Count + link | Expandable list, link per device |
| Empty devices (informational) | Count + link | Expandable list, link per device |
| Unregistered entities (informational) | No | Expandable list, link per entity |
| Config-Audit bonus (earned) | No | Yes |
| Database size + warning | Warning line | Yes |
| Recorder health (purge + filter) | Tips + docs link | Yes + docs link |
| Metric source (PSI vs. Classic, CPU/RAM not measured) | Yes (detailed) | Yes (detailed) |
| Deep-links to HA settings | Yes | Yes |

## The HAGHS panel

The HAGHS panel has its own page: [docs/panel.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
