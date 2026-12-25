// Integration names as Home Assistant shows them ("Mobile App", not "mobile_app"). HA's own pages use
// domainToName: the integration's `component.<domain>.title` translation, then the manifest name, then the domain.
// The backend fills a missing title with the manifest name, so one `frontend/get_translations` request with the
// category "title" gives both, in the user's language. Names are display only: no group, count or order changes.

// language -> Map(domain -> title, null when HA has none, the Set of who waits while the request runs). Kept for the
// session.
const cache = new Map();

export function resetIntegrationTitles() {
  cache.clear();
}

// The titles known so far for `domains` ({domain: title}); asks HA once for the ones not asked yet and calls the
// `redraw` of everybody who wanted one of them when the answer is there. A failed request forgets those domains (the domain shows), so the next drawing
// asks again; a failure does not redraw by itself, so nothing asks in a loop.
export function integrationTitles(hass, language, domains, redraw) {
  const lang = language || "en";
  let known = cache.get(lang);
  if (!known) {
    known = new Map();
    cache.set(lang, known);
  }
  const missing = [...new Set(domains ?? [])].filter((domain) => typeof domain === "string" && domain && !known.has(domain));
  if (missing.length && typeof hass?.callWS === "function") {
    const waiting = new Set();
    for (const domain of missing) known.set(domain, waiting);
    Promise.resolve()
      .then(() => hass.callWS({ type: "frontend/get_translations", language: lang, category: "title", integration: missing }))
      .then((result) => {
        const resources = result?.resources ?? {};
        for (const domain of missing) {
          const title = resources[`component.${domain}.title`];
          known.set(domain, typeof title === "string" && title.trim() ? title : null);
        }
        for (const draw of waiting) draw();
      }, () => {
        for (const domain of missing) {
          if (known.get(domain) === waiting) known.delete(domain);
        }
      });
  }
  const titles = {};
  for (const domain of domains ?? []) {
    const title = known.get(domain);
    if (typeof title === "string") titles[domain] = title;
    else if (title instanceof Set && redraw) title.add(redraw);
  }
  return titles;
}

// The name to show for a domain: its title when known, else the domain itself.
export function integrationName(titles, domain) {
  return (typeof domain === "string" && titles?.[domain]) || domain;
}
