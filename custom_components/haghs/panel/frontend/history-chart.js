// HAGHS panel history chart and day list (Q5): the geometry of one view (24 h, 7 d, 30 d, 1 y) and the moves grouped
// by day. Pure functions, no DOM, so `node --test` covers them. Plain SVG coordinates, no chart library.
// - 24 h and 7 d: a step line through the points (the score holds until it moves), filled below.
// - 30 d and 1 y: one aggregate per day in Home Assistant's time zone: a band from the day's low to its high and a
//   step line at the end-of-day value.
// - A history shorter than the view starts the axis at its first point, with the hint "History since <date>".
// - Markers only for the panel's actions and for restarts; every move (24 h, 7 d) or every day with moves (30 d, 1 y)
//   is a point that jumps to its entry in the list. The 100 line is always drawn; the year is in the labels when the
//   axis crosses a year boundary.
import { format } from "./view-model.js";
import { moveKey, moveTitle } from "./history-model.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
// The shortest axis of a history that has just started (its first point a moment ago).
const MIN_SPAN = HOUR;
// The room the now/today label needs at the right edge (viewBox units).
const END_GAP = 40;
const ACTION_LABELS = {
  recalculate: "panel_recalculate",
  ignore: "panel_action_ignore",
  unignore: "panel_action_unignore",
  disable: "panel_action_disable",
  enable: "panel_action_enable",
  delete_entity: "panel_action_delete",
  delete_device: "panel_action_delete",
  install_update: "panel_action_install",
  start_backup: "panel_action_backup",
  options: "panel_tab_settings",
};

