// node --test: Copy on iOS Safari and in the companion app's web view (Q7, item 6-1 of the v2.6.1 list). Without the
// clipboard API the fallback focuses a read-only helper field, selects its whole text with setSelectionRange (select()
// alone selects nothing in iOS WebKit), copies, and puts focus and scroll back; a refused field copy tries a Range
// selection; a failed copy opens a text area to copy by hand that survives new calculations. Stubs stand in for the
// browser; the WebKit check runs with Playwright outside the repository.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  copyBySelection, copyText, exportState, load, manualText, markCopied, selectAll, wantedKey,
} from "../../custom_components/haghs/panel/frontend/pages/export-model.js";

// A document with what the fallback uses: body, focus, text field selection, Range selection, execCommand, scrolling.
// `results`: what execCommand("copy") answers, one entry per call (an Error is thrown).
function browser(results, { shadowFocus = true } = {}) {
  const log = [];
  const view = {
    scrollX: 0,
    scrollY: 120,
    scrollTo(x, y) {
      log.push(["scrollTo", x, y]);
      this.scrollX = x;
      this.scrollY = y;
    },
  };
  const selection = {
    ranges: [],
    get rangeCount() {
      return this.ranges.length;
    },
    getRangeAt(index) {
      return this.ranges[index];
    },
    removeAllRanges() {
      this.ranges = [];
      log.push(["removeAllRanges"]);
    },
    addRange(range) {
      this.ranges.push(range);
      log.push(["addRange", range.node.tag]);
    },
  };
  const doc = {
    activeElement: null,
    defaultView: view,
    created: [],
    body: {
      tag: "body",
      children: [],
      append(node) {
        this.children.push(node);
      },
    },
    createElement(tag) {
      const node = {
        tag, style: {}, attributes: {}, value: "", textContent: "", selectionStart: 0, selectionEnd: 0,
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
        focus(options) {
          doc.activeElement = this;
          log.push(["focus", tag, options?.preventScroll === true]);
          view.scrollY = 0; // what a focus without preventScroll could do
        },
        select() {
          log.push(["select", tag]);
        },
        setSelectionRange(start, end) {
          this.selectionStart = start;
          this.selectionEnd = end;
          log.push(["setSelectionRange", start, end]);
        },
        remove() {
          doc.body.children.splice(doc.body.children.indexOf(this), 1);
          if (doc.activeElement === this) doc.activeElement = doc.body;
        },
      };
      doc.created.push(node);
      return node;
    },
    createRange() {
      return {
        selectNodeContents(node) {
          this.node = node;
        },
      };
    },
    getSelection: () => selection,
    execCommand(name) {
      const field = doc.created.at(-1);
      log.push(["execCommand", name, field.tag, field.selectionStart, field.selectionEnd, doc.body.children.length]);
      const result = results.shift();
      if (result instanceof Error) throw result;
      return result;
    },
  };
  // The Copy button inside the panel's shadow root has focus when the fallback starts.
  const button = { tag: "button", focus: (options) => log.push(["focus", "button", options?.preventScroll === true]) };
  doc.activeElement = shadowFocus ? { tag: "haghs-panel", shadowRoot: { activeElement: button } } : null;
  return { doc, log, view, selection };
}

test("without the clipboard API the field gets focus and its whole text selected, then copies at once", async () => {
  const { doc, log } = browser([true]);
  const text = "# HAGHS report\n\n## Summary\n";
  const pending = copyText(text, { clipboard: undefined, doc });
  assert.ok(log.some((entry) => entry[0] === "execCommand"), "before anything is awaited: inside the tap that asked");
  assert.equal(await pending, true);
  const [field] = doc.created;
  assert.equal(field.tag, "textarea");
  assert.equal(field.value, text);
  assert.equal(field.attributes.readonly, "", "read-only: no on-screen keyboard");
  assert.equal(field.style.fontSize, "16px", "16px: iOS does not zoom in on focus");
  assert.equal(field.style.position, "fixed", "in the viewport: nothing scrolls to it");
  assert.equal(field.tabIndex, -1);
  assert.deepEqual(log.slice(0, 4), [
    ["focus", "textarea", true],
    ["select", "textarea"],
    ["setSelectionRange", 0, text.length],
    ["execCommand", "copy", "textarea", 0, text.length, 1],
  ]);
  assert.deepEqual(doc.body.children, [], "the helper field is removed again");
});

test("after the fallback the Copy button has focus again and the page is where it was", async () => {
  const { doc, log, view } = browser([true]);
  await copyText("x", { doc });
  assert.deepEqual(log.at(-2), ["focus", "button", true], "focus back on the button inside the shadow root");
  assert.deepEqual(log.at(-1), ["scrollTo", 0, 120]);
  assert.equal(view.scrollY, 120);
  const plain = browser([true], { shadowFocus: false });
  assert.equal(copyBySelection("x", plain.doc), true, "nothing focused before: nothing to give focus back to");
});

test("a refused field copy tries a Range selection of the text, then cleans up", () => {
  const { doc, log, selection } = browser([false, true]);
  assert.equal(copyBySelection("entity_id,name\r\n", doc), true);
  const span = doc.created[1];
  assert.equal(span.tag, "span");
  assert.equal(span.textContent, "entity_id,name\r\n");
  assert.equal(span.style.fontSize, "16px");
  assert.equal(span.style.whiteSpace, "pre");
  assert.equal(span.style.webkitUserSelect, "text");
  const copies = log.filter((entry) => entry[0] === "execCommand");
  assert.deepEqual(copies.map((entry) => entry[2]), ["textarea", "span"]);
  assert.ok(log.findIndex((entry) => entry[0] === "addRange") < log.findLastIndex((entry) => entry[0] === "execCommand"));
  assert.equal(selection.rangeCount, 0, "the selection is cleared again");
  assert.deepEqual(doc.body.children, []);
  assert.equal(copyBySelection("x", browser([false, false]).doc), false);
  assert.equal(copyBySelection("x", browser([new Error("blocked"), new Error("blocked")]).doc), false);
});

