import { buildIntervalChanges } from '../analytics.js';
import { buildSeries, computeMetrics, trackerWindow } from '../compare/compareUtils.js';
import { getFormatter } from '../charts/format.js';

const HOUR = 60 * 60 * 1000;

export const normalizeLabel = (tracker) => (tracker.movieLabel || 'Untitled movie').trim().toLowerCase().replace(/\s+/g, ' ');
const startOf = (tracker) => new Date(tracker.startedAt || tracker.createdAt).getTime();

/**
 * Sessions grouped by movie name so the repeat runs of one movie sit together.
 * Movies with more than one session come first.
 */
export function groupSessions(trackers) {
  const groups = new Map();
  for (const tracker of trackers) {
    const key = normalizeLabel(tracker);
    if (!groups.has(key)) groups.set(key, { key, label: tracker.movieLabel || 'Untitled movie', sessions: [] });
    groups.get(key).sessions.push(tracker);
  }
  const list = [...groups.values()];
  for (const group of list) group.sessions.sort((a, b) => startOf(a) - startOf(b));
  return list.sort((a, b) => {
    if ((a.sessions.length > 1) !== (b.sessions.length > 1)) return a.sessions.length > 1 ? -1 : 1;
    return startOf(b.sessions[b.sessions.length - 1]) - startOf(a.sessions[a.sessions.length - 1]);
  });
}

export function defaultMergeName(trackers) {
  if (!trackers.length) return 'Merged sessions';
  const keys = new Set(trackers.map(normalizeLabel));
  return keys.size === 1 ? trackers[0].movieLabel || 'Untitled movie' : 'Merged sessions';
}

/**
 * Joins several saved sessions into one temporary, in-memory result. Nothing is stored.
 *
 * Every session keeps its own hourly buckets (built only from inside that session), so the
 * days between runs never turn into fake "no data" hours. Each point then gets two positions
 * in hours:
 *   sx  stitched: sessions placed one after another with the gaps removed
 *   cx  calendar: the real time since the first session began
 */
export function buildMerged({ trackers, snapshotsById, now, name }) {
  const ordered = [...trackers].sort((a, b) => startOf(a) - startOf(b));
  if (!ordered.length) return null;
  const timezone = ordered[0].timezone || 'Asia/Kolkata';

  const built = ordered.map((tracker, index) => {
    const window = trackerWindow(tracker, now);
    const model = buildSeries({ trackers: [tracker], windows: [window], snapshotsById, domain: window, timezone, slots: {} });
    return { tracker, index, window, model };
  });
  const tMin = Math.min(...built.map((b) => b.model.first));

  let offset = 0;
  const sessions = built.map(({ tracker, index, window, model }) => {
    const series = model.series[0];
    const metrics = computeMetrics(model).perSeries[tracker._id];
    const sx0 = offset;
    const points = series.points.map((p, i) => ({ ...p, s: index, sx: sx0 + i, cx: (p.t - tMin) / HOUR }));
    const intervals = buildIntervalChanges(snapshotsById[tracker._id] || [], tracker.pollingIntervalMinutes)
      .reverse()
      .map((item) => {
        const t = new Date(item.to).getTime();
        return {
          s: index,
          id: item.id,
          t,
          fromT: new Date(item.from).getTime(),
          average: item.delta,
          elapsedMinutes: item.elapsedMinutes,
          fromCount: item.fromCount,
          toCount: item.toCount,
          intervalType: item.intervalType,
          sx: sx0 + (t - model.first) / HOUR,
          cx: (t - tMin) / HOUR
        };
      })
      .filter((item) => Number.isFinite(item.t));
    offset += model.count;
    const readings = (snapshotsById[tracker._id] || [])
      .filter((snap) => snap.ticketsSold !== null && snap.ticketsSold !== undefined && Number.isFinite(Number(snap.ticketsSold)))
      .map((snap) => ({ s: index, id: snap._id, t: new Date(snap.observedAt).getTime(), value: Number(snap.ticketsSold), precision: snap.precision }))
      .filter((r) => Number.isFinite(r.t))
      .sort((a, b) => a.t - b.t);
    return {
      index,
      id: tracker._id,
      label: tracker.movieLabel || 'Untitled movie',
      tracker,
      window,
      first: model.first,
      hours: model.count,
      points,
      intervals,
      readings,
      metrics,
      failed: Math.max(0, (tracker.attemptedChecks || 0) - (tracker.successfulChecks || 0)),
      durationHours: (window.end - window.start) / HOUR,
      gapBefore: null
    };
  });
  sessions.forEach((session, i) => {
    if (i > 0) session.gapBefore = session.window.start - sessions[i - 1].window.end; // negative = the two runs overlapped
  });

  const points = sessions.flatMap((s) => s.points);
  const dataPoints = points.filter((p) => p.state === 'data');
  const readingsCount = dataPoints.reduce((sum, p) => sum + p.n, 0);
  const total = dataPoints.reduce((sum, p) => sum + p.total, 0);
  const reliable = dataPoints.filter((p) => p.coverage >= 50);
  const pool = reliable.length ? reliable : dataPoints;
  const peak = pool.reduce((best, p) => (!best || p.average > best.average ? p : best), null);
  const low = pool.reduce((best, p) => (!best || p.average < best.average ? p : best), null);
  const withAverage = sessions.filter((s) => s.metrics.average !== null);
  const bestSession = withAverage.reduce((best, s) => (!best || s.metrics.average > best.metrics.average ? s : best), null);
  const expected = points.filter((p) => p.state !== 'untracked').reduce((sum, p) => sum + p.expected, 0);

  /* average by time of day, from every session together */
  const hourFormatter = getFormatter('hod', timezone, { hour: '2-digit', hourCycle: 'h23' });
  const buckets = Array.from({ length: 24 }, () => ({ total: 0, n: 0 }));
  for (const p of dataPoints) {
    const h = Number(hourFormatter.format(new Date(p.t))) % 24;
    buckets[h].total += p.total;
    buckets[h].n += p.n;
  }
  const timeOfDay = buckets.map((b, hour) => ({ hour, average: b.n ? b.total / b.n : null, readings: b.n }));

  const overlaps = [];
  sessions.forEach((a, i) => {
    sessions.slice(i + 1).forEach((b) => { if (b.window.start < a.window.end) overlaps.push([a.index, b.index]); });
  });
  const names = new Set(ordered.map(normalizeLabel));

  return {
    name,
    timezone,
    tMin,
    sessions,
    points,
    intervals: sessions.flatMap((s) => s.intervals),
    readings: sessions.flatMap((s) => s.readings),
    totalHours: offset,
    timeOfDay,
    overlaps,
    mixedMovies: names.size > 1,
    stats: {
      sessions: sessions.length,
      trackedHours: sessions.reduce((sum, s) => sum + s.durationHours, 0),
      hoursWithData: dataPoints.length,
      readings: readingsCount,
      average: readingsCount ? total / readingsCount : null,
      peak,
      low,
      bestSession,
      coverage: expected ? Math.min(100, (readingsCount / expected) * 100) : 0,
      failed: sessions.reduce((sum, s) => sum + s.failed, 0),
      first: Math.min(...sessions.map((s) => s.window.start)),
      last: Math.max(...sessions.map((s) => s.window.end))
    }
  };
}
