import { getTzOffsetMs } from '../charts/chartMath.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_HOURS = 24 * 45;

export const MAX_COMPARE = 5;
/** Movies must have been tracked together for at least this long to be compared. */
export const MIN_OVERLAP_MS = 30 * MINUTE;
export const COMPARE_COLORS = ['var(--cmp-1)', 'var(--cmp-2)', 'var(--cmp-3)', 'var(--cmp-4)', 'var(--cmp-5)'];

/* ------------------------------------------------------------ windows */

/**
 * The period a tracker was (or is) collecting data: from its start to its end.
 * A finished tracker ends when it stopped or completed. A running tracker ends
 * "now" (the future part of its schedule has no data yet, so it is not included).
 */
export function trackerWindow(tracker, now = Date.now()) {
  const start = new Date(tracker.startedAt || tracker.createdAt).getTime();
  const planned = new Date(tracker.endsAt).getTime();
  const done = tracker.completedAt ? new Date(tracker.completedAt).getTime() : null;
  const polled = tracker.lastPolledAt ? new Date(tracker.lastPolledAt).getTime() : null;
  const finished = ['STOPPED', 'COMPLETED', 'ERROR'].includes(tracker.status);
  const cap = Number.isFinite(planned) ? Math.min(now, planned) : now;
  let end;
  if (Number.isFinite(done)) end = done;
  else if (finished) end = Number.isFinite(polled) ? polled : cap;
  else end = cap;
  if (!Number.isFinite(start)) return { id: tracker._id, start: now, end: now, live: false, finished };
  return {
    id: tracker._id,
    start,
    end: Math.max(start, end),
    live: !finished && tracker.status === 'RUNNING',
    finished
  };
}

/** The time when every window was active at once, or null if that is shorter than the minimum. */
export function sharedWindow(windows) {
  if (!windows.length) return null;
  const start = Math.max(...windows.map((w) => w.start));
  const end = Math.min(...windows.map((w) => w.end));
  return end - start >= MIN_OVERLAP_MS ? { start, end } : null;
}

/** The whole span from the earliest start to the latest end. */
export function combinedWindow(windows) {
  if (!windows.length) return null;
  return { start: Math.min(...windows.map((w) => w.start)), end: Math.max(...windows.map((w) => w.end)) };
}

/**
 * Why a movie cannot be added to the current selection, or null if it can.
 * Rule: everyone in the comparison must have been tracked at the same time.
 */
export function incompatibleReason(candidate, selected, nowMs) {
  if (selected.length >= MAX_COMPARE) return `You can compare up to ${MAX_COMPARE} movies`;
  const cw = trackerWindow(candidate, nowMs);
  if (cw.end - cw.start < MIN_OVERLAP_MS) return 'Needs at least 30 minutes of tracking';
  if (!selected.length) return null;
  const selectedWindows = selected.map((tracker) => ({ tracker, window: trackerWindow(tracker, nowMs) }));
  const apart = selectedWindows.filter(({ window }) => !sharedWindow([cw, window]));
  if (apart.length) {
    const names = apart.slice(0, 2).map(({ tracker }) => tracker.movieLabel || 'another movie');
    return `Not tracked at the same time as ${apart.length > 2 ? `${names.join(', ')} and others` : names.join(' and ')}`;
  }
  if (!sharedWindow([cw, ...selectedWindows.map(({ window }) => window)])) return 'No time when all these movies were tracked together';
  return null;
}

/* -------------------------------------------------------- hourly grid */

function buildGrid(domain, timezone) {
  const offset = getTzOffsetMs(domain.start, timezone);
  const floorHour = (t) => Math.floor((t + offset) / HOUR) * HOUR - offset;
  const first = floorHour(domain.start);
  const last = floorHour(Math.max(domain.start, domain.end - 1));
  const count = Math.max(1, Math.min(MAX_HOURS, Math.round((last - first) / HOUR) + 1));
  return { first, count };
}

/**
 * Hour-by-hour averages for each movie on one shared clock-hour grid, limited to `domain`.
 * Every hour of every movie is in one of three states:
 *   data       at least one valid reading was recorded
 *   nodata     the movie was being tracked, but nothing was recorded (never treated as zero)
 *   untracked  the movie's tracking had not started yet or had already ended
 */
