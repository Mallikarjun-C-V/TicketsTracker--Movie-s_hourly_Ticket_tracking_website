import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { trackerWindow } from '../compare/compareUtils.js';
import { formatDateTime, formatElapsed } from '../charts/format.js';
import { groupSessions, normalizeLabel } from './mergeUtils.js';

const STATUS_LABEL = { RUNNING: 'Live', PAUSED: 'Paused', STOPPED: 'Stopped', COMPLETED: 'Completed', ERROR: 'Error' };

export default function SessionPicker({ trackers, selectedIds, onToggle, onSetMany, onClear, nowMs }) {
  const [query, setQuery] = useState('');
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const groups = useMemo(() => groupSessions(trackers), [trackers]);
  const needle = query.trim().toLowerCase();
  const shown = needle ? groups.filter((group) => group.label.toLowerCase().includes(needle)) : groups;

  return (
    <div className="mg-picker">
      <div className="mg-picker-head">
        <div>
          <h3>Choose sessions</h3>
          <p>Each tracker you started is one session. Tick the sessions you want to join. They are grouped by movie name, so repeat runs of one movie sit together.</p>
        </div>
        <div className="mg-picker-tools">
          <label className="mg-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search movies" aria-label="Search movies" />
          </label>
          <span className="cmp-count" aria-live="polite">{selectedIds.length} selected</span>
          <button type="button" className="secondary-button" onClick={onClear} disabled={!selectedIds.length}>Clear</button>
        </div>
      </div>

      <div className="mg-groups">
        {shown.map((group) => {
          const ids = group.sessions.map((tracker) => tracker._id);
          const count = ids.filter((id) => selected.has(id)).length;
          const all = count === ids.length;
          return (
            <section className="mg-group" key={group.key}>
              <header>
                <label className="mg-check">
                  <input
                    type="checkbox"
                    checked={all}
                    ref={(node) => { if (node) node.indeterminate = count > 0 && !all; }}
                    onChange={() => onSetMany(ids, !all)}
                    aria-label={`Select all sessions of ${group.label}`}
                  />
                  <strong>{group.label}</strong>
                </label>
                <span>{group.sessions.length === 1 ? '1 session' : `${group.sessions.length} sessions`}{count ? ` · ${count} selected` : ''}</span>
              </header>
              <ul>
                {group.sessions.map((tracker, index) => {
                  const window = trackerWindow(tracker, nowMs);
                  const live = tracker.status === 'RUNNING';
                  return (
                    <li key={tracker._id} className={selected.has(tracker._id) ? 'is-selected' : ''}>
                      <label className="mg-check mg-session">
                        <input type="checkbox" checked={selected.has(tracker._id)} onChange={() => onToggle(tracker._id)} />
                        <span className="mg-session-main">
                          <b>Session {index + 1}</b>
                          <span className="mg-session-when">{formatDateTime(window.start, tracker.timezone)} → {live ? 'now' : formatDateTime(window.end, tracker.timezone)}</span>
                        </span>
                        <span className="mg-session-meta">
                          <em>{formatElapsed((window.end - window.start) / 60000)}</em>
                          <span>{tracker.successfulChecks} {tracker.successfulChecks === 1 ? 'reading' : 'readings'}</span>
                          <b className={`cmp-status ${live ? 'live' : ''}`}>{live && <i />}{STATUS_LABEL[tracker.status] || tracker.status}</b>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {!shown.length && <div className="mg-none">No movies match “{query}”.</div>}
      </div>
    </div>
  );
}

export { normalizeLabel };
