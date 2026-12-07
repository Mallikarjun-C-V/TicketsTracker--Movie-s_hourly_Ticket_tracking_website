import { useMemo } from 'react';
import { Activity, BarChart3, Clock3, Info, TrendingDown, TrendingUp } from 'lucide-react';
import { buildHourlyBuckets, buildIntervalChanges, sortSnapshotsOldestFirst } from './analytics.js';
import TicketChart from './charts/TicketChart.jsx';
import { formatDate, formatDateTime, formatElapsed, formatHour, integerFormat, numberFormat, signedNumber } from './charts/format.js';

function SummaryCard({ label, value, caption, icon: Icon }) {
  return (
    <div className="analysis-summary-card">
      <span className="analysis-summary-icon"><Icon size={16} /></span>
      <div><span>{label}</span><strong>{value}</strong><small>{caption}</small></div>
    </div>
  );
}

export default function HourlyAnalysis({ tracker, snapshots }) {
  const timezone = tracker?.timezone || 'Asia/Kolkata';
  const pollingInterval = tracker?.pollingIntervalMinutes || 10;
  const rangeStart = tracker?.startedAt || null;
  const scheduledEnd = tracker?.endsAt ? new Date(tracker.endsAt).getTime() : Date.now();
  const recordedEnd = tracker?.completedAt ? new Date(tracker.completedAt).getTime() : null;
  // Rounded to the minute so the hourly buckets are not rebuilt on every render.
  const rangeEndMs = tracker ? Math.floor(Math.min(Date.now(), recordedEnd || scheduledEnd) / 60_000) * 60_000 : null;
  const buckets = useMemo(
    () => buildHourlyBuckets(snapshots, timezone, pollingInterval, rangeStart, rangeEndMs === null ? null : new Date(rangeEndMs)),
    [snapshots, timezone, pollingInterval, rangeStart, rangeEndMs]
  );
  const intervalChanges = useMemo(
    () => buildIntervalChanges(snapshots, pollingInterval),
    [snapshots, pollingInterval]
  );
  const allValidReadings = useMemo(() => sortSnapshotsOldestFirst(snapshots).filter((snapshot) =>
    snapshot.ticketsSold !== null && snapshot.ticketsSold !== undefined && Number.isFinite(Number(snapshot.ticketsSold))
  ), [snapshots]);

  const totalHours = buckets.length;
  const hoursWithData = buckets.filter((bucket) => bucket.validCount > 0).length;
  const noDataHours = totalHours - hoursWithData;
  const readingAverage = allValidReadings.length
    ? allValidReadings.reduce((sum, snapshot) => sum + Number(snapshot.ticketsSold), 0) / allValidReadings.length
    : null;
  const newestBucket = buckets[buckets.length - 1];
  const oldestBucket = buckets[0];

  return (
    <section className="panel hourly-analysis-panel" id="hourly-analysis">
      <div className="panel-heading analysis-heading">
        <div><div className="eyebrow">Trends & calculations <span className="eyebrow-line" /></div><h2>Hourly ticket analysis</h2><p>Hourly averages, observed interval changes and missing-data visibility.</p></div>
        {tracker && <span className="analysis-timezone"><Clock3 size={13} /> {timezone}</span>}
      </div>

      {!tracker ? (
        <div className="analysis-empty"><BarChart3 size={24} /><strong>Select or create a tracker</strong><span>Hourly averages and interval calculations will appear here when observations are available.</span></div>
      ) : snapshots.length === 0 ? (
        <div className="analysis-empty"><Activity size={24} /><strong>No observations to analyse yet</strong><span>Once the tracker records a successful reading, this page will calculate hourly averages and changes.</span></div>
      ) : (
        <>
          <div className="analysis-summary-grid">
            <SummaryCard label="Average observed count" value={readingAverage === null ? '—' : numberFormat.format(readingAverage)} caption="Mean of numeric readings" icon={Activity} />
            <SummaryCard label="Hours with readings" value={integerFormat.format(hoursWithData)} caption={`${integerFormat.format(totalHours)} clock-hours in range`} icon={Clock3} />
            <SummaryCard label="Hours with no data" value={integerFormat.format(noDataHours)} caption="Not verified as zero sales" icon={Info} />
          </div>

          <div className="analysis-subheading"><div><h3>Average by clock-hour</h3><p>Each hour uses only the numeric readings actually recorded inside that local clock-hour.</p></div><span className="analysis-expected">Expected: {Math.max(1, Math.round(60 / pollingInterval))} readings/hour</span></div>
          <TicketChart buckets={buckets} intervalChanges={intervalChanges} timezone={timezone} pollingInterval={pollingInterval} />

          <div className="analysis-note"><Info size={15} /><span><b>How the average is calculated:</b> add the available ticket-count readings in that clock-hour and divide by the number of valid readings. For example, 2 available readings are divided by 2, not 6. An hour with no numeric reading is shown as <b>0 — no data</b> in the table, but as a chart gap. This avoids claiming that no tickets were sold while the laptop was off.</span></div>
          <div className="analysis-note secondary"><Info size={15} /><span>The source count is for the previous rolling 60 minutes. This table averages those rolling counts by observation hour; it is not a verified total of tickets sold during that clock-hour.</span></div>

          <div className="analysis-table-heading"><h3>Hourly breakdown</h3><span>{oldestBucket ? `${formatDate(oldestBucket.start, timezone)} — ${formatDate(newestBucket.start, timezone)}` : ''}</span></div>
          <div className="table-scroll analysis-table-scroll hourly-table-scroll">
            <table className="analysis-table">
              <thead><tr><th>Date</th><th>Hour</th><th>Average tickets (rolling 60 min)</th><th>Valid readings</th><th>Expected</th><th>Coverage</th></tr></thead>
              <tbody>
                {[...buckets].reverse().map((bucket) => (
                  <tr key={bucket.start} className={bucket.validCount ? '' : 'no-data-row'}>
                    <td>{formatDate(bucket.start, timezone)}</td>
                    <td>{formatHour(bucket.start, timezone)} – {formatHour(bucket.start + 60 * 60 * 1000, timezone)}</td>
                    <td><strong>{bucket.average === null ? '0 — no data' : numberFormat.format(bucket.average)}</strong></td>
                    <td>{bucket.validCount}</td>
                    <td>{bucket.expectedReadings}</td>
                    <td>{bucket.validCount ? `${Math.round(bucket.coverage)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="analysis-divider" />
          <div className="analysis-subheading interval-heading"><div><h3>Change between consecutive observations</h3><p>Current reading minus the previous numeric reading. Rows are newest first.</p></div><span className="analysis-expected">Configured interval: {pollingInterval} min</span></div>
          <div className="analysis-note"><Info size={15} /><span><b>Important:</b> because each source value is a rolling 60-minute count, subtraction gives the net change in that rolling count. It cannot isolate exact tickets sold within the configured polling interval (10 minutes by default). When observations are missing, the full elapsed gap is shown and no missing interval values are invented.</span></div>
          {intervalChanges.length ? (
            <div className="table-scroll analysis-table-scroll interval-table-scroll">
              <table className="analysis-table interval-table">
                <thead><tr><th>Previous observation</th><th>Current observation</th><th>Elapsed</th><th>Previous count</th><th>Current count</th><th>Net change</th><th>Interval status</th></tr></thead>
                <tbody>
                  {intervalChanges.map((item) => (
                    <tr key={item.id}>
                      <td>{formatDateTime(item.from, timezone)}</td>
                      <td>{formatDateTime(item.to, timezone)}</td>
                      <td>{formatElapsed(item.elapsedMinutes)}</td>
                      <td>{integerFormat.format(item.fromCount)}</td>
                      <td>{integerFormat.format(item.toCount)}</td>
                      <td><span className={`delta-value ${item.delta > 0 ? 'positive' : item.delta < 0 ? 'negative' : 'neutral'}`}>{item.delta > 0 ? <TrendingUp size={13} /> : item.delta < 0 ? <TrendingDown size={13} /> : null}{signedNumber(item.delta)}</span></td>
                      <td><span className={`interval-status ${item.intervalType}`}>{item.intervalType === 'normal' ? 'Near scheduled interval' : item.intervalType === 'gap' ? `Data gap · no ${pollingInterval}-min estimate` : 'Short interval'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="analysis-empty compact"><strong>At least two numeric observations are required</strong><span>Once another reading is collected, the net change will be calculated here.</span></div>
          )}
        </>
      )}
    </section>
  );
}
