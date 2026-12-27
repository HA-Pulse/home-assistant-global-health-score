// Generated from the checks (custom_components/haghs/checks) by script/gen_docs.py; do not edit.
// What each flag means: `Source` in checks/base.py.
export const SOURCES = [
  {"name": "cpu", "pillar": "hardware", "averaged": true},
  {"name": "ram", "pillar": "hardware", "averaged": true},
  {"name": "io", "pillar": "hardware", "averaged": true},
  {"name": "disk", "pillar": "hardware", "averaged": true, "serious": true},
  {"name": "power", "pillar": "hardware", "serious": true},
  {"name": "zombies", "pillar": "application", "named": true},
  {"name": "integrations", "pillar": "application", "named": true, "immediate": true},
  {"name": "backup", "pillar": "application", "serious": true},
  {"name": "backup_missing", "pillar": "application", "serious": true, "row": "backup"},
  {"name": "updates", "pillar": "application", "named": true},
  {"name": "core_lag", "pillar": "application"},
  {"name": "database", "pillar": "application"},
  {"name": "repairs", "pillar": "application", "named": true, "immediate": true},
  {"name": "stale", "pillar": "application", "named": true},
  {"name": "config_bonus", "pillar": "application", "bonus": true},
];
