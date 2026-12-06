import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GitCompareArrows, Info, Loader2 } from 'lucide-react';
import '../../styles/compare.css';
import { getSnapshots } from '../../services/api.js';
import { downloadCsv } from '../charts/exportCsv.js';
import { formatDate, formatDateTime, formatElapsed, formatHour } from '../charts/format.js';
import CompareCards from './CompareCards.jsx';
import CompareChart from './CompareChart.jsx';
import CompareTable from './CompareTable.jsx';
import MoviePicker from './MoviePicker.jsx';
import OverlapMap from './OverlapMap.jsx';
import SharedSwitch from './SharedSwitch.jsx';
import { MAX_COMPARE, buildSeries, combinedWindow, computeMetrics, incompatibleReason, sharedWindow, trackerWindow } from './compareUtils.js';

const STORAGE_KEY = 'ticketstracker-compare';

function loadSaved() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    if (!Array.isArray(saved)) return [];
    return saved.filter((item) => item && typeof item.id === 'string' && Number.isInteger(item.slot) && item.slot >= 0 && item.slot < MAX_COMPARE);
  } catch {
    return [];
  }
}

/** The running movies that can all be compared with each other (newest first), or nothing if fewer than two. */
function liveSelection(trackers, nowMs) {
  const live = trackers
    .filter((tracker) => tracker.status === 'RUNNING')
    .sort((a, b) => new Date(b.startedAt || b.createdAt).getTime() - new Date(a.startedAt || a.createdAt).getTime());
  const picked = [];
  for (const tracker of live) {
    if (picked.length >= MAX_COMPARE) break;
    if (!incompatibleReason(tracker, picked, nowMs)) picked.push(tracker);
  }
  return picked.length >= 2 ? picked.map((tracker, slot) => ({ id: tracker._id, slot })) : [];
}

