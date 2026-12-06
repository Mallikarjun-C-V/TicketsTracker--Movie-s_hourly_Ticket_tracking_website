import { TrendingDown, TrendingUp } from 'lucide-react';
import { monotonePath } from '../charts/chartMath.js';
import { formatCompactCount, formatDayMonth, formatHour, numberFormat, signedNumber } from '../charts/format.js';

const ORDINAL = { 1: 'Leading', 2: '2nd', 3: '3rd', 4: '4th', 5: '5th' };

function Sparkline({ points }) {
  const width = 120;
  const height = 34;
  const values = points.filter((p) => p.state === 'data').map((p) => p.average);
  if (values.length < 2) return <div className="cmp-spark cmp-spark-empty">Not enough hours yet</div>;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const range = hi - lo || 1;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const runs = [];
  let run = [];
  points.forEach((p, i) => {
    if (p.state === 'data') run.push({ x: i * step, y: height - 3 - ((p.average - lo) / range) * (height - 6) });
    else { if (run.length) runs.push(run); run = []; }
  });
  if (run.length) runs.push(run);
  return (
    <svg className="cmp-spark" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {runs.filter((r) => r.length > 1).map((r, i) => <path key={i} d={monotonePath(r)} />)}
    </svg>
  );
}

export default function CompareCards({ series, metrics, timezone }) {
  return (
    <div className="cmp-cards">
      {series.map((s) => {
        const m = metrics.perSeries[s.id];
        const leader = m.rank === 1;
        return (
          <article className={`cmp-metric${leader ? ' is-leader' : ''}`} key={s.id} style={{ '--c': s.color }}>
            <header>
              <strong title={s.label}>{s.label}</strong>
              {m.rank && <span className={`cmp-rank${leader ? ' is-leader' : ''}`}>{ORDINAL[m.rank]}</span>}
            </header>

            {m.average === null ? (
              <div className="cmp-metric-empty">No readings in the shared time</div>
            ) : (
              <>
                <div className="cmp-big">
                  <b>{numberFormat.format(Math.round(m.average * 10) / 10)}</b>
                  <span>average per hour</span>
                </div>
                <div className="cmp-meter" title={`${Math.round(m.ofLeader)}% of the leader`}>
                  <i style={{ width: `${Math.max(2, m.ofLeader)}%` }} />
                </div>
                <div className="cmp-meter-caption">{leader ? 'Highest average' : `${Math.round(m.ofLeader)}% of the leader`}</div>
                <Sparkline points={s.points} />
                <dl>
                  <div><dt>Busiest hour</dt><dd>{m.peak ? <>{formatCompactCount(m.peak.average)} <small>{formatDayMonth(m.peak.t, timezone)}, {formatHour(m.peak.t, timezone)}</small></> : '—'}</dd></div>
                  <div><dt>Quietest hour</dt><dd>{m.low ? <>{formatCompactCount(m.low.average)} <small>{formatDayMonth(m.low.t, timezone)}, {formatHour(m.low.t, timezone)}</small></> : '—'}</dd></div>
                  <div><dt>Latest hour</dt><dd>{m.latestHour ? numberFormat.format(Math.round(m.latestHour.average * 10) / 10) : '—'}</dd></div>
                  <div>
                    <dt>Change</dt>
                    <dd className={m.change === null ? '' : m.change >= 0 ? 'tone-pos' : 'tone-neg'}>
                      {m.change === null ? '—' : <>{m.change >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />} {signedNumber(Math.round(m.change))}</>}
                    </dd>
                  </div>
                  <div><dt>Led hours</dt><dd>{metrics.commonHours ? <>{m.leads} <small>of {metrics.commonHours}</small></> : '—'}</dd></div>
                  <div><dt>Data recorded</dt><dd>{Math.round(m.coverage)}%</dd></div>
                </dl>
              </>
            )}
          </article>
        );
      })}
    </div>
  );
}
