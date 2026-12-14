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
   coverage and advisor full width below; on a phone stacked as before. */
.overview-top { display: grid; gap: 16px; min-width: 0; }
.overview-top > .card { min-width: 0; }
:host(:not(.narrow)) main:has(.overview-top) { max-width: 1040px; }
:host(:not(.narrow)) .overview-top { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
.note { padding: 10px 20px 14px; font-size: 12px; color: var(--hg-fg-2); line-height: 1.45; }
.note p { margin: 0 0 4px; }
.cov { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 6px; padding: 12px 20px 8px; }
.cov .tile-c { font-size: 12.5px; display: flex; gap: 8px; align-items: center; padding: 6px 8px; border-radius: 8px;
               background: var(--hg-bg-2); min-width: 0; }
.cov .d { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.cov .d.ok { background: var(--hg-accent); }
.cov .d.no { background: transparent; border: 1.5px solid var(--hg-fg-2); }
.cov .d.fail { background: var(--hg-warn); }
.cov .lb { white-space: nowrap; flex: none; }
.cov em { font-style: normal; color: var(--hg-fg-2); margin-left: auto; font-size: 11px; text-align: right;
          overflow-wrap: break-word; }
.cov .tile-c { flex-wrap: wrap; row-gap: 2px; }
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
.zrow { display: grid; grid-template-columns: 1fr auto; gap: 10px; padding: 8px 20px 8px 42px; align-items: center;
        border-top: 1px solid var(--hg-line); }
.zrow .txt, .xrow .txt { overflow-wrap: anywhere; }
.why { font-family: var(--hg-mono); font-size: 10.5px; color: var(--hg-fg-2); margin-left: 4px; }
.acts { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
.acts a { color: var(--hg-accent-fg); text-decoration: none; font-size: 13px; }
.chip.warn { color: var(--primary-text-color); border-color: var(--hg-warn); }
.chip.inline { margin-left: 4px; font-size: 10.5px; padding: 1px 7px; }
.btn.more { margin: 8px 20px 12px; }
.xrow { display: grid; grid-template-columns: 1fr auto; gap: 12px; align-items: center; padding: 9px 14px; border-radius: 8px; }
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
.chart .area { fill: var(--hg-accent-soft); }
.chart .band { fill: var(--hg-accent-line); opacity: .55; }
.chart .rs { stroke: var(--hg-fg-2); stroke-dasharray: 3 3; }
.chart .act { fill: var(--hg-accent-fg); }
.chart .pt { cursor: pointer; outline: none; }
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
.mv { display: grid; grid-template-columns: 96px 1fr auto; gap: 12px; padding: 9px 12px; border-top: 1px solid var(--hg-line); align-items: start; }
.mv .when { font-family: var(--hg-mono); font-size: 11px; color: var(--hg-fg-2); padding-top: 2px; }
.mv .delta { font-family: var(--hg-mono); font-size: 12.5px; white-space: nowrap; }
.mv .delta.up { color: var(--hg-accent-fg); }
.mv .delta.down { color: var(--primary-text-color); }
.mv.restart { opacity: .7; }
.mv:focus-visible, .day-head:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
.mv.hl, .day-head.hl { background: var(--hg-accent-soft); transition: background .3s; }
.day-head { margin: 0; padding: 12px 20px 6px; font-size: 12px; font-weight: 500; color: var(--hg-fg-2);
  font-family: var(--hg-mono); letter-spacing: .02em; border-radius: 6px; }
.days .mv { grid-template-columns: 52px 1fr auto; }
:host(.narrow) .row.help { grid-template-columns: 28px 1fr; }
/* The gain chip and the "earned" chip go under the text, as wide as their text (not into the 28px badge column). */
:host(.narrow) .row.help > .gain, :host(.narrow) .row.help > .chip { grid-column: 2; justify-self: start; }
:host(.narrow) .zrow { grid-template-columns: 1fr; padding-left: 20px; }
:host(.narrow) .zrow .acts, :host(.narrow) .xrow .acts { justify-content: flex-start; }
:host(.narrow) .xrow { grid-template-columns: 1fr; }
:host(.narrow) .mv { grid-template-columns: 1fr auto; }
:host(.narrow) .mv .when { grid-column: 1 / -1; padding: 0; }
:host(.narrow) .days .mv { grid-template-columns: 44px 1fr auto; }
:host(.narrow) .days .mv .when { grid-column: auto; padding-top: 2px; }
:host(.narrow) .cov { grid-template-columns: 1fr 1fr; }
:host(.narrow) .filters .seg { display: grid; grid-auto-flow: row; grid-template-columns: 1fr 1fr; border-radius: 12px;
                              width: 100%; }
:host(.narrow) .filters .seg button { text-align: center; }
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
  .zrow { grid-template-columns: 1fr; padding-left: 20px; }
  .xrow { grid-template-columns: 1fr; }
  .mv { grid-template-columns: 1fr auto; }
  .mv .when { grid-column: 1 / -1; padding: 0; }
  .days .mv { grid-template-columns: 44px 1fr auto; }
  .days .mv .when { grid-column: auto; padding-top: 2px; }
  .cov { grid-template-columns: 1fr 1fr; }
}
`;
