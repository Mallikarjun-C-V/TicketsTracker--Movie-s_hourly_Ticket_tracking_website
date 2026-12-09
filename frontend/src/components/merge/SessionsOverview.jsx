import { formatCompactCount, formatDateTime, formatElapsed, numberFormat, signedNumber } from '../charts/format.js';

function gapText(ms) {
  if (ms === null) return null;
  if (ms < 0) return `Overlaps the previous session by ${formatElapsed(-ms / 60000)}`;
  return `${formatElapsed(ms / 60000)} between sessions`;
}

export default function SessionsOverview({ merged }) {
  const { sessions, timezone } = merged;
  const maxAverage = Math.max(1, ...sessions.map((s) => s.metrics.average || 0));
  const totalHours = sessions.reduce((sum, s) => sum + Math.max(1, s.durationHours), 0);

  return (
    <div className="mg-sessions">
      <div className="mg-strip" role="img" aria-label={`${sessions.length} sessions placed one after another`}>
        {sessions.map((s, i) => (
          <div className="mg-strip-part" key={s.id} style={{ flexGrow: Math.max(1, s.durationHours) / totalHours * 100, flexBasis: 0 }}>
            {i > 0 && <span className={`mg-strip-gap${s.gapBefore < 0 ? ' is-overlap' : ''}`} title={gapText(s.gapBefore)} />}
            <span className="mg-strip-bar" title={`Session ${i + 1}: ${formatDateTime(s.window.start, timezone)} to ${formatDateTime(s.window.end, timezone)}`}>
              <b>S{i + 1}</b><small>{formatElapsed(s.durationHours * 60)}</small>
            </span>
          </div>
        ))}
      </div>

      <div className="analysis-table-scroll mg-table-scroll">
        <table className="analysis-table mg-session-table">
          <thead>
            <tr>
              <th>Session</th><th>Tracked</th><th>Average per hour</th><th>Busiest hour</th><th>Readings</th><th>Data recorded</th><th>Failed attempts</th><th>Versus previous</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s, i) => {
              const prev = i > 0 ? sessions[i - 1].metrics.average : null;
              const change = s.metrics.average !== null && prev ? ((s.metrics.average - prev) / prev) * 100 : null;
              return (
                <tr key={s.id}>
                  <td className="mg-s-name"><span className="mg-badge">S{i + 1}</span></td>
                  <td>
                    <strong>{formatDateTime(s.window.start, timezone)}</strong>
                    <small className="mg-sub">to {s.tracker.status === 'RUNNING' ? 'now' : formatDateTime(s.window.end, timezone)} · {formatElapsed(s.durationHours * 60)}</small>
                    {s.gapBefore !== null && <small className={`mg-sub${s.gapBefore < 0 ? ' warn' : ''}`}>{gapText(s.gapBefore)}</small>}
                  </td>
                  <td>
                    {s.metrics.average === null ? '—' : (
                      <div className="mg-avg">
                        <strong>{numberFormat.format(Math.round(s.metrics.average * 10) / 10)}</strong>
                        <span className="mg-avg-bar"><i style={{ width: `${Math.max(3, (s.metrics.average / maxAverage) * 100)}%` }} /></span>
                      </div>
                    )}
                  </td>
                  <td>{s.metrics.peak ? <><strong>{formatCompactCount(s.metrics.peak.average)}</strong><small className="mg-sub">{formatDateTime(s.metrics.peak.t, timezone)}</small></> : '—'}</td>
                  <td>{s.metrics.readings}</td>
                  <td>{Math.round(s.metrics.coverage)}%</td>
                  <td>{s.failed}</td>
                  <td>{change === null ? <span className="mg-muted">—</span> : <span className={change >= 0 ? 'tone-pos' : 'tone-neg'}>{signedNumber(Math.round(change))}%</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
