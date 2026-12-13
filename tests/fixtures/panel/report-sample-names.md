# HAGHS report

## Summary

- global score: 81/100
- hardware: 97.5/100
- application: 70/100
- formula: (97.5 × 0.4) + (70 × 0.6) → 81
- computed at: 2026-12-09T04:00:00-08:00
- zombies: 4 of 64 entities
- pending updates: 1
- backup: user_confirmed
- versions: HAGHS 0.0.0-fixture, Home Assistant 2026.11.0
- names anonymized: no

## What moves the score

| source | pillar | points | count |
|---|---|---|---|
| cpu | hardware | -2.5 | - |
| zombies | application | -20 | 4 |
| updates | application | -5 | 1 |
| repairs | application | -5 | 1 |

- informational, no points: dead_devices 2, empty_devices 0, unregistered 0, stale_candidates 0

## What helps most

| source | pillar | points | gain | score after | blocked by |
|---|---|---|---|---|---|
| zombies | application | -20 | +12 | 93 | - |
| repairs | application | -5 | +3 | 84 | - |
| updates | application | -5 | +3 | 84 | - |
| cpu | hardware | -2.5 | +1 | 82 | - |

- all together: +19 to 100

## Zombies

- total: 4 of 64 entities
- device Smart Plug: 3, gain +5
- device Desk Lamp: 1, gain 0 (blocked by penalty_cap)
- `light.desk_lamp` light.desk_lamp (integration test_platform, device Desk Lamp, area -): integration_not_loaded since 2026-12-09T02:00:00-08:00
- `sensor.smart_plug_energy` sensor.smart_plug_energy (integration test_platform, device Smart Plug, area Kitchen): integration_not_loaded since 2026-12-09T02:00:00-08:00
- `sensor.smart_plug_power` sensor.smart_plug_power (integration test_platform, device Smart Plug, area Kitchen): integration_not_loaded since 2026-12-09T02:00:00-08:00
- `sensor.smart_plug_voltage` sensor.smart_plug_voltage (integration test_platform, device Smart Plug, area Kitchen): integration_not_loaded since 2026-12-09T02:00:00-08:00

## Excluded

- none

## Coverage

| check | status | detail |
|---|---|---|
| cpu | measured | psi |
| ram | measured | psi |
| io | measured | psi |
| disk | measured | sd-card |
| power | not_measured | - |
| zombies | measured | 64 |
| integrations | measured | - |
| backup | measured | none |
| updates | measured | - |
| database | measured | auto |
| repairs | measured | - |
| stale | off | 24 |
| dead_devices | measured | - |
| empty_devices | measured | - |
| zombie_reasons | measured | - |

## Notes for AI

- HAGHS computed these scores with its published formula. Do not recompute or reweight them; explain them.
- Dead devices, empty devices, entities without a unique ID, sensors that have not reported for a while and notes without points only inform; they do not change the score.
- A zombie is an entity that stayed unavailable past the grace period (in device domains such as lights or switches also unknown). It is not an order to delete it: the device may be offline, asleep or out of battery.
- Prefer disabling an entity over deleting it: disabling can be undone, deleting cannot.
- Never advise removing an integration that a device still uses.
- Before advising an update, check its release notes for breaking changes.
- This report contains no passwords, tokens or other secrets.

## Data

