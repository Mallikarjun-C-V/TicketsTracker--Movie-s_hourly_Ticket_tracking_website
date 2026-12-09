import { formatCompactCount, numberFormat } from '../charts/format.js';

const LABEL = (hour) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'am' : 'pm'}`;

/** Average rolling count for each hour of the day, using every merged session together. */
export default function TimeOfDay({ merged }) {
  const bars = merged.timeOfDay;
  const values = bars.filter((b) => b.average !== null).map((b) => b.average);
  if (values.length < 3) return <div className="mg-none">Not enough hours recorded to show a daily pattern yet.</div>;
  const max = Math.max(...values);
  const peak = bars.reduce((best, b) => (b.average !== null && (!best || b.average > best.average) ? b : best), null);

  return (
    <div className="mg-tod">
      <p className="mg-tod-note">Busiest around <b>{LABEL(peak.hour)}</b> with an average of <b>{numberFormat.format(Math.round(peak.average))}</b> per hour, across all merged sessions.</p>
      <div className="mg-tod-bars" role="img" aria-label="Average tickets by hour of day">
        {bars.map((b) => (
          <div className={`mg-tod-col${peak && b.hour === peak.hour ? ' is-peak' : ''}`} key={b.hour} title={b.average === null ? `${LABEL(b.hour)}: no data` : `${LABEL(b.hour)}: average ${numberFormat.format(Math.round(b.average * 10) / 10)} (${b.readings} readings)`}>
            <span className="mg-tod-value">{b.average === null ? '' : formatCompactCount(b.average)}</span>
            <i style={{ height: b.average === null ? '2px' : `${Math.max(3, (b.average / max) * 100)}%` }} />
            <small>{b.hour % 3 === 0 ? LABEL(b.hour) : ''}</small>
          </div>
        ))}
      </div>
    </div>
  );
}
