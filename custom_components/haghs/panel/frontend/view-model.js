// HAGHS panel: what to draw, from the score sensor's state. Pure functions, no DOM, so `node --test` covers them.
// Every number comes from the sensor; nothing here computes or changes a score.

export const HARDWARE_SOURCES = ["cpu", "ram", "io", "disk", "power", "floor_0"];
export const APPLICATION_SOURCES = [
  "zombies", "integrations", "backup", "backup_missing", "updates", "core_lag", "database", "repairs", "stale",
  "config_bonus", "cap_100", "cap_99", "floor_0",
];
export const TILE_ROWS = 4;
const DOCS = "https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/scoring.md";

// Where the user can act on a source. Internal paths open in the same tab, docs in a new one.
export const LINKS = {
  zombies: "/config/entities",
  integrations: "/config/integrations/dashboard",
  backup: "/config/backup",
  backup_missing: "/config/integrations/integration/haghs", // where external backups are confirmed
  updates: "/config/updates",
  core_lag: "/config/updates",
  database: DOCS,
  repairs: "/config/repairs",
  stale: "/config/entities",
  config_bonus: DOCS,
};

// Sources whose row text depends on `count` (keys panel_row_<source>_one / _other).
const COUNTED = new Set(["zombies", "integrations", "updates", "repairs", "stale"]);

export function band(score) {
  if (typeof score !== "number" || Number.isNaN(score)) return null;
  if (score >= 90) return "healthy";
  if (score >= 75) return "attention";
  return "critical";
}

// "{count} updates pending" with {name} placeholders; a missing key falls back to the key itself.
export function format(texts, key, values = {}) {
  const text = Object.hasOwn(texts, key) ? texts[key] : key;
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
}

function countKey(base, count) {
  return `${base}_${count === 1 ? "one" : "other"}`;
}

export function pointsLabel(points) {
  // U+2212 minus, like the site; a bonus keeps its plus.
  if (points > 0) return `+${points}`;
  return `−${Math.abs(points)}`;
}

export function isExternal(href) {
  return /^https?:\/\//.test(href);
}

function validEntries(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry) => entry && typeof entry.source === "string" && typeof entry.pillar === "string"
      && typeof entry.points === "number" && entry.points !== 0,
  );
}

function sourceOrder(entry) {
  const list = entry.pillar === "hardware" ? HARDWARE_SOURCES : APPLICATION_SOURCES;
  const index = list.indexOf(entry.source);
  return index < 0 ? list.length : index;
}

export function tileRows(entries, pillar, texts) {
  return entries
    .filter((entry) => entry.pillar === pillar)
    .sort((a, b) => sourceOrder(a) - sourceOrder(b))
    .map((entry) => ({
      source: entry.source,
      label: format(texts, `panel_source_${entry.source}`),
      points: entry.points,
      bonus: entry.source === "config_bonus", // a positive floor adjustment is no bonus
    }));
}

// values: placeholders per source, e.g. the dates of "backup_missing".
export function advisorRows(entries, texts, values = {}) {
  // Largest deduction first, bonus last; equal points keep the fixed pillar and source order.
  const ordered = [...entries].sort((a, b) => {
    if ((a.points > 0) !== (b.points > 0)) return a.points > 0 ? 1 : -1;
    if (a.points !== b.points) return a.points - b.points;
    if (a.pillar !== b.pillar) return a.pillar === "hardware" ? -1 : 1;
    return sourceOrder(a) - sourceOrder(b);
  });
  return ordered.map((entry) => {
    const counted = COUNTED.has(entry.source) && typeof entry.count === "number";
    const text = counted
      ? format(texts, countKey(`panel_row_${entry.source}`, entry.count), { count: entry.count })
      : format(texts, `panel_row_${entry.source}`, values[entry.source] ?? {});
    const subtitleKey = entry.pillar === "hardware" && entry.source !== "power" && entry.source !== "floor_0"
      ? "panel_sub_hardware"
      : `panel_sub_${entry.source}`;
    return {
      source: entry.source,
      pillar: entry.pillar,
      tag: `// ${entry.source.replaceAll("_", " ")}`,
      text,
      subtitle: format(texts, subtitleKey),
      points: entry.points,
      chip: format(texts, "panel_points", { points: pointsLabel(entry.points) }),
      bonus: entry.source === "config_bonus", // a positive floor adjustment is no bonus
      href: LINKS[entry.source] ?? null,
    };
  });
}

