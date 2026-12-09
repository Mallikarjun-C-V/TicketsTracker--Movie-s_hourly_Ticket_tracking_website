import { useState } from 'react';
import { Download } from 'lucide-react';
import { formatDate, formatDateTime, formatHour, numberFormat } from '../charts/format.js';

const HOUR = 3_600_000;
const PAGE = 30;

function MoreButton({ shown, total, onMore }) {
  if (total <= shown) return null;
  return <button type="button" className="secondary-button cmp-more" onClick={onMore}>Show {Math.min(PAGE, total - shown)} more</button>;
}

export function MergedHourlyTable({ merged, onExport }) {
  const [shown, setShown] = useState(PAGE);
  const rows = merged.points.filter((p) => p.state !== 'untracked').sort((a, b) => b.t - a.t);
  const tz = merged.timezone;
  return (
    <div className="cmp-table-block">
      <div className="analysis-table-heading">
        <div><h3>Hourly breakdown</h3><p className="cmp-subtle">Every hour of every merged session, newest first. Hours with no reading are shown as “No data”, never as zero.</p></div>
        <button type="button" className="secondary-button" onClick={onExport}><Download size={14} /> CSV</button>
      </div>
      <div className="analysis-table-scroll cmp-table-scroll">
        <table className="analysis-table">
          <thead><tr><th>Session</th><th>Hour</th><th>Average rolling count</th><th>Readings</th><th>Data recorded</th></tr></thead>
          <tbody>
            {rows.slice(0, shown).map((p) => (
              <tr key={`${p.s}-${p.t}`}>
                <td><span className="mg-badge">S{p.s + 1}</span></td>
                <td className="cmp-hour"><strong>{formatHour(p.t, tz)} – {formatHour(p.t + HOUR, tz)}</strong><small>{formatDate(p.t, tz)}</small></td>
                <td>{p.state === 'data' ? <strong>{numberFormat.format(Math.round(p.average * 10) / 10)}</strong> : <span className="cmp-none">No data</span>}</td>
                <td>{p.n} of {p.expected}</td>
                <td>{p.state === 'data' ? `${Math.round(p.coverage)}%` : '0%'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreButton shown={shown} total={rows.length} onMore={() => setShown((n) => n + PAGE)} />
    </div>
  );
}

export function MergedReadingsTable({ merged, onExport }) {
  const [shown, setShown] = useState(PAGE);
  const rows = [...merged.readings].sort((a, b) => b.t - a.t);
  const tz = merged.timezone;
  return (
    <div className="cmp-table-block">
      <div className="analysis-table-heading">
        <div><h3>All readings</h3><p className="cmp-subtle">{rows.length} readings from {merged.sessions.length} sessions, newest first. Each count covers a rolling 60-minute window, not lifetime sales.</p></div>
        <button type="button" className="secondary-button" onClick={onExport}><Download size={14} /> CSV</button>
      </div>
      <div className="analysis-table-scroll cmp-table-scroll">
        <table className="analysis-table">
          <thead><tr><th>#</th><th>Session</th><th>Observed</th><th>Tickets sold</th></tr></thead>
          <tbody>
            {rows.slice(0, shown).map((r, i) => (
              <tr key={r.id || `${r.s}-${r.t}`}>
                <td className="row-number">{String(i + 1).padStart(2, '0')}</td>
                <td><span className="mg-badge">S{r.s + 1}</span></td>
                <td>{formatDateTime(r.t, tz)}</td>
                <td><strong>{numberFormat.format(r.value)}</strong>{r.precision && <span className="sample-chip">{String(r.precision).toLowerCase()}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreButton shown={shown} total={rows.length} onMore={() => setShown((n) => n + PAGE)} />
    </div>
  );
}
