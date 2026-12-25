// HAGHS panel: the look of the start page, one cause, the check-up, the bill and "All" (v2.6). Colours, text and
// font come from the Home Assistant theme like everywhere in the panel (styles.js); only the check-up and its card
// have a ground of their own, a dark emerald in both themes.
export const CAUSE_STYLES = `
.today { display: grid; gap: 4px; min-width: 0; }
.today h1, .cause h1, .why h1, .all h1 {
  margin: 0; font-size: 21px; line-height: 1.22; font-weight: 500; letter-spacing: -.3px; text-wrap: balance;
  overflow-wrap: anywhere;
}
.arc { position: relative; width: 236px; height: 132px; margin: 0 auto; }
.arc svg { width: 100%; height: 100%; display: block; overflow: visible; }
/* The glow of the arc (owner request 2026-12-22). On a light ground one shadow washes out, so it takes two. */
.arc .value { filter: drop-shadow(0 0 5px var(--band)) drop-shadow(0 0 12px var(--band)); }
:host(.dark) .arc .value { filter: drop-shadow(0 0 8px var(--band)); }
.arc path { fill: none; stroke-width: 14; stroke-linecap: round; }
.arc .ground { stroke: var(--hg-track); }
.arc .value { stroke: var(--band); }
@media (prefers-reduced-motion: no-preference) {
  .arc .value { transition: stroke-dasharray .6s ease-out, stroke .6s; }
}
.arc .n { position: absolute; left: 0; right: 0; bottom: 0; text-align: center; font-size: 62px; line-height: 1;
          font-weight: 500; letter-spacing: -2px; font-variant-numeric: tabular-nums; }
.state-line { min-height: 44px; display: flex; flex-wrap: wrap; gap: 0 10px; align-items: center; justify-content: center;
              font-size: 13px; margin-bottom: 6px; }
.state-line .word { font-weight: 500; color: var(--band-text); }
.state-line a { color: var(--hg-fg-2); display: inline-flex; align-items: center; min-height: 44px; padding: 0 4px; }
.lead { margin-top: 12px; background: var(--hg-card); border: 1px solid var(--hg-line); border-radius: 20px; padding: 18px; }
:host(.dark) .lead { border-color: transparent; }
.lead .top { display: flex; align-items: baseline; gap: 12px; }
.lead h2, .cause h2, .all h2, .desk h2 { margin: 0; font-size: 16px; line-height: 1.3; font-weight: 500; overflow-wrap: anywhere; }
.lead h2 { flex: 1; min-width: 0; }
.checkup { margin-top: 12px; padding: 18px; border-radius: 20px; background: #0f4633; color: #f0f7f3; }
.checkup h2 { margin: 0; font-size: 17px; line-height: 1.3; font-weight: 500; }
.checkup p { margin: 4px 0 16px; color: #c4ddd2; font-size: 13px; line-height: 1.45; }
.checkup .big, :host(.dark) .checkup .big { background: #34d399; color: #06281c; }
.checkup .big:focus-visible { outline-color: #f0f7f3; }
.desk .checkup h2 { padding: 0; }
.plus { font-weight: 700; color: var(--hg-accent-fg); white-space: nowrap; font-variant-numeric: tabular-nums; }
.cost { font-weight: 700; color: var(--hg-warn-fg); white-space: nowrap; font-variant-numeric: tabular-nums; }
.lead .cost { font-size: 16px; }
.lead p { margin: 6px 0 16px; color: var(--hg-fg-2); font-size: 13px; line-height: 1.45; }
.big {
  display: flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; padding: 8px 16px; border: 0;
  border-radius: 14px; background: #047857; color: #fff; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer;
  text-decoration: none; text-align: center;
}
:host(.dark) .big { background: #34d399; color: #06281c; }
.big:focus-visible, .quiet:focus-visible, .line:focus-visible, .answer:focus-visible, .state-line a:focus-visible,
.tile-link:focus-visible {
  outline: 3px solid var(--hg-accent); outline-offset: 2px;
}
.quiet {
  display: flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; padding: 8px 12px; border: 0;
  background: none; color: var(--hg-accent-fg); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer;
  text-decoration: none; text-align: center;
}
/* What belongs together lies on one card, its name stands above it on the page (owner request 2026-12-25). Lists and
   the days of the history share the look (displays-styles.js); the bill of the desktop start page is no list of rows. */
.lines, .rowlist:has(> .lrow, > .zrow, > li):not(.fold .rowlist), .rowlist > .group, .moves {
  background: var(--hg-card); border: 1px solid var(--hg-line); border-radius: 16px;
}
:host(.dark) :is(.lines, .rowlist, .rowlist > .group, .moves) { border-color: transparent; }
.lines { display: grid; margin: 10px 0 0; padding: 2px 16px; list-style: none; }
.desk .second .lines { margin-top: 4px; padding: 0; background: none; border: 0; border-radius: 0; }
.lines.own { margin-top: 28px; }
.lines li + li { border-top: 1px solid var(--hg-line); }
.line {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 8px 0; border: 0; background: none;
  color: inherit; font: inherit; font-size: 14px; line-height: 1.35; text-align: left; text-decoration: none; cursor: pointer;
}
.line .t { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.line small, .answer small { display: block; margin-top: 2px; color: var(--hg-fg-2); font-size: 13px; font-weight: 400; }
.line svg { width: 20px; height: 20px; flex: none; color: var(--hg-fg-2); }
.line .delta { font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
.line .delta.up { color: var(--hg-accent-fg); }
.line .delta.down { color: var(--hg-warn-fg); }
.today .since { margin: 28px 0 0; font-size: 17px; line-height: 1.3; font-weight: 500; }
.since-none { margin: 20px 0 0; color: var(--hg-fg-2); font-size: 14px; line-height: 1.45; }
.unfinished { margin: 12px 0 0; line-height: 1.5; }
.checked { margin: 10px 0 0; color: var(--hg-fg-2); font-size: 13px; }
.cause { display: grid; gap: 0; min-width: 0; }
.cause .meta { margin: 6px 0 0; color: var(--hg-fg-2); font-size: 13px; }
.cause .body { margin: 16px 0 0; line-height: 1.5; }
.cause .body + .body { margin-top: 8px; }
.cause .said { color: var(--hg-fg-2); font-size: 13px; overflow-wrap: anywhere; }
.cause h2 { margin: 26px 0 10px; }
.answers { display: grid; gap: 10px; }
.answer {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 72px; padding: 12px 16px; border-radius: 16px;
  border: 1px solid var(--hg-line); background: var(--hg-card); color: var(--primary-text-color); font: inherit;
  font-size: 14px; line-height: 1.35; font-weight: 500; text-align: left; text-decoration: none; cursor: pointer;
}
:host(.dark) .answer { border-color: transparent; }
@media (hover: hover) { .answer:hover:not(:disabled) { background: var(--hg-bg-2); } }
.answer:disabled { opacity: .6; cursor: default; }
.answer .t { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.failed { margin: 12px 0 0; color: var(--hg-crit); font-size: 13px; }
.facts { margin-top: 18px; padding: 14px 16px; border-radius: 16px; border: 1px solid var(--hg-line); }
.facts > * { margin: 0; }
.facts > * + * { margin-top: 10px; }
.facts .place, .facts .used-title { color: var(--hg-fg-2); font-size: 13px; line-height: 1.45; }
.facts .affected a { padding: 8px 0; text-decoration: none; }
.facts .affected .nm { display: block; padding: 0; font-weight: 500; }
.facts .affected small { display: block; color: var(--hg-fg-2); font-size: 12px; overflow-wrap: anywhere; }
.facts > .affected { margin-top: 4px; }
.facts .quiet { min-height: 44px; }
.affected { margin: 4px 0 0; padding: 0; list-style: none; font-size: 13px; }
.affected li + li { border-top: 1px solid var(--hg-line); }
.affected li > a, .affected li > span { display: block; padding: 11px 0; color: inherit; overflow-wrap: anywhere; }
.cause .quiet, .why .quiet { justify-content: flex-start; padding-left: 0; }
.solved { display: grid; gap: 12px; justify-items: start; padding-top: 24px; }
.solved p { margin: 0 0 8px; color: var(--hg-fg-2); }
.bill { margin: 14px 0 0; padding: 0; list-style: none; font-size: 14px; }
.bill li { display: flex; align-items: baseline; gap: 12px; border-bottom: 1px solid var(--hg-line); }
.bill li > *:first-child { flex: 1; min-width: 0; overflow-wrap: anywhere; padding: 13px 0; color: inherit; text-decoration: none; }
.bill li > a:hover, .bill li > a:focus-visible { text-decoration: underline; outline: none; }
.bill .p { font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; }
.bill .minus { color: var(--hg-warn-fg); }
.bill .sum { border: 0; }
.bill .sum > *:first-child { font-size: 16px; font-weight: 500; }
.bill .sum .p { font-size: 29px; line-height: 1; }
.why .note, .desk .note { margin: 10px 0 0; padding: 0; color: var(--hg-fg-2); font-size: 13px; line-height: 1.5; border: 0; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; margin-top: 16px; }
.tile-link { min-height: 88px; padding: 14px 16px; border-radius: 16px; border: 1px solid var(--hg-line); background: var(--hg-card);
             color: inherit; text-decoration: none; font-size: 13px; line-height: 1.3; }
:host(.dark) .tile-link { border-color: transparent; }
.tile-link:hover { background: var(--hg-bg-2); }
.tile-link b { display: block; font-size: 22px; font-weight: 500; line-height: 1.25; font-variant-numeric: tabular-nums; }
.all h2 { margin: 26px 0 2px; }
.part { display: flex; align-items: baseline; gap: 12px; margin-top: 30px; }
.part h2, .all .part h2 { flex: 1; min-width: 0; margin: 0; font-size: 17px; line-height: 1.3; font-weight: 500; }
.part .of { font-size: 17px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; }
.part-sub { margin: 2px 0 0; color: var(--hg-fg-2); font-size: 13px; }
.line.plain { cursor: default; }
.line .fine { color: var(--hg-fg-2); font-size: 13px; white-space: nowrap; }
/* The start page on a desktop: the bill, the causes and the chosen one side by side; narrower panels stack them. */
main:has(.desk) { max-width: 1320px; }
.desk { container-type: inline-size; }
.desk-grid { display: grid; gap: 24px 32px; grid-template-columns: minmax(0, 1fr); align-items: start; }
.desk .col { min-width: 0; }
.desk .col.solution { background: var(--hg-card); border: 1px solid var(--hg-line); border-radius: 20px; padding: 24px; }
:host(.dark) .desk .col.solution { border-color: transparent; }
:host(.dark) .desk .solution .answer { background: var(--hg-bg-2); }
.desk .cause h1 { font-size: 19px; }
.desk .pick { padding: 8px 12px; border-radius: 12px; }
.desk .sum-line { display: flex; align-items: baseline; gap: 12px; padding: 10px 12px; font-size: 14px; }
.desk .sum-line .t { flex: 1; }
.desk .sum-line .p { font-weight: 500; font-variant-numeric: tabular-nums; }
.desk .lines .total { border-top: 1px solid var(--hg-line); margin-top: 8px; padding-top: 14px; font-size: 16px; font-weight: 500; }
.desk .total .p { font-size: 29px; line-height: 1; }
.desk .second .note, .desk .second .quiet { padding-left: 12px; justify-content: flex-start; }
.desk .second h2 { padding: 0 12px 6px; }
.desk .first h1 { font-size: 19px; text-align: center; }
.desk .pick:hover { background: var(--hg-bg-2); }
.desk .pick[aria-pressed="true"] { background: var(--hg-accent-soft); }
.desk .lines li + li { border-top: 0; margin-top: 2px; }
@container (min-width: 760px) {
  .desk-grid { grid-template-columns: minmax(260px, 5fr) minmax(320px, 6fr); }
  .desk .col.first { grid-column: 1; }
  .desk .col.solution { grid-column: 2; grid-row: 1 / span 2; }
}
@container (min-width: 1080px) {
  .desk-grid { grid-template-columns: minmax(240px, 3fr) minmax(320px, 5fr) minmax(340px, 5fr); }
  .desk .col.first { grid-column: 1; grid-row: 1; }
  .desk .col.second { grid-column: 2; grid-row: 1; }
  .desk .col.solution { grid-column: 3; grid-row: 1; position: sticky; top: 16px; }
}
/* The check-up: one question at a time on its own ground, without the toolbar and the tabs (haghs-panel.js). */
main.tour-main { max-width: none; margin: 0; padding: 0; display: block; }
.tour {
  --hg-crit: #ff9a8b;
  min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; background: #0b2a20; color: #f0f7f3;
  padding: calc(12px + env(safe-area-inset-top, 0px)) max(24px, calc(50% - 280px)) calc(24px + env(safe-area-inset-bottom, 0px));
  font-size: 15px; line-height: 1.45;
}
.tour-bar { display: flex; align-items: center; gap: 14px; min-height: 44px; flex: none; }
.tour-bar .close { width: 44px; height: 44px; margin-left: -12px; padding: 0; border: 0; border-radius: 50%; background: none;
                   color: #b5cfc3; display: grid; place-items: center; cursor: pointer; }
.tour-bar .close svg { width: 24px; height: 24px; }
.tour-bar .steps { flex: 1; display: flex; gap: 6px; }
.tour-bar .steps span { flex: 1; height: 6px; border-radius: 3px; background: #1d4a3b; }
.tour-bar .steps .past { background: #5ce0ae; }
.tour-bar .steps .now { background: #f0f7f3; }
.tour-bar .score { font-size: 19px; font-weight: 500; font-variant-numeric: tabular-nums; }
.tour .ask { flex: 1; padding: clamp(12px, 3vh, 40px) 0 20px; }
.tour .ask .meta { margin: 0; color: #f6b84a; font-weight: 500; }
.tour h1 { margin: 10px 0 0; font-size: clamp(23px, 7vw, 29px); line-height: 1.16; font-weight: 500; letter-spacing: -.6px;
           text-wrap: balance; overflow-wrap: anywhere; }
.tour .ask p + p, .tour .ask h1 + p { margin: 16px 0 0; color: #b5cfc3; }
.tour .facts { border-color: #2c5a49; }
.tour .facts .place, .tour .facts .used-title, .tour .facts small { color: #b5cfc3; }
.tour .affected li + li { border-top-color: #2c5a49; }
.tour .facts .quiet { justify-content: flex-start; padding: 0; color: #5ce0ae; }
.tour .answer { min-height: 70px; border: 0; border-radius: 18px; background: #15402f; color: #f0f7f3; font-size: 15px; padding: 12px 18px; }
@media (hover: hover) { .tour .answer:hover:not(:disabled) { background: #1b4e3a; } }
.tour .answer small { color: #b5cfc3; }
.tour .quiet { color: #b5cfc3; }
.tour .big { background: #34d399; color: #06281c; min-height: 58px; border-radius: 18px; font-size: 16px; }
.tour .end { flex: 1; display: flex; flex-direction: column; justify-content: center; }
.tour .end .n { font-size: clamp(96px, 33vw, 128px); line-height: .95; font-weight: 500; letter-spacing: -7px; font-variant-numeric: tabular-nums; }
.tour .end p { margin: 14px 0 0; color: #b5cfc3; }
`;
