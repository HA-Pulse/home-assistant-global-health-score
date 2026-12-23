// HAGHS panel (Z-20261220-01): technical IDs with "." or "_" (entity, issue and label IDs) and texts that hold one.
// IDs without them (32-hex device IDs, ULID entry IDs) have no break point here and wrap as before.
// The panel's element helpers (dom.js `el`, the `node` of dialogs.js and bulk-dialog.js) write their text through
// `idText`, so an ID breaks the same way wherever it appears: a name, an ID line, a sentence, a note or Home
// Assistant's own message. A few places that set a text later call `idText` themselves.
// Without a break opportunity inside an ID, `overflow-wrap: anywhere` (inherited by most of the panel's text) let the
// browser break the ID at any letter, so a single letter could end up alone on the next line. A <wbr> after each "."
// and "_" inside an ID gives the browser those break points; `anywhere` then breaks inside a part only when that part
// alone is wider than the line. Nothing is shortened. Only ID-shaped places get a <wbr>: a "_" between two letters or
// digits; a "." inside a word of at least two letters or digits, followed by a letter, or followed by a digit when
// the word before it is a domain (only lowercase letters and "_", as in "sensor.0x00158d_battery"). A combining
// mark (a vowel sign, an accent written apart) counts with the letter before it: it lets that letter stand before
// the "_" or ".", but adds no letter to the word and never stands for one after it (so "डॉ." and "e" + U+0301 + "."
// stay whole like "e."); variation selectors of a letter and the zero-width joiners count the same way. Emoji are no
// letters. So
// "binary_sensor.tab_a9" breaks after "binary_", "sensor." and "tab_", and file names such as "configuration.yaml"
// after the ".". Version numbers, decimals and clock times ("2026.12.3", "v2.5", "17.40"), short abbreviations
// ("e.g.") and a sentence's full stop before a space stay as they are. Names and sentences get the same points
// where they hold an ID-shaped place ("Kitchen_Tablet", or a word joined to the next by a "." without a space, as in
// "bzw.die"); the browser uses such a point only at the end of a line. Texts without such a place stay plain text,
// exactly as before. Plain text (export, copy, aria-label, title) keeps the raw string; this is for the visible DOM
// only. The scan uses no regex lookbehind, which older Safari and iOS WebViews (before 16.4) cannot parse. Letters and
// digits are those of every script, also outside the Basic Multilingual Plane ("Küchen_Übersicht" breaks after
// "Küchen_", "𠮷野家_Kitchen" after "𠮷野家_"); a domain is lowercase ASCII, as in Home Assistant.

const ALNUM = /[\p{L}\p{N}]/u;
const COMBINING = /[\p{Mn}\p{Mc}]/u;
const LETTER = /\p{L}/u;
const DIGIT = /[0-9]/;
const DOMAIN = /^[a-z_]+$/;

