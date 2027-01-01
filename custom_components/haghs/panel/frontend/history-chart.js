// HAGHS panel history chart and day list (Q5, b4): the geometry of one view (24 h, 7 d, 30 d, 1 y) and the moves grouped
// by day. Pure functions, no DOM, so `node --test` covers them. Plain SVG coordinates, no chart library.
// - 24 h: a step line through the points as recorded (the score holds until it moves).
// - 7 d: one value per hour; 30 d and 1 y: one value per day in Home Assistant's time zone. The value of a bucket is
//   the time-weighted mean of the score in it (one decimal), drawn as a step line; its lowest and highest score go to
//   the point labels and the screen-reader summary. Buckets before the first point are left out, a bucket without a
//   move carries the score held from before. No fill, no band.
// - The score axis runs from the lowest to the highest value shown, padded and rounded outwards to steps of 5, at
//   least 10 points high, within 0-100; 100 is a line only when the range reaches it.
// - A history shorter than the view starts the axis at its first point, with the hint "History since <date>".
// - Markers only for the panel's actions and for restarts. Points: every move (24 h) jumps to its entry in the list
//   (the fluctuation entry when the move is part of one), every hour (7 d) to its first move (or its day header
//   without one), every day with moves (30 d, 1 y) to its day header; the year is in the labels when the axis crosses a
//   year boundary.
import { format } from "./view-model.js";
import { actionMarks as runMarks, entryKeys, entryTimes, formatter, moveKey } from "./history-model.js";
import { moveTitle } from "./history-words.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
// The shortest axis of a history that has just started (its first point a moment ago).
const MIN_SPAN = HOUR;
// The room the now/today label needs at the right edge (viewBox units).
const END_GAP = 40;
// The score axis: the room above and below the values, the step its ends are rounded to, its smallest height.
const AXIS_PAD = 2;
// How far a tap beside a point still finds it, at most (half of a comfortable target).
const HIT_SIDE = 22;
const AXIS_STEP = 5;
const AXIS_MIN_SPAN = 10;

function time(value) {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

// --- Dates in Home Assistant's time zone (the browser's when it is unknown; `formatter` in history-model.js) -------

function partsOf(t, timeZone, options) {
  const parts = {};
  for (const part of formatter("en", timeZone, options).formatToParts(new Date(t))) parts[part.type] = part.value;
  return parts;
}

// The calendar day of an instant: "YYYY-MM-DD" and a running day number (days since 1970-01-01 of that date).
export function dayOf(t, timeZone) {
  const parts = partsOf(t, timeZone, { year: "numeric", month: "2-digit", day: "2-digit" });
  const key = `${parts.year}-${parts.month}-${parts.day}`;
  return { key, n: Math.round(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY), year: parts.year };
}

const WALL = {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
};

// How far the wall clock of the time zone runs ahead of UTC at an instant (milliseconds; negative west of UTC).
function zoneOffset(t, timeZone) {
  const p = partsOf(t, timeZone, WALL);
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return wall - (t - (((t % 1000) + 1000) % 1000));
}

// The instant a calendar day (its running number) starts in the time zone: two passes, so a day whose offset differs
// from the day before (a daylight saving change) still starts at its own midnight. Where the change skips midnight
// (America/Santiago: 23:59 is followed by 01:00), that midnight lands on the day before; then the day starts at its
// first instant, found by halving the next hours down to the minute (every zone's offset is whole minutes).
function dayStart(n, timeZone) {
  const wall = n * DAY;
  const guess = wall - zoneOffset(wall, timeZone);
  const result = wall - zoneOffset(guess, timeZone);
  if (dayOf(result, timeZone).n >= n) return result;
  let lo = result;
  let hi = result + 3 * HOUR;
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / 2 / MINUTE) * MINUTE;
    if (dayOf(mid, timeZone).n >= n) hi = mid;
    else lo = mid;
  }
  return hi;
}

