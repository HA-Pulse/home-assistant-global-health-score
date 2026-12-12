// HAGHS panel: the search over a list's rows (#290), shared by the pages. Pure matching (node --test) and one small
// DOM helper for the field. A row matches when the query, without case and surrounding spaces, is part of its name,
// one of its entity IDs, its device name or its integration (the domain, or Home Assistant's name for it). The
// snapshot's exclusion rows and zombie rows both carry `name`, `entity_id`, `device_name` and `integration`, so a
// later list feature (a selection, say) can work on the same filtered rows.
import { el } from "./dom.js";

export function normalizeQuery(query) {
  return String(query ?? "").trim().toLowerCase();
}

// The texts of one row the search looks at. `integrationName(domain)`: HA's name of an integration, or null.
export function searchTexts(row, integrationName = () => null) {
  const ids = Array.isArray(row?.entity_ids) ? row.entity_ids : [];
  const domain = typeof row?.integration === "string" ? row.integration : null;
  return [row?.name, row?.entity_id, ...ids, row?.device_name, domain, domain ? integrationName(domain) : null]
    .filter((text) => typeof text === "string" && text !== "");
}

export function rowMatches(row, query, integrationName) {
  const text = normalizeQuery(query);
  if (!text) return true;
  return searchTexts(row, integrationName).some((value) => value.toLowerCase().includes(text));
}

// The rows that match, in their order; every row for an empty query.
export function filterRows(rows, query, integrationName) {
  const list = Array.isArray(rows) ? rows : [];
  if (!normalizeQuery(query)) return list;
  return list.filter((row) => rowMatches(row, query, integrationName));
}

// HA's own name of an integration where the frontend has it (`component.<domain>.title`), else null; one lookup per
// domain.
export function integrationNames(hass) {
  const localize = hass?.localize;
  if (typeof localize !== "function") return () => null;
  const known = new Map();
  return (domain) => {
    if (!known.has(domain)) {
      let name = null;
      try {
        const value = localize(`component.${domain}.title`);
        name = typeof value === "string" && value !== "" ? value : null;
      } catch {
        name = null;
      }
      known.set(domain, name);
    }
    return known.get(domain);
  };
}

// The search field, in the zombie page's look (class `search`). Typing calls `onInput(value)` and nothing else, so
// the page can redraw only its list: the field keeps its caret and the phone keyboard stays open.
export function searchField({ value = "", label, focusKey, onInput }) {
  const input = el("input", "search");
  input.type = "search";
  input.value = value;
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  if (focusKey) input.dataset.focusKey = focusKey;
  // Focus comes back after every redraw: put the caret after the text, not before it.
  input.addEventListener("focus", () => input.setSelectionRange?.(input.value.length, input.value.length));
  input.addEventListener("input", () => onInput(input.value));
  return input;
}