function count(attributes, key) {
  const value = attributes[key];
  return typeof value === "number" && value > 0 ? value : 0;
}

function deviceLink(ids) {
  return Array.isArray(ids) && ids.length === 1 ? `/config/devices/device/${ids[0]}` : "/config/devices/dashboard";
}

// Overdue sensors that cost no points: a watched one already counts under the "stale" deduction. Taken from the
// lists (capped at 100), so with more than 100 overdue sensors a watched one past the cap may still be counted here.
function unwatchedStale(attributes) {
  const candidates = Array.isArray(attributes.stale_candidates) ? attributes.stale_candidates : [];
  const watched = new Set(Array.isArray(attributes.stale_watch_entities) ? attributes.stale_watch_entities : []);
  const overlap = candidates.filter((entityId) => watched.has(entityId)).length;
  return Math.max(0, count(attributes, "stale_candidate_count") - overlap);
}

function localDay(date, timeZone) {
  // en-CA formats as YYYY-MM-DD, like the repair; an unknown time zone falls back to the browser's.
  const options = { year: "numeric", month: "2-digit", day: "2-digit" };
  try {
    return new Intl.DateTimeFormat("en-CA", { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-CA", options).format(date);
  }
}

// BACKUP_MISSING_LEAD_DAYS of const.py (a test keeps them equal).
export const BACKUP_MISSING_LEAD_DAYS = 14;

// "Backup source silent since {date}", points from {due} (#254): the days of backup_missing_since and
// BACKUP_MISSING_LEAD_DAYS later in Home Assistant's time zone, like the repair. "—" when missing or broken.
export function backupDates(attributes, timeZone) {
  const since = typeof attributes.backup_missing_since === "string" ? new Date(attributes.backup_missing_since) : null;
  if (since === null || Number.isNaN(since.getTime())) return { date: "—", due: "—" };
  return { date: localDay(since, timeZone), due: localDay(new Date(since.getTime() + BACKUP_MISSING_LEAD_DAYS * 86400000), timeZone) };
}

// No backup detected (#254): a dated note during the 14 days before the points, none once the "backup_missing"
// row costs them. Without the time (the first minutes after a start) the note keeps its general text.
function backupNoteSource(source, attributes) {
  if (source !== "backup_unverified") return source;
  if (validEntries(attributes.score_deductions).some((entry) => entry.source === "backup_missing")) return null;
  return typeof attributes.backup_missing_since === "string" ? "backup_missing" : source;
}

// Where a note without points links to.
const NOTE_LINKS = {
  backup_unverified: "/config/backup",
  core_lag_ignored: LINKS.core_lag,
  core_lag_skipped: LINKS.core_lag,
};

// The Core update entity of a skipped Core version (C-2): from the snapshot's exclusion row, else null.
export function skippedCoreEntity(snapshot) {
  const items = Array.isArray(snapshot?.exclusions?.items) ? snapshot.exclusions.items : [];
  const row = items.find((item) => item?.kind === "core_lag_skipped");
  const entityId = row?.undo?.entity_id ?? row?.entity_id;
  return typeof entityId === "string" ? entityId : null;
}

export function noteRows(attributes, texts, timeZone) {
  // Findings that never cost points (informational): no chip.
  const notes = [];
  const counted = [
    ["dead_devices", count(attributes, "dead_device_count"), deviceLink(attributes.dead_device_ids)],
    ["empty_devices", count(attributes, "empty_device_count"), deviceLink(attributes.empty_device_ids)],
    ["stale_candidates", unwatchedStale(attributes), "/config/entities"],
    ["unregistered", count(attributes, "unregistered_count"), "/config/entities"],
  ];
  for (const [source, value, href] of counted) {
    if (value > 0) {
      notes.push({
        source,
        tag: `// ${source.replaceAll("_", " ")}`,
        text: format(texts, countKey(`panel_note_${source}`, value), { count: value }),
        subtitle: format(texts, "panel_sub_note"),
        href,
      });
    }
  }
  // rec_core_lag_ignored (#256): the Core lag an ignore label or pattern switched off, so the 20 points do not
  // vanish silently; it links to the updates page. rec_core_lag_skipped (C-2): the same for a Core version the
  // user skipped in Home Assistant.
  const flags = ["rec_cpu_ram_unmeasured", "rec_backup_unverified", "rec_core_lag_ignored", "rec_core_lag_skipped"];
  for (const flag of flags) {
    if (attributes[flag] === true) {
      const source = backupNoteSource(flag.slice(4), attributes);
      if (source === null) continue;
      const missing = source === "backup_missing";
      notes.push({
        source,
        tag: `// ${source.replaceAll("_", " ")}`,
        text: format(texts, `panel_note_${source}`, missing ? backupDates(attributes, timeZone) : {}),
        subtitle: format(texts, missing ? "panel_sub_backup_missing" : "panel_sub_note"),
        href: missing ? LINKS.backup_missing : NOTE_LINKS[source] ?? null,
        // C-2: the page opens the Core update entity's dialog instead (skippedCoreEntity); the updates page hides
        // skipped updates by default, so it is only the link for a new tab or without a snapshot.
        ...(source === "core_lag_skipped" ? { moreInfo: true } : {}),
      });
    }
  }
  return notes;
}

function pillarScore(attributes, key) {
  const value = attributes[key];
  return typeof value === "number" ? value : null;
}

// The state the panel shows for one score sensor (or why it shows none).
// "(hw × 0.4) + (app × 0.6) → score". The sensor rounds the hardware pillar down before it is shown, the total
// uses the unrounded value: when the shown numbers do not give the score, the line says "≈" instead of "→".
export function formulaLine(hardware, application, score) {
  if (hardware === null || application === null) return null;
  const fromShown = Math.max(0, Math.min(100, Math.floor((hardware * 4 + application * 6) / 10)));
  return `(${hardware} × 0.4) + (${application} × 0.6) ${fromShown === score ? "→" : "≈"} ${score}`;
}

// The badge of an advisor row: the bonus as a tip, a formula adjustment that gives points back as information,
// every deduction in the colour of the score's band.
export function rowKind(row, scoreBand) {
  if (row.bonus) return "tip";
  if (row.points > 0) return "info";
  return scoreBand === "critical" ? "crit" : "warn";
}

// timeZone: Home Assistant's (hass.config.time_zone), for the dates of "no backup detected".
export function buildModel(stateObj, texts, timeZone) {
  if (!stateObj) return { status: "missing" };
  const score = Number(stateObj.state);
  if (stateObj.state === "unavailable" || stateObj.state === "unknown" || Number.isNaN(score)) {
    return { status: "unavailable", entityId: stateObj.entity_id };
  }
  const attributes = stateObj.attributes ?? {};
  const entries = validEntries(attributes.score_deductions);
  const hardware = pillarScore(attributes, "hardware_score");
  const application = pillarScore(attributes, "application_score");
  const scoreBand = band(score);
  const advisor = advisorRows(entries, texts, { backup_missing: backupDates(attributes, timeZone) });
  const recommendations = typeof attributes.recommendations === "string" ? attributes.recommendations : "";
  return {
    status: "ok",
    entityId: stateObj.entity_id,
    score,
    band: scoreBand,
    statusWord: format(texts, `panel_status_${scoreBand}`),
    tiles: [
      { pillar: "hardware", label: format(texts, "pillar_hardware"), score: hardware,
        rows: tileRows(entries, "hardware", texts) },
      { pillar: "application", label: format(texts, "pillar_application"), score: application,
        rows: tileRows(entries, "application", texts) },
    ],
    advisor,
    allClear: advisor.length === 0,
    notes: noteRows(attributes, texts, timeZone),
    sensorText: recommendations.split("\n").map((line) => line.trim()).filter(Boolean),
    incomplete: count(attributes, "pillar_fallback_count") > 0 || attributes.update_cycle_failed === true,
    formula: formulaLine(hardware, application, score),
  };
}

// Which entry the page shows: the one named in ?config_entry=, else the first with a score sensor.
export function selectEntry(entries, search) {
  const list = Array.isArray(entries) ? entries.filter((entry) => entry?.entry_id) : [];
  const wanted = new URLSearchParams(search ?? "").get("config_entry");
  return list.find((entry) => entry.entry_id === wanted) ?? list.find((entry) => entry.entity_id) ?? list[0] ?? null;
}

// The visible part of a tile: at most TILE_ROWS rows unless expanded; "+N more" counts the rest.
export function visibleRows(rows, expanded) {
  if (expanded || rows.length <= TILE_ROWS) return { rows, more: 0 };
  return { rows: rows.slice(0, TILE_ROWS - 1), more: rows.length - (TILE_ROWS - 1) };
}

// The panel's texts in the user's language: English for every key HA has no translation for. A failed request
// (old HA, lost connection) leaves the page in English and says so in the browser console.
export async function loadTexts(callWS, language, fallback, warn = console.warn) {
  if (language === "en" || typeof callWS !== "function") return fallback;
  try {
    const result = await callWS({
      type: "frontend/get_translations", language, category: "common", integration: ["haghs"],
    });
    const prefix = "component.haghs.common.";
    const texts = { ...fallback };
    for (const [key, value] of Object.entries(result?.resources ?? {})) {
      if (key.startsWith(prefix) && typeof value === "string") texts[key.slice(prefix.length)] = value;
    }
    return texts;
  } catch (error) {
    warn(`HAGHS panel: no ${language} texts, showing English`, error);
    return fallback;
  }
}

// The status word under the score (Deniz, 2026-12-09): healthy in the accent text colour, the attention and
// critical bands in the primary text colour, because the theme's warning/error colours fall below WCAG AA at that
// size. The band colour stays in the gauge arc.
export function statusColor(band) {
  return band === "healthy" ? "var(--hg-accent-fg)" : "var(--primary-text-color)";
}

// The status word as the panel draws it since SPEC r3 (Deniz, 2026-12-10): healthy in the accent text colour, "needs
// attention" in the warning text colour `--hg-warn-fg` (AA on the light card, the theme's warning colour in dark
// mode; HA's default #ffa600 stays below WCAG AA as small text on a light card), critical in the primary text
// colour. `statusColor` keeps the #270 rule for its pinned test.
export function statusWordColor(band) {
  if (band === "healthy") return "var(--hg-accent-fg)";
  if (band === "attention") return "var(--hg-warn-fg)";
  return "var(--primary-text-color)";
}

// Whether a theme colour ("#111", "#1c1c1c", "rgb(28, 28, 28)") is dark. HA does not always set
// `hass.themes.darkMode` when the browser's dark scheme picks the dark default theme, so the panel also reads the
// background colour it is drawn on.
export function isDarkColor(value) {
  const text = String(value ?? "").trim();
  let rgb = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d) : hex[1].match(/../g);
    rgb = digits.map((d) => Number.parseInt(d, 16));
  } else {
    const fn = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
    if (fn) rgb = fn.slice(1, 4).map(Number);
  }
  if (!rgb) return false;
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.2;
}
