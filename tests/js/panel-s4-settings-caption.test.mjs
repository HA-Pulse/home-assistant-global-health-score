// node --test: b6 finding 4 (Deniz' answer A1). The head of a settings section card showed the literal path
// "/haghs/settings?section=<id>" as its caption, which read like developer text. The card head now holds only the
// section's name, in every section; the section keeps its own address (the links of the section list, the URL).
import assert from "node:assert/strict";
import { test } from "node:test";

import { render } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { context, fixture, server, tick } from "./settings-support.mjs";

const SECTIONS = fixture("options-default").sections.map((section) => section.id);

test("the section list still links every section by its own address", async () => {
  const ctx = context(server(), { section: "backup" });
  render(ctx);
  await tick();
  const page = render(ctx);
  const links = page.all((node) => node.tagName === "A" && node.className.startsWith("sec"));
  assert.deepEqual(links.map((node) => node.href),
    SECTIONS.map((id) => `/haghs/settings?entry=home&section=${id}`));
});
