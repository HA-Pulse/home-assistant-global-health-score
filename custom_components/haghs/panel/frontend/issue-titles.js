// Repair titles as Home Assistant's repairs page shows them (Q4c): the integration's
// `component.<domain>.issues.<translation_key or issue_id>.title` translation with the issue's placeholders, else
// "<domain>: <translation_key or issue_id>" (HA frontend, src/panels/config/repairs/ha-config-repairs.ts). The texts
// come from one `frontend/get_translations` request with the category "issues", as the repairs page loads them
// (`loadBackendTranslation("issues", domains)`). Titles are display only: no row, count or order changes.

// "<language>\n<domains>" -> {texts: the issue texts HA sent ({resource key: text}), waiting: who wants to know}.
const asked = new Map();

export function resetIssueTexts() {
  asked.clear();
}

// The issue texts of `domains` in `language` ({} until HA answered); asks once per language and set of domains and
// calls the `redraw` of everybody who asked with the answer. A failed request is forgotten (the fallback titles show), so the next drawing asks
// again; a failure does not redraw by itself, so nothing asks in a loop.
export function issueTexts(hass, language, domains, redraw) {
  const list = [...new Set((domains ?? []).filter((domain) => typeof domain === "string" && domain))]
    .sort((a, b) => a.localeCompare(b));
  if (list.length === 0) return {};
  const lang = language || "en";
  const key = `${lang}\n${list.join(",")}`;
  const known = asked.get(key);
  if (known) {
    if (known.waiting && redraw) known.waiting.add(redraw);
    return known.texts;
  }
  if (typeof hass?.callWS !== "function") return {};
  const waiting = new Set(redraw ? [redraw] : []);
  asked.set(key, { texts: {}, waiting });
  Promise.resolve()
    .then(() => hass.callWS({ type: "frontend/get_translations", language: lang, category: "issues", integration: list }))
    .then((result) => {
      const resources = result?.resources && typeof result.resources === "object" ? result.resources : {};
      asked.set(key, { texts: { ...resources }, waiting: null });
      for (const draw of waiting) draw();
    }, (error) => {
      // The fallback titles stay; the next drawing asks again. Logged, so a refused request is not silent.
      console.warn("HAGHS: Home Assistant did not give the repair titles", error);
      asked.delete(key);
    });
  return {};
}

// The title of one repair (a snapshot `repairs.items` row): HA's translated title with its placeholders filled in,
// else HA's own fallback "<domain>: <key>".
export function repairTitle(texts, item) {
  const key = item?.translation_key || item?.issue_id || "";
  const text = texts?.[`component.${item?.domain}.issues.${key}.title`];
  if (typeof text !== "string" || !text.trim()) return `${item?.domain ?? ""}: ${key}`;
  const values = item?.translation_placeholders && typeof item.translation_placeholders === "object"
    ? item.translation_placeholders : {};
  return text.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}

// The title of a repair that is gone: only its ID is known, not its translation key. Integrations often build the ID from
// the key and what it is about ("restart_required_1234"), so the longest key the ID starts with counts. Null without
// one, or when the title has a gap whose value went with the repair.
export function pastRepairTitle(texts, domain, issueId) {
  const start = `component.${domain}.issues.`;
  const keys = Object.keys(texts ?? {})
    .filter((name) => name.startsWith(start) && name.endsWith(".title"))
    .map((name) => name.slice(start.length, -".title".length))
    .filter((key) => issueId === key || issueId.startsWith(`${key}_`))
    .sort((a, b) => b.length - a.length);
  if (keys.length === 0) return null;
  const title = repairTitle(texts, { domain, issue_id: keys[0] });
  return title === `${domain}: ${keys[0]}` || /\{\w+\}/.test(title) ? null : title;
}
