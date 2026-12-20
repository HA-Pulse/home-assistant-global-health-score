// HAGHS panel (Z-20261220-01): technical IDs (entity, device, entry, issue and label IDs) and texts that hold one.
// The browser may break such a text only after a "." or "_" (a <wbr> there), never inside a part, so no single letter
// of an ID ends up alone on the next line. Texts without "." or "_" (most names) stay exactly as before and break at
// their spaces. Nothing is shortened: a part wider than the whole line still breaks (overflow-wrap: break-word), it
// never overflows or gets cut. Plain text (export, copy, aria-label, title) keeps the raw string; this is for the
// visible DOM only.

// The rule every root that shows such a text needs (panel, dialogs, the ⋯ menus): the parts take back an inherited
// `overflow-wrap: anywhere`. Where an ID gets its own line under the name, the caller's element does that.
export const ID_STYLES = `
.hg-id { overflow-wrap: break-word; word-break: normal; }
`;

// The parts of `text`, each ending after a "." or "_" (the last one may end without): "binary_sensor.tab_a9" gives
// ["binary_", "sensor.", "tab_", "a9"].
export function idParts(text) {
  return String(text ?? "").split(/(?<=[._])/).filter((part) => part !== "");
}

// Writes `text` into `node` (an element the caller made, its class and other content untouched) and returns `node`.
// With a "." or "_" in it: one span.hg-id per part with a <wbr> between them; otherwise plain textContent, as before.
// Either way `node.textContent` is `text`. Text goes in through textContent only (names come from users). `doc`: the
// document the node is for (dialogs pass their own).
export function idText(node, text, { doc = globalThis.document } = {}) {
  const parts = idParts(text);
  if (parts.length < 2) {
    node.textContent = parts[0] ?? "";
    return node;
  }
  node.textContent = "";
  parts.forEach((part, index) => {
    if (index > 0) node.append(doc.createElement("wbr"));
    const piece = doc.createElement("span");
    piece.className = "hg-id";
    piece.textContent = part;
    node.append(piece);
  });
  return node;
}
