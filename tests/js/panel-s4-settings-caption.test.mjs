// node --test: b6 finding 4 (Deniz' answer A1). The head of a settings section card showed the literal path
// "/haghs/settings?section=<id>" as its caption, which read like developer text. The card head now holds only the
// section's name, in every section; the section keeps its own address (the links of the section list, the URL).
import assert from "node:assert/strict";
import { test } from "node:test";

import { render } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { context, fixture, server, tick } from "./settings-support.mjs";

const SECTIONS = fixture("options-default").sections.map((section) => section.id);

test("every settings section card head shows its name and no path", async () => {
  assert.deepEqual(SECTIONS, ["ignore", "zombies_stale", "backup", "measurement", "integrations", "panel"]);
  for (const section of SECTIONS) {
    const ctx = context(server(), { section });
    render(ctx);
    await tick();
    const page = render(ctx);
    const heads = page.all((node) => node.className === "card-head");
    assert.equal(heads.length, 1, section);
    assert.deepEqual(heads[0].children.map((node) => [node.className, node.textContent]),
      [["t", EN[`panel_settings_section_${section}`]]], section);
    assert.doesNotMatch(page.text, /\/haghs\/settings\?section=/, section);
  }
});

test("the section list still links every section by its own address", async () => {
  const ctx = context(server(), { section: "backup" });
  render(ctx);
  await tick();
  const page = render(ctx);
  const links = page.all((node) => node.tagName === "A" && node.className.startsWith("sec"));
  assert.deepEqual(links.map((node) => node.href),
    SECTIONS.map((id) => `/haghs/settings?entry=home&section=${id}`));
});
