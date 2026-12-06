import { getFormatter, safeTimeZone } from './format.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Rounds a raw step up to 1, 2, 2.5, 5 or 10 times a power of ten. */
function niceStep(rawStep) {
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const fraction = rawStep / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/** Evenly spaced, round-numbered ticks that cover [min, max]. */
export function niceScale(min, max, targetTicks = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, ticks: [0, 1] };
  if (max - min < 1e-9) {
    const pad = Math.max(1, Math.abs(max) * 0.05);
    min -= pad;
    max += pad;
  }
  const step = niceStep((max - min) / Math.max(1, targetTicks - 1));
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks = [];
  for (let value = niceMin; value <= niceMax + step / 2; value += step) ticks.push(+value.toFixed(10));
  return { min: niceMin, max: niceMax, ticks };
}

/**
 * Smooth path through the points using monotone cubic interpolation
 * (Fritsch–Carlson). Unlike a plain spline it never overshoots, so a curve
 * cannot dip below a real value or rise above one.
 */
export function monotonePath(points) {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) return `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  if (n === 2) return `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}L${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;

  const dx = new Array(n - 1);
  const slope = new Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = points[i + 1].x - points[i].x;
    slope[i] = dx[i] === 0 ? 0 : (points[i + 1].y - points[i].y) / dx[i];
  }
  const tangent = new Array(n);
  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  }
  for (let i = 0; i < n - 1; i += 1) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i] / slope[i];
    const b = tangent[i + 1] / slope[i];
    const magnitude = a * a + b * b;
    if (magnitude > 9) {
      const scale = 3 / Math.sqrt(magnitude);
      tangent[i] = scale * a * slope[i];
      tangent[i + 1] = scale * b * slope[i];
    }
  }
  let path = `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const third = dx[i] / 3;
    path += `C${(points[i].x + third).toFixed(1)} ${(points[i].y + tangent[i] * third).toFixed(1)} ${(points[i + 1].x - third).toFixed(1)} ${(points[i + 1].y - tangent[i + 1] * third).toFixed(1)} ${points[i + 1].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
  }
  return path;
}

export function linePath(points) {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
}

