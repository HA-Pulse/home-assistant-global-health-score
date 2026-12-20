// HAGHS panel (Z-20261220-01): technical IDs (entity, device, entry, issue and label IDs) and texts that hold one.
// Without a break opportunity inside an ID, `overflow-wrap: anywhere` (inherited by most of the panel's text) let the
// browser break the ID at any letter, so a single letter could end up alone on the next line. A <wbr> after each "."
// and "_" inside an ID gives the browser those break points; `anywhere` then breaks inside a part only when that part
// alone is wider than the line. Nothing is shortened. Only ID-shaped places get a <wbr>: a "_" between two letters or
// digits; a "." inside a word of at least two letters or digits, followed by a letter, or followed by a digit when
// the word before it is a domain (only lowercase letters and "_", as in "sensor.0x00158d_battery"). So
// "binary_sensor.tab_a9" breaks after "binary_", "sensor." and "tab_", and file names such as "configuration.yaml"
// after the ".". Version numbers, decimals and clock times ("2026.12.3", "v2.5", "17.40"), short abbreviations
// ("e.g.") and a sentence's full stop before a space stay as they are. Names and sentences get the same points
// where they hold an ID-shaped place ("Kitchen_Tablet", or a word joined to the next by a "." without a space, as in
// "bzw.die"); the browser uses such a point only at the end of a line. Texts without such a place stay plain text,
// exactly as before. Plain text (export, copy, aria-label, title) keeps the raw string; this is for the visible DOM
// only. The scan uses no regex lookbehind, which older Safari and iOS WebViews (before 16.4) cannot parse.

const ALNUM = /[A-Za-z0-9]/;
const LETTER = /[A-Za-z]/;
const DIGIT = /[0-9]/;
const DOMAIN = /^[a-z_]+$/;

// The word of letters, digits and "_" that ends right before index `end` of `text`.
function wordBefore(text, end) {
  let start = end;
  while (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1])) start -= 1;
  return text.slice(start, end);
}

// True when the browser may break right after the "." or "_" at index `i`.
function breaksAfter(text, i) {
  const prev = text[i - 1];
  const next = text[i + 1];
  if (prev === undefined || next === undefined || !ALNUM.test(prev)) return false;
  if (text[i] === "_") return ALNUM.test(next);
  if (text[i] !== ".") return false;
  const word = wordBefore(text, i);
  if (word.length < 2) return false;
  return LETTER.test(next) || (DIGIT.test(next) && DOMAIN.test(word));
}

// The parts of `text`, split after each ID-shaped "." or "_": "binary_sensor.tab_a9" gives
// ["binary_", "sensor.", "tab_", "a9"]; "Install 2026.12.3?" stays one part.
export function idParts(text) {
  const value = String(text ?? "");
  const parts = [];
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (breaksAfter(value, i)) {
      parts.push(value.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < value.length) parts.push(value.slice(start));
  return parts;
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
