import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Info, Layers, Loader2, Merge, X } from 'lucide-react';
import '../../styles/merge.css';
import { getSnapshots } from '../../services/api.js';
import { downloadCsv } from '../charts/exportCsv.js';
import { formatCompactCount, formatDate, formatDateTime, formatElapsed, formatHour, integerFormat, numberFormat } from '../charts/format.js';
import MergedChart from './MergedChart.jsx';
import { MergedHourlyTable, MergedReadingsTable } from './MergedTables.jsx';
import SessionPicker from './SessionPicker.jsx';
import SessionsOverview from './SessionsOverview.jsx';
import TimeOfDay from './TimeOfDay.jsx';
import { buildMerged, defaultMergeName } from './mergeUtils.js';

const HOUR = 3_600_000;

/**
 * Merge sessions: joins several saved sessions (usually repeat runs of one movie) into one
 * temporary result. Everything lives in this component's memory only. It is never sent to
 * MongoDB and never written to browser storage, so refreshing the page clears it.
 */
export default function MergeSection({ trackers }) {
  const [selectedIds, setSelectedIds] = useState([]);
  const [mergedIds, setMergedIds] = useState(null);
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [data, setData] = useState({});
  const [retryTick, setRetryTick] = useState(0);
  const inflight = useRef(new Set());
  const nowMs = Math.floor(Date.now() / 60000) * 60000;

  const byId = useMemo(() => new Map(trackers.map((tracker) => [tracker._id, tracker])), [trackers]);
  const selected = selectedIds.map((id) => byId.get(id)).filter(Boolean);
  const mergedTrackers = (mergedIds || []).map((id) => byId.get(id)).filter(Boolean);

  /* drop choices whose session no longer exists */
  useEffect(() => {
    if (!trackers.length) return;
    setSelectedIds((current) => (current.every((id) => byId.has(id)) ? current : current.filter((id) => byId.has(id))));
  }, [trackers, byId]);

  /* the suggested name follows the selection until the person types their own */
  useEffect(() => {
    if (!nameEdited) setName(defaultMergeName(selected));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds.join(','), nameEdited, trackers]);

  const toggle = useCallback((id) => setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])), []);
  const setMany = useCallback((ids, on) => setSelectedIds((current) => {
    const rest = current.filter((id) => !ids.includes(id));
    return on ? [...rest, ...ids] : rest;
  }), []);

  /* readings are fetched only for sessions that are actually merged */
  const fetchKey = mergedTrackers.map((t) => `${t._id}|${t.successfulChecks}|${t.status}|${t.completedAt || ''}`).join(',');
  useEffect(() => {
    mergedTrackers.forEach((tracker) => {
      const marker = `${tracker.successfulChecks}|${tracker.status}|${tracker.completedAt || ''}`;
      const entry = data[tracker._id];
      if (entry && entry.marker === marker) return;
      const flight = `${tracker._id}|${marker}`;
      if (inflight.current.has(flight)) return;
      inflight.current.add(flight);
      getSnapshots(tracker._id)
        .then((snapshots) => setData((current) => ({ ...current, [tracker._id]: { snapshots, marker, error: null } })))
        .catch((error) => setData((current) => ({ ...current, [tracker._id]: { snapshots: current[tracker._id]?.snapshots || [], marker, error: error.message } })))
        .finally(() => inflight.current.delete(flight));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey, retryTick]);

  const failed = mergedTrackers.filter((tracker) => data[tracker._id]?.error);
  const loading = mergedTrackers.some((tracker) => !data[tracker._id]);
  const retry = () => {
    inflight.current.clear();
    setData((current) => {
      const next = { ...current };
      failed.forEach((tracker) => { delete next[tracker._id]; });
      return next;
    });
    setRetryTick((tick) => tick + 1);
  };

  const merged = useMemo(() => {
    if (!mergedTrackers.length || loading) return null;
    const snapshotsById = Object.fromEntries(mergedTrackers.map((tracker) => [tracker._id, data[tracker._id]?.snapshots || []]));
    return buildMerged({ trackers: mergedTrackers, snapshotsById, now: nowMs, name: name.trim() || defaultMergeName(mergedTrackers) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey, data, loading, nowMs, name]);

  const doMerge = () => setMergedIds([...selectedIds]);
  const clearMerge = () => setMergedIds(null);
  const changed = mergedIds && (mergedIds.length !== selectedIds.length || mergedIds.some((id) => !selectedIds.includes(id)));
  const canMerge = selected.length >= 2;

  const exportHourly = () => {
    if (!merged) return;
    downloadCsv([
      ['Session', 'Date', 'Hour', 'Average rolling 60-minute count', 'Readings', 'Expected readings', 'Coverage %', 'Status'],
      ...merged.points.filter((p) => p.state !== 'untracked').map((p) => [
        `S${p.s + 1}`, formatDate(p.t, merged.timezone), `${formatHour(p.t, merged.timezone)} - ${formatHour(p.t + HOUR, merged.timezone)}`,
        p.state === 'data' ? p.average.toFixed(2) : '', p.n, p.expected, p.state === 'data' ? p.coverage.toFixed(1) : '0', p.state === 'data' ? 'Recorded' : 'No data'
      ])
    ], 'merged-hourly');
  };
  const exportChanges = () => {
    if (!merged) return;
    downloadCsv([
      ['Session', 'Observation time', 'Previous observation', 'Elapsed minutes', 'Previous count', 'Current count', 'Net change', 'Interval'],
      ...merged.intervals.map((item) => [`S${item.s + 1}`, formatDateTime(item.t, merged.timezone), formatDateTime(item.fromT, merged.timezone), item.elapsedMinutes.toFixed(1), item.fromCount, item.toCount, item.average, item.intervalType])
    ], 'merged-changes');
  };
  const exportReadings = () => {
    if (!merged) return;
    downloadCsv([
      ['Session', 'Observed', 'Tickets sold'],
      ...[...merged.readings].sort((a, b) => a.t - b.t).map((r) => [`S${r.s + 1}`, formatDateTime(r.t, merged.timezone), r.value])
    ], 'merged-readings');
  };

  const stats = merged?.stats;

  return (
    <section className="panel merge-panel" id="merge">
      <div className="panel-heading analysis-heading">
        <div>
          <div className="eyebrow">Join runs <span className="eyebrow-line" /></div>
          <h2>Merge sessions</h2>
          <p>Join several sessions, such as repeat runs of the same movie, into one view with a single graph and tables.</p>
        </div>
        <span className="analysis-timezone"><Layers size={13} /> Temporary view</span>
      </div>

      <div className="mg-temp-note"><Info size={15} /> Merging happens only in this page. Nothing is saved to the database, and refreshing the page clears the merged view. Your original sessions are never changed.</div>

      {trackers.length < 2 ? (
        <div className="cmp-hint">
          <span className="cmp-hint-icon"><Layers size={20} /></span>
          <strong>You need at least two sessions to merge</strong>
          <span>Run the same movie again with a new tracker. Each tracker you start is saved as a session you can join here.</span>
        </div>
      ) : (
        <>
          <SessionPicker trackers={trackers} selectedIds={selectedIds} onToggle={toggle} onSetMany={setMany} onClear={() => setSelectedIds([])} nowMs={nowMs} />

          <div className="mg-merge-bar">
            <label className="mg-name">
              <span>Name for this merged view</span>
              <input type="text" value={name} maxLength={80} onChange={(event) => { setName(event.target.value); setNameEdited(true); }} placeholder="Merged sessions" />
            </label>
            <div className="mg-merge-actions">
              {mergedIds && <button type="button" className="secondary-button" onClick={clearMerge}><X size={14} /> Clear merged view</button>}
              <button type="button" className="primary-button mg-merge-button" onClick={doMerge} disabled={!canMerge} title={canMerge ? '' : 'Choose at least two sessions'}>
                <Merge size={16} /> {mergedIds ? (changed ? 'Merge again with new selection' : 'Re-merge') : `Merge ${selected.length >= 2 ? `${selected.length} sessions` : 'sessions'}`}
              </button>
            </div>
          </div>
          {changed && <div className="mg-notice">Your selection changed after merging. Press “Merge again” to update the view below.</div>}
          {!mergedIds && selected.length === 1 && <div className="mg-notice">Choose at least one more session to merge.</div>}
        </>
      )}

      {mergedIds && merged === null && loading && <div className="cmp-loading"><Loader2 size={16} className="spin" /> Joining sessions…</div>}
      {failed.length > 0 && (
        <div className="notice-banner cmp-error" role="alert">
          Could not load readings for {failed.map((t) => `${t.movieLabel || 'a session'}`).join(', ')}. <button type="button" onClick={retry}>Try again</button>
        </div>
      )}

      {merged && stats && (
        <div className="mg-result">
          <div className="mg-result-head">
            <div>
              <span className="mg-temp-badge">Temporary · not saved</span>
              <h3>{merged.name}</h3>
              <p>{stats.sessions} sessions · {formatDateTime(stats.first, merged.timezone)} → {formatDateTime(stats.last, merged.timezone)}</p>
            </div>
          </div>

          {merged.mixedMovies && <div className="mg-notice warn">These sessions are for different movies, so the merged numbers blend them together.</div>}
          {merged.overlaps.length > 0 && (
            <div className="mg-notice warn">
              {merged.overlaps.length === 1 ? 'Two sessions' : `${merged.overlaps.length} pairs of sessions`} overlap in time ({merged.overlaps.slice(0, 3).map(([a, b]) => `S${a + 1} and S${b + 1}`).join(', ')}{merged.overlaps.length > 3 ? ', …' : ''}).
              On the stitched axis they are still placed one after another; on the calendar axis they sit on top of each other.
            </div>
          )}

          <div className="tc-stats mg-stats">
            <div className="tc-stat is-primary"><span className="tc-stat-label">Average per hour</span><strong>{stats.average === null ? '—' : numberFormat.format(Math.round(stats.average * 10) / 10)}</strong><small>All sessions together</small></div>
            <div className="tc-stat"><span className="tc-stat-label">Sessions</span><strong>{stats.sessions}</strong><small>{integerFormat.format(stats.readings)} readings</small></div>
            <div className="tc-stat"><span className="tc-stat-label">Tracked time</span><strong>{formatElapsed(stats.trackedHours * 60)}</strong><small>{integerFormat.format(stats.hoursWithData)} hours with data</small></div>
            <div className="tc-stat"><span className="tc-stat-label">Busiest hour</span><strong>{stats.peak ? formatCompactCount(stats.peak.average) : '—'}</strong><small>{stats.peak ? `S${stats.peak.s + 1} · ${formatDateTime(stats.peak.t, merged.timezone)}` : 'No data'}</small></div>
            <div className="tc-stat"><span className="tc-stat-label">Best session</span><strong>{stats.bestSession ? `S${stats.bestSession.index + 1}` : '—'}</strong><small>{stats.bestSession ? `${numberFormat.format(Math.round(stats.bestSession.metrics.average))} per hour` : 'No data'}</small></div>
          </div>

          <div className="cmp-block">
            <div className="cmp-block-head"><div><h3>Sessions in this merge</h3><p>Sessions are joined in the order they started. Gaps show the time between one run ending and the next starting.</p></div></div>
            <SessionsOverview merged={merged} />
          </div>

          <MergedChart merged={merged} onExport={(mode) => (mode === 'changes' ? exportChanges() : exportHourly())} />

          <div className="cmp-block">
            <div className="cmp-block-head"><div><h3>Typical day</h3><p>Average rolling count for each hour of the day, using every merged session together.</p></div></div>
            <TimeOfDay merged={merged} />
          </div>

          <MergedHourlyTable merged={merged} onExport={exportHourly} />
          <MergedReadingsTable merged={merged} onExport={exportReadings} />
        </div>
      )}
    </section>
  );
}
