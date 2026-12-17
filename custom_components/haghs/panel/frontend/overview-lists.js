// The lists behind the overview's rows and notes (Q4): zombie entities (b4), failed integration entries with
// their reason and a link to the entry, open repairs, counted pending updates, watched sensors that stopped
// reporting, dead and empty devices, overdue sensors nobody watches, entities without a unique ID. Pure functions,
// no DOM. The data are the score sensor's attributes (lists capped by HAGHS, counts complete), the snapshot's
// updates, Home Assistant's config entries (reason and ID of a failed entry) and its states (friendly names).
// Nothing here detects, counts or scores anything: each list only shows what the attribute behind its row holds.
import { integrationName } from "./integration-names.js";
import { waitingUpdates } from "./list-pages.js";
import { format } from "./view-model.js";

// The config entry states HAGHS counts as failed (coordinator `_unhealthy_entries`).
export const FAILED_STATES = Object.freeze(["setup_error", "setup_retry", "failed_unload"]);
// Home Assistant's state during each setup attempt, retries and reloads included. The coordinator keeps an entry it
// counted before counting during such an attempt, so a listed entry can be in this state; it reads "Setting up
// again". A namesake in a failed state is matched first: an entry in this state may be one the coordinator did not
// count (a first setup or the reload of a working entry).
export const SETUP_ATTEMPT = "setup_in_progress";
const SHOWN_STATES = Object.freeze([...FAILED_STATES, SETUP_ATTEMPT]);
const ENTITY_PATH = "/config/entities";
const DEVICE_PATH = "/config/devices/device/";

// The link to one integration entry, as Home Assistant's device page writes it (the integration page reads the
// `config_entry` from the hash, HA 2026.6 and later); without an entry ID the integration page.
export function entryHref(domain, entryId) {
  const page = `/config/integrations/integration/${encodeURIComponent(domain)}`;
  return entryId ? `${page}#config_entry=${encodeURIComponent(entryId)}` : page;
}

export function entityHref(entityId) {
  return `${ENTITY_PATH}?more-info-entity-id=${encodeURIComponent(entityId)}`;
}

// "domain: title" (or a bare "domain") of `integration_unhealthy_entries`.
export function splitEntryLabel(label) {
  const text = String(label ?? "");
  const at = text.indexOf(": ");
  return at < 0 ? { domain: text, title: "" } : { domain: text.slice(0, at), title: text.slice(at + 2) };
}

// A list attribute as strings (older sensors wrote some lists as one comma-separated string).
export function strings(value) {
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item) : [];
}

function total(value, shown) {
  return typeof value === "number" && value > shown ? value : shown;
}

// {items, more}: `more` is what the capped list leaves out.
function listOf(items, count) {
  return items.length ? { items, more: Math.max(0, total(count, items.length) - items.length) } : null;
}

function friendly(states, entityId) {
  const name = states?.[entityId]?.attributes?.friendly_name;
  return typeof name === "string" && name ? name : entityId;
}

// The integration entries the user told HAGHS to ignore (option `ignored_integration_entries`): the snapshot lists
// each as an exclusion row of kind `ignored_integration_entry` with its entry ID (these rows come first, so the
// snapshot's cap never cuts them). Without a snapshot they are unknown: null.
export function ignoredEntryIds(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return null;
  const items = Array.isArray(snapshot.exclusions?.items) ? snapshot.exclusions.items : [];
  return new Set(items
    .filter((row) => row?.kind === "ignored_integration_entry" && typeof row.target_id === "string")
    .map((row) => row.target_id));
}

// The failed integration entries: each listed entry matched to Home Assistant's config entry of the same domain
// and title (a failed one first), for its state, reason and link. An ignored entry is never matched (the
// coordinator leaves it out of the list, so a namesake in the list is another entry). Without the config entries
// (not read yet, or the request failed) or without knowing the ignored ones (`ignored` null) the entry shows with
// its integration page.
export function failedEntries(attributes, configEntries, titles, texts, ignored = new Set()) {
  const pool = Array.isArray(configEntries) && ignored !== null
    ? configEntries.filter((entry) => entry && entry.entry_id && !ignored.has(entry.entry_id))
    : [];
  const used = new Set();
  const items = strings(attributes?.integration_unhealthy_entries).map((label) => {
    const { domain, title } = splitEntryLabel(label);
    const same = pool.filter((entry) => entry.domain === domain && (entry.title || "") === title && !used.has(entry.entry_id));
    const entry = same.find((item) => FAILED_STATES.includes(item.state))
      ?? same.find((item) => item.state === SETUP_ATTEMPT) ?? same[0] ?? null;
    if (entry) used.add(entry.entry_id);
    const integration = integrationName(titles, domain);
    const parts = [];
    if (title && title !== integration) parts.push(integration);
    if (entry && SHOWN_STATES.includes(entry.state)) parts.push(format(texts, `panel_failed_${entry.state}`));
    else if (entry && entry.state === "loaded") parts.push(format(texts, "panel_failed_recovered"));
    const reason = typeof entry?.reason === "string" ? entry.reason.trim() : "";
    if (reason && FAILED_STATES.includes(entry.state)) parts.push(reason);
    return { key: entry?.entry_id ?? label, name: title || integration, code: null, parts, href: entryHref(domain, entry?.entry_id) };
  });
  return listOf(items, attributes?.integration_unhealthy_count);
}

