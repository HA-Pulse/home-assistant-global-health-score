// HAGHS panel styles. Page and card colours, text and font come from the Home Assistant theme; HAGHS adds only the
// emerald accent (R7: warning and error colours are the theme's own) and, in dark mode, the glow (R8).
export const STYLES = `
:host {
  display: block;
  min-height: 100vh;
  background: var(--primary-background-color, #fafafa);
  color: var(--primary-text-color, #212121);
  --hg-card: var(--card-background-color, #fff);
  --hg-fg-2: var(--secondary-text-color, #5f6368);
  /* Labels use the secondary text colour: HA's disabled text colour misses WCAG AA (4.5:1) on cards. */
  --hg-fg-3: var(--secondary-text-color, #5f6368);
  --hg-line: var(--divider-color, rgba(0, 0, 0, .12));
  --hg-bg-2: var(--secondary-background-color, #f3f4f5);
  --hg-track: var(--divider-color, #e6e8ea);
  --hg-accent: #059669;
  --hg-accent-fg: #047857;
  --hg-accent-soft: rgba(16, 185, 129, .10);
  --hg-accent-line: rgba(5, 150, 105, .30);
  --hg-warn: var(--warning-color, #ffa600);
  --hg-crit: var(--error-color, #db4437);
  --hg-glow: none;
  --hg-mono: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
}
:host(.dark) {
  --hg-accent: #10b981;
  --hg-accent-fg: #34d399;
  --hg-accent-soft: rgba(16, 185, 129, .12);
  --hg-accent-line: rgba(16, 185, 129, .32);
  --hg-glow: drop-shadow(0 0 8px #10b981);
}
* { box-sizing: border-box; }
.toolbar {
  height: var(--header-height, 56px); display: flex; align-items: center; gap: 12px; padding: 0 16px;
  background: var(--app-header-background-color, var(--hg-card));
  color: var(--app-header-text-color, var(--primary-text-color));
  border-bottom: var(--app-header-border-bottom, 1px solid var(--hg-line));
}
.toolbar .menu { background: none; border: 0; padding: 0; color: inherit; cursor: pointer; width: 24px; height: 24px; }
.toolbar svg { width: 24px; height: 24px; display: block; }
.toolbar .title { font-size: 20px; font-weight: 400; }
.toolbar .entry { margin-left: auto; font-size: 13px; color: inherit; opacity: .8; }
.toolbar select {
  margin-left: auto; font: inherit; font-size: 13px; color: inherit; background: transparent;
  border: 1px solid var(--hg-line); border-radius: 8px; padding: 5px 8px;
}
main { max-width: 720px; margin: 24px auto; padding: 0 16px 24px; display: grid; gap: 16px; }
.card { background: var(--hg-card); border: 1px solid var(--hg-line); border-radius: var(--ha-card-border-radius, 16px); overflow: hidden; }
.card-head { padding: 14px 20px; border-bottom: 1px solid var(--hg-line); display: flex; align-items: center; gap: 10px; font-size: 13.5px; }
.card-head .t { font-weight: 600; }
.cap { margin-left: auto; font-family: var(--hg-mono); font-size: 11px; color: var(--hg-fg-3); }
.banner { padding: 12px 16px; border-radius: 12px; border: 1px solid var(--hg-warn); color: var(--primary-text-color); font-size: 13px; }
.banner.crit { border-color: var(--hg-crit); }
.banner a { color: var(--hg-accent-fg); }
.gauge { padding: 22px 24px 6px; display: grid; place-items: center; }
.gauge-wrap { position: relative; width: 240px; height: 146px; }
.gauge svg { width: 100%; height: 100%; overflow: visible; }
.track { fill: none; stroke: var(--hg-track); stroke-width: 14; stroke-linecap: round; }
.fill { fill: none; stroke: var(--band); stroke-width: 14; stroke-linecap: round; }
:host(.dark) .fill { filter: drop-shadow(0 0 8px var(--band)); }
.tick { fill: var(--hg-fg-3); font-family: var(--hg-mono); font-size: 10px; }
.readout { position: absolute; left: 0; right: 0; top: 0; height: 120px; display: grid; place-items: end center; text-align: center; }
.num { font-size: 56px; font-weight: 500; letter-spacing: -0.03em; line-height: .9; font-variant-numeric: tabular-nums; }
.of { color: var(--hg-fg-3); font-size: 18px; margin-left: 2px; font-variant-numeric: tabular-nums; }
.status { margin-top: 6px; font-family: var(--hg-mono); font-size: 10px; text-transform: uppercase; letter-spacing: .14em;
          color: var(--band-text, var(--primary-text-color)); }
.split { margin: 12px 24px 18px; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: stretch; }
.tile { background: var(--hg-card); border: 1px solid var(--hg-line); border-radius: 10px; padding: 12px 14px; display: grid; gap: 6px;
        align-content: start; }
/* Light tiles sit on the card colour (AA for the labels), dark ones keep the raised surface. */
:host(.dark) .tile { background: var(--hg-bg-2); border-color: transparent; }
.tile .k { font-size: 10.5px; text-transform: uppercase; letter-spacing: .12em; color: var(--hg-fg-3); font-family: var(--hg-mono); }
.tile .v { font-size: 22px; font-weight: 500; font-variant-numeric: tabular-nums; }
.tile .v .of { font-size: 12px; }
.tile ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; font-size: 12px; color: var(--hg-fg-2); }
.tile li { display: flex; justify-content: space-between; gap: 8px; }
.tile li .p { font-family: var(--hg-mono); }
.tile li .p.bonus { color: var(--hg-accent-fg); }
.tile .none { font-size: 12px; color: var(--hg-fg-3); }
.tile button.more {
  justify-self: start; background: none; border: 0; padding: 0; font: inherit; font-size: 12px; color: var(--hg-accent-fg); cursor: pointer;
}
ul.rows { padding: 4px 8px 12px; display: grid; gap: 2px; list-style: none; margin: 0; }
.row { display: grid; grid-template-columns: 28px 1fr auto; gap: 12px; align-items: center; padding: 9px 14px; border-radius: 8px;
       color: inherit; text-decoration: none; }
a.row:hover, a.row:focus-visible { background: var(--hg-bg-2); outline: none; }
.row.note { grid-template-columns: 28px 1fr; }
.ic { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; border: 1px solid; }
.ic svg { width: 14px; height: 14px; }
.ic.warn { border-color: var(--hg-warn); color: var(--hg-warn); }
.ic.crit { border-color: var(--hg-crit); color: var(--hg-crit); }
.ic.tip { background: var(--hg-accent-soft); border-color: var(--hg-accent-line); color: var(--hg-accent-fg); }
.ic.info { background: var(--hg-bg-2); border-color: var(--hg-line); color: var(--hg-fg-2); }
.txt { font-size: 13px; line-height: 1.4; min-width: 0; }
.tag { display: block; font-family: var(--hg-mono); font-size: 10.5px; color: var(--hg-fg-3); letter-spacing: .02em; margin-bottom: 1px; }
.txt small { display: block; color: var(--hg-fg-3); font-size: 11.5px; margin-top: 1px; }
.chip { font-family: var(--hg-mono); font-size: 11px; color: var(--primary-text-color, #212121); background: var(--hg-bg-2); padding: 3px 8px; border-radius: 999px;
        border: 1px solid var(--hg-line); white-space: nowrap; }
.chip.bonus { color: var(--hg-accent-fg); background: var(--hg-accent-soft); border-color: var(--hg-accent-line); }
.clear { padding: 16px 22px; font-size: 13px; color: var(--hg-fg-2); }
.section-label { padding: 12px 22px 0; font-family: var(--hg-mono); font-size: 11px; color: var(--hg-fg-3); }
details { padding: 4px 22px 12px; font-size: 12.5px; color: var(--hg-fg-2); }
details summary { cursor: pointer; padding: 6px 0; }
details p { margin: 4px 0; }
.foot { padding: 12px 20px; border-top: 1px solid var(--hg-line); display: flex; justify-content: space-between; gap: 12px;
        font-family: var(--hg-mono); font-size: 11px; color: var(--hg-fg-3); flex-wrap: wrap; }
.dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--hg-accent); filter: var(--hg-glow);
       margin-right: 6px; vertical-align: middle; }
.empty { padding: 24px; text-align: center; font-size: 14px; color: var(--hg-fg-2); }
.empty a { color: var(--hg-accent-fg); }
@media (max-width: 480px) {
  main { margin: 12px auto; padding: 0 8px 16px; }
  .split { grid-template-columns: 1fr; margin: 12px 16px 16px; }
  .row { padding: 9px 8px; gap: 10px; }
}
@media (prefers-reduced-motion: no-preference) {
}
`;