export function buildSeries({ trackers, windows, snapshotsById, domain, timezone, slots }) {
  if (!domain) return null;
  const { first, count } = buildGrid(domain, timezone);
  const hours = Array.from({ length: count }, (_, i) => first + i * HOUR);
  const series = trackers.map((tracker, index) => {
    const window = windows[index];
    const bucket = Array.from({ length: count }, () => ({ total: 0, n: 0 }));
    let latest = null;
    for (const snapshot of snapshotsById[tracker._id] || []) {
      const t = new Date(snapshot.observedAt).getTime();
      if (!(t >= domain.start && t <= domain.end)) continue;
      if (snapshot.ticketsSold === null || snapshot.ticketsSold === undefined) continue;
      const value = Number(snapshot.ticketsSold);
      if (!Number.isFinite(value) || value < 0) continue;
      const slot = Math.floor((t - first) / HOUR);
      if (slot < 0 || slot >= count) continue;
      bucket[slot].total += value;
      bucket[slot].n += 1;
      if (!latest || t > latest.t) latest = { t, value };
    }
    const trackedStart = Math.max(window.start, domain.start);
    const trackedEnd = Math.min(window.end, domain.end);
    const pollMs = (Number(tracker.pollingIntervalMinutes) || 10) * MINUTE;
    const points = hours.map((hourStart, i) => {
      const overlap = Math.max(0, Math.min(hourStart + HOUR, trackedEnd) - Math.max(hourStart, trackedStart));
      const { total, n } = bucket[i];
      const expected = Math.max(1, Math.round(overlap / pollMs));
      let state = 'untracked';
      if (overlap > 0) state = n > 0 ? 'data' : 'nodata';
      return {
        t: hourStart,
        state,
        average: n ? total / n : null,
        total,
        n,
        expected,
        coverage: overlap > 0 ? Math.min(100, (n / expected) * 100) : 0
      };
    });
    return {
      id: tracker._id,
      label: tracker.movieLabel || 'Untitled movie',
      color: `var(--cmp-${(slots[tracker._id] ?? index) + 1})`,
      tracker,
      window,
      points,
      latest
    };
  });
  return { domain, hours, first, count, series };
}

/** Side-by-side numbers, computed over the model's hours (always the shared time). */
export function computeMetrics(model) {
  if (!model) return null;
  const { series, count } = model;
  const commonIndexes = [];
  for (let i = 0; i < count; i += 1) {
    if (series.every((s) => s.points[i].state === 'data')) commonIndexes.push(i);
  }
  const leads = Object.fromEntries(series.map((s) => [s.id, 0]));
  for (const i of commonIndexes) {
    let best = -Infinity;
    let leader = null;
    let tie = false;
    for (const s of series) {
      const value = s.points[i].average;
      if (value > best) { best = value; leader = s.id; tie = false; } else if (value === best) tie = true;
    }
    if (leader && !tie) leads[leader] += 1;
  }

  const perSeries = {};
  for (const s of series) {
    const dataPoints = s.points.filter((p) => p.state === 'data');
    const readings = dataPoints.reduce((sum, p) => sum + p.n, 0);
    const total = dataPoints.reduce((sum, p) => sum + p.total, 0);
    const reliable = dataPoints.filter((p) => p.coverage >= 50);
    const pool = reliable.length ? reliable : dataPoints;
    const peak = pool.reduce((best, p) => (!best || p.average > best.average ? p : best), null);
    const low = pool.reduce((best, p) => (!best || p.average < best.average ? p : best), null);
    const tracked = s.points.filter((p) => p.state !== 'untracked');
    const expected = tracked.reduce((sum, p) => sum + p.expected, 0);
    perSeries[s.id] = {
      average: readings ? total / readings : null,
      readings,
      peak,
      low,
      first: dataPoints[0] || null,
      latestHour: dataPoints[dataPoints.length - 1] || null,
      change: dataPoints.length > 1 ? dataPoints[dataPoints.length - 1].average - dataPoints[0].average : null,
      hoursWithData: dataPoints.length,
      trackedHours: tracked.length,
      coverage: expected ? Math.min(100, (readings / expected) * 100) : 0,
      leads: leads[s.id]
    };
  }

  const ranked = [...series]
    .filter((s) => perSeries[s.id].average !== null)
    .sort((a, b) => perSeries[b.id].average - perSeries[a.id].average);
  ranked.forEach((s, index) => { perSeries[s.id].rank = index + 1; });
  const leaderAverage = ranked.length ? perSeries[ranked[0].id].average : null;
  for (const s of series) {
    const m = perSeries[s.id];
    m.ofLeader = leaderAverage && m.average !== null ? (m.average / leaderAverage) * 100 : null;
  }
  return { perSeries, commonHours: commonIndexes.length, totalHours: count, leaderId: ranked[0]?.id || null, ranked };
}

/** Which movies lead in each hour, used for highlighting. Returns the leading series id or null. */
export function leaderAt(series, index) {
  let best = -Infinity;
  let leader = null;
  for (const s of series) {
    const p = s.points[index];
    if (p.state === 'data' && p.average > best) { best = p.average; leader = s.id; }
  }
  return leader;
}
