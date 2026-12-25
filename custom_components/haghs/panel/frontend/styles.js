// HAGHS panel styles. Page and card colours, text and font come from the Home Assistant theme; HAGHS adds only the
// emerald accent. Warning and error colours are the theme's own, with one exception: text in the warning colour in the
// light theme uses a dark amber (4.5:1, WCAG AA). Green text is one step darker in the light theme for the same reason.
export const STYLES = `
:host {
  display: block;
  min-height: 100vh;
  background: var(--primary-background-color, #fafafa);
  color: var(--primary-text-color, #212121);
  font-size: 14px; /* Fields say 16 px themselves: below that an iPhone zooms in on a tap. */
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
  --hg-mono: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
}
:host(.dark) {
  --hg-accent: #10b981;
  --hg-accent-fg: #34d399;
  --hg-accent-soft: rgba(16, 185, 129, .12);
  --hg-accent-line: rgba(16, 185, 129, .32);
  --hg-warn-fg: var(--hg-warn);
}
* { box-sizing: border-box; }
.toolbar {
  height: var(--header-height, 56px); display: flex; align-items: center; gap: 12px; padding: 0 16px;
  background: var(--app-header-background-color, var(--hg-card));
  color: var(--app-header-text-color, var(--primary-text-color));
  border-bottom: var(--app-header-border-bottom, 1px solid var(--hg-line));
}
.toolbar svg { width: 24px; height: 24px; display: block; flex: none; }
.toolbar .title { font-size: 17px; font-weight: 400; white-space: nowrap; }
.toolbar .right { margin-left: auto; display: flex; align-items: center; gap: 4px; min-width: 0; }
.toolbar .entry { font-size: 12px; color: inherit; opacity: .8; margin-right: 8px; white-space: nowrap; overflow: hidden;
                  text-overflow: ellipsis; }
.toolbar select {
  font: inherit; font-size: 12px; color: inherit; background: transparent; margin-right: 4px; min-width: 0; max-width: 40vw;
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
.tabs {
  display: flex; gap: 2px; padding: 0 16px; overflow-x: auto; scrollbar-width: none;
  background: var(--app-header-background-color, var(--hg-card));
  border-bottom: 1px solid var(--hg-line);
}
.tabs .tab {
  padding: 12px 14px; color: var(--app-header-text-color, var(--hg-fg-2)); text-decoration: none; font-size: 13px;
  border-bottom: 2px solid transparent; display: flex; gap: 6px; align-items: center; white-space: nowrap;
  box-sizing: border-box; min-width: 44px; min-height: 44px; justify-content: center; flex: none;
}
.tabs .tab:not(.on) { opacity: .85; }
.tabs .tab.on { color: var(--hg-accent-fg); border-bottom-color: var(--hg-accent); opacity: 1; }
.tabs .tab:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
/* The tabs on a phone: equal widths, clear of the gesture bar (safe area) at the bottom and the sides. */
.bottom {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 2; display: flex;
  height: calc(64px + env(safe-area-inset-bottom, 0px)); padding-bottom: env(safe-area-inset-bottom, 0px);
  padding-left: env(safe-area-inset-left, 0px); padding-right: env(safe-area-inset-right, 0px); box-sizing: border-box;
  background: var(--app-header-background-color, var(--hg-card)); border-top: 1px solid var(--hg-line);
}
.bottom .bottom-tab {
  flex: 1 1 0; min-width: 0; min-height: 44px; box-sizing: border-box;
  display: grid; justify-items: center; align-content: center; gap: 3px; padding: 0 2px; font-size: 11px;
  color: var(--app-header-text-color, var(--hg-fg-2)); text-decoration: none;
}
.bottom .bi { position: relative; display: grid; place-items: center; width: 52px; height: 28px; border-radius: 999px; }
.bottom .bi svg { width: 22px; height: 22px; }
.bottom .bl { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bottom .bottom-tab.on { color: var(--hg-accent-fg); }
.bottom .bottom-tab.on .bi { background: var(--hg-accent-soft); }
.bottom .bottom-tab:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
:host(.narrow) .toolbar .entry { display: none; }
:host(.narrow) .toolbar .title { font-size: 16px; }
/* The note after an answer (cause-view.js, flashNode): over the page, so nothing moves when it comes and goes. */
.flash {
  position: fixed; z-index: 3; bottom: 24px; left: calc(var(--hg-left, 0px) + var(--hg-width, 100vw) / 2);
  transform: translateX(-50%); width: max-content; max-width: min(560px, calc(var(--hg-width, 100vw) - 32px));
  display: flex; align-items: center; gap: 8px; min-height: 52px; padding: 6px 16px; box-sizing: border-box;
  border-radius: 14px; background: var(--primary-text-color); color: var(--primary-background-color, #fff); font-size: 13px;
  line-height: 1.4; box-shadow: 0 6px 24px rgba(0, 0, 0, .35); animation: hg-flash var(--left, 6000ms) linear both;
}
.above-bar ~ .flash { bottom: calc(64px + env(safe-area-inset-bottom, 0px) + 12px); }
.flash .t { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.flash button { flex: none; min-height: 44px; margin-right: -8px; padding: 0 8px; border: 0; background: none; color: inherit;
                font: inherit; font-weight: 700; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
@keyframes hg-flash { 0% { opacity: 0; } 3%, 96% { opacity: 1; } 100% { opacity: 0; } }
main { max-width: 720px; margin: 20px auto; padding: 0 20px 28px; display: grid; gap: 16px; }
main.above-bar { padding-bottom: calc(64px + env(safe-area-inset-bottom, 0px) + 16px); }
.page { display: grid; gap: 16px; min-width: 0; }
/* The title of a page and the muted line under it (list-pages.js, pageHead). */
.page-head { display: grid; gap: 6px; min-width: 0; }
.page-title { margin: 0; font-size: 21px; font-weight: 500; line-height: 1.22; letter-spacing: -.3px; text-wrap: balance;
              overflow-wrap: anywhere; }
.page-sub { margin: 0; font-size: 13px; color: var(--hg-fg-2); line-height: 1.45; }
/* v2.6: Back on every page below a tab (haghs-panel.js, list-pages.js backLink). */
.back { justify-self: start; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; margin-left: -4px;
        color: var(--hg-accent-fg); font-size: 14px; font-weight: 500; text-decoration: none; }
.back svg { width: 20px; height: 20px; }
.back:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; border-radius: 6px; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; max-width: 100%; min-height: 44px; padding: 6px 16px;
  border: 1px solid var(--hg-line); border-radius: 12px; background: var(--hg-card); color: var(--primary-text-color); font: inherit;
  font-size: 14px; font-weight: 500; text-decoration: none; cursor: pointer;
}
:host(.dark) .btn { border-color: transparent; }
.btn svg { width: 20px; height: 20px; flex: none; }
.btn.small { padding: 6px 14px; border-color: transparent; background: var(--hg-accent-soft); color: var(--hg-accent-fg); }
.btn.go, :host(.dark) .btn.go { border-color: transparent; background: #047857; color: #fff; }
:host(.dark) .btn.go { background: #34d399; color: #06281c; }
@media (hover: hover) { .btn:not(.go):hover:not(:disabled) { background: var(--hg-bg-2); } }
.btn:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; }
.btn:disabled { opacity: .45; cursor: default; }
@keyframes hg-spin { to { transform: rotate(360deg); } }
.banner { padding: 12px 16px; border-radius: 12px; border: 1px solid var(--hg-warn); color: var(--primary-text-color); font-size: 14px; line-height: 1.45;
          display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.banner.crit { border-color: var(--hg-crit); }
.banner.info { border-color: var(--hg-accent-line); background: var(--hg-accent-soft); }
.banner a { color: var(--hg-accent-fg); }
.chip { padding: 3px 10px; border-radius: 999px; background: var(--hg-bg-2); font-size: 12px; white-space: nowrap; }
.empty { padding: 24px 0; font-size: 14px; line-height: 1.5; color: var(--hg-fg-2); }
.empty a { color: var(--hg-accent-fg); }
.empty .btn { margin-top: 12px; }
/* Settings: the sections on the left (pills on phones), one row per setting, its status under it. */
main:has(.settings-page) { max-width: 960px; }
.settings-elsewhere { display: grid; gap: 6px; justify-content: stretch; }
.settings-elsewhere .line { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.settings-others { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px; color: var(--hg-fg-2); }
.settings { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 32px; align-items: start; }
.settings-nav { display: grid; gap: 4px; }
.settings-nav .sec { display: flex; align-items: center; min-height: 44px; padding: 0 14px; border-radius: 12px;
                     color: var(--hg-fg-2); text-decoration: none; font-size: 13px; }
.settings-nav .sec:hover { background: var(--hg-bg-2); }
.settings-nav .sec:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: -3px; }
.settings-nav .sec.on { color: var(--hg-accent-fg); background: var(--hg-accent-soft); font-weight: 500; }
.field { display: grid; grid-template-columns: minmax(0, 1fr) minmax(200px, 280px); column-gap: 24px; row-gap: 8px;
         padding: 18px 0; border-top: 1px solid var(--hg-line); }
.field:first-child { padding-top: 6px; border-top: 0; }
.field .fi { grid-column: 1; grid-row: 1; min-width: 0; }
.field .fc { grid-column: 2; grid-row: 1 / span 2; align-self: start; min-width: 0; }
.field.inline .fc { justify-self: end; }
.field .fs { grid-column: 1; grid-row: 2; font-size: 13px; }
.field .fs:empty { display: none; }
.fl { display: block; font-size: 14px; font-weight: 500; line-height: 1.35; margin-bottom: 2px; }
.fd { margin: 0; font-size: 13px; line-height: 1.45; color: var(--hg-fg-2); overflow-wrap: anywhere; }
.fd.long { margin-top: 8px; }
.fd.folded { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.field .more { display: inline-flex; align-items: center; min-height: 44px; margin: -8px 0 -12px; padding: 0; border: 0;
               background: none; color: var(--hg-accent-fg); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.field .more:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: -4px; border-radius: 10px; }
.saved { color: var(--hg-accent-fg); }
.saving { color: var(--hg-fg-2); }
.field-err { color: var(--hg-crit); }
.field-err.base { display: block; padding: 0 0 12px; font-size: 13px; }
.input, .chips-box {
  width: 100%; min-height: 48px; font: inherit; font-size: 16px; color: var(--primary-text-color); background: var(--hg-card);
  border: 1px solid var(--hg-line); border-radius: 14px; padding: 9px 14px;
}
/* Every drop-down draws the same small arrow (a grey that reads on light and dark: an image takes no theme colour) and
   ends a long value in an ellipsis before it. */
select.input, .chip-add {
  appearance: none; -webkit-appearance: none; padding-right: 36px; overflow: hidden; white-space: nowrap;
  text-overflow: ellipsis; background-repeat: no-repeat; background-size: 20px 20px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23858585'%3E%3Cpath d='M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6z'/%3E%3C/svg%3E");
  background-position: right 10px center;
}
/* Forced colours drop background images: the browser's own select comes back. */
@media (forced-colors: active) {
  select.input, .chip-add { appearance: auto; -webkit-appearance: auto; background-image: none; padding-right: 12px; }
}
.input:focus-visible, .chip-add:focus-visible, .chip-input:focus-visible, .switch:focus-visible, .vchip:focus-visible {
  outline: 2px solid var(--hg-accent-line); outline-offset: 1px;
}
.input.bad, .chips-box.bad { border-color: var(--hg-crit); }
.num-wrap { display: flex; align-items: center; gap: 8px; }
.num-wrap .input { width: 140px; }
.unit { font-size: 13px; color: var(--hg-fg-2); }
.chips-box { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 7px 10px; }
.vchip {
  display: inline-flex; align-items: center; gap: 2px; max-width: 100%; font-size: 13px; padding: 2px 2px 2px 12px;
  border-radius: 999px; background: var(--hg-bg-2); border: 1px solid var(--hg-line); color: var(--primary-text-color);
  text-decoration: none;
}
a.vchip { min-height: 44px; padding: 3px 14px; }
/* The value chip's own text span only (Z-20261220-01: a link chip's title may hold the ID helper's span, id-text.js,
   and keeps wrapping as before). */
span.vchip > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vchip .x {
  width: 30px; height: 30px; flex: none; padding: 0; border: 0; border-radius: 50%; background: none; cursor: pointer;
  color: var(--hg-fg-2); font-size: 16px; line-height: 1;
}
.vchip .x:hover, .vchip .x:focus-visible { background: var(--hg-line); color: var(--primary-text-color); outline: none; }
.chip-add, .chip-input {
  flex: 1 1 120px; min-width: 0; min-height: 32px; font: inherit; font-size: 16px; color: var(--hg-fg-2); background-color: transparent; border: 0;
  padding: 4px;
}
.chip-add { padding-right: 28px; background-position: right 0 center; }
.chip-add option { color: var(--primary-text-color); background: var(--hg-card); }
.switch {
  appearance: none; -webkit-appearance: none; position: relative; flex: none; width: 52px; height: 32px; margin: 0; border: 0;
  border-radius: 999px; background: var(--hg-bg-2); box-shadow: inset 0 0 0 1px var(--hg-fg-3); cursor: pointer;
}
.switch::after {
  content: ""; position: absolute; top: 6px; left: 6px; width: 20px; height: 20px; border-radius: 50%;
  background: var(--hg-fg-2);
}
.switch:checked { background: var(--hg-accent); box-shadow: none; }
.switch:checked::after { left: 26px; background: #fff; }
@media (prefers-reduced-motion: no-preference) { .switch::after { transition: left .15s; } }
/* The entry's score sensor, for cards and automations. */
.settings.narrow { grid-template-columns: minmax(0, 1fr); gap: 16px; }
/* The pills reach the edges of the screen and fade out at the right one, so a cut pill shows that the row scrolls. The
   spacer after the last pill is as wide as the fade, so that one is fully visible at the end. */
.settings.narrow .settings-nav { display: flex; gap: 8px; margin: 0 -20px; padding: 0 0 0 20px; overflow-x: auto; scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent);
  mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent); }
.settings.narrow .settings-nav::after { content: ""; flex: none; width: 40px; }
.settings.narrow .settings-nav .sec { flex: none; white-space: nowrap; background: var(--hg-card); }
.settings.narrow .settings-nav .sec.on { background: var(--hg-accent-soft); }
.settings.narrow .field { grid-template-columns: minmax(0, 1fr); }
.settings.narrow .field .fc { grid-column: 1; grid-row: 2; }
.settings.narrow .field .fs { grid-row: 3; }
.settings.narrow .field.inline { grid-template-columns: minmax(0, 1fr) auto; }
.settings.narrow .field.inline .fc { grid-column: 2; grid-row: 1; }
@media (max-width: 480px) {
  main { margin: 12px auto; }
}
@media (prefers-reduced-motion: no-preference) {
  .icon-btn.spin svg { animation: hg-spin 1s linear infinite; }
}
`;
