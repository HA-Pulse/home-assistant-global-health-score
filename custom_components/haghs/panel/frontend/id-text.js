// HAGHS panel (Z-20261220-01): technical IDs (entity, device, entry, issue and label IDs) and texts that hold one.
// Without a break opportunity inside an ID, `overflow-wrap: anywhere` (inherited by most of the panel's text) let the
// browser break the ID at any letter, so a single letter could end up alone on the next line. A <wbr> after each "."
// and "_" inside an ID gives the browser those break points; `anywhere` then breaks inside a part only when that part
// alone is wider than the line. Nothing is shortened. Only ID-shaped places get a <wbr>: a "_" between two letters or
// digits, a "." between a letter or digit and a letter. So "binary_sensor.tab_a9" breaks after "binary_", "sensor."
// and "tab_", while version numbers, decimals and clock times ("2026.12.3", "17.40") and a sentence's own full stops
// stay as they are. Texts without such a place stay plain text, exactly as before. Plain text (export, copy,
// aria-label, title) keeps the raw string; this is for the visible DOM only.

const BREAK_AFTER = /(?<=[A-Za-z0-9]_)(?=[A-Za-z0-9])|(?<=[A-Za-z0-9]\.)(?=[A-Za-z])/;

// The parts of `text`, split after each ID-shaped "." or "_": "binary_sensor.tab_a9" gives
// ["binary_", "sensor.", "tab_", "a9"]; "Install 2026.12.3?" stays one part.
export function idParts(text) {
  return String(text ?? "").split(BREAK_AFTER).filter((part) => part !== "");
}

// Writes `text` into `node` (an element the caller made, its class untouched) and returns `node`. With an ID-shaped
// "." or "_" in it: the parts as text nodes with a <wbr> between them; otherwise plain textContent, as before. Either
// way `node.textContent` is `text`. Text goes in through text nodes and textContent only (names come from users).
// `doc`: the document the node is for (dialogs pass their own).
export function idText(node, text, { doc = globalThis.document } = {}) {
  const parts = idParts(text);
  if (parts.length < 2) {
    node.textContent = parts[0] ?? "";
    return node;
  }
  node.textContent = "";
  parts.forEach((part, index) => {
    if (index > 0) node.append(doc.createElement("wbr"));
    node.append(doc.createTextNode(part));
  });
  return node;
}