// The instant the clock hour of an instant starts in the time zone (every zone's offset is whole minutes).
function hourStart(t, timeZone) {
  const minute = Number(partsOf(t, timeZone, { minute: "2-digit" }).minute) % 60;
  return t - (((t % MINUTE) + MINUTE) % MINUTE) - minute * MINUTE;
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
// it is not this year; `words`: "Today" and "Yesterday" for the last two days) and each row with its time of day.
export function dayGroups(rows, now, locale = "en", timeZone = undefined, words = {}) {
  const { key: today, year: thisYear } = dayOf(now, timeZone);
  const yesterday = dayOf(now - DAY, timeZone).key;
  const word = (key) => (key === today ? words.today : key === yesterday ? words.yesterday : null) ?? null;
  const groups = [];
  for (const row of rows) {
    const t = time(row.t);
    if (t === null) continue;
    const day = dayOf(t, timeZone);
    let group = groups.at(-1);
    if (!group || group.key !== day.key) {
      group = {
        key: day.key,
        label: word(day.key) ?? dateLabel(t, locale, timeZone, { weekday: true, year: day.year !== thisYear }),
        rows: [],
      };
      groups.push(group);
    }
    group.rows.push({ ...row, clock: clockLabel(t, locale, timeZone) });
  }
  return groups;
}

// --- Buckets: one value per hour or day ---------------------------------------------------------------------------------

// One bucket per slot (each with its start and end, oldest first; slots that end before `from` are skipped): the
// time-weighted mean of the step line through `pts` between `from` and `now` (one decimal), its lowest and highest
// score, and the score at its end. `pts` are sorted, the first at or before `from` (its value holds from there).
function buckets(pts, from, now, slots) {
  const result = [];
  let index = 0;
  let held = pts[0].v;
  while (index < pts.length && pts[index].t <= from) held = pts[index++].v;
  for (const slot of slots) {
    const start = Math.max(slot.start, from);
    const end = Math.min(slot.end, now);
    // A slot that ends where it starts (the clock exactly on the hour or at midnight) has no time to weigh: left
    // out, except a history that has just started (its only point at `now`).
    if (end < start || (end === start && from !== now)) continue;
    // A point right at the bucket's start is its first value (the value before it held only until then).
    while (index < pts.length && pts[index].t <= start) held = pts[index++].v;
    let at = start;
    let sum = 0;
    let low = held;
    let high = held;
    // A point at the bucket's end belongs to the next bucket, except at `now` (the last bucket takes it).
    const takesNow = end === now;
    const inBucket = (t) => t < end || (takesNow && t <= now);
    while (index < pts.length && inBucket(pts[index].t)) {
      sum += held * (pts[index].t - at);
      at = pts[index].t;
      held = pts[index++].v;
      low = Math.min(low, held);
      high = Math.max(high, held);
    }
    sum += held * (end - at);
    const mean = end > start ? sum / (end - start) : held;
    result.push({ ...slot, from: start, to: end, value: Math.round(mean * 10) / 10, low, high, close: held });
  }
  return result;
}

// The clock hours from the one holding `from` to the one holding `now`.
// Each next start is the clock hour holding the instant just past an hour later, so a zone that shifts by 30 minutes
// (Australia/Lord_Howe) keeps its starts where `hourStart` puts its moves.
function hourSlots(from, now, timeZone) {
  const slots = [];
  let start = hourStart(from, timeZone);
  while (start <= now) {
    const end = hourStart(start + HOUR + 1, timeZone);
    slots.push({ start, end });
    start = end;
  }
  return slots;
}

// The calendar days `firstDay` .. `lastDay` (running numbers), each with its index on the axis and its key.
function daySlots(firstDay, lastDay, timeZone) {
  const slots = [];
  let start = dayStart(firstDay, timeZone);
  for (let n = firstDay; n <= lastDay; n += 1) {
    const end = dayStart(n + 1, timeZone);
    slots.push({ index: n - firstDay, key: new Date(n * DAY).toISOString().slice(0, 10), start, end });
    start = end;
  }
  return slots;
}

// For each position: the distance to the nearest position further left and further right (Infinity without one;
// equal positions do not count as neighbours). The positions may come in any order.
function sideGaps(xs) {
  const gaps = xs.map(() => ({ left: Infinity, right: Infinity }));
  const distinct = [...new Set(xs)].sort((a, b) => a - b);
  const rank = new Map(distinct.map((value, index) => [value, index]));
  xs.forEach((value, index) => {
    const at = rank.get(value);
    if (at > 0) gaps[index].left = value - distinct[at - 1];
    if (at < distinct.length - 1) gaps[index].right = distinct[at + 1] - value;
  });
  return gaps;
}

// --- The chart --------------------------------------------------------------------------------------------------------

// The y axis: from the lowest to the highest value, each end moved by AXIS_PAD and then outwards to the next multiple of
// 5 beyond it (the line never runs on the frame), at least 10 points high, within 0-100. Ticks every 5 points up to a
// range of 20, every 10 up to 50, else every 20: never fewer than three; 100 is a tick only when the range reaches it.
export function yAxis(values) {
  const lowest = Math.min(...values);
  const highest = Math.max(...values);
  let low = Math.max(0, (Math.ceil((lowest - AXIS_PAD) / AXIS_STEP) - 1) * AXIS_STEP);
  let high = Math.min(100, (Math.floor((highest + AXIS_PAD) / AXIS_STEP) + 1) * AXIS_STEP);
  while (high - low < AXIS_MIN_SPAN) {
    // Grow on the side with less room (upwards on a tie), never past 0 or 100.
    if (high < 100 && (low === 0 || high - highest <= lowest - low)) high += AXIS_STEP;
    else low -= AXIS_STEP;
  }
  const span = high - low;
  let step = 20;
  if (span <= 20) step = 5;
  else if (span <= 50) step = 10;
  const ticks = [];
  for (let v = Math.ceil(low / step) * step; v <= high; v += step) ticks.push(v);
  return { low, high, step, ticks };
}

// The geometry of one view in a viewBox of `width` × `height` (labels included), plus the texts it needs: the hint,
// a summary for screen readers, a label per point.
export function chartView(payload, days, now, texts, { width = 700, height = 190, locale = "en", timeZone } = {}) {
  const view = viewPayload(payload, days, now);
  const pts = view.points.map((point) => ({ t: time(point.t), v: point.global }));
  if (pts.length === 0) return { empty: true, width, height };
  const daily = days >= 30;
  const hourly = !daily && days >= 7;
  const left = 30;
  const right = width - 20;
  const top = 14;
  const bottom = height - 20;
  const viewStart = now - days * DAY;
  // Shorter than the view: the axis starts at the first point.
  const since = pts[0].t > viewStart ? pts[0].t : null;
  let start = since ?? viewStart;
  if (!daily && now - start < MIN_SPAN) start = now - MIN_SPAN;
  const recorded = view.moves.map((move) => ({ ...move, at: time(move.t) })).sort((a, b) => a.at - b.at);
  // A restart moved nothing: a line in the chart, no point and no entry in the list.
  const moves = recorded.filter((move) => move.kind !== "restart");
  const restartMoves = recorded.filter((move) => move.kind === "restart");
  const actions = view.actions.filter((action) => action.result === "ok");
  const crossesYear = dayOf(start, timeZone).year !== dayOf(now, timeZone).year;
  // The list entry a move's point jumps to: its own, or the fluctuation it is part of.
  const entries = entryKeys(view.moves);

  // x: exact time (24 h, 7 d) or the day slot (30 d, 1 y).
  const firstDay = dayOf(start, timeZone).n;
  const lastDay = dayOf(now, timeZone).n;
  const slots = lastDay - firstDay + 1;
  const slotWidth = (right - left) / slots;
  const xTime = (t) => left + ((Math.min(Math.max(t, start), now) - start) / (now - start)) * (right - left);
  const xDay = (t) => left + (dayOf(Math.min(Math.max(t, start), now), timeZone).n - firstDay + 0.5) * slotWidth;
  const x = daily ? xDay : xTime;

  // The values drawn: the points as recorded (24 h), or one per hour (7 d) or day (30 d, 1 y); for the buckets a point
  // after now (a clock ahead of this browser) counts at now.
  let bucketed = null;
  if (daily || hourly) {
    const clamped = pts.map((point) => ({ t: Math.min(point.t, now), v: point.v }));
    const from = Math.min(Math.max(pts[0].t, viewStart), now);
    if (daily) {
      bucketed = slots >= 1 ? buckets(clamped, from, now, daySlots(firstDay, lastDay, timeZone)) : [];
      // Every point lies after today (a clock or time zone ahead of this browser): nothing to draw per day.
      if (bucketed.length === 0) return { empty: true, width, height };
    } else {
      bucketed = buckets(clamped, from, now, hourSlots(from, now, timeZone));
    }
  }
  const values = bucketed ? bucketed.map((bucket) => bucket.value) : pts.map((point) => point.v);
  const axis = yAxis(values);
  const y = (v) => bottom - ((Math.min(Math.max(v, axis.low), axis.high) - axis.low) / (axis.high - axis.low)) * (bottom - top);
  const f = (n) => n.toFixed(1);

  let path;
  let runs;
  if (bucketed) {
    // One horizontal run per bucket (runs of equal value joined), a vertical step between values.
    runs = bucketed.map((bucket) => (daily
      ? { x0: left + bucket.index * slotWidth, x1: left + (bucket.index + 1) * slotWidth, v: bucket.value,
        when: keyLabel(bucket.key, locale, { year: crossesYear }) }
      : { x0: xTime(bucket.from), x1: xTime(bucket.to), v: bucket.value,
        when: dateLabel(bucket.start, locale, timeZone, { clock: true, year: crossesYear }) }));
    const [first, ...rest] = runs;
    path = `M${f(first.x0)} ${f(y(first.v))}`;
    let held = first.v;
    let end = first.x1;
    for (const run of rest) {
      if (run.v !== held) {
        path += ` H${f(end)} V${f(y(run.v))}`;
        held = run.v;
      }
      end = run.x1;
    }
    path += ` H${f(end)}`;
  } else {
    runs = pts.map((point, index) => ({ x0: xTime(point.t), x1: xTime(pts[index + 1]?.t ?? now), v: point.v }));
    path = `M${f(xTime(pts[0].t))} ${f(y(pts[0].v))}`;
    for (const point of pts.slice(1)) path += ` H${f(xTime(point.t))} V${f(y(point.v))}`;
    path += ` H${f(xTime(now))}`;
  }

  // Points that jump to the list: every move (24 h), every hour (7 d), every day with moves (30 d, 1 y); oldest first,
  // so the arrow keys walk in time.
  const points = [];
  // The days the list has a header for (each entry is listed at its move, a fluctuation at its first move).
  const listed = entryTimes(view.moves).filter((entry) => entry.t !== null);
  const headed = new Set(listed.map((entry) => dayOf(entry.t, timeZone).key));
  if (daily) {
    // Each move's day once (not once per day slot): a year of 500 moves stays linear.
    const byDay = new Map();
    for (const move of moves) {
      const key = dayOf(move.at, timeZone).key;
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(move);
    }
    for (const day of bucketed) {
      const inDay = byDay.get(day.key) ?? [];
      if (inDay.length === 0) continue;
      // A day without its own header (its moves belong to a fluctuation listed the day before) jumps to the entry of
      // its first move.
      const firstKey = moveKey(inDay[0]);
      const ownHeader = headed.has(day.key);
      points.push({
        key: `day:${day.key}`,
        target: ownHeader ? "day" : "move",
        entry: ownHeader ? undefined : entries.get(firstKey) ?? firstKey,
        day: day.key,
        x: left + (day.index + 0.5) * slotWidth,
        y: y(day.value),
        label: format(texts, "panel_history_point_day", {
          date: keyLabel(day.key, locale, { year: crossesYear }),
          value: day.value, low: day.low, high: day.high, moves: inDay.length,
        }),
      });
    }
  } else if (hourly) {
    // One point per hour from the first point on; it jumps to the first move of its hour (or the fluctuation that move
    // is part of). An hour without a move jumps to its day header; on a day without one (no entry listed that day) to
    // the nearest entry in time, the next newer one, else the next older one ("near"). Without any entry the points
    // jump nowhere and are drawn inert.
    const byHour = new Map();
    // A move at `now` with the clock exactly on the hour belongs to the hour that ends there (the last one drawn).
    const lastHour = bucketed.at(-1).start;
    for (const move of moves) {
      const start = Math.min(hourStart(Math.min(move.at, now), timeZone), lastHour);
      if (!byHour.has(start)) byHour.set(start, []);
      byHour.get(start).push(move);
    }
    const nearest = (t) => {
      let newer = null;
      for (const entry of listed) {
        if (entry.t <= t) return newer ?? entry;
        newer = entry;
      }
      return newer;
    };
    for (const hour of bucketed) {
      const inHour = byHour.get(hour.start) ?? [];
      const first = inHour[0];
      const key = first ? moveKey(first) : null;
      const day = dayOf(hour.start, timeZone).key;
      const near = first || headed.has(day) ? null : nearest(hour.start);
      let target = "day";
      if (first) target = "move";
      else if (near) target = "near";
      else if (!headed.has(day)) target = null;
      points.push({
        key: `hour:${hour.start}`,
        target,
        inert: target === null,
        entry: first ? entries.get(key) ?? key : near?.key,
        day,
        x: xTime((hour.from + hour.to) / 2),
        y: y(hour.value),
        label: format(texts, "panel_history_point_day", {
          date: dateLabel(hour.start, locale, timeZone, { clock: true, year: crossesYear }),
          value: hour.value, low: hour.low, high: hour.high, moves: inHour.length,
        }),
      });
    }
  } else {
    for (const move of moves) {
      const key = moveKey(move);
      points.push({
        key,
        entry: entries.get(key) ?? key,
        target: "move",
        x: xTime(move.at),
        y: y(move.to),
        label: format(texts, "panel_history_point_move", {
          when: dateLabel(move.at, locale, timeZone, { clock: true, year: crossesYear }),
          delta: `${move.from} → ${move.to}`, title: moveTitle(move, texts).title,
        }),
      });
    }
  }
  // What a tap reaches: the whole height of the chart, and to each side up to halfway to the next point, at most HIT_SIDE.
  // Neighbouring areas never overlap, and a finger beside a point still finds the nearest one (v2.7).
  const gaps = sideGaps(points.map((point) => point.x));
  points.forEach((point, index) => {
    point.hit = { left: Math.min(HIT_SIDE, gaps[index].left / 2), right: Math.min(HIT_SIDE, gaps[index].right / 2) };
  });
  const restarts = restartMoves.map((move) => ({
    x: x(move.at),
    label: `${format(texts, "panel_legend_restart")} · ${dateLabel(move.at, locale, timeZone, { clock: true, year: crossesYear })}`,
  }));
  // One tick per single action and one per bulk run (Q8), each at its first entry.
  const actionMarks = runMarks(actions, texts, locale, timeZone).map((mark) => ({ x: x(time(mark.ts)), label: mark.label }));

  // What the line says at a place (v2.7, a finger on the chart): {x, y, value, when, point}, the point that can be jumped
  // to or null. An hour or a day answers as a whole, at its middle.
  const readAt = (wanted) => {
    const at = Math.min(Math.max(wanted, runs[0].x0), runs.at(-1).x1);
    const run = runs.find((item) => at <= item.x1) ?? runs.at(-1);
    const place = run.when ? (run.x0 + run.x1) / 2 : at;
    const t = start + ((at - left) / (right - left)) * (now - start);
    return {
      x: place, y: y(run.v), value: run.v,
      when: run.when ?? dateLabel(t, locale, timeZone, { clock: true, year: crossesYear }),
      point: points.find((point) => !point.inert && place >= point.x - point.hit.left && place <= point.x + point.hit.right) ?? null,
    };
  };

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

  // The lowest and highest score of the view: of the points, or of the buckets' own lowest and highest.
  const lows = bucketed ? bucketed.map((bucket) => bucket.low) : values;
  const highs = bucketed ? bucketed.map((bucket) => bucket.high) : values;
  const summary = format(texts, "panel_history_summary", {
    from: pts[0].v,
    to: pts.at(-1).v,
    low: Math.min(...lows),
    high: Math.max(...highs),
    moves: moves.length,
    restarts: restartMoves.length,
  });
  return {
    empty: false, daily, hourly, width, height, left, right, top, bottom, path, buckets: bucketed,
    yTicks: axis.ticks.map((v) => ({ v, y: y(v) })), points, restarts, actions: actionMarks, xLabels, hint, summary, readAt,
  };
}