function time(value) {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

// --- Dates in Home Assistant's time zone (the browser's when it is unknown) -----------------------------------------

// One formatter per locale, time zone and options: building one is costly, a year view needs thousands of dates.
const FORMATTERS = new Map();
// The time zones already reported as unknown: one warning per zone, not per date.
const WARNED_ZONES = new Set();

function formatter(locale, timeZone, options) {
  const cacheKey = `${locale || "en"}|${timeZone ?? ""}|${JSON.stringify(options)}`;
  let found = FORMATTERS.get(cacheKey);
  if (found) return found;
  for (const zone of [timeZone, undefined]) {
    try {
      found = new Intl.DateTimeFormat(locale || "en", { ...options, timeZone: zone });
      break;
    } catch {
      // an unknown time zone or locale: the browser's, said once per zone
      if (zone !== undefined && !WARNED_ZONES.has(zone)) {
        WARNED_ZONES.add(zone);
        console.warn(`HAGHS history: unknown time zone "${zone}", the browser's time zone is used`);
      }
    }
  }
  found ??= new Intl.DateTimeFormat("en", options);
  FORMATTERS.set(cacheKey, found);
  return found;
}

// The calendar day of an instant: "YYYY-MM-DD" and a running day number (days since 1970-01-01 of that date).
export function dayOf(t, timeZone) {
  const parts = {};
  for (const part of formatter("en", timeZone, { year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(t))) parts[part.type] = part.value;
  const key = `${parts.year}-${parts.month}-${parts.day}`;
  return { key, n: Math.round(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY), year: parts.year };
}

function dateLabel(t, locale, timeZone, { clock = false, year = false, weekday = false } = {}) {
  const options = { month: "short", day: "numeric" };
  if (year) options.year = "numeric";
  if (weekday) options.weekday = "short";
  if (clock) Object.assign(options, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return formatter(locale, timeZone, options).format(new Date(t));
}

// The label of a calendar day from its key (noon UTC of that date, read in UTC: no time zone can move it).
function keyLabel(key, locale, options) {
  const [year, month, day] = key.split("-").map(Number);
  return dateLabel(Date.UTC(year, month - 1, day, 12), locale, "UTC", options);
}

function clockLabel(t, locale, timeZone) {
  return formatter(locale, timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(t));
}

// --- The payload of one view -----------------------------------------------------------------------------------------

// The part of an answer that a view shows: the last point before the view (the score held from there) and everything
// after its start. The 24-hour view narrows the week's answer; the other views get what they read.
export function viewPayload(payload, days, now) {
  const start = now - days * DAY;
  const points = (Array.isArray(payload?.points) ? payload.points : [])
    .filter((point) => time(point?.t) !== null && typeof point.global === "number")
    .sort((a, b) => time(a.t) - time(b.t));
  const before = points.filter((point) => time(point.t) <= start);
  const inside = points.filter((point) => time(point.t) > start);
  return {
    ...(payload ?? {}),
    points: before.length ? [before.at(-1), ...inside] : inside,
    moves: (Array.isArray(payload?.moves) ? payload.moves : []).filter((move) => time(move?.t) !== null && time(move.t) > start),
    actions: (Array.isArray(payload?.actions) ? payload.actions : []).filter((action) => time(action?.ts) !== null && time(action.ts) > start),
  };
}

// --- The moves list, grouped by day (#290) ----------------------------------------------------------------------------

// The rows of `moveRows` (newest first) grouped by their day, each group with its header ("Wed, Dec 9"; the year when
// it is not this year) and each row with its time of day.
export function dayGroups(rows, now, locale = "en", timeZone = undefined) {
  const thisYear = dayOf(now, timeZone).year;
  const groups = [];
  for (const row of rows) {
    const t = time(row.t);
    if (t === null) continue;
    const day = dayOf(t, timeZone);
    let group = groups.at(-1);
    if (!group || group.key !== day.key) {
      group = {
        key: day.key,
        label: dateLabel(t, locale, timeZone, { weekday: true, year: day.year !== thisYear }),
        rows: [],
      };
      groups.push(group);
    }
    group.rows.push({ ...row, clock: clockLabel(t, locale, timeZone) });
  }
  return groups;
}

// --- The chart --------------------------------------------------------------------------------------------------------

// The y axis: from a multiple of `step` below the lowest value up to 100, which is always a tick (3-5), and never fewer
// than three ticks (step 5 for a range of 10).
export function yAxis(values) {
  const lowest = Math.min(...values, 100);
  const rough = Math.max(0, Math.floor((lowest - 2) / 10) * 10);
  const step = 100 - rough > 50 ? 20 : 100 - rough > 10 ? 10 : 5;
  const low = Math.max(0, 100 - Math.ceil((100 - rough) / step) * step);
  const ticks = [];
  for (let v = 100; v >= low; v -= step) ticks.unshift(v);
  return { low, high: 100, step, ticks };
}

function actionLabel(action, texts) {
  return format(texts, "panel_history_marker", {
    action: format(texts, ACTION_LABELS[action.action] ?? String(action.action)),
  });
}

// The geometry of one view in a viewBox of `width` × `height` (labels included), plus the texts it needs: the hint,
// a summary for screen readers, a label per point.
export function chartView(payload, days, now, texts, { width = 700, height = 190, locale = "en", timeZone } = {}) {
  const view = viewPayload(payload, days, now);
  const pts = view.points.map((point) => ({ t: time(point.t), v: point.global }));
  if (pts.length === 0) return { empty: true, width, height };
  const daily = days >= 30;
  const left = 30;
  const right = width - 20;
  const top = 14;
  const bottom = height - 20;
  const viewStart = now - days * DAY;
  // Shorter than the view: the axis starts at the first point.
  const since = pts[0].t > viewStart ? pts[0].t : null;
  let start = since ?? viewStart;
  if (!daily && now - start < MIN_SPAN) start = now - MIN_SPAN;
  const moves = view.moves.map((move) => ({ ...move, at: time(move.t) })).sort((a, b) => a.at - b.at);
  const restartMoves = moves.filter((move) => move.kind === "restart");
  const actions = view.actions.filter((action) => action.result === "ok");
  const crossesYear = dayOf(start, timeZone).year !== dayOf(now, timeZone).year;

  // x: exact time (24 h, 7 d) or the day slot (30 d, 1 y).
  const firstDay = dayOf(start, timeZone).n;
  const slots = dayOf(now, timeZone).n - firstDay + 1;
  const slotWidth = (right - left) / slots;
  const xTime = (t) => left + ((Math.min(Math.max(t, start), now) - start) / (now - start)) * (right - left);
  const xDay = (t) => left + (dayOf(Math.min(Math.max(t, start), now), timeZone).n - firstDay + 0.5) * slotWidth;
  const x = daily ? xDay : xTime;

  const dayAggs = daily && slots >= 1 ? aggregate(pts, firstDay, slots, timeZone) : [];
  // Every point lies after today (a clock or time zone ahead of this browser): nothing to draw per day.
  if (daily && dayAggs.length === 0) return { empty: true, width, height };
  const values = daily ? dayAggs.flatMap((day) => [day.low, day.high]) : pts.map((point) => point.v);
  const axis = yAxis(values);
  const y = (v) => bottom - ((v - axis.low) / (axis.high - axis.low)) * (bottom - top);
  const f = (n) => n.toFixed(1);

  let path;
  let area = null;
  let band = "";
  if (daily) {
    const [first, ...rest] = dayAggs;
    path = `M${f(left + first.index * slotWidth)} ${f(y(first.close))} H${f(left + (first.index + 1) * slotWidth)}`;
    for (const day of rest) {
      path += ` V${f(y(day.close))} H${f(left + (day.index + 1) * slotWidth)}`;
    }
    for (const day of dayAggs) {
      if (day.high > day.low) {
        const x0 = left + day.index * slotWidth;
        band += `M${f(x0)} ${f(y(day.high))} H${f(x0 + slotWidth)} V${f(y(day.low))} H${f(x0)} Z `;
      }
    }
    band = band.trim();
  } else {
    path = `M${f(xTime(pts[0].t))} ${f(y(pts[0].v))}`;
    for (const point of pts.slice(1)) path += ` H${f(xTime(point.t))} V${f(y(point.v))}`;
    path += ` H${f(xTime(now))}`;
    area = `${path} V${bottom} H${f(xTime(pts[0].t))} Z`;
  }

  // Points that jump to the list: every move (24 h, 7 d), every day with moves (30 d, 1 y); oldest first, so the
  // arrow keys walk in time.
  const points = [];
  if (daily) {
    // Each move's day once (not once per day slot): a year of 500 moves stays linear.
    const byDay = new Map();
    for (const move of moves) {
      const key = dayOf(move.at, timeZone).key;
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(move);
    }
    for (const day of dayAggs) {
      const inDay = byDay.get(day.key) ?? [];
      if (inDay.length === 0) continue;
      points.push({
        key: `day:${day.key}`,
        target: "day",
        day: day.key,
        x: left + (day.index + 0.5) * slotWidth,
        y: y(day.close),
        label: format(texts, "panel_history_point_day", {
          date: keyLabel(day.key, locale, { year: crossesYear }),
          // Restarts are no moves (as in the summary); a day with only a restart says "moves: 0".
          close: day.close, low: day.low, high: day.high, moves: inDay.filter((move) => move.kind !== "restart").length,
        }),
      });
    }
  } else {
    for (const move of moves) {
      const restart = move.kind === "restart";
      points.push({
        key: moveKey(move),
        target: "move",
        x: xTime(move.at),
        y: y(move.to),
        restart,
        label: format(texts, "panel_history_point_move", {
          when: dateLabel(move.at, locale, timeZone, { clock: true, year: crossesYear }),
          delta: restart ? `${move.from} = ${move.to}` : `${move.from} → ${move.to}`, title: moveTitle(move, texts).title,
        }),
      });
    }
  }
  const restarts = restartMoves.map((move) => ({ x: x(move.at), label: format(texts, "panel_history_restart") }));
  const actionMarks = actions.map((action) => ({ x: x(time(action.ts)), label: actionLabel(action, texts) }));

  // Labels under the axis: the start (or the hint), the middle on a wide chart, now/today.
  const labelOf = (t) => dateLabel(t, locale, timeZone, { clock: days === 1, year: crossesYear });
  const hint = since !== null ? format(texts, "panel_history_since", { date: labelOf(since) }) : null;
  // The hint stands under the first point. That is the left edge unless the axis was widened to MIN_SPAN; then it
  // ends at the point once the point lies in the right half, and the middle label gives way to it.
  const hintX = since !== null && !daily ? xTime(since) : left;
  const hintEnds = hintX > (left + right) / 2;
  const xLabels = [{ x: hintX, text: hint ?? labelOf(start), anchor: hintEnds ? "end" : "start" }];
  const middle = labelOf((start + now) / 2);
  // The middle label only on a wide chart, and only when it says something the ends do not.
  if (hintX === left && width > 400 && middle !== labelOf(start) && middle !== labelOf(now)) {
    xLabels.push({ x: (left + right) / 2, text: middle, anchor: "middle" });
  }
  // now/today, unless the hint already ends right there (a first point in the last minutes).
  if (right - hintX >= END_GAP) {
    xLabels.push({ x: right, text: format(texts, days === 1 ? "panel_history_now" : "panel_history_today"), anchor: "end" });
  }

  const all = daily ? values : pts.map((point) => point.v);
  const summary = format(texts, "panel_history_summary", {
    from: pts[0].v,
    to: pts.at(-1).v,
    low: Math.min(...all),
    high: Math.max(...all),
    moves: moves.filter((move) => move.kind !== "restart").length,
    restarts: restartMoves.length,
  });
  return {
    empty: false, daily, width, height, left, right, top, bottom, path, area, band, yTicks: axis.ticks.map((v) => ({ v, y: y(v) })),
    points, restarts, actions: actionMarks, xLabels, hint, summary,
  };
}

// One aggregate per day slot: the value held at the start of the day (from the day before), every point of the day,
// low, high and the end-of-day value. Days before the first point have no aggregate.
function aggregate(pts, firstDay, slots, timeZone) {
  const result = [];
  let carried = null;
  let index = 0;
  const dated = pts.map((point) => ({ ...point, day: dayOf(point.t, timeZone) }));
  // The point before the axis carries its value into the first slot.
  while (index < dated.length && dated[index].day.n < firstDay) carried = dated[index++].v;
  for (let slot = 0; slot < slots; slot += 1) {
    const n = firstDay + slot;
    const values = carried === null ? [] : [carried];
    while (index < dated.length && dated[index].day.n === n) values.push(dated[index++].v);
    if (values.length === 0) continue;
    carried = values.at(-1);
    result.push({
      index: slot,
      key: new Date(n * DAY).toISOString().slice(0, 10),
      low: Math.min(...values),
      high: Math.max(...values),
      close: carried,
    });
  }
  return result;
}
