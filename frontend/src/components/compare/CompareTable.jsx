import { useState } from 'react';
import { Download } from 'lucide-react';
import { formatDate, formatHour, numberFormat } from '../charts/format.js';
import { leaderAt } from './compareUtils.js';

const PAGE = 24;
const HOUR = 3_600_000;

export default function CompareTable({ model, timezone, onExport }) {
  const [shown, setShown] = useState(PAGE);
  const { series, hours } = model;
  const order = hours.map((_, i) => i).reverse();
  const visible = order.slice(0, shown);

  return (
    <div className="cmp-table-block">
      <div className="analysis-table-heading">
        <div>
          <h3>Hour by hour</h3>
          <p className="cmp-subtle">The highest value in each hour is highlighted. Newest hours first.</p>
        </div>
        <button type="button" className="secondary-button" onClick={onExport}><Download size={14} /> CSV</button>
      </div>
      <div className="analysis-table-scroll cmp-table-scroll">
        <table className="analysis-table cmp-table">
          <thead>
            <tr>
              <th>Hour</th>
              {series.map((s) => (
                <th key={s.id} title={s.label}><i className="cmp-dot" style={{ background: s.color }} /> <span>{s.label}</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((i) => {
              const leader = leaderAt(series, i);
              return (
                <tr key={hours[i]}>
                  <td className="cmp-hour"><strong>{formatHour(hours[i], timezone)} – {formatHour(hours[i] + HOUR, timezone)}</strong><small>{formatDate(hours[i], timezone)}</small></td>
                  {series.map((s) => {
                    const p = s.points[i];
                    if (p.state === 'data') {
                      return (
                        <td key={s.id} className={s.id === leader && series.length > 1 ? 'is-leader' : ''} style={{ '--c': s.color }}>
                          <strong>{numberFormat.format(Math.round(p.average * 10) / 10)}</strong>
                          {p.coverage < 50 && <small title="Fewer than half the expected readings">partial</small>}
                        </td>
                      );
                    }
                    return <td key={s.id} className={`cmp-none ${p.state}`}>{p.state === 'nodata' ? 'No data' : 'Not tracking'}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {order.length > shown && (
        <button type="button" className="secondary-button cmp-more" onClick={() => setShown((n) => n + PAGE)}>
          Show {Math.min(PAGE, order.length - shown)} more hours
        </button>
      )}
    </div>
  );
}
