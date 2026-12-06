import { formatDate, formatDateTime, formatElapsed, formatHour } from './format.js';

function downloadCsv(rows, filename) {
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${filename}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function downloadHourlyCSV(buckets, timezone) {
  downloadCsv([
    ['Date', 'Hour', 'Average rolling 60-minute count', 'Valid readings', 'Expected readings', 'Coverage %', 'Data status'],
    ...buckets.map((bucket) => [
      formatDate(bucket.start, timezone),
      `${formatHour(bucket.start, timezone)} - ${formatHour(bucket.start + 60 * 60 * 1000, timezone)}`,
      bucket.average === null ? '' : bucket.average.toFixed(2),
      bucket.validCount,
      bucket.expectedReadings,
      bucket.validCount ? bucket.coverage.toFixed(1) : '0',
      bucket.validCount ? 'Recorded' : 'No data'
    ])
  ], 'ticket-hourly-analysis');
}

export function downloadIntervalCSV(intervals, timezone, pollingInterval) {
  downloadCsv([
    ['Observation time', 'Previous observation', 'Elapsed minutes', 'Previous rolling 60-minute count', 'Current rolling 60-minute count', 'Net change', 'Interval classification'],
    ...intervals.map((item) => [
      formatDateTime(item.start, timezone),
      formatDateTime(item.fromTime, timezone),
      item.elapsedMinutes.toFixed(1),
      item.fromCount,
      item.toCount,
      item.average,
      item.intervalType === 'normal'
        ? `Near ${pollingInterval}-minute interval`
        : item.intervalType === 'gap'
          ? `Data gap (${formatElapsed(item.elapsedMinutes)})`
          : `Short interval (${formatElapsed(item.elapsedMinutes)})`
    ])
  ], 'ticket-interval-analysis');
}
