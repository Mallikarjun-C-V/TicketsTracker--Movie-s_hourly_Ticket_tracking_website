import { useState } from 'react';
import useElementWidth from '../../hooks/useElementWidth.js';
import { buildTimeTicks } from '../charts/chartMath.js';
import { formatDateTime, formatElapsed } from '../charts/format.js';

/**
 * "Who was tracked when": one bar per movie on a shared time axis, with the
 * time they all overlap highlighted. When "shared time only" is on, everything
 * outside the shared time is dimmed to show what is left out.
 */
export default function OverlapMap({ rows, shared, combined, sharedOnly, timezone }) {
  const [node, setNode] = useState(null);
  const width = useElementWidth(node);
  const span = Math.max(1, combined.end - combined.start);
  const pct = (t) => Math.max(0, Math.min(100, ((t - combined.start) / span) * 100));
  const labelWidth = width < 560 ? 112 : 200;
  const maxTicks = Math.max(2, Math.floor((width - labelWidth) / 100));
  const ticks = width ? buildTimeTicks(combined.start, combined.end, timezone, maxTicks) : [];

  return (
    <div className="om" ref={setNode} style={{ '--om-label': `${labelWidth}px` }}>
      <div className="om-axis" aria-hidden="true">
        <div className="om-axis-track">
          {ticks.map((tick) => (
            <span key={tick.t} style={{ left: `${pct(tick.t)}%` }}>
              <b>{tick.label}</b>
              {tick.sub && <small>{tick.sub}</small>}
            </span>
          ))}
        </div>
      </div>

      <div className="om-body">
        {rows.map((row) => (
          <div className="om-row" key={row.id}>
            <div className="om-label" title={row.label}>
              <i style={{ background: row.color }} />
              <span>{row.label}</span>
              {row.live && <em>Live</em>}
            </div>
            <div className="om-track">
              <span
                className="om-bar"
                style={{ left: `${pct(row.window.start)}%`, width: `max(6px, ${pct(row.window.end) - pct(row.window.start)}%)`, background: row.color }}
                title={`${row.label}: ${formatDateTime(row.window.start, timezone)} to ${row.live ? 'now' : formatDateTime(row.window.end, timezone)}`}
              >
                {row.live && <b className="om-now" />}
              </span>
            </div>
          </div>
        ))}

        {shared && (
          <div className="om-overlay" aria-hidden="true">
            {sharedOnly && (
              <>
                <span className="om-dim" style={{ left: 0, width: `${pct(shared.start)}%` }} />
                <span className="om-dim" style={{ left: `${pct(shared.end)}%`, right: 0 }} />
              </>
            )}
            <span className="om-shared" style={{ left: `${pct(shared.start)}%`, width: `${Math.max(0.4, pct(shared.end) - pct(shared.start))}%` }}>
              <em>Shared · {formatElapsed((shared.end - shared.start) / 60000)}</em>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
