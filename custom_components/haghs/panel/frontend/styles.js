// HAGHS panel styles. Page and card colours, text and font come from the Home Assistant theme; HAGHS adds only the
// emerald accent (R7: warning and error colours are the theme's own; one exception, S3: text in the warning colour in
// the light theme uses a dark amber for WCAG AA, and since b5 so do the warning icons (`.ic.warn`, the rows of the best
// next step and the advisor); the dark theme keeps the theme's warning colour) and, in dark mode,
// the glow (R8). b5 (Z-20261214-15): green and amber text in the light theme are one step darker (#046c4e, #9a4507),
// so they keep 4.5:1 on the card, the page, the toolbar tint and the light green chips; surfaces, borders and text
// colours stay the theme's own variables (HA has no variable for the emerald accent or a dark amber).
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
  --hg-accent-fg: #046c4e;
  --hg-accent-soft: rgba(16, 185, 129, .10);
  --hg-accent-line: rgba(5, 150, 105, .30);
  --hg-warn: var(--warning-color, #ffa600);
  /* Text in the warning colour (the status word, "counts as a zombie otherwise"): HA's default #ffa600 is 2:1 on a
     light card; this dark amber is 6.5:1 on white and 5.2:1 on HA's light grey. */
  --hg-warn-fg: #9a4507;
  --hg-crit: var(--error-color, #db4437);
  /* b5 (Z-20261214-15): the lists' toolbar, a light green tint over the page with a greenish border; its fields and
     buttons sit on the card colour (white in HA's light theme). */
  --hg-toolbar-bg: rgba(5, 150, 105, .07);
  --hg-toolbar-line: rgba(5, 150, 105, .35);
  /* b5 (owner design): Coverage's tiles, a light grey on the white card (HA's secondary text stays 4.5:1 on it). */
  --hg-tile: rgba(0, 0, 0, .025);
  --hg-glow: none;
  --hg-mono: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
}
:host(.dark) {
  --hg-accent: #10b981;
  --hg-accent-fg: #34d399;
  --hg-accent-soft: rgba(16, 185, 129, .12);
  --hg-accent-line: rgba(16, 185, 129, .32);
  --hg-glow: drop-shadow(0 0 8px #10b981);
  --hg-warn-fg: var(--hg-warn);
  /* b5 (owner design): in dark a slightly lighter, neutral surface with a subtle border; its fields on the card
     colour sit darker in it. */
  --hg-toolbar-bg: rgba(255, 255, 255, .07);
  --hg-toolbar-line: rgba(255, 255, 255, .14);
  --hg-tile: rgba(0, 0, 0, .25);
}
* { box-sizing: border-box; }
.toolbar {
  height: var(--header-height, 56px); display: flex; align-items: center; gap: 12px; padding: 0 16px;
  background: var(--app-header-background-color, var(--hg-card));
  color: var(--app-header-text-color, var(--primary-text-color));
  border-bottom: var(--app-header-border-bottom, 1px solid var(--hg-line));
}
.toolbar svg { width: 24px; height: 24px; display: block; flex: none; }
.toolbar .title { font-size: 20px; font-weight: 400; white-space: nowrap; }
.toolbar .right { margin-left: auto; display: flex; align-items: center; gap: 4px; min-width: 0; }
.toolbar .entry { font-size: 13px; color: inherit; opacity: .8; margin-right: 8px; white-space: nowrap; overflow: hidden;
                  text-overflow: ellipsis; }
.toolbar select {
  font: inherit; font-size: 13px; color: inherit; background: transparent; margin-right: 4px; min-width: 0; max-width: 40vw;
  border: 1px solid var(--hg-line); border-radius: 8px; padding: 5px 8px;
}
.icon-btn {
  width: 40px; height: 40px; flex: none; display: grid; place-items: center; border-radius: 50%; border: 0; padding: 0;
  background: none; color: inherit; cursor: pointer; text-decoration: none;
}
.icon-btn:hover:not(:disabled), .icon-btn:focus-visible { background: var(--hg-bg-2); outline: none; }
.icon-btn:disabled { opacity: .38; cursor: default; }
.icon-btn[aria-current="page"] { color: var(--hg-accent-fg); }
.toolbar .menu { width: 32px; height: 32px; margin-left: -4px; }
/* b6: on a desktop the eight tabs may be wider than the panel (a window just above HA's narrow breakpoint with the
   sidebar open). The row then scrolls sideways with a thin visible scrollbar, so a mouse reaches every tab. */
.tabs {
  display: flex; gap: 2px; padding: 0 16px; overflow-x: auto; scrollbar-width: thin;
  background: var(--app-header-background-color, var(--hg-card));
  border-bottom: 1px solid var(--hg-line);
}
.tabs .tab {
  padding: 12px 14px; color: var(--app-header-text-color, var(--hg-fg-2)); text-decoration: none; font-size: 14px;
  border-bottom: 2px solid transparent; display: flex; gap: 6px; align-items: center; white-space: nowrap;
  box-sizing: border-box; min-height: 44px; flex: none;
}
.tabs .tab:not(.on) { opacity: .85; }
.tabs .tab.on { color: var(--hg-accent-fg); border-bottom-color: var(--hg-accent); opacity: 1; }
.tabs .tab:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
.tabs .n { font-family: var(--hg-mono); font-size: 11px; background: var(--hg-bg-2); color: var(--hg-fg-2); border-radius: 999px;
           padding: 1px 6px; }
.tabs::-webkit-scrollbar { height: 6px; }
.tabs::-webkit-scrollbar-thumb { background: var(--hg-line); border-radius: 3px; }
.bottom::-webkit-scrollbar { display: none; }
/* b6: on a phone all eight tabs sit in the bottom bar and scroll sideways under the thumb. Each keeps a fixed width
   (4.5 per bar width, at least 64 px), so the tab at the edge is cut off and shows that there is more; with eight
   tabs the bar always scrolls, also on a wider narrow screen. Clear of the gesture bar (safe area) at the bottom and
   the sides. */
.bottom {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 2; display: flex;
  overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; scrollbar-width: none;
  height: calc(64px + env(safe-area-inset-bottom, 0px)); padding-bottom: env(safe-area-inset-bottom, 0px);
  padding-left: env(safe-area-inset-left, 0px); padding-right: env(safe-area-inset-right, 0px); box-sizing: border-box;
  background: var(--app-header-background-color, var(--hg-card)); border-top: 1px solid var(--hg-line);
}
.bottom .bottom-tab {
  flex: 1 0 calc(100% / 4.5); min-width: 64px; min-height: 44px; box-sizing: border-box;
  display: grid; justify-items: center; align-content: center; gap: 3px; padding: 0 2px; font-size: 11px;
  color: var(--app-header-text-color, var(--hg-fg-2)); text-decoration: none;
}
.bottom .bi { position: relative; display: grid; place-items: center; width: 52px; height: 28px; border-radius: 999px; }
.bottom .bi svg { width: 22px; height: 22px; }
.bottom .bi .n {
  position: absolute; top: -3px; left: 30px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box;
  border-radius: 999px; background: var(--hg-bg-2); color: var(--hg-fg-2); font-family: var(--hg-mono);
  font-size: 10px; line-height: 16px; text-align: center;
  box-shadow: 0 0 0 2px var(--app-header-background-color, var(--hg-card));
}
.bottom .bl { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bottom .bottom-tab.on { color: var(--hg-accent-fg); }
.bottom .bottom-tab.on .bi { background: var(--hg-accent-soft); }
.bottom .bottom-tab:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
:host(.narrow) .toolbar .entry { display: none; }
:host(.narrow) .toolbar .title { font-size: 18px; }
main { max-width: 720px; margin: 24px auto; padding: 0 16px 24px; display: grid; gap: 16px; }
main.above-bar { padding-bottom: calc(64px + env(safe-area-inset-bottom, 0px) + 16px); }
.page { display: grid; gap: 16px; min-width: 0; }
.btn {
  font: inherit; font-size: 13px; color: var(--primary-text-color); background: transparent; cursor: pointer;
  border: 1px solid var(--hg-line); border-radius: 999px; padding: 6px 14px;
}
.btn.small { font-size: 12px; padding: 3px 10px; }
.btn:hover, .btn:focus-visible { background: var(--hg-bg-2); outline: none; }
@keyframes hg-spin { to { transform: rotate(360deg); } }
.card { background: var(--hg-card); border: 1px solid var(--hg-line); border-radius: var(--ha-card-border-radius, 16px); overflow: hidden; }
.card-head { padding: 14px 20px; border-bottom: 1px solid var(--hg-line); display: flex; align-items: center; gap: 10px; font-size: 13.5px; }
.card-head .t { font-weight: 600; }
.cap { margin-left: auto; font-family: var(--hg-mono); font-size: 11px; color: var(--hg-fg-3); }
.banner { padding: 12px 16px; border-radius: 12px; border: 1px solid var(--hg-warn); color: var(--primary-text-color); font-size: 13px;
          display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.banner.crit { border-color: var(--hg-crit); }
.banner.info { border-color: var(--hg-accent-line); background: var(--hg-accent-soft); }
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
.tile .k { display: block; font-size: 10.5px; text-transform: uppercase; letter-spacing: .12em; color: var(--hg-fg-3); font-family: var(--hg-mono); }
.tile .v { font-size: 22px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; }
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
/* b5 (Z-20261214-15): the dark amber in the light theme (3:1 for the icon on the card), the theme's warning colour in dark. */
.ic.warn { border-color: var(--hg-warn-fg); color: var(--hg-warn-fg); }
.ic.crit { border-color: var(--hg-crit); color: var(--hg-crit); }
.ic.tip { background: var(--hg-accent-soft); border-color: var(--hg-accent-line); color: var(--hg-accent-fg); }
.ic.info { background: var(--hg-bg-2); border-color: var(--hg-line); color: var(--hg-fg-2); }
.txt { font-size: 13px; line-height: 1.4; min-width: 0; }
.tag { display: block; font-family: var(--hg-mono); font-size: 10.5px; color: var(--hg-fg-3); letter-spacing: .02em; margin-bottom: 1px; }
.txt small { display: block; color: var(--hg-fg-3); font-size: 11.5px; margin-top: 1px; }
.chip { font-family: var(--hg-mono); font-size: 11px; color: var(--primary-text-color, #212121); background: var(--hg-bg-2); padding: 3px 8px; border-radius: 999px;
        border: 1px solid var(--hg-line); white-space: nowrap; }
.chip.bonus { color: var(--hg-accent-fg); background: var(--hg-accent-soft); border-color: var(--hg-accent-line); }
.clear { padding: 16px 20px; font-size: 13px; color: var(--hg-fg-2); }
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
.empty .btn { margin-top: 8px; }
/* Settings (P5): the section list on the left (chips on phones), one card per section, the status under each field. */
main:has(.settings-page) { max-width: 1040px; }
.settings-banner { justify-content: flex-start; flex-wrap: nowrap; }
.settings-banner svg { width: 20px; height: 20px; flex: none; color: var(--hg-accent-fg); }
.settings-elsewhere { display: grid; gap: 6px; justify-content: stretch; }
.settings-elsewhere .line { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.settings-others { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px; color: var(--hg-fg-2); }
.settings { display: grid; grid-template-columns: 210px minmax(0, 1fr); gap: 20px; align-items: start; }
.settings-nav { display: grid; gap: 4px; }
.settings-nav .sec { padding: 10px 14px; border-radius: 10px; color: var(--hg-fg-2); text-decoration: none; font-size: 14px; }
.settings-nav .sec:hover, .settings-nav .sec:focus-visible { background: var(--hg-bg-2); outline: none; }
.settings-nav .sec.on { color: var(--hg-accent-fg); background: var(--hg-accent-soft); }
.field { display: grid; grid-template-columns: minmax(0, 1fr) minmax(200px, 300px); column-gap: 24px; row-gap: 6px;
         padding: 16px 20px; border-top: 1px solid var(--hg-line); }
.card-head + .field { border-top: 0; }
.field .fi { grid-column: 1; grid-row: 1; min-width: 0; }
.field .fc { grid-column: 2; grid-row: 1 / span 2; align-self: start; min-width: 0; }
.field .fs { grid-column: 1; grid-row: 2; font-size: 13px; }
.field .fs:empty { display: none; }
.fl { display: block; font-size: 15px; margin-bottom: 4px; }
.fd { margin: 0; font-size: 13px; line-height: 1.45; color: var(--hg-fg-2); overflow-wrap: anywhere; }
.fd.folded { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.field .more { background: none; border: 0; padding: 2px 0; font: inherit; font-size: 12px; color: var(--hg-accent-fg); cursor: pointer; }
.saved, .saving { font-family: var(--hg-mono); font-size: 12px; }
.saved { color: var(--hg-accent-fg); }
.saving { color: var(--hg-fg-3); }
.field-err { color: var(--hg-crit); }
.field-err.base { display: block; padding: 12px 20px 0; font-size: 13px; }
.input, .chips-box {
  width: 100%; min-height: 42px; font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--hg-card);
  border: 1px solid var(--hg-line); border-radius: 10px; padding: 9px 12px;
}
/* Single-choice fields: the browser's own arrow sits 5 px from the border and a long value is cut mid-word, so the
   arrow is drawn here (two gradients in the theme's secondary text colour, light and dark alike) 13 px from the
   border, and the value ends in an ellipsis 13 px before the arrow. */
select.input {
  appearance: none; -webkit-appearance: none; padding-right: 36px; overflow: hidden; white-space: nowrap;
  text-overflow: ellipsis;
  background-image: linear-gradient(45deg, transparent 50%, var(--hg-fg-2) 50%),
    linear-gradient(135deg, var(--hg-fg-2) 50%, transparent 50%);
  background-position: right 18px center, right 13px center; background-size: 5px 5px; background-repeat: no-repeat;
}
/* Forced colours drop background images: the browser's own select comes back. */
@media (forced-colors: active) {
  select.input { appearance: auto; -webkit-appearance: auto; background-image: none; padding-right: 12px; }
}
.input:focus-visible, .chip-add:focus-visible, .chip-input:focus-visible, .switch:focus-visible, .vchip:focus-visible {
  outline: 2px solid var(--hg-accent-line); outline-offset: 1px;
}
.input.bad, .chips-box.bad { border-color: var(--hg-crit); }
.num-wrap { display: flex; align-items: center; gap: 8px; }
.num-wrap .input { width: 140px; }
.unit { font-family: var(--hg-mono); font-size: 12px; color: var(--hg-fg-2); }
.chips-box { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 8px; }
.vchip {
  display: inline-flex; align-items: center; gap: 2px; max-width: 100%; font-size: 13px; padding: 3px 4px 3px 10px;
  border-radius: 999px; background: var(--hg-bg-2); border: 1px solid var(--hg-line); color: var(--primary-text-color);
  text-decoration: none;
}
a.vchip { padding: 3px 10px; }
/* The value chip's own text span only (Z-20261220-01: a link chip's title may hold the ID helper's span, id-text.js,
   and keeps wrapping as before). */
span.vchip > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vchip .x {
  width: 22px; height: 22px; flex: none; padding: 0; border: 0; border-radius: 50%; background: none; cursor: pointer;
  color: var(--hg-fg-2); font-size: 15px; line-height: 1;
}
.vchip .x:hover, .vchip .x:focus-visible { background: var(--hg-line); color: var(--primary-text-color); outline: none; }
.chip-add, .chip-input {
  flex: 1 1 120px; min-width: 0; font: inherit; font-size: 13px; color: var(--hg-fg-2); background: transparent; border: 0;
  padding: 4px;
}
.chip-add option { color: var(--primary-text-color); background: var(--hg-card); }
.switch {
  appearance: none; -webkit-appearance: none; position: relative; width: 40px; height: 22px; margin: 8px 0; border: 0;
  border-radius: 999px; background: var(--hg-bg-2); box-shadow: inset 0 0 0 1px var(--hg-fg-3); cursor: pointer;
}
.switch::after {
  content: ""; position: absolute; top: 4px; left: 4px; width: 14px; height: 14px; border-radius: 50%;
  background: var(--hg-fg-2);
}
.switch:checked { background: var(--hg-accent); box-shadow: none; }
.switch:checked::after { left: 22px; background: #fff; }
@media (prefers-reduced-motion: no-preference) { .switch::after { transition: left .15s; } }
/* b5: the entry's score sensor, under the settings (the overview's advisor card named it before). */
.settings-sensor { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; padding: 0 4px; font-size: 12px;
                   color: var(--hg-fg-2); }
.settings-sensor .eid { font-family: var(--hg-mono); font-size: 11.5px; overflow-wrap: anywhere; }
.settings.narrow { grid-template-columns: minmax(0, 1fr); gap: 12px; }
.settings.narrow .settings-nav { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none;
  /* Scroll hint: the chip row fades out at its right edge, so a cut chip shows that the row scrolls. The spacer
     after the last chip is as wide as the fade, so the last chip is fully opaque once scrolled to the end. */
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent);
  mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent); }
.settings.narrow .settings-nav::after { content: ""; flex: none; width: 40px; }
.settings.narrow .settings-nav .sec { flex: none; white-space: nowrap; border: 1px solid var(--hg-line); border-radius: 12px; }
.settings.narrow .settings-nav .sec.on { border-color: var(--hg-accent-line); }
.settings.narrow .field { grid-template-columns: minmax(0, 1fr); padding: 14px 20px; }
.settings.narrow .field .fc { grid-column: 1; grid-row: 2; }
.settings.narrow .field .fs { grid-row: 3; }
@media (max-width: 480px) {
  main { margin: 12px auto; padding: 0 8px 16px; }
  .split { grid-template-columns: 1fr; margin: 12px 16px 16px; }
  /* 8 (list) + 12 = 20, the card head's inner padding. */
  .row { padding: 9px 12px; gap: 10px; }
}
@media (prefers-reduced-motion: no-preference) {
  .icon-btn.spin svg { animation: hg-spin 1s linear infinite; }
}
`;