```json
{
 "format": "haghs-report/1",
 "generated_at": "2026-12-09T04:00:00-08:00",
 "anonymized": false,
 "versions": {
  "haghs": "0.0.0-fixture",
  "home_assistant": "2026.11.0"
 },
 "computed_at": "2026-12-09T04:00:00-08:00",
 "scores": {
  "global": 81,
  "hardware": 97.5,
  "application": 70
 },
 "formula": "(97.5 × 0.4) + (70 × 0.6) → 81",
 "score_deductions": [
  {
   "source": "cpu",
   "pillar": "hardware",
   "points": -2.5,
   "count": null
  },
  {
   "source": "zombies",
   "pillar": "application",
   "points": -20,
   "count": 4
  },
  {
   "source": "updates",
   "pillar": "application",
   "points": -5,
   "count": 1
  },
  {
   "source": "repairs",
   "pillar": "application",
   "points": -5,
   "count": 1
  }
 ],
 "informational": {
  "dead_devices": 2,
  "empty_devices": 0,
  "unregistered": 0,
  "stale_candidates": 0
 },
 "gains": {
  "rows": [
   {
    "source": "zombies",
    "pillar": "application",
    "points": -20,
    "count": 4,
    "volatile": false,
    "gain": 12,
    "score_after": 93,
    "blocked_by": null,
    "blockers": []
   },
   {
    "source": "repairs",
    "pillar": "application",
    "points": -5,
    "count": 1,
    "volatile": false,
    "gain": 3,
    "score_after": 84,
    "blocked_by": null,
    "blockers": []
   },
   {
    "source": "updates",
    "pillar": "application",
    "points": -5,
    "count": 1,
    "volatile": false,
    "gain": 3,
    "score_after": 84,
    "blocked_by": null,
    "blockers": []
   },
   {
    "source": "cpu",
    "pillar": "hardware",
    "points": -2.5,
    "count": null,
    "volatile": true,
    "gain": 1,
    "score_after": 82,
    "blocked_by": null,
    "blockers": []
   }
  ],
  "together": {
   "gain": 19,
   "score_after": 100,
   "blocked_by": null,
   "blockers": []
  },
  "held": []
 },
 "zombies": {
  "total": 4,
  "denominator": 64,
  "truncated": false,
  "items": [
   {
    "entity_id": "light.desk_lamp",
    "name": "light.desk_lamp",
    "domain": "light",
    "integration": "test_platform",
    "device": "Desk Lamp",
    "area": null,
    "reason": "integration_not_loaded",
    "since": "2026-12-09T02:00:00-08:00",
    "group_gain": 0
   },
   {
    "entity_id": "sensor.smart_plug_energy",
    "name": "sensor.smart_plug_energy",
    "domain": "sensor",
    "integration": "test_platform",
    "device": "Smart Plug",
    "area": "Kitchen",
    "reason": "integration_not_loaded",
    "since": "2026-12-09T02:00:00-08:00",
    "group_gain": 5
   },
   {
    "entity_id": "sensor.smart_plug_power",
    "name": "sensor.smart_plug_power",
    "domain": "sensor",
    "integration": "test_platform",
    "device": "Smart Plug",
    "area": "Kitchen",
    "reason": "integration_not_loaded",
    "since": "2026-12-09T02:00:00-08:00",
    "group_gain": 5
   },
   {
    "entity_id": "sensor.smart_plug_voltage",
    "name": "sensor.smart_plug_voltage",
    "domain": "sensor",
    "integration": "test_platform",
    "device": "Smart Plug",
    "area": "Kitchen",
    "reason": "integration_not_loaded",
    "since": "2026-12-09T02:00:00-08:00",
    "group_gain": 5
   }
  ],
  "groups": {
   "device": [
    {
     "name": "Smart Plug",
     "count": 3,
     "gain": 5,
     "blocked_by": null
    },
    {
     "name": "Desk Lamp",
     "count": 1,
     "gain": 0,
     "blocked_by": "penalty_cap"
    }
   ],
   "integration": [
    {
     "name": "test_platform",
     "count": 4,
     "gain": 12,
     "blocked_by": null
    }
   ],
   "area": [
    {
     "name": "Kitchen",
     "count": 3,
     "gain": 5,
     "blocked_by": null
    },
    {
     "name": null,
     "count": 1,
     "gain": 0,
     "blocked_by": "penalty_cap"
    }
   ]
  }
 },
 "exclusions": {
  "counts": {},
  "truncated": false,
  "items": []
 },
 "coverage": [
  {
   "check": "cpu",
   "status": "measured",
   "detail": "psi",
   "reason_key": null
  },
  {
   "check": "ram",
   "status": "measured",
   "detail": "psi",
   "reason_key": null
  },
  {
   "check": "io",
   "status": "measured",
   "detail": "psi",
   "reason_key": null
  },
  {
   "check": "disk",
   "status": "measured",
   "detail": "sd-card",
   "reason_key": null
  },
  {
   "check": "power",
   "status": "not_measured",
   "detail": null,
   "reason_key": "power_not_measured"
  },
  {
   "check": "zombies",
   "status": "measured",
   "detail": 64,
   "reason_key": null
  },
  {
   "check": "integrations",
   "status": "measured",
   "detail": null,
   "reason_key": null
  },
  {
   "check": "backup",
   "status": "measured",
   "detail": "none",
   "reason_key": null
  },
  {
   "check": "updates",
   "status": "measured",
   "detail": null,
   "reason_key": null
  },
  {
   "check": "database",
   "status": "measured",
   "detail": "auto",
   "reason_key": null
  },
  {
   "check": "repairs",
   "status": "measured",
   "detail": null,
   "reason_key": null
  },
  {
   "check": "stale",
   "status": "off",
   "detail": 24,
   "reason_key": "no_watch_labels"
  },
  {
   "check": "dead_devices",
   "status": "measured",
   "detail": null,
   "reason_key": null
  },
  {
   "check": "empty_devices",
   "status": "measured",
   "detail": null,
   "reason_key": null
  },
  {
   "check": "zombie_reasons",
   "status": "measured",
   "detail": null,
   "reason_key": null
  }
 ],
 "updates": [
  {
   "entity_id": "update.zigbee_firmware",
   "title": "Zigbee Firmware",
   "installed": "1.2.0",
   "latest": "1.3.0",
   "counted": true,
   "core": false
  }
 ],
 "backup": {
  "status": "user_confirmed"
 }
}
```
