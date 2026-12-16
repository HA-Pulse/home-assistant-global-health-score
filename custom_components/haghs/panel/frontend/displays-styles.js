// Styles of the P3 pages (What helps most, coverage, zombies, excluded, history), added by each page next to the
// shell's STYLES. Theme colours only; emerald for gains (R7), the theme's warning colour for "would count" and
// falls; "can be deleted" stays neutral (SPEC r3).
export const DISPLAY_STYLES = `
.gain { font-family: var(--hg-mono); font-size: 12px; color: var(--hg-accent-fg); background: var(--hg-accent-soft);
        border: 1px solid var(--hg-accent-line); border-radius: 999px; padding: 3px 9px; white-space: nowrap; }
.gain.zero { color: var(--hg-fg-2); background: var(--hg-bg-2); border-color: var(--hg-line); }
.txt a { color: var(--hg-accent-fg); text-decoration: none; }
.txt a:hover, .txt a:focus-visible { text-decoration: underline; outline: none; }
.txt .sep::before { content: " · "; }
.txt .acts { display: inline-flex; gap: 4px; vertical-align: middle; margin-left: 6px; }
/* b4 U1: "reachable: N" under the gauge, the best next step's button, the other rows folded. */
.reach { margin-top: 2px; font-family: var(--hg-mono); font-size: 11px; color: var(--hg-fg-2); }
.txt .step { display: block; margin-top: 6px; }
.txt .step a.btn { display: inline-block; color: var(--primary-text-color); }
.txt .step a.btn:hover, .txt .step a.btn:focus-visible { text-decoration: none; }
details.more-help { padding: 0 0 4px; color: var(--primary-text-color); }
details.more-help > summary { padding: 6px 22px; color: var(--hg-fg-2); }
details.more-help > ul.rows { padding-top: 0; }
/* b4 U1: on a desktop (HA's narrow off, the breakpoint of tabs and bottom bar) score and best next step side by side,
   coverage and advisor full width below; on a phone stacked: the gauge card, the best next step, the pillar card
   (Z-20261214-10), then coverage and advisor. */
.overview-top { display: grid; gap: 16px; min-width: 0; }
.overview-top > .card { min-width: 0; }
/* Z-20261214-10: on a phone the pillar tiles and the formula follow the best next step as a card of their own; the
   gauge card keeps the space below "reachable" that the tiles gave it. */
.card.pillars .split { margin-top: 18px; }
.card.gauge-only .gauge { padding-bottom: 18px; }
:host(:not(.narrow)) main:has(.overview-top) { max-width: 1040px; }
:host(:not(.narrow)) .overview-top { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
.note { padding: 10px 20px 14px; font-size: 12px; color: var(--hg-fg-2); line-height: 1.45; }
.note p { margin: 0 0 4px; }
/* b5 (owner design 2026-12-14): Coverage's tiles, each a dot, its name and one muted line below it, on a light grey in
   the light theme (the raised surface in dark); two columns on a phone, the database tile first and full width. */
.cov { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; padding: 14px; }
.cov .tile-c { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: 10px; row-gap: 1px;
               align-items: center; align-content: center; padding: 10px 12px; border-radius: 12px;
               background: var(--hg-tile); min-width: 0; font-size: 13.5px; color: inherit; text-decoration: none; }
.cov .d { width: 10px; height: 10px; border-radius: 50%; flex: none; grid-column: 1; grid-row: 1; }
.cov .d.ok { background: var(--hg-accent); }
.cov .d.no { background: transparent; border: 1.5px solid var(--hg-fg-2); }
.cov .d.fail { background: var(--hg-warn); }
.cov .lb { grid-column: 2; grid-row: 1; overflow-wrap: break-word; hyphens: auto; }
.cov em { grid-column: 2; grid-row: 2; font-style: normal; color: var(--hg-fg-2); font-size: 12.5px; overflow-wrap: break-word;
          hyphens: auto; }
.cov .tile-c > svg { grid-column: 3; grid-row: 1 / span 2; width: 20px; height: 20px; color: var(--hg-fg-2); }
/* The database tile: first, the full row, its line the database facts, a chevron to the scoring docs. The facts
   stay one line, cut with an ellipsis where they do not fit (the whole sentence is the tile's tooltip). */
.cov .tile-c.wide { grid-column: 1 / -1; }
.cov em.db-facts { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
a.tile-c:hover, a.tile-c:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
.seg { display: inline-flex; border: 1px solid var(--hg-line); border-radius: 999px; overflow: hidden; flex-wrap: nowrap; }
.card-head.wrap { flex-wrap: wrap; }
:host(.narrow) .card-head.wrap .cap { flex-basis: 100%; margin-left: 0; }
.seg button { font: inherit; font-size: 12.5px; padding: 5px 12px; color: var(--hg-fg-2); background: none; border: 0;
              cursor: pointer; white-space: nowrap; }
.seg button[aria-pressed="true"] { background: var(--hg-accent-soft); color: var(--hg-accent-fg); }
.seg button:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
.card-head .seg { margin-left: 4px; }
.card-head .chip { font-size: 11px; }
.filters { display: flex; gap: 8px; padding: 12px 20px; border-bottom: 1px solid var(--hg-line); flex-wrap: wrap; align-items: center; }
.search { flex: 1; min-width: 160px; font: inherit; font-size: 13px; color: var(--primary-text-color); background: transparent;
          border: 1px solid var(--hg-line); border-radius: 8px; padding: 7px 10px; text-overflow: ellipsis; }
.search::placeholder { text-overflow: ellipsis; }
.search:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: 0; }
/* Room under the last zombie row before the note (#290). */
.zlist { padding-bottom: 8px; }
.group { border-top: 1px solid var(--hg-line); }
.group:first-child { border-top: 0; }
.ghead { display: flex; gap: 10px; align-items: center; padding: 11px 20px; font: inherit; font-size: 13.5px; width: 100%;
         background: none; border: 0; color: inherit; cursor: pointer; text-align: left; flex-wrap: wrap; }
.ghead:hover, .ghead:focus-visible { background: var(--hg-bg-2); outline: none; }
.ghead .caret { color: var(--hg-fg-2); width: 12px; flex: none; }
.ghead b { font-weight: 600; }
.ghead .sub { color: var(--hg-fg-2); font-size: 12px; }
.ghead .end { margin-left: auto; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
.ghead .why-zero { font-size: 11.5px; color: var(--hg-fg-2); }
.zrow { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; padding: 6px 8px 6px 20px; align-items: center;
        border-top: 1px solid var(--hg-line); }
.zrow .txt, .xrow .txt { overflow-wrap: anywhere; }
.why { font-family: var(--hg-mono); font-size: 10.5px; color: var(--hg-fg-2); margin-left: 4px; }
.acts { display: flex; gap: 4px; align-items: center; flex-wrap: nowrap; justify-content: flex-end; }
.acts a { color: var(--hg-accent-fg); text-decoration: none; font-size: 13px; }
/* "counts as a zombie otherwise": text in the warning colour (dark amber in light, AA on the card), on the card colour. */
.chip.warn { color: var(--hg-warn-fg); background: var(--hg-card); border-color: var(--hg-warn-fg); }
.btn.more { margin: 8px 20px 12px; }
.xrow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 6px 14px;
        border-radius: 8px; }
/* b4 (U2): one row layout on Zombies, Excluded and the list pages, the main action and the ⋯ menu on the right. b5
   (Z-20261214-14): at most two lines on every width, the name above its details (device, since when); the entity ID
   lives in the ⋯ menu (its area stays for a caller that still passes one). */
.txt.item { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-areas: "nm" "meta" "eid";
            column-gap: 12px; row-gap: 1px; align-items: center; }
.txt.item .nm { grid-area: nm; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.txt.item .meta { grid-area: meta; color: var(--hg-fg-2); font-size: 12.5px; margin-top: 1px; }
.txt.item .eid { grid-area: eid; font-family: var(--hg-mono); font-size: 10.5px; color: var(--hg-fg-2); }
.txt.item .meta .hint { white-space: nowrap; }
.txt.item .grp { font-size: 12px; color: var(--hg-fg-2); }
.txt.item .why-zero { font-size: 11.5px; color: var(--hg-fg-2); }
.group.single .zrow { padding-left: 20px; border-top: 0; }
.row-menu, .view-menu { position: relative; display: inline-block; }
.dots { width: 44px; height: 44px; padding: 12px; border: 0; border-radius: 50%; background: none; cursor: pointer;
        color: var(--hg-fg-2); display: inline-grid; place-items: center; }
.dots svg { width: 20px; height: 20px; }
.dots:hover, .dots:focus-visible { background: var(--hg-bg-2); outline: none; }
.row-menu-list { position: absolute; right: 0; top: 100%; z-index: 5; min-width: 220px; padding: 6px 0;
                 background: var(--hg-card); border-radius: 12px; box-shadow: 0 4px 18px rgba(0, 0, 0, .25); }
.row-menu-list[hidden], .view-panel[hidden] { display: none; }
.row-menu-list > * { display: block; padding: 10px 16px; color: inherit; text-decoration: none; font-size: 14px; }
.row-menu-list > *:hover, .row-menu-list > *:focus-visible { background: var(--hg-bg-2); outline: none; }
.row-menu-list > button { width: 100%; font: inherit; font-size: 14px; text-align: left; border: 0; background: none;
                          cursor: pointer; }
/* b5: "Copy entity ID" with the ID below it, after a divider. */
.row-menu-list .eid-item { border-top: 1px solid var(--hg-line); }
.row-menu-list .eid-item:first-child { border-top: 0; }
.row-menu-list .eid-item .eid { display: block; margin-top: 2px; font-family: var(--hg-mono); font-size: 12px;
                                color: var(--hg-fg-2); overflow-wrap: anywhere; user-select: text; }
/* A copy that did not work: the entry says so in the amber text colour, the ID stays to read or select. */
.row-menu-list .eid-item.failed .eid-label { color: var(--hg-warn-fg); }
/* b5 (Z-20261214-14): the Excluded row's Undo or Enable, an icon in a 44 px round hit area. */
.icon-act { width: 44px; height: 44px; padding: 11px; border: 1px solid transparent; border-radius: 50%; background: none;
            color: var(--hg-accent-fg); cursor: pointer; display: inline-grid; place-items: center; flex: none; }
.icon-act svg { width: 22px; height: 22px; }
.icon-act:hover:not(:disabled), .icon-act:focus-visible { background: var(--hg-accent-soft); border-color: var(--hg-accent-line);
                                                         outline: none; }
.icon-act:disabled { opacity: .45; cursor: default; }
/* Touch screens: every text action of a list row is at least 44 px high. */
@media (pointer: coarse) {
  .acts > .btn, .acts > a, .acts .hg-irr-act > button { min-height: 44px; display: inline-flex; align-items: center; }
}
/* b5 (Z-20261214-14, -15; owner design 2026-12-14): the toolbar of the lists (Zombies, Excluded, History): a tinted,
   framed area of its own above the list cards, the search with its magnifier across the full width, below it the
   filter or View pill on the left and Select on the right, fields and pills on the card colour. It stays above the
   cards (z-index 1) but below the fixed bottom bar on a phone (.bottom, z-index 2), so it never paints over the
   tabs while the page scrolls; only while its View menu or filter list is open it rises above them, so the open menu
   lies over the list and the bar. */
.filters.list-toolbar { position: relative; z-index: 1; gap: 12px; padding: 14px; background: var(--hg-toolbar-bg);
                        border: 1px solid var(--hg-toolbar-line); border-radius: var(--ha-card-border-radius, 16px); }
.filters.list-toolbar.view-open, .filters.list-toolbar.filter-open { z-index: 3; }
.list-toolbar .search, .list-toolbar .btn, .list-toolbar .seg { background: var(--hg-card); }
.list-toolbar .search-box { flex: 1 1 100%; display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px;
                            padding: 0 14px; background: var(--hg-card); border: 1px solid var(--hg-toolbar-line);
                            border-radius: 12px; color: var(--hg-fg-2); cursor: text; }
.list-toolbar .search-box > svg { width: 20px; height: 20px; flex: none; }
.list-toolbar .search-box:focus-within { outline: 2px solid var(--hg-accent-line); outline-offset: 0; }
.list-toolbar .search-box .search { flex: 1; min-width: 0; border: 0; padding: 12px 0; font-size: 15px; }
.list-toolbar .search-box .search:focus-visible { outline: none; }
.list-toolbar .btn { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 16px;
                     font-size: 14px; border-radius: 999px; }
.list-toolbar .btn svg { width: 20px; height: 20px; flex: none; }
.list-toolbar .select-toggle { margin-left: auto; flex: none; }
/* The filter or View pill shares its row with Select: it takes what is left and cuts its text with an ellipsis. */
.list-toolbar .view-menu, .list-toolbar .filter-menu { flex: 1 1 0; min-width: 0; }
.list-toolbar .view-toggle, .list-toolbar .filter-toggle { max-width: 100%; }
.list-toolbar .view-toggle > span, .list-toolbar .filter-toggle > span { min-width: 0; overflow: hidden;
                                                                        text-overflow: ellipsis; white-space: nowrap; }
.list-toolbar .seg button[aria-pressed="true"] { background: var(--hg-accent-soft); }
/* The list card under it: the card colour with a fine border in the divider colour (white on HA's light grey page). */
.list-toolbar + .card { background: var(--hg-card); border: 1px solid var(--hg-line); }
/* Excluded's filter: a pill that opens the reasons with their counts as a list under it. */
.filter-menu { position: relative; min-width: 0; }
.filter-toggle[aria-expanded="true"] svg { transform: rotate(180deg); }
.list-toolbar .seg.filter-list, :host(.narrow) .list-toolbar .seg.filter-list {
  position: absolute; left: 0; top: calc(100% + 6px); z-index: 4; display: grid; grid-template-columns: 1fr;
  width: max-content; min-width: 100%; max-width: min(360px, calc(100vw - 48px)); padding: 6px 0; border-radius: 12px;
  border: 1px solid var(--hg-line); box-shadow: 0 4px 18px rgba(0, 0, 0, .25); }
.seg.filter-list[hidden] { display: none !important; }
.list-toolbar .seg.filter-list button, :host(.narrow) .list-toolbar .seg.filter-list button {
  min-height: 44px; padding: 10px 16px; font-size: 14px; text-align: left; white-space: normal; }
/* Page heads (owner design): the title large, one muted line below it, outside any card. */
.page-head { display: grid; gap: 4px; padding: 4px 4px 0; min-width: 0; }
.page-title { margin: 0; font-size: 26px; font-weight: 600; line-height: 1.2; overflow-wrap: anywhere; }
.page-sub { margin: 0; font-size: 14px; color: var(--hg-fg-2); line-height: 1.4; }
/* The heading of a list or a section outside its card: small, uppercase and muted, close above the card. */
.xgroup, .section-heading, .list-heading h2 { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: .08em;
                                             text-transform: uppercase; color: var(--hg-fg-2); overflow-wrap: anywhere; }
.xgroup, .section-heading, .list-heading { margin: 8px 6px -8px; }
.list-heading { display: flex; gap: 4px 10px; align-items: baseline; flex-wrap: wrap; }
.list-heading .sub { font-size: 12px; color: var(--hg-fg-2); }
/* b5 (owner design): Excluded, one card per reason under its heading, the rows split by dividers. */
.xlist { display: grid; gap: 16px; min-width: 0; }
.xcard ul.rows { padding: 0; gap: 0; }
.xcard li + li { border-top: 1px solid var(--hg-line); }
.xcard .xrow { padding: 10px 8px 10px 20px; border-radius: 0; }
/* A row's chips on a line of their own (the Excluded row's "counts as a zombie otherwise", only where it would). */
.txt.item .badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.badges .chip.warn { font-family: inherit; font-size: 12.5px; padding: 2px 10px; }
/* Zombies (owner design): an amber dot before each row. */
.zdot { width: 10px; height: 10px; border-radius: 50%; background: var(--hg-warn); flex: none; }
/* The overview's "Tips without points" under the best next step, after a divider. */
.tips-label { margin: 4px 22px 0; padding-top: 12px; border-top: 1px solid var(--hg-line); font-size: 13px; font-weight: 600; }
.tips-label::first-letter { text-transform: uppercase; }
.note.db-facts { padding-top: 0; }
.card-head .gain { font-size: 11px; }
/* The View line and its menu: a popover under the line, a sheet at the bottom on phones. */
.view-toggle { display: inline-flex; align-items: center; gap: 4px; padding-right: 8px; }
.view-toggle svg { width: 18px; height: 18px; flex: none; }
.view-toggle[aria-expanded="true"] svg { transform: rotate(180deg); }
.card.view-open { overflow: visible; }
.view-panel { position: absolute; right: 0; top: calc(100% + 6px); z-index: 4; width: min(400px, calc(100vw - 32px));
              display: grid; gap: 12px; padding: 14px 16px; background: var(--hg-card); color: var(--primary-text-color);
              border: 1px solid var(--hg-line); border-radius: 12px; box-shadow: 0 4px 18px rgba(0, 0, 0, .25); }
.view-title { font-weight: 600; font-size: 13.5px; }
.view-group { display: grid; gap: 6px; }
.view-label { font-size: 12px; color: var(--hg-fg-2); }
/* The choices in the menu: two columns that flow into rows (the sort's name order across), wide or narrow. */
.zombie-filters .view-panel .seg { display: grid; grid-auto-flow: row; grid-template-columns: 1fr 1fr; border-radius: 12px;
                                   width: 100%; }
.zombie-filters .view-panel .seg button { text-align: center; }
.zombie-filters .view-panel .seg.sort button:first-child { grid-column: 1 / -1; }
.view-close { justify-self: end; }
.clear.small { font-size: 12.5px; }
details.list { padding: 0 14px 6px 54px; font-size: 12.5px; }
details.list summary { padding: 2px 0 4px; color: var(--hg-accent-fg); }
details.list ul { list-style: none; margin: 0 0 4px; padding: 0; display: grid; gap: 6px; }
details.list li { color: var(--primary-text-color); overflow-wrap: anywhere; line-height: 1.4; }
details.list li a { color: var(--hg-accent-fg); text-decoration: none; }
details.list li a:hover, details.list li a:focus-visible { text-decoration: underline; outline: none; }
details.list small { display: block; color: var(--hg-fg-3); font-size: 11.5px; }
details.list p { color: var(--hg-fg-2); }
.note.recorder { padding-top: 4px; }
.chart { padding: 14px 20px 6px; }
.chart svg { width: 100%; height: auto; display: block; overflow: visible; }
.chart .grid { stroke: var(--hg-line); stroke-width: 1; }
.chart .lbl { fill: var(--hg-fg-2); font-family: var(--hg-mono); font-size: 10px; }
.chart .grid.top { stroke: var(--hg-fg-3); stroke-opacity: .45; }
.chart .line { fill: none; stroke: var(--hg-accent); stroke-width: 2; stroke-linejoin: round; }
.chart .rs { stroke: var(--hg-fg-2); stroke-dasharray: 3 3; }
.chart .act { fill: var(--hg-accent-fg); }
.chart .pt { cursor: pointer; outline: none; }
.chart .pt.inert { cursor: default; }
.chart .pt .hit { fill: transparent; }
.chart .pt .ring { fill: var(--hg-card); stroke: var(--hg-accent); stroke-width: 2; opacity: 0; }
.chart .pt.restart .ring { stroke: var(--hg-fg-2); }
.chart .pt:hover .ring, .chart .pt:focus-visible .ring { opacity: 1; }
.chart .pt:focus-visible .hit { stroke: var(--hg-accent-line); stroke-width: 2; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0);
  white-space: nowrap; border: 0; }
.legend { display: flex; gap: 14px; padding: 0 20px 10px; font-size: 11.5px; color: var(--hg-fg-2); flex-wrap: wrap; }
.legend .sym { font-family: var(--hg-mono); margin-right: 4px; }
ul.moves { list-style: none; margin: 0; padding: 0 8px 10px; }
.mv { display: grid; grid-template-columns: 96px minmax(0, 1fr) auto; gap: 12px; padding: 9px 12px; border-top: 1px solid var(--hg-line); align-items: start; }
/* b6: an entry's line wraps over as many lines as it needs (never cut: every name readable on a phone without opening
   it, so no tooltip); a note or times under "Details", the calculation behind "How was it calculated?" (inside Details,
   or on the line when Details would only repeat it). Theme colours where HA has one (light and dark); the
   Details and "How was it calculated?" buttons use the panel's accent text colour, because HA's --primary-color
   (#03a9f4) is 2.6:1 on a light card: #047857 is 5.5:1 on #fff (5.0:1 on the highlighted row), #34d399 8.9:1 on
   #1c1c1c (7.4:1 highlighted). A button that would squeeze the text (a long line on a phone) moves below it
   (flex-wrap): the text keeps the full width; the 9 px row gap equals the button's negative top margin, so a
   button below never covers the text. */
.mv .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 9px 8px; min-width: 0; }
.mv .line { flex: 1 1 auto; min-width: 0; white-space: normal; overflow-wrap: anywhere;
            color: var(--primary-text-color); }
.mv .more-btn { flex: none; background: none; border: 0; padding: 6px 8px; margin: -6px -4px; font: inherit; font-size: 11.5px;
                color: var(--hg-accent-fg); cursor: pointer; border-radius: 4px; }
.mv .more-btn:hover { text-decoration: underline; }
.mv .more-btn:focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: 1px; }
.mv .detail { display: block; margin-top: 4px; font-size: 12px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
.mv .txt > .calc { margin: 9px 0 0; font-size: 12px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
.mv .detail[hidden], .mv .calc[hidden] { display: none; }
.mv .detail p { margin: 0; }
/* "How was it calculated?": a control of its own, 44 px high to tap on a phone. */
.mv .calc-btn { display: inline-flex; align-items: center; min-height: 44px; background: none; border: 0; padding: 0 8px;
                margin: 0 -8px; font: inherit; font-size: 11.5px; color: var(--hg-accent-fg); cursor: pointer;
                border-radius: 4px; }
.mv .calc-btn:hover { text-decoration: underline; }
.mv .calc-btn:focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: -2px; }
/* On the line it keeps its 44 px and reaches into the row's 9 px padding (.mv), never past the row's edge, so a tap
   near the divider never lands on the neighbouring row's button; the line may grow by a few px for it. */
.mv .head > .calc-btn { flex: none; margin: -9px -8px; }
.mv .when { font-family: var(--hg-mono); font-size: 11px; color: var(--hg-fg-2); padding-top: 2px; }
.mv .delta { font-family: var(--hg-mono); font-size: 12.5px; white-space: nowrap; }
.mv .delta.up { color: var(--hg-accent-fg); }
.mv .delta.down { color: var(--primary-text-color); }
.mv.restart { opacity: .7; }
.mv:focus-visible, .day-head:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
.mv.hl, .day-head.hl { background: var(--hg-accent-soft); transition: background .3s; }
.day-head { margin: 0; padding: 12px 20px 6px; font-size: 12px; font-weight: 500; color: var(--hg-fg-2);
  font-family: var(--hg-mono); letter-spacing: .02em; border-radius: 6px; }
.days .mv { grid-template-columns: 52px minmax(0, 1fr) auto; }
:host(.narrow) .row.help { grid-template-columns: 28px 1fr; }
/* The gain chip and the "earned" chip go under the text, as wide as their text (not into the 28px badge column). */
:host(.narrow) .row.help > .gain, :host(.narrow) .row.help > .chip { grid-column: 2; justify-self: start; }
/* b5: on phones too the one main action and ⋯ stay right of the two lines (an icon, a short word and ⋯). */
:host(.narrow) .zrow { grid-template-columns: auto minmax(0, 1fr) auto; padding-left: 20px; }
:host(.narrow) .zrow .acts, :host(.narrow) .xrow .acts { justify-content: flex-end; }
:host(.narrow) .xrow { grid-template-columns: minmax(0, 1fr) auto; }
/* b5: on a phone the details of a zombie or excluded row stay on one line, cut with an ellipsis (two lines a row). */
:host(.narrow) .zrow .txt.item .meta, :host(.narrow) .xrow .txt.item .meta { white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; }
/* With a label ("counts as a zombie otherwise", "can be deleted") the details take at most half the line, so the
   label always keeps the other half in sight; both are cut with an ellipsis where they do not fit. */
:host(.narrow) .txt.item .meta.tagged { display: flex; align-items: baseline; }
:host(.narrow) .txt.item .meta.tagged > .det { flex: 0 1 auto; min-width: 0; max-width: 50%; overflow: hidden;
  text-overflow: ellipsis; }
:host(.narrow) .txt.item .meta.tagged > .msep { flex: none; white-space: pre; }
:host(.narrow) .txt.item .meta.tagged > .hint { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
:host(.narrow) .txt.item { grid-template-columns: minmax(0, 1fr); grid-template-areas: "nm" "meta" "eid"; }
:host(.narrow) .view-panel { position: fixed; left: 0; right: 0; bottom: 0; top: auto; width: auto; max-height: 80vh;
                             overflow-y: auto; border-radius: 16px 16px 0 0;
                             padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
:host(.narrow) .mv { grid-template-columns: minmax(0, 1fr) auto; }
:host(.narrow) .mv .when { grid-column: 1 / -1; padding: 0; }
:host(.narrow) .days .mv { grid-template-columns: 44px minmax(0, 1fr) auto; }
:host(.narrow) .days .mv .when { grid-column: auto; padding-top: 2px; }
:host(.narrow) .cov { grid-template-columns: 1fr 1fr; }
:host(.narrow) .filters .seg { display: grid; grid-auto-flow: row; grid-template-columns: 1fr 1fr; border-radius: 12px;
                              width: 100%; }
:host(.narrow) .filters .seg button { text-align: center; }
/* b5: the History range (four short choices) keeps its one row in the toolbar on a phone. */
:host(.narrow) .filters.range-bar .seg { display: inline-flex; width: auto; border-radius: 999px; }
/* The Zombies filter row (#290): grouping, group order, row sort, search and Select. Where the card is too narrow for
   them on one line but HA does not report narrow (tablets, split views), each choice takes the full width in columns
   of equal width and the search shares its line with Select; narrower still, the phone layout. */
.filters { container-type: inline-size; }
@container (max-width: 600px) {
  .zombie-filters .seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; width: 100%; }
  .zombie-filters .seg button { text-align: center; }
  .zombie-filters .search { flex-basis: 60%; }
}
@container (max-width: 440px) {
  .zombie-filters .seg { grid-auto-flow: row; grid-template-columns: 1fr 1fr; border-radius: 12px; }
  .zombie-filters .seg.sort button:first-child { grid-column: 1 / -1; }
}
/* The sort order (#290) on a phone: the name order across, the two "since" orders side by side under it. */
:host(.narrow) .filters .seg.sort button:first-child { grid-column: 1 / -1; }
@media (max-width: 480px) {
  /* An open list follows the phone row (styles.js): under its text (12 + 28 badge + 10 gap), 8 + 12 = 20 px from the
     right card edge. Wider, narrow or not, it keeps the desktop values under the desktop row. */
  details.list { padding-left: 50px; padding-right: 12px; }
  .row.help { grid-template-columns: 28px 1fr; }
  .row.help > .gain, .row.help > .chip { grid-column: 2; justify-self: start; }
  .zrow { grid-template-columns: auto minmax(0, 1fr) auto; padding-left: 20px; }
  .xrow { grid-template-columns: minmax(0, 1fr) auto; }
  .txt.item { grid-template-columns: minmax(0, 1fr); grid-template-areas: "nm" "meta" "eid"; }
  .view-panel { position: fixed; left: 0; right: 0; bottom: 0; top: auto; width: auto; max-height: 80vh; overflow-y: auto;
                border-radius: 16px 16px 0 0; padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
  .mv { grid-template-columns: minmax(0, 1fr) auto; }
  .mv .when { grid-column: 1 / -1; padding: 0; }
  .days .mv { grid-template-columns: 44px minmax(0, 1fr) auto; }
  .days .mv .when { grid-column: auto; padding-top: 2px; }
  .cov { grid-template-columns: 1fr 1fr; }
}
`;
