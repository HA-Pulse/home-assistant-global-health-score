[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Dashboard cards

Installation, entity ID, the Lite vs. Pro comparison and the HAGHS panel. The card configurations are [docs/cards/lite.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/lite.yaml) and [docs/cards/pro.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/pro.yaml): open the file, copy its content into a manual card (Edit dashboard → Add card → Manual; see the [dashboard docs](https://www.home-assistant.io/dashboards/cards/)).

## UI Integration

HAGHS provides all data as sensor attributes. The dashboard cards below are Lovelace configurations, keeping a clean separation between backend (sensor) and frontend (UI); since v2.6.0 HAGHS also brings its own read-only page, see [The HAGHS panel](#the-haghs-panel).

Below are two ready-to-use card configurations:

Both configurations are wired to the entity ID `sensor.system_ha_global_health_score`. If your sensor has a different ID (the ID comes from the sensor name "System: HA - Global Health Score"; it differs when you renamed the entity or another entity already had that ID), replace it everywhere it appears: the `entity:` line of the gauge card and the `{% set e = ... %}` line at the top of each markdown card.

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

Since v2.6.0 HAGHS brings its own page at `/haghs`, without a card to install. It shows the score with its band, both pillars with what lowers them (up to four rows per pillar; with more, three rows and "+N more", which opens the rest) and, under "what moves the score", every deduction and bonus with its points, largest first; where you can act, a link opens the matching Home Assistant page (the "no backup detected" row opens the HAGHS integration page), the database and the Config-Audit bonus link to the scoring docs, and the hardware rows and formula adjustments have no link. Notes that cost no points (dead devices, devices without entities, sensors that have not reported for a while and are not watched, entities without a unique ID, CPU/RAM not measured, backup not verified, no backup detected during the 14 days before its points, Core lag ignored by label or pattern) follow without points. The page reads the same score sensor as the cards and changes nothing.

- **Who sees it:** administrators only, like the HAGHS options.
- **Sidebar:** the option **Show HAGHS in the sidebar** (on by default, see [Configuration](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/configuration.md#3-options-flow-runtime-settings)) adds the item "HAGHS". Switched off, the page stays reachable through the link at the top of the HAGHS options or directly at `/haghs`. With several HAGHS entries the item shows while at least one of them has the option on.
- **Several HAGHS entries:** a selector in the top bar switches between them; `/haghs?entry=<entry id>` opens one directly (the older `?config_entry=` still works). A link to an entry that is not loaded says so and links to the integration page; it never shows another entry instead.
- **Light and dark:** colours follow your Home Assistant theme; the gauge arc and the advisor icons use the theme's warning and error colours, the status word below the score is green when healthy, in the theme's warning colour (like the arc) in the attention band and in the text colour in the critical band.
- **Saving options:** saving the HAGHS options reloads the entry; the open page stays, says so for a moment and updates when the entry is back.
- **Removing HAGHS:** the page goes when the last enabled HAGHS entry is deleted or disabled, and comes back when an entry is enabled again.
- **Languages:** English and German. In other languages the panel texts are English for now; names HAGHS already translates, such as the pillar names, keep their translation.
- **Renamed score entity:** the page follows the new entity ID without a restart.
- **Local only:** the page is served by Home Assistant itself and loads nothing from the internet.
