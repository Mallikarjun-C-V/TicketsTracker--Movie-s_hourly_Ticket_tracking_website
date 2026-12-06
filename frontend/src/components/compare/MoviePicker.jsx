import { Check, Info, Radio, X } from 'lucide-react';
import { COMPARE_COLORS, MAX_COMPARE, incompatibleReason, trackerWindow } from './compareUtils.js';
import { formatDateTime, formatElapsed } from '../charts/format.js';

const STATUS_LABEL = { RUNNING: 'Live', PAUSED: 'Paused', STOPPED: 'Stopped', COMPLETED: 'Completed', ERROR: 'Error' };

export default function MoviePicker({ trackers, selected, slots, onToggle, onPickLive, onClear, nowMs }) {
  const selectedIds = new Set(selected.map((tracker) => tracker._id));
  const ordered = [...trackers].sort((a, b) => {
    const liveA = a.status === 'RUNNING' ? 1 : 0;
    const liveB = b.status === 'RUNNING' ? 1 : 0;
    if (liveA !== liveB) return liveB - liveA;
    return new Date(b.startedAt || b.createdAt).getTime() - new Date(a.startedAt || a.createdAt).getTime();
  });
  const liveCount = trackers.filter((tracker) => tracker.status === 'RUNNING').length;

  return (
    <div className="cmp-picker">
      <div className="cmp-picker-head">
        <div>
          <h3>Choose movies</h3>
          <p>Pick up to {MAX_COMPARE}. Only movies that were tracked at the same time can be compared.</p>
        </div>
        <div className="cmp-picker-actions">
          <span className="cmp-count" aria-live="polite">{selected.length} of {MAX_COMPARE} selected</span>
          <button type="button" className="secondary-button" onClick={onPickLive} disabled={liveCount < 2} title={liveCount < 2 ? 'Needs at least two live movies' : 'Select the movies that are running right now'}>
            <Radio size={14} /> Select live movies
          </button>
          <button type="button" className="secondary-button" onClick={onClear} disabled={!selected.length}>
            <X size={14} /> Clear
          </button>
        </div>
      </div>

      <div className="cmp-picker-grid" role="group" aria-label="Movies to compare">
        {ordered.map((tracker) => {
          const isSelected = selectedIds.has(tracker._id);
          const reason = isSelected ? null : incompatibleReason(tracker, selected, nowMs);
          const window = trackerWindow(tracker, nowMs);
          const live = tracker.status === 'RUNNING';
          const color = isSelected ? COMPARE_COLORS[slots[tracker._id] ?? 0] : null;
          return (
            <button
              key={tracker._id}
              type="button"
              role="checkbox"
              aria-checked={isSelected}
              aria-disabled={Boolean(reason)}
              className={`cmp-card${isSelected ? ' is-selected' : ''}${reason ? ' is-blocked' : ''}`}
              style={color ? { '--c': color } : undefined}
              onClick={() => { if (!reason) onToggle(tracker._id); }}
            >
              <span className="cmp-check" aria-hidden="true">{isSelected && <Check size={13} strokeWidth={3} />}</span>
              <span className="cmp-card-body">
                <strong>{tracker.movieLabel || 'Untitled movie'}</strong>
                <span className="cmp-card-meta">
                  <b className={`cmp-status ${live ? 'live' : ''}`}>{live && <i />}{STATUS_LABEL[tracker.status] || tracker.status}</b>
                  <span>{tracker.successfulChecks} {tracker.successfulChecks === 1 ? 'reading' : 'readings'}</span>
                </span>
                <span className="cmp-card-window">
                  {formatDateTime(window.start, tracker.timezone)} → {live ? 'now' : formatDateTime(window.end, tracker.timezone)}
                  <em>{formatElapsed((window.end - window.start) / 60000)}</em>
                </span>
                {reason && <span className="cmp-card-reason"><Info size={12} /> {reason}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