test("outside a secure context the clipboard API is not used", async () => {
  const written = [];
  const clipboard = { writeText: async (text) => written.push(text) };
  const { doc } = browser([true]);
  assert.equal(await copyText("x", { clipboard, doc, secure: false }), true);
  assert.deepEqual(written, []);
  assert.equal(await copyText("y", { clipboard, doc: browser([]).doc, secure: true }), true);
  assert.deepEqual(written, ["y"]);
});

test("a failed copy opens the text area with the file it had; new calculations update it, a copy closes it", async () => {
  const state = exportState({}, "home");
  const slot = state.slots.report;
  await load(slot, "report", async () => ({ markdown: "first\n", filename: "a.md" }), "1@t1");
  assert.equal(manualText(slot), null);
  markCopied(slot, false, () => {}, () => 1);
  assert.equal(manualText(slot), "first\n");
  await load(slot, "report", async () => ({ markdown: "second\n", filename: "a.md" }), "2@t2");
  assert.equal(slot.copied, null, "the hint goes with the next file (as before)");
  assert.equal(manualText(slot), "second\n", "the text area takes the file Copy and Download take");
  markCopied(slot, true, () => {}, () => 2);
  assert.equal(manualText(slot), null);
});

test("the text area closes when the switch shows the other variant: never the names of the other one", async () => {
  const slot = exportState({}, "home").slots.csv;
  slot.anonymize = false;
  await load(slot, "csv", async () => ({ csv: "entity_id\r\nsensor.kitchen\r\n", filename: "z.csv" }), "1@t1");
  markCopied(slot, false, () => {}, () => 1);
  assert.equal(manualText(slot), "entity_id\r\nsensor.kitchen\r\n");
  slot.anonymize = true;
  slot.key = wantedKey(slot, "1@t1"); // what load() sets first when the switch moved
  assert.equal(manualText(slot), null);
  assert.equal(slot.manual, null);
});

test("Select all focuses the text area and selects its whole text", () => {
  const calls = [];
  const area = {
    value: "a\nb\nc",
    selectionStart: 0,
    selectionEnd: 0,
    focus: (options) => calls.push(["focus", options?.preventScroll === true]),
    select: () => calls.push(["select"]),
    setSelectionRange(start, end) {
      calls.push(["setSelectionRange", start, end]);
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
  assert.equal(selectAll(area), true);
  assert.deepEqual(calls, [["focus", true], ["select"], ["setSelectionRange", 0, 5]]);
});

test("the focused helper field carries no aria-hidden (off-screen, read-only); the unfocused span keeps it", () => {
  const { doc } = browser([false, true]);
  copyBySelection("x", doc);
  const [field, span] = doc.created;
  assert.equal("aria-hidden" in field.attributes, false);
  assert.equal(field.attributes.readonly, "");
  assert.equal(field.style.left, "-9999px");
  assert.equal(span.attributes["aria-hidden"], "true");
});

test("the fallback puts the user's own text selection back, also after the Range attempt", () => {
  const { doc, selection } = browser([false, true]);
  const own = { node: { tag: "p" } };
  selection.ranges = [own];
  assert.equal(copyBySelection("x", doc), true);
  assert.deepEqual(selection.ranges, [own]);
  const failed = browser([false, false]);
  failed.selection.ranges = [own];
  assert.equal(copyBySelection("x", failed.doc), false);
  assert.deepEqual(failed.selection.ranges, [own]);
});

// The text area of the page, as far as followFile uses it.
function textArea(value) {
  const calls = [];
  return {
    calls,
    value,
    selectionStart: 0,
    selectionEnd: 0,
    setSelectionRange(start, end) {
      calls.push([start, end]);
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
}

test("a new file while the text area is open: area, Copy and Download hold the same file", async () => {
  const slot = exportState({}, "home").slots.report;
  await load(slot, "report", async () => ({ markdown: "first\n", filename: "a.md" }), "1@t1");
  markCopied(slot, false, () => {}, () => 1);
  const area = textArea("first\n");
  slot.manual.area = area;
  area.setSelectionRange(0, area.value.length); // Select all
  await load(slot, "report", async () => ({ markdown: "second file\n", filename: "a.md" }), "2@t2");
  assert.equal(manualText(slot), slot.text);
  assert.equal(area.value, "second file\n", "the same node shows the new file");
  assert.deepEqual([area.selectionStart, area.selectionEnd], [0, "second file\n".length], "a whole selection stays whole");
  area.selectionEnd = 3; // the user narrowed it by hand
  const before = area.calls.length;
  await load(slot, "report", async () => ({ markdown: "third\n", filename: "a.md" }), "3@t3");
  assert.equal(area.value, "third\n");
  assert.equal(area.calls.length, before, "a partial selection is not widened");
  await load(slot, "report", async () => {
    throw { code: "incomplete" };
  }, "4@t4");
  assert.equal(manualText(slot), "third\n", "an error shows instead of the area; no file, nothing to copy");
  assert.equal(area.value, "third\n");
});