export default function CompareSection({ trackers }) {
  const [selection, setSelection] = useState(loadSaved);
  const [sharedOnly, setSharedOnly] = useState(true);
  const [hidden, setHidden] = useState([]);
  const [data, setData] = useState({});
  const [retryTick, setRetryTick] = useState(0);
  const inflight = useRef(new Set());
  const initialised = useRef(false);
  const nowMs = Math.floor(Date.now() / 60000) * 60000;

  const byId = useMemo(() => new Map(trackers.map((tracker) => [tracker._id, tracker])), [trackers]);
  const selected = selection.map((item) => byId.get(item.id)).filter(Boolean);
  const slots = Object.fromEntries(selection.map((item) => [item.id, item.slot]));
  const timezone = selected[0]?.timezone || 'Asia/Kolkata';

  /* first visit: start with the running movies, if there are at least two that can be compared */
  useEffect(() => {
    if (initialised.current || !trackers.length) return;
    initialised.current = true;
    setSelection((current) => (current.length ? current : liveSelection(trackers, nowMs)));
  }, [trackers, nowMs]);

  /* forget movies that no longer exist */
  useEffect(() => {
    if (!trackers.length) return;
    setSelection((current) => (current.every((item) => byId.has(item.id)) ? current : current.filter((item) => byId.has(item.id))));
  }, [trackers, byId]);

  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selection)); } catch { /* optional */ }
  }, [selection]);

  const toggle = useCallback((id) => {
    setSelection((current) => {
      if (current.some((item) => item.id === id)) return current.filter((item) => item.id !== id);
      if (current.length >= MAX_COMPARE) return current;
      const used = new Set(current.map((item) => item.slot));
      let slot = 0;
      while (used.has(slot)) slot += 1;
      return [...current, { id, slot }];
    });
  }, []);
  const toggleHidden = useCallback((id) => setHidden((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])), []);

  /* readings for the chosen movies; refreshed whenever a movie records something new */
  const fetchKey = selected.map((t) => `${t._id}|${t.successfulChecks}|${t.status}|${t.completedAt || ''}`).join(',');
  useEffect(() => {
    selected.forEach((tracker) => {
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

  const failed = selected.filter((tracker) => data[tracker._id]?.error);
  const loading = selected.some((tracker) => !data[tracker._id]);
  const retry = () => {
    inflight.current.clear();
    setData((current) => {
      const next = { ...current };
      failed.forEach((tracker) => { delete next[tracker._id]; });
      return next;
    });
    setRetryTick((tick) => tick + 1);
  };

  /* ------------------------------------------------------- the maths */
  const slotKey = selection.map((item) => `${item.id}:${item.slot}`).join(',');
  const windows = useMemo(() => selected.map((tracker) => trackerWindow(tracker, nowMs)), [fetchKey, nowMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const shared = useMemo(() => sharedWindow(windows), [windows]);
  const combined = useMemo(() => combinedWindow(windows), [windows]);
  const snapshotsById = useMemo(
    () => Object.fromEntries(selected.map((tracker) => [tracker._id, data[tracker._id]?.snapshots || []])),
    [data, fetchKey] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ready = selected.length >= 2 && Boolean(shared) && !loading;
  const sharedModel = useMemo(
    () => (ready ? buildSeries({ trackers: selected, windows, snapshotsById, domain: shared, timezone, slots }) : null),
    [ready, windows, shared, snapshotsById, timezone, slotKey] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const fullModel = useMemo(
    () => (ready && !sharedOnly ? buildSeries({ trackers: selected, windows, snapshotsById, domain: combined, timezone, slots }) : null),
    [ready, sharedOnly, windows, combined, snapshotsById, timezone, slotKey] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const viewModel = sharedOnly ? sharedModel : fullModel;
  const metrics = useMemo(() => computeMetrics(sharedModel), [sharedModel]);
  const hiddenNow = hidden.filter((id) => selection.some((item) => item.id === id));

  const mapRows = selected.map((tracker, index) => ({
    id: tracker._id,
    label: tracker.movieLabel || 'Untitled movie',
    color: `var(--cmp-${(slots[tracker._id] ?? index) + 1})`,
    window: windows[index],
    live: windows[index]?.live
  }));

  const exportTable = () => {
    if (!viewModel) return;
    downloadCsv([
      ['Hour', 'Date', ...viewModel.series.map((s) => s.label)],
      ...viewModel.hours.map((hour, i) => [
        `${formatHour(hour, timezone)} - ${formatHour(hour + 3_600_000, timezone)}`,
        formatDate(hour, timezone),
        ...viewModel.series.map((s) => {
          const p = s.points[i];
          return p.state === 'data' ? p.average.toFixed(2) : p.state === 'nodata' ? 'No data' : 'Not tracking';
        })
      ])
    ], 'ticket-comparison');
  };

  return (
    <section className="panel compare-panel" id="compare">
      <div className="panel-heading analysis-heading">
        <div>
          <div className="eyebrow">Side by side <span className="eyebrow-line" /></div>
          <h2>Compare movies</h2>
          <p>See how movies that were tracked at the same time performed against each other.</p>
        </div>
        <span className="analysis-timezone"><GitCompareArrows size={13} /> Up to {MAX_COMPARE} movies</span>
      </div>

      {trackers.length < 2 ? (
        <div className="cmp-hint">
          <span className="cmp-hint-icon"><GitCompareArrows size={20} /></span>
          <strong>Track at least two movies to compare them</strong>
          <span>Start another tracker while one is running. Movies tracked at the same time can then be compared here.</span>
        </div>
      ) : (
        <>
          <MoviePicker trackers={trackers} selected={selected} slots={slots} nowMs={nowMs} onToggle={toggle} onClear={() => setSelection([])} onPickLive={() => setSelection(liveSelection(trackers, nowMs))} />

          {selected.length < 2 && (
            <div className="cmp-hint">
              <span className="cmp-hint-icon"><Info size={20} /></span>
              <strong>{selected.length ? 'Pick one more movie' : 'Pick two or more movies'}</strong>
              <span>Choose movies that were tracked at the same time. Movies that never overlapped cannot be compared, so they are greyed out once you start choosing.</span>
            </div>
          )}

          {selected.length >= 2 && !shared && (
            <div className="cmp-hint">
              <span className="cmp-hint-icon"><Info size={20} /></span>
              <strong>These movies were not tracked together</strong>
              <span>There is no time when all of the selected movies were being tracked. Remove one to continue.</span>
            </div>
          )}

          {selected.length >= 2 && shared && (
            <>
              {failed.length > 0 && (
                <div className="notice-banner cmp-error" role="alert">
                  Could not load readings for {failed.map((t) => t.movieLabel || 'a movie').join(', ')}. <button type="button" onClick={retry}>Try again</button>
                </div>
              )}

              <div className="cmp-block">
                <div className="cmp-block-head">
                  <div>
                    <h3>When each movie was tracked</h3>
                    <p>
                      All {selected.length} movies were tracked together from <b>{formatDateTime(shared.start, timezone)}</b> to <b>{formatDateTime(shared.end, timezone)}</b> ({formatElapsed((shared.end - shared.start) / 60000)}). Only this shared time gives a fair comparison.
                    </p>
                  </div>
                  <SharedSwitch checked={sharedOnly} onChange={setSharedOnly} />
                </div>
                <OverlapMap rows={mapRows} shared={shared} combined={combined} sharedOnly={sharedOnly} timezone={timezone} />
              </div>

              {loading && (
                <div className="cmp-loading"><Loader2 size={16} className="spin" /> Loading readings…</div>
              )}

              {metrics && sharedModel && (
                <div className="cmp-block">
                  <div className="cmp-block-head">
                    <div>
                      <h3>Side by side</h3>
                      <p>Numbers use the shared time only{metrics.commonHours ? `, and “Led hours” counts the ${metrics.commonHours} ${metrics.commonHours === 1 ? 'hour' : 'hours'} where every movie recorded data` : ''}. Each figure is the rolling 60-minute count, not total sales.</p>
                    </div>
                  </div>
                  <CompareCards series={sharedModel.series} metrics={metrics} timezone={timezone} />
                </div>
              )}

              {viewModel && (
                <CompareChart
                  model={viewModel}
                  shared={shared}
                  sharedOnly={sharedOnly}
                  onSharedOnlyChange={setSharedOnly}
                  hidden={hiddenNow}
                  onToggleHidden={toggleHidden}
                  timezone={timezone}
                  onExport={exportTable}
                />
              )}

              {viewModel && <CompareTable model={viewModel} timezone={timezone} onExport={exportTable} />}
            </>
          )}
        </>
      )}
    </section>
  );
}