// The whole character (code point) that ends right before index `end` of `text`, or "" at the start. A letter outside
// the Basic Multilingual Plane ("𠮷") is two UTF-16 code units; read alone, either half is no letter.
function charBefore(text, end) {
  if (end <= 0) return "";
  const low = text.charCodeAt(end - 1);
  if (end >= 2 && low >= 0xdc00 && low <= 0xdfff) {
    const high = text.charCodeAt(end - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(end - 2, end);
  }
  return text[end - 1];
}

// The whole character (code point) that starts at index `i` of `text`, or "" after the end.
function charAt(text, i) {
  return i < text.length ? String.fromCodePoint(text.codePointAt(i)) : "";
}

// A character that belongs to the letter or digit before it: a combining mark such as a vowel sign ("कमरे_") or an
// accent written apart ("e" + U+0301), a variation selector of a letter (also the ideographic ones after a kanji,
// U+E0100 to U+E01EF), and the zero-width joiner and non-joiner (U+200D, U+200C) used inside words in Persian and
// Indic scripts. Not taken in: the emoji presentation selectors U+FE0E and U+FE0F (so "⚠" + U+FE0F + "_" has no
// letter before the "_") and enclosing marks such as the keycap U+20E3.
function isCombining(char) {
  const code = char.codePointAt(0);
  if (code === 0x200c || code === 0x200d) return true;
  if (code === 0xfe0e || code === 0xfe0f) return false;
  return COMBINING.test(char);
}

// The letter, digit or other character that ends right before index `end` of `text`, after skipping the combining
// marks that follow it; "" when only marks (or nothing) come before. A mark alone is never a letter here.
function baseBefore(text, end) {
  let pos = end;
  while (pos > 0) {
    const char = charBefore(text, pos);
    if (!isCombining(char)) return char;
    pos -= char.length;
  }
  return "";
}

// The letters and digits (each with its combining marks) and "_" that end right before index `end` of `text`, and
// how many characters that word holds, marks not counted: "e" + U+0301 and "डॉ" are one, "_x" is two. It counts
// characters, not written syllables: a conjunct such as "क्ष" or decomposed Hangul jamo are more than one. Each run
// of marks is skipped once, so a long run (decorated "zalgo" text) costs one pass.
function wordBefore(text, end) {
  let start = end;
  let count = 0;
  while (start > 0) {
    let pos = start;
    let char = charBefore(text, pos);
    while (char && isCombining(char)) {
      pos -= char.length;
      char = charBefore(text, pos);
    }
    // Marks belong only to a letter or digit; marks after "_" or anything else end the word before them.
    if (!ALNUM.test(char) && (char !== "_" || pos < start)) break;
    count += 1;
    start = pos - char.length;
  }
  return { word: text.slice(start, end), count };
}

// True when the browser may break right after the "." or "_" at index `i`. The character before it (its marks
// aside) must be a letter or digit, and the one after it a letter or digit itself, never a mark.
function breaksAfter(text, i) {
  const sign = text[i];
  if (sign !== "_" && sign !== ".") return false;
  const prev = baseBefore(text, i);
  const next = charAt(text, i + 1);
  if (!ALNUM.test(prev) || !next) return false;
  if (sign === "_") return ALNUM.test(next);
  const { word, count } = wordBefore(text, i);
  if (count < 2) return false;
  return LETTER.test(next) || (DIGIT.test(next) && DOMAIN.test(word));
}

// The parts of `text`, split after each ID-shaped "." or "_": "binary_sensor.tab_a9" gives
// ["binary_", "sensor.", "tab_", "a9"]; "Install 2026.12.3?" stays one part.
export function idParts(text) {
  const value = String(text ?? "");
  // Most texts the panel draws hold neither "." nor "_": no scan for them.
  if (!value.includes(".") && !value.includes("_")) return value ? [value] : [];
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

// Elements whose content must stay one plain text: style sheets, scripts, native drop-down choices (an <option> shows
// only its text), preformatted export text and text fields.
const PLAIN_TAGS = new Set(["STYLE", "SCRIPT", "OPTION", "PRE", "TEXTAREA", "TITLE"]);

// Writes `text` into `node` (an element the caller made, its class untouched) and returns `node`. With an ID-shaped
// "." or "_" in it: one inline <span> holding the parts as text nodes with a <wbr> between them; otherwise plain
// textContent, as before. The one span keeps the text a single item where `node` is a flex or grid container (loose
// text runs and a <wbr> would each become an item there, with the container's gap between them). Either way
// `node.textContent` is `text`. Text goes in through text nodes and textContent only (names come from users).
// `doc`: the document the node is for (dialogs pass their own).
export function idText(node, text, { doc = globalThis.document } = {}) {
  const parts = PLAIN_TAGS.has(String(node.tagName ?? "").toUpperCase()) ? [String(text ?? "")] : idParts(text);
  if (parts.length < 2) {
    node.textContent = parts[0] ?? "";
    return node;
  }
  node.textContent = "";
  const run = doc.createElement("span");
  parts.forEach((part, index) => {
    if (index > 0) run.append(doc.createElement("wbr"));
    run.append(doc.createTextNode(part));
  });
  node.append(run);
  return node;
}