// "domain/issue_id" of `repairs`: the integration's name and the issue ID (Home Assistant has no link to one issue;
// the row links to Repairs).
export function repairList(attributes, titles) {
  const items = strings(attributes?.repairs).map((label) => {
    const at = label.indexOf("/");
    const domain = at < 0 ? label : label.slice(0, at);
    return { key: label, name: integrationName(titles, domain), code: at < 0 ? null : label.slice(at + 1), parts: [], href: null };
  });
  return listOf(items, attributes?.repair_count);
}

// The counted pending updates of the snapshot (the ones the row's count is made of), with their versions.
export function updateList(snapshot) {
  const updates = Array.isArray(snapshot?.updates) ? snapshot.updates.filter((item) => item?.counted === true) : [];
  const items = updates.map((item) => ({
    key: item.entity_id,
    name: item.title || item.entity_id,
    code: null,
    parts: item.installed && item.latest ? [`${item.installed} → ${item.latest}`] : [],
    href: null,
  }));
  return listOf(items, updates.length);
}

function entityList(ids, states, count) {
  const items = ids.map((entityId) => {
    const name = friendly(states, entityId);
    return { key: entityId, name, code: name === entityId ? null : entityId, parts: [], href: entityHref(entityId) };
  });
  return listOf(items, count);
}

function deviceList(names, ids, count) {
  const items = strings(names).map((name, index) => {
    const id = Array.isArray(ids) && typeof ids[index] === "string" ? ids[index] : null;
    return { key: id ?? `${index}:${name}`, name, code: null, parts: [], href: id ? `${DEVICE_PATH}${id}` : null };
  });
  return listOf(items, count);
}

// The list behind one overview row or note, by its source; null when there is none to show.
export function listFor(source, ctx) {
  const attributes = ctx.attributes ?? {};
  switch (source) {
    case "zombies": // b4 D2: the zombie entities the sensor lists (capped, the count complete)
      return entityList(strings(attributes.zombie_entities), ctx.states, attributes.zombie_count);
    case "integrations":
      return failedEntries(attributes, ctx.configEntries, ctx.titles, ctx.texts, ignoredEntryIds(ctx.snapshot));
    case "repairs":
      return repairList(attributes, ctx.titles);
    case "updates":
      return updateList(ctx.snapshot);
    case "stale":
      return entityList(strings(attributes.stale_watch_entities), ctx.states, attributes.stale_watch_count);
    case "stale_candidates": {
      const watched = new Set(strings(attributes.stale_watch_entities));
      const candidates = strings(attributes.stale_candidates);
      const ids = candidates.filter((entityId) => !watched.has(entityId));
      // The note's count (view-model `unwatchedStale`): all overdue sensors minus the watched ones in the list.
      const count = typeof attributes.stale_candidate_count === "number"
        ? attributes.stale_candidate_count - (candidates.length - ids.length) : ids.length;
      return entityList(ids, ctx.states, count);
    }
    case "unregistered":
      return entityList(strings(attributes.unregistered_entities), ctx.states, attributes.unregistered_count);
    case "dead_devices":
      return deviceList(attributes.dead_devices, attributes.dead_device_ids, attributes.dead_device_count);
    case "empty_devices":
      return deviceList(attributes.empty_devices, attributes.empty_device_ids, attributes.empty_device_count);
    default:
      return null;
  }
}

// The domains whose names the lists show (failed entries and repairs).
export function listDomains(attributes) {
  const domains = strings(attributes?.integration_unhealthy_entries).map((label) => splitEntryLabel(label).domain);
  for (const label of strings(attributes?.repairs)) domains.push(label.split("/", 1)[0]);
  return [...new Set(domains.filter(Boolean))];
}

// --- Lines that only show sensor values ---------------------------------------------------------------------------

// The banner of an incomplete calculation names the pillars that fell back (`pillar_fallbacks`).
export function incompleteText(attributes, texts) {
  const pillars = strings(attributes?.pillar_fallbacks)
    .filter((name) => name === "hardware" || name === "application")
    .map((name) => format(texts, `pillar_${name}`));
  if (pillars.length === 0) return format(texts, "panel_incomplete");
  return format(texts, "panel_incomplete_pillars", { pillars: pillars.join(", ") });
}

