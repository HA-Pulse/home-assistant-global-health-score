// HAGHS panel, how it feels (v2.7): the styles of the movements. At rest nothing here shows: the look of the pages is in
// styles.js, causes-styles.js and displays-styles.js.

// What gives way under a finger or the mouse, in the panel and in its dialogs. A wide row gives way less than a button,
// or its ends would jump; the button of a row menu only with its icon, because the menu stands next to it.
export const PRESS_STYLES = `
@media (prefers-reduced-motion: no-preference) {
  a[href], button, .pt { -webkit-tap-highlight-color: transparent; }
  a[href], button { transition: transform .32s var(--hg-spring, ease-out); }
  .big:active, .btn:active:not(:disabled), .seg button:active, .tile-link:active, .back:active, .bottom-tab:active .bi,
  .buttons button:active:not(:disabled), .flash button:active {
    transform: scale(.955); transition: transform .07s ease-out;
  }
  .line:active, .answer:active:not(:disabled), .ghead:active, a.item:active, .quiet:active, .sec:active, .tab:active {
    transform: scale(.98); transition: transform .07s ease-out;
  }
  .icon-btn svg, .dots svg, .close svg, .bottom-tab .bi { transition: transform .32s var(--hg-spring, ease-out); }
  .icon-btn:active svg, .dots:active svg, .close:active svg { transform: scale(.8); transition: transform .07s ease-out; }
  .ghead svg { transition: transform .26s var(--hg-spring, ease-out); }
}
`;

export const FEEL_STYLES = `${PRESS_STYLES}
/* A picture of the page that goes, over or under the one that comes. Nobody can tap or hear it. */
.feel-ghost { position: fixed; top: 0; height: 100%; min-height: 0; overflow: hidden; contain: paint; pointer-events: none;
              background: none; z-index: 0; }
.feel-pill { position: absolute; z-index: 0; border-radius: 999px; background: var(--hg-accent-soft); pointer-events: none; }
.feel-fly { position: fixed; left: 0; top: 0; z-index: 6; pointer-events: none; font-size: 16px; font-weight: 700;
            color: var(--hg-accent-fg); font-variant-numeric: tabular-nums; }
/* A row that is done: a tick in the place of its points. */
.feel-gone { pointer-events: none; overflow: hidden; }
.feel-tick { display: inline-grid; place-items: center; width: 24px; height: 24px; flex: none; color: var(--hg-accent-fg); }
.feel-tick svg { width: 24px; height: 24px; color: inherit; }
.ghead[aria-expanded] .feel-tick svg { transform: none; } /* the arrow beside it is turned, the tick is not */
.feel-tick path { stroke-dasharray: 20; }
/* What a row does when it is pushed aside; only there while a finger pushes it. */
.swipes { touch-action: pan-y pinch-zoom; }
.lines:has(> .feel-swiped) { overflow: hidden; } /* the round corners of the card stay */
.feel-swiped { position: relative; clip-path: inset(0 -16px); }
/* No transition: the row lies under the finger, not on its way after it. */
.feel-swiped > .line, .feel-swiped > .line:active { position: relative; background: var(--hg-card); transition: none; will-change: transform; }
.feel-under { position: absolute; inset: 0 -16px 0 0; display: flex; align-items: center; justify-content: flex-end; gap: 8px;
              padding-right: 20px; color: var(--hg-fg-2); font-size: 14px; font-weight: 500; }
.feel-under.right { inset: 0 0 0 -16px; flex-direction: row-reverse; padding: 0 0 0 20px; }
.feel-under svg { width: 22px; height: 22px; }
.feel-under.on { background: var(--hg-accent-soft); color: var(--hg-accent-fg); }
/* Which way a row can be pushed, until somebody has done it. */
.push-hint { display: flex; justify-content: space-between; gap: 12px; margin: 12px 16px 6px; color: var(--hg-fg-2); font-size: 13px; }
/* The place of a finger on the chart; only there while it moves. */
.chart { position: relative; }
.chart svg { touch-action: pan-y pinch-zoom; }
.chart .at { pointer-events: none; }
.chart .at line { stroke: var(--hg-fg-2); stroke-dasharray: 3 4; }
.chart .at circle { fill: var(--primary-background-color, #fafafa); stroke: var(--hg-accent); stroke-width: 3; }
.at-note { position: absolute; bottom: calc(100% + 2px); transform: translateX(-50%); display: grid; gap: 1px; width: max-content;
           max-width: 78%; padding: 8px 12px; border-radius: 12px; background: var(--primary-text-color);
           color: var(--primary-background-color, #fff); font-size: 12px; line-height: 1.35; text-align: center; pointer-events: none;
           z-index: 3; }
.at-note b { font-size: 15px; font-weight: 500; }
@media (prefers-reduced-motion: no-preference) {
  .feel-under { transition: background .18s ease-out, color .18s ease-out; }
  .feel-under svg { transition: transform .3s var(--hg-spring, ease-out); }
  .feel-under.on svg { transform: scale(1.25); }
  .mv { transition: background .2s; }
  .flash { animation: hg-flash var(--left, 6000ms) linear both, hg-rise .36s var(--hg-spring, ease-out) both; }
  @keyframes hg-rise { from { translate: 0 36px; } }
  /* Opening menus: never with a size, the menu measures itself while it opens. */
  .row-menu-list:not([hidden]) { animation: hg-menu .16s ease-out; }
  @keyframes hg-menu { from { opacity: 0; clip-path: inset(0 0 45% 0 round 16px); } to { opacity: 1; clip-path: inset(-32px); } }
}
`;
