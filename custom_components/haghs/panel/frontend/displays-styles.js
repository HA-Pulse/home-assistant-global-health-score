// HAGHS panel: the look of the pages below the tabs: lists (entries without a value, updates, repairs, devices,
// excluded), the history, the settings and the report. The same calm sheet as the start page (causes-styles.js):
// the rows of one list on a card, split by a fine line, its name above it; 14 px text with one 13 px line below it. Theme colours
// only; green for what a solved group brings and for what can be tapped, amber for what costs points.
import { CAUSE_STYLES } from "./causes-styles.js";

export const DISPLAY_STYLES = `
/* A row: what it is and one line below, on the right what can be done with it. */
.lrow, .zrow, .xrow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center;
                      min-height: 64px; padding: 10px 0; border-top: 1px solid var(--hg-line); }
.rowlist, .rowlist ul { display: block; margin: 0; padding: 0; list-style: none; min-width: 0; }
.rowlist:has(> .lrow, > .zrow, > li):not(.fold .rowlist) { margin-top: 10px; padding: 2px 16px; }
.rowlist > .zrow:first-child { border-top: 0; }
.rowlist > .lrow:first-child, .rowlist li:first-child > .xrow { border-top: 0; }
.txt.item { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
.txt.item .nm { font-size: 14px; line-height: 1.35; }
.txt.item .meta { display: block; margin: 0 0 0 -.9em; clip-path: inset(0 0 0 .9em); font-size: 13px; line-height: 1.4; color: var(--hg-fg-2); }
/* A detail that does not fit moves to the next line as a whole. The dot between two details stands in the gap before
   the second one; at the start of a line that gap lies outside the visible part, so no line begins or ends with it. */
.txt.item .meta > span { display: inline-block; max-width: 100%; padding-left: .9em; position: relative; }
.txt.item .meta .dot { position: absolute; left: 0; width: .9em; text-align: center; }
a.txt.item { color: inherit; text-decoration: none; min-height: 44px; align-content: center; }
a.txt.item:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; border-radius: 6px; }
.acts { display: flex; gap: 4px; align-items: center; justify-content: flex-end; }
.acts > a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 4px; color: var(--hg-accent-fg);
            font-size: 13px; font-weight: 500; text-decoration: none; }
.empty-list { margin: 0; padding: 10px 0; color: var(--hg-fg-2); line-height: 1.5; }
.otherwise { color: var(--hg-warn-fg); }
.note { margin: 0; padding: 0; color: var(--hg-fg-2); font-size: 13px; line-height: 1.5; }
.note.tidy { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; margin-top: 12px; }
.notes { display: grid; gap: 6px; margin-top: 12px; }
.btn.more { justify-self: start; margin: 8px 0 12px; }
.end-link { justify-content: flex-start; padding: 0; }
/* The check before an update: how good a row is, and below it what it is about. */
.mark { font-size: 13px; font-weight: 500; white-space: nowrap; color: var(--hg-fg-2); }
.mark.ok { color: var(--hg-accent-fg); }
.mark.attention, .mark.stop { color: var(--hg-warn-fg); }
.mark.stop { font-weight: 700; }
.rowlist .check-items { display: grid; gap: 10px; margin: 0; padding: 0 0 14px 14px; }
.check-items li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; font-size: 14px;
                  line-height: 1.35; overflow-wrap: anywhere; }
.check-items small { display: block; margin-top: 2px; font-size: 13px; line-height: 1.4; color: var(--hg-fg-2); }
.check-items a, .section > .note a { color: var(--hg-accent-fg); font-weight: 500; }
.check-items a { display: inline-flex; align-items: center; min-height: 44px; font-size: 13px; text-decoration: none; }
.section > .note { margin-top: 10px; }
/* The head of one list on a page: its name and one line that says what is in it. */
.section { min-width: 0; }
.section > .part:first-child { margin-top: 8px; }
/* Search, order and Select above a list. */
.list-toolbar { position: relative; z-index: 1; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.list-toolbar.view-open, .list-toolbar.filter-open { z-index: 3; }
.search-box { flex: 1 1 100%; display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; padding: 0 14px;
              background: var(--hg-card); border: 1px solid var(--hg-line); border-radius: 14px; color: var(--hg-fg-2);
              cursor: text; }
.search-box > svg { width: 20px; height: 20px; flex: none; }
.search-box:focus-within { outline: 3px solid var(--hg-accent); outline-offset: 0; }
.search { flex: 1; min-width: 0; border: 0; padding: 12px 0; background: transparent; color: var(--primary-text-color);
          font: inherit; font-size: 16px; text-overflow: ellipsis; }
.search::placeholder { color: var(--hg-fg-2); text-overflow: ellipsis; }
.search:focus-visible { outline: none; }
.view-menu, .filter-menu { position: relative; min-width: 0; }
.view-toggle > span, .filter-toggle > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.view-toggle[aria-expanded="true"] svg, .filter-toggle[aria-expanded="true"] svg { transform: rotate(180deg); }
.select-toggle { margin-left: auto; }
/* What the pills open: a sheet at the bottom on a phone, else a box under the pill. */
.view-panel, .seg.filter-list { position: absolute; left: 0; top: calc(100% + 6px); z-index: 4; background: var(--hg-card);
  color: var(--primary-text-color); border: 1px solid var(--hg-line); border-radius: 16px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, .28); }
.view-panel { display: grid; gap: 16px; width: min(400px, calc(100vw - 40px)); padding: 18px; }
.view-panel[hidden], .seg.filter-list[hidden], .row-menu-list[hidden] { display: none; }
.view-title { font-size: 16px; font-weight: 500; }
.view-group { display: grid; gap: 8px; }
.view-label { font-size: 13px; color: var(--hg-fg-2); }
.view-close { justify-content: center; }
.seg.filter-list { display: grid; width: max-content; min-width: 100%; max-width: min(360px, calc(100vw - 40px));
                   padding: 6px; overflow: hidden; }
.seg.filter-list button { text-align: left; }
/* A few choices side by side, one of them on. */
.seg { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 4px; border-radius: 14px; background: var(--hg-bg-2); }
.seg.filter-list { background: var(--hg-card); grid-template-columns: 1fr; }
.seg.range { grid-template-columns: repeat(4, 1fr); background: var(--hg-card); border: 1px solid var(--hg-line); }
:host(.dark) .seg.range { border-color: transparent; }
.seg button { min-height: 44px; padding: 6px 10px; border: 0; border-radius: 10px; background: none; color: var(--hg-fg-2);
              font: inherit; font-size: 13px; cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--hg-accent-soft); color: var(--hg-accent-fg); font-weight: 500; }
.seg button:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: -3px; }
.view-panel .seg.sort button:first-child { grid-column: 1 / -1; }
/* A group of rows that opens and closes. */
.group { border-top: 1px solid var(--hg-line); }
.group:first-child { border-top: 0; }
/* The groups of the zombies: a card each, its head is the name of the list. */
.rowlist > .group { margin-top: 12px; padding: 2px 16px; border-top: 1px solid var(--hg-line); }
:host(.dark) .rowlist > .group { border-color: transparent; }
.ghead { display: flex; gap: 12px; align-items: center; width: 100%; min-height: 68px; padding: 10px 0; border: 0;
         background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.ghead:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; border-radius: 6px; }
.ghead .t { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ghead b { display: block; font-size: 16px; font-weight: 500; line-height: 1.3; }
.ghead .sub { display: block; margin-top: 2px; font-size: 13px; color: var(--hg-fg-2); }
.ghead .end { display: flex; gap: 8px; align-items: center; justify-content: flex-end; }
.ghead svg { width: 20px; height: 20px; flex: none; color: var(--hg-fg-2); }
.ghead[aria-expanded="true"] svg { transform: rotate(180deg); }
.group > .zrow, .fold .rowlist { padding-left: 14px; }
.fold .ghead { min-height: 64px; }
.fold .ghead b { font-size: 14px; font-weight: 400; line-height: 1.35; }
.rowlist > .fold:not(:first-child) > .group { border-top: 1px solid var(--hg-line); }
/* The menu of a row. */
.row-menu { position: relative; display: inline-block; }
.dots { width: 44px; height: 44px; margin-right: -10px; padding: 12px; border: 0; border-radius: 50%; background: none;
        cursor: pointer; color: var(--hg-fg-2); display: inline-grid; place-items: center; }
.dots svg { width: 20px; height: 20px; }
.dots:hover, .dots:focus-visible { background: var(--hg-bg-2); outline: none; }
.row-menu-list { position: absolute; right: 0; top: 100%; z-index: 5; min-width: 240px; padding: 6px 0;
                 background: var(--hg-card); border-radius: 16px; box-shadow: 0 8px 28px rgba(0, 0, 0, .28); }
/* On a card of the same colour: a shadow alone does not show in a dark theme, the edge does. */
:host(.dark) .row-menu-list, :host(.dark) .view-panel, :host(.dark) .seg.filter-list { border: 1px solid rgba(255, 255, 255, .22); }
.row-menu-list > * { display: block; width: 100%; min-height: 48px; padding: 12px 18px; border: 0; background: none;
                     color: inherit; font: inherit; font-size: 14px; text-align: left; text-decoration: none; cursor: pointer; }
.row-menu-list > *:hover, .row-menu-list > *:focus-visible { background: var(--hg-bg-2); outline: none; }
.row-menu-list .eid-item .eid { display: block; margin-top: 2px; font-size: 12px; color: var(--hg-fg-2);
                                overflow-wrap: anywhere; user-select: text; }
/* A copy that did not work: the entry says so in the amber text colour, the ID stays to read or select. */
.row-menu-list .eid-item.failed .eid-label { color: var(--hg-warn-fg); }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0);
  white-space: nowrap; border: 0; }
/* The history: the line, then what happened, day by day. */
.chart { padding-top: 8px; }
.chart svg { width: 100%; height: auto; display: block; overflow: visible; }
.chart .grid { stroke: var(--hg-line); stroke-width: 1; }
.chart .grid.top { stroke: var(--hg-fg-3); stroke-opacity: .45; }
.chart .lbl { fill: var(--hg-fg-2); font-size: 12px; font-variant-numeric: tabular-nums; }
.chart .line { display: inline; fill: none; stroke: var(--hg-accent); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.chart .rs { stroke: var(--hg-fg-2); stroke-dasharray: 3 3; }
.chart .act { fill: var(--hg-accent-fg); }
.chart .pt { cursor: pointer; outline: none; }
.chart .pt.inert { cursor: default; }
.chart .pt .hit { fill: transparent; }
.chart .pt .ring { fill: var(--primary-background-color, #fafafa); stroke: var(--hg-accent); stroke-width: 2; opacity: 0; }
.chart .pt:hover .ring, .chart .pt:focus-visible .ring { opacity: 1; }
.chart .pt:focus-visible .hit { stroke: var(--hg-accent-line); stroke-width: 2; }
.legend { display: flex; gap: 16px; margin-top: 8px; font-size: 13px; color: var(--hg-fg-2); flex-wrap: wrap; }
.legend .sym { margin-right: 6px; }
.day-head { margin: 28px 0 0; font-size: 17px; font-weight: 500; line-height: 1.3; }
ul.moves { list-style: none; margin: 10px 0 0; padding: 2px 16px; }
.mv { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; padding: 12px 0; border-top: 1px solid var(--hg-line);
      align-items: start; }
.moves > .mv:first-child { border-top: 0; }
.mv .says { font-size: 14px; line-height: 1.4; overflow-wrap: anywhere; }
.mv .under { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; font-size: 13px; color: var(--hg-fg-2); }
/* 44 px to tap, without pushing the rows apart. */
.mv .under button, .mv .detail button { display: inline-flex; align-items: center; min-height: 44px; margin: -10px 0; padding: 0;
  border: 0; background: none; color: var(--hg-accent-fg); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.mv button:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; border-radius: 6px; }
.mv .detail, .mv .calc { margin: 8px 0 0; font-size: 13px; line-height: 1.5; color: var(--hg-fg-2); overflow-wrap: anywhere; }
.mv .detail p { margin: 0 0 8px; }
.mv .calc { display: grid; gap: 4px; padding: 0; list-style: none; }
.mv > .calc { grid-column: 1 / -1; margin-top: 0; }
.mv .calc li { display: flex; gap: 12px; }
.mv .calc .t { flex: 1; min-width: 0; }
.mv .calc .p { white-space: nowrap; font-variant-numeric: tabular-nums; }
.mv .calc .sum { margin-top: 4px; padding-top: 8px; border-top: 1px solid var(--hg-line); color: var(--primary-text-color); font-weight: 500; }
.mv .detail[hidden], .mv .calc[hidden] { display: none; }
.mv .delta { font-size: 14px; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
.mv .delta.up { color: var(--hg-accent-fg); }
.mv .delta.down { color: var(--hg-warn-fg); }
.mv:focus-visible, .day-head:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; border-radius: 6px; }
.mv.hl, .day-head.hl { background: var(--hg-accent-soft); transition: background .3s; }
:host(.narrow) .view-panel { position: fixed; left: 0; right: 0; bottom: 0; top: auto; width: auto; max-height: 85vh;
  overflow-y: auto; border-radius: 20px 20px 0 0; padding: 20px 20px calc(20px + env(safe-area-inset-bottom, 0px)); }
/* A very narrow phone: the names need the room more than the frame. */
@media (max-width: 360px) {
  .lines, .rowlist:has(> .lrow, > .zrow, > li):not(.fold .rowlist), .rowlist > .group, ul.moves { padding-left: 12px; padding-right: 12px; }
  .lrow, .zrow, .xrow { gap: 6px; }
  .acts { gap: 0; }
}
@media (max-width: 480px) {
  .view-panel { position: fixed; left: 0; right: 0; bottom: 0; top: auto; width: auto; max-height: 85vh; overflow-y: auto;
                border-radius: 20px 20px 0 0; padding: 20px 20px calc(20px + env(safe-area-inset-bottom, 0px)); }
}
`;

// Every page below the tabs uses the shared parts of the start page's look too (rows with a chevron, part heads).
export const PAGE_STYLES = CAUSE_STYLES + DISPLAY_STYLES;