// "Database 412.3 MB · recorder keeps 10 days · entity filter on · Config-Audit bonus 5/10" from the sensor's
// values (the advisor card's last line); null on a sensor without these attributes.
export function recorderLine(attributes, texts) {
  if (!attributes || !("db_size_mb" in attributes || "recorder_keep_days" in attributes)) return null;
  const parts = [];
  const size = attributes.db_size_mb;
  if (typeof size === "number") {
    parts.push(size > 0 ? format(texts, "panel_recorder_db", { size: size.toFixed(1) }) : format(texts, "panel_recorder_db_none"));
  }
  const keep = attributes.recorder_keep_days;
  const recorder = typeof keep === "number";
  parts.push(recorder ? format(texts, "panel_recorder_keep", { days: keep }) : format(texts, "panel_recorder_not_found"));
  // Without a recorder there is no entity filter to speak of.
  if (recorder && typeof attributes.recorder_filter_active === "boolean") {
    parts.push(format(texts, attributes.recorder_filter_active ? "panel_recorder_filter_on" : "panel_recorder_filter_off"));
  }
  if (typeof attributes.config_audit_bonus === "number") {
    parts.push(format(texts, "panel_recorder_bonus", { bonus: attributes.config_audit_bonus }));
  }
  return parts.join(" · ");
}

// A database size with one decimal in the panel's language; a language the browser does not know falls back to
// English.
function sizeNumber(size, locale) {
  const options = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
  try {
    return new Intl.NumberFormat(locale, options).format(size);
  } catch {
    return new Intl.NumberFormat("en", options).format(size);
  }
}

// b5 (owner design): the database tile's short line, "412.3 MB · 10 days · filter on · audit 5/10": the parts of the
// full sentence (recorderLine) in short and in the same cases, so it never drops a fact the sentence states: a size
// that is not measured ("size not measured") and a missing recorder ("recorder not found") stay; no filter without a
// recorder, no bonus when it is unknown. null on a sensor without these attributes (like recorderLine). The full
// sentence is the tile's tooltip. The size's unit is the symbol MB in every language; the number is written the way
// the panel's language writes it (`locale`: "412,3 MB" in German), with one decimal.
export function recorderShort(attributes, texts, locale = "en") {
  if (!attributes || !("db_size_mb" in attributes || "recorder_keep_days" in attributes)) return null;
  const parts = [];
  const size = attributes.db_size_mb;
  if (typeof size === "number") parts.push(size > 0 ? `${sizeNumber(size, locale)} MB` : format(texts, "panel_db_size_none"));
  const keep = attributes.recorder_keep_days;
  const recorder = typeof keep === "number";
  parts.push(recorder
    ? format(texts, keep === 1 ? "panel_db_days_one" : "panel_db_days", { days: keep })
    : format(texts, "panel_recorder_not_found"));
  if (recorder && typeof attributes.recorder_filter_active === "boolean") {
    parts.push(format(texts, attributes.recorder_filter_active ? "panel_db_filter_on" : "panel_db_filter_off"));
  }
  if (typeof attributes.config_audit_bonus === "number") {
    parts.push(format(texts, "panel_db_audit", { bonus: attributes.config_audit_bonus }));
  }
  return parts.join(" · ");
}

// b6: the pending updates in their 7-day grace period (#26) as a note without points: how many wait and from when
// the first of them counts ("1 update is waiting, counts from Dec 23"); it opens the updates page, which lists them.
// `dateOf` writes a time the way the panel writes its dates. null when no update waits.
export function waitingNote(snapshot, texts, dateOf) {
  const times = waitingUpdates(snapshot).map((item) => item.counts_from);
  if (times.length === 0) return null;
  const first = times.reduce(
    (earliest, time) => (Date.parse(time) < Date.parse(earliest) ? time : earliest),
    times[0],
  );
  const key = times.length === 1 ? "panel_note_updates_waiting_one" : "panel_note_updates_waiting_other";
  return {
    source: "updates_waiting",
    tag: "// updates waiting",
    text: format(texts, key, { count: times.length, date: dateOf(first) }),
    subtitle: format(texts, "panel_sub_note"),
  };
}

// Conditional ignore labels switched on (`conditional_ignore_active`): a note that links to the Excluded page.
export function conditionalNote(attributes, texts) {
  if (attributes?.conditional_ignore_active !== true) return null;
  return {
    source: "conditional_ignore",
    tag: "// conditional ignore",
    text: format(texts, "panel_note_conditional_ignore"),
    subtitle: format(texts, "panel_sub_note"),
  };
}