export function stepPath(points) {
  return points.reduce((path, p, i) => {
    if (i === 0) return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    return `${path}L${p.x.toFixed(1)} ${points[i - 1].y.toFixed(1)}L${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }, '');
}

/**
 * Keeps the drawing light when there are more readings than pixels.
 * Each pixel column keeps its first, lowest, highest and last point, so
 * spikes and dips survive. Hover still uses the full original data.
 */
export function reduceToPixels(points, maxPoints) {
  if (points.length <= maxPoints) return points;
  const columns = new Map();
  for (const p of points) {
    const key = Math.round(p.x);
    const column = columns.get(key);
    if (!column) columns.set(key, { first: p, min: p, max: p, last: p });
    else {
      if (p.y < column.max.y) column.max = p;
      if (p.y > column.min.y) column.min = p;
      column.last = p;
    }
  }
  const out = [];
  for (const { first, min, max, last } of columns.values()) {
    const picked = [...new Set([first, min, max, last])].sort((a, b) => a.x - b.x);
    out.push(...picked);
  }
  return out;
}

/** First index whose x is >= target (binary search over ascending xs). */
export function nearestIndex(xs, target) {
  let low = 0;
  let high = xs.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (xs[middle] < target) low = middle + 1;
    else high = middle - 1;
  }
  const left = Math.max(0, Math.min(xs.length - 1, high));
  const right = Math.max(0, Math.min(xs.length - 1, low));
  return Math.abs(xs[left] - target) <= Math.abs(xs[right] - target) ? left : right;
}

/** Offset (ms) between UTC and the wall clock in the given zone at time t. */
export function getTzOffsetMs(t, timezone) {
  const parts = getFormatter('offset', timezone, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(t));
  const v = {};
  for (const part of parts) v[part.type] = Number(part.value);
  const wallAsUtc = Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second);
  return wallAsUtc - Math.floor(t / 1000) * 1000;
}

const TICK_STEPS = [10 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY];

/**
 * Time-axis ticks on round local clock times (for example 6 am, 12 pm, 6 pm)
 * instead of arbitrary reading times. Returns { t, label, sub } where `sub`
 * is the date, shown under the first tick of each day.
 */
export function buildTimeTicks(start, end, timezone, maxTicks) {
  const zone = safeTimeZone(timezone);
  const span = Math.max(1, end - start);
  const offset = getTzOffsetMs(start, zone);
  const dayFormatter = getFormatter('daykey', zone, { year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayLabel = getFormatter('daymonth', zone, { day: 'numeric', month: 'short' });
  const timeHour = getFormatter('axis-hour', zone, { hour: 'numeric', hour12: true });
  const timeMinute = getFormatter('axis-hour-min', zone, { hour: 'numeric', minute: '2-digit', hour12: true });

  const generate = (step) => {
    const alignTo = step >= DAY ? DAY : step; // day-sized steps begin at the first midnight
    const firstLocal = Math.ceil((start + offset) / alignTo) * alignTo;
    const ticks = [];
    let previousDay = null;
    for (let local = firstLocal; ticks.length <= maxTicks + 2; local += step) {
      let t = local - offset;
      t = local - getTzOffsetMs(t, zone);
      if (t > end) break;
      if (t < start) continue;
      const date = new Date(t);
      const dayKey = dayFormatter.format(date);
      if (step >= DAY) ticks.push({ t, label: dayLabel.format(date), sub: '' });
      else ticks.push({ t, label: (step >= HOUR ? timeHour : timeMinute).format(date), sub: dayKey !== previousDay ? dayLabel.format(date) : '' });
      previousDay = dayKey;
    }
    return ticks;
  };

  // Smallest step that fits without crowding, but never fewer than two labels.
  let best = null;
  for (const step of TICK_STEPS) {
    if (span / step > maxTicks * 1.6) continue;
    const ticks = generate(step);
    if (ticks.length > maxTicks + 1) continue;
    if (ticks.length >= 2) return ticks;
    best = best || ticks;
  }
  if (best && best.length) return best;
  return [{ t: start, label: timeMinute.format(new Date(start)), sub: dayLabel.format(new Date(start)) }];
}

/** Minutes since local midnight, and a local-date key, for comparing the same clock time across days. */
export function localClock(t, timezone) {
  const parts = getFormatter('clock', timezone, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
  const v = {};
  for (const part of parts) v[part.type] = part.value;
  return { minutes: Number(v.hour) * 60 + Number(v.minute), day: `${v.year}-${v.month}-${v.day}` };
}

/** Rounded top corners for a bar drawn as part of one combined path. */
export function barPath(x, y, width, base, radius = 3) {
  const height = Math.abs(base - y);
  if (height < 0.5) return '';
  const w = Math.max(0.5, width);
  const r = Math.min(radius, w / 2, height);
  const top = Math.min(y, base);
  const bottom = Math.max(y, base);
  if (r < 1.2) return `M${x.toFixed(1)} ${top.toFixed(1)}h${w.toFixed(1)}V${bottom.toFixed(1)}h${(-w).toFixed(1)}Z`;
  // Round the end away from the baseline (the top for positive bars, the bottom for negative ones).
  if (y <= base) {
    return `M${x.toFixed(1)} ${(top + r).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${-r}h${(w - 2 * r).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${r}V${bottom.toFixed(1)}h${(-w).toFixed(1)}Z`;
  }
  return `M${x.toFixed(1)} ${top.toFixed(1)}h${w.toFixed(1)}V${(bottom - r).toFixed(1)}a${r} ${r} 0 0 1 ${-r} ${r}h${(-(w - 2 * r)).toFixed(1)}a${r} ${r} 0 0 1 ${-r} ${-r}Z`;
}
