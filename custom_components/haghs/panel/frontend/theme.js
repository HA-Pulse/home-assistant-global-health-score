// HAGHS colours for the panel (styles.js) and the dashboard card (card-view.js): the Home Assistant theme's own, plus the
// emerald accent. DARK_COLORS go on top of LIGHT_COLORS in a dark theme.
export const LIGHT_COLORS = `  --hg-card: var(--card-background-color, #fff);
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
`;

export const DARK_COLORS = `  --hg-accent: #10b981;
  --hg-accent-fg: #34d399;
  --hg-accent-soft: rgba(16, 185, 129, .12);
  --hg-accent-line: rgba(16, 185, 129, .32);
  --hg-warn-fg: var(--hg-warn);
`;
