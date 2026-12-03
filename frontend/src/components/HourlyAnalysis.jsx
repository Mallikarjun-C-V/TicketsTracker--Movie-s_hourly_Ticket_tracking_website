import { useEffect, useMemo, useState } from 'react';
import { Activity, BarChart3, Clock3, Info, TrendingDown, TrendingUp, Download, Maximize2, Minimize2, Crosshair, Layers, CalendarDays } from 'lucide-react';
import { buildHourlyBuckets, buildIntervalChanges, sortSnapshotsOldestFirst } from './analytics.js';

const numberFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const integerFormat = new Intl.NumberFormat('en-IN');

function formatHour(value, timezone) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(new Date(value));
}

function formatDate(value, timezone) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(new Date(value));
}

function formatDateTime(value, timezone) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(new Date(value));
}

function formatElapsed(minutes) {
  if (minutes < 1) return `${Math.round(minutes * 60)} sec`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = Math.round(minutes % 60);
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}

function signedNumber(value) {
  const prefix = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${prefix}${integerFormat.format(Math.abs(value))}`;
}

function formatCompactCount(value) {
  return new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function formatChartAxisTime(value, timezone, includeDate = false) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    ...(includeDate ? { day: '2-digit', month: 'short' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(new Date(value));
}

function getLocalClockKey(value, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone || 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.hour}:${values.minute}`;
}

const compareMarkerPalette = ['#ef6a3c', '#c77c55', '#d79b55', '#a66d54', '#e28b69', '#8f7768'];

function getContinuousSegments(buckets, values, breakOnIntervalStatus = false) {
  const segments = [];
  let current = [];
  buckets.forEach((bucket, index) => {
    const value = values[index];
    if (value === null || value === undefined || !Number.isFinite(value)) {
      if (current.length) segments.push(current);
      current = [];
      return;
    }

    // A long or unusually short polling interval is still a real measured
    // difference, but it must not be connected as though it were a normal
    // configured 10-minute interval. Keep it as an isolated plotted point.
    if (breakOnIntervalStatus && bucket.intervalType !== 'normal') {
      if (current.length) segments.push(current);
      current = [];
      segments.push([{ bucket, index, value }]);
      return;
    }
    current.push({ bucket, index, value });
  });
  if (current.length) segments.push(current);
  return segments;
}

// Build a display-resolution envelope without discarding the underlying data.
// Every source point contributes to its bin's minimum, maximum and mean. The
// chart draws this range + mean trend when the 10-minute history gets crowded;
// the crosshair and tooltip continue to use the original observation array.
function buildScreenDensitySegments(segments, xFor, plotLeft, binWidth = 4.5) {
  return segments.map((segment) => {
    const columns = new Map();

    segment.forEach((point) => {
      const column = Math.max(0, Math.floor((xFor(point.index) - plotLeft) / binWidth));
      let bin = columns.get(column);
      if (!bin) {
        bin = {
          column,
          first: point,
          last: point,
          min: point.value,
          max: point.value,
          sum: 0,
          count: 0
        };
        columns.set(column, bin);
      }
      bin.last = point;
      bin.min = Math.min(bin.min, point.value);
      bin.max = Math.max(bin.max, point.value);
      bin.sum += point.value;
      bin.count += 1;
    });

    return [...columns.values()]
      .sort((a, b) => a.first.index - b.first.index)
      .map((bin) => ({
        ...bin,
        mean: bin.sum / bin.count,
        x: (xFor(bin.first.index) + xFor(bin.last.index)) / 2
      }));
  }).filter((segment) => segment.length);
}

function buildDensityMeanPath(segment, yFor, type = 'line') {
  if (!segment.length) return '';
  return segment.reduce((path, bin, index) => {
    const y = yFor(bin.mean);
    if (index === 0) return `M ${bin.x} ${y}`;
    const previous = segment[index - 1];
    return type === 'step'
      ? `${path} L ${bin.x} ${yFor(previous.mean)} L ${bin.x} ${y}`
      : `${path} L ${bin.x} ${y}`;
  }, '');
}

function buildDensityEnvelopePath(segment, yFor) {
  if (!segment.length) return '';
  const upper = segment.map((bin, index) => `${index === 0 ? 'M' : 'L'} ${bin.x} ${yFor(bin.max)}`).join(' ');
  const lower = [...segment].reverse().map((bin) => `L ${bin.x} ${yFor(bin.min)}`).join(' ');
  return `${upper} ${lower} Z`;
}

function buildThreeHourAverage(buckets) {
  const run = [];
  return buckets.map((bucket) => {
    if (bucket.average === null) {
      run.length = 0;
      return null;
    }
    if (run.length && bucket.start - run[run.length - 1].start !== 60 * 60 * 1000) run.length = 0;
    run.push(bucket);
    if (run.length > 3) run.shift();
    return run.length === 3
      ? run.reduce((sum, item) => sum + item.average, 0) / 3
      : null;
  });
}

function downloadHourlyCSV(buckets, timezone) {
  const rows = [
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
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `ticket-hourly-analysis-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function downloadIntervalCSV(intervals, timezone, pollingInterval) {
  const rows = [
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
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `ticket-interval-analysis-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function buildThreeIntervalAverage(intervals) {
  const run = [];
  return intervals.map((point) => {
    if (point.intervalType !== 'normal') {
      run.length = 0;
      return null;
    }
    if (run.length && point.fromTime !== run[run.length - 1].start) run.length = 0;
    run.push(point);
    if (run.length > 3) run.shift();
    return run.length === 3
      ? run.reduce((sum, item) => sum + item.average, 0) / 3
      : null;
  });
}

function HourlyLineChart({ buckets, intervalChanges, timezone, pollingInterval }) {
  const [chartType, setChartType] = useState('bars');
  const [range, setRange] = useState('ALL');
  const [scale, setScale] = useState('auto');
  const [showAverage, setShowAverage] = useState(true);
  const [showCoverage, setShowCoverage] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState(null);
  const [compareMode, setCompareMode] = useState(false);
  const [showIntervalData, setShowIntervalData] = useState(false);

  useEffect(() => {
    if (!expanded) return undefined;
    const handleEscape = (event) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [expanded]);

  const intervalPoints = useMemo(() => [...intervalChanges]
    .sort((a, b) => new Date(a.to).getTime() - new Date(b.to).getTime())
    .map((item) => ({
      id: item.id,
      start: new Date(item.to).getTime(),
      fromTime: new Date(item.from).getTime(),
      average: item.delta,
      elapsedMinutes: item.elapsedMinutes,
      fromCount: item.fromCount,
      toCount: item.toCount,
      intervalType: item.intervalType,
      validCount: 1,
      expectedReadings: 1,
      coverage: item.intervalType === 'normal' ? 100 : 0
    }))
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.fromTime) && Number.isFinite(item.average)),
    [intervalChanges]);

  const sourcePoints = showIntervalData ? intervalPoints : buckets;
  const visibleBuckets = useMemo(() => {
    if (range === 'ALL' || !sourcePoints.length) return sourcePoints;
    const hours = Number(range) * 24;
    const latestTime = sourcePoints[sourcePoints.length - 1].start;
    const earliestTime = latestTime - hours * 60 * 60 * 1000;
    return sourcePoints.filter((point) => point.start >= earliestTime);
  }, [sourcePoints, range]);

  const movingAverageByPoint = useMemo(() => {
    const movingValues = showIntervalData
      ? buildThreeIntervalAverage(intervalPoints)
      : buildThreeHourAverage(buckets);
    const source = showIntervalData ? intervalPoints : buckets;
    const valuesByTime = new Map();
    source.forEach((point, index) => valuesByTime.set(point.start, movingValues[index]));
    return visibleBuckets.map((point) => valuesByTime.get(point.start) ?? null);
  }, [buckets, intervalPoints, showIntervalData, visibleBuckets]);

  const numericBuckets = visibleBuckets.filter((point) => point.average !== null && Number.isFinite(point.average));
  if (!numericBuckets.length) {
    return (
      <div className={`market-chart-shell${expanded ? ' is-expanded' : ''}`}>
        <div className="market-chart-toolbar">
          <div className="market-toolbar-label">CHART DATA</div>
          <button type="button" className={`market-tool-button market-toggle-button${showIntervalData ? ' active' : ''}`} onClick={() => { setShowIntervalData((value) => !value); setHoveredIndex(null); }} aria-pressed={showIntervalData}>
            <Activity size={12} /> {showIntervalData ? '10 MIN DATA ON' : '10 MIN DATA'}
          </button>
        </div>
        <div className="analysis-chart-empty">
          <BarChart3 size={23} />
          <strong>{showIntervalData ? 'At least two valid observations are needed' : 'No numeric observations to plot'}</strong>
          <span>{showIntervalData
            ? 'The 10-minute view appears after two successful readings. Missing collection periods will remain visible as gaps. Turn off 10 MIN DATA to return to hourly averages.'
            : 'Hours without a valid reading remain as visible data gaps, not zero-ticket readings.'}</span>
        </div>
      </div>
    );
  }

  const numericValues = numericBuckets.map((point) => point.average);
  const latest = numericBuckets[numericBuckets.length - 1];
  const first = numericBuckets[0];
  const highest = Math.max(...numericValues);
  const lowest = Math.min(...numericValues);
  const netChange = latest.average - first.average;
  const hasPositiveChange = netChange >= 0;
  const totalReadings = visibleBuckets.reduce((sum, point) => sum + (point.validCount || 0), 0);
  const expectedReadings = visibleBuckets.reduce((sum, point) => sum + (point.expectedReadings || 0), 0);
  const coveragePercent = expectedReadings ? Math.min(100, (totalReadings / expectedReadings) * 100) : 0;
  const intervalGaps = showIntervalData ? visibleBuckets.filter((point) => point.intervalType === 'gap').length : 0;
  const normalIntervalPoints = showIntervalData ? visibleBuckets.filter((point) => point.intervalType === 'normal') : [];
  const averageIntervalChange = normalIntervalPoints.length
    ? normalIntervalPoints.reduce((sum, point) => sum + point.average, 0) / normalIntervalPoints.length
    : null;

  const svgWidth = 1280;
  const margin = { left: 92, right: 30, top: 42 };
  const plotWidth = svgWidth - margin.left - margin.right;
  const firstTime = visibleBuckets[0].start;
  const lastTime = visibleBuckets[visibleBuckets.length - 1].start;
  const timeSpan = Math.max(1, lastTime - firstTime);
  const xFor = (index) => {
    if (visibleBuckets.length <= 1) return margin.left + plotWidth / 2;
    if (showIntervalData) return margin.left + ((visibleBuckets[index].start - firstTime) / timeSpan) * plotWidth;
    return margin.left + (index / (visibleBuckets.length - 1)) * plotWidth;
  };

  // Switch to a range-envelope overview only for a large 10-minute history.
  // The threshold is based on the visible range, so 1D can stay fully detailed
  // while ALL uses a compact but loss-aware display.
  const densityMode = showIntervalData && visibleBuckets.length >= 280;
  const isDenseChart = densityMode || (!showIntervalData && visibleBuckets.length > 150);
  const selectedBucket = hoveredIndex === null ? null : visibleBuckets[hoveredIndex];
  const compareBuckets = compareMode && selectedBucket
    ? visibleBuckets
      .map((point, index) => ({ bucket: point, index }))
      .filter(({ bucket }) => getLocalClockKey(bucket.start, timezone) === getLocalClockKey(selectedBucket.start, timezone))
    : [];
  const compareClockLabel = selectedBucket ? formatHour(selectedBucket.start, timezone) : '';

  // Comparison cards are arranged into non-overlapping rows above the plot.
  // The layout width and spacing are deliberately larger than the old compact
  // labels so dates and values remain readable at normal chart sizes.
  const compareCardWidth = 160;
  const compareCardGap = 12;
  const compareCardHeight = 76;
  const compareLaneHeight = 88;
  const compareLaneEnds = [];
  const compareCardLayouts = compareBuckets.map(({ bucket, index }, compareIndex) => {
    const markerX = xFor(index);
    const cardLeft = markerX - compareCardWidth / 2;
    let lane = compareLaneEnds.findIndex(
      (lastRight) => cardLeft >= lastRight + compareCardGap
    );

    if (lane === -1) {
      lane = compareLaneEnds.length;
      compareLaneEnds.push(markerX + compareCardWidth / 2);
    } else {
      compareLaneEnds[lane] = markerX + compareCardWidth / 2;
    }

    return { bucket, index, compareIndex, markerX, lane };
  });
  const compareHeaderHeight = compareMode && selectedBucket
    ? Math.max(1, compareLaneEnds.length) * compareLaneHeight + 16
    : 0;
  const compareHeaderShift = Math.max(0, compareHeaderHeight - margin.top);
  const svgHeight = 520 + compareHeaderShift;
  const plotBottom = 354;
  const plotTop = margin.top;
  const plotHeight = plotBottom - plotTop;
  const coverageTop = 392;
  const coverageBottom = 447;

  const minValue = Math.min(...numericValues);
  const maxValue = Math.max(...numericValues);
  const spread = maxValue - minValue;
  const padding = Math.max(spread * 0.18, Math.max(Math.abs(maxValue), Math.abs(minValue)) * 0.008, 8);
  let yMin;
  let yMax;
  if (showIntervalData) {
    yMin = scale === 'zero' ? Math.min(0, minValue - padding * 0.08) : minValue - padding;
    yMax = scale === 'zero' ? Math.max(0, maxValue + padding * 0.08) : maxValue + padding;
  } else {
    yMin = scale === 'zero' ? 0 : Math.max(0, minValue - padding);
    yMax = Math.max(yMin + 1, maxValue + (scale === 'zero' ? Math.max(maxValue * 0.06, 10) : padding));
  }
  if (yMax - yMin < 1) {
    yMin -= 1;
    yMax += 1;
  }
  const yFor = (value) => plotBottom - ((value - yMin) / (yMax - yMin)) * plotHeight;
  const zeroY = showIntervalData
    ? (yMin <= 0 && yMax >= 0 ? yFor(0) : yMin > 0 ? plotBottom : plotTop)
    : plotBottom;
  const chartValues = visibleBuckets.map((point) => point.average);
  const segments = getContinuousSegments(visibleBuckets, chartValues, showIntervalData);
  const averageSegments = getContinuousSegments(visibleBuckets, movingAverageByPoint);
  const densitySegments = densityMode
    ? buildScreenDensitySegments(segments, xFor, margin.left, 4.5)
    : [];
  const densityAverageSegments = densityMode
    ? buildScreenDensitySegments(averageSegments, xFor, margin.left, 4.5)
    : [];
  const displaySegments = segments;
  const displayAverageSegments = averageSegments;
  const densityBinsCount = densitySegments.reduce((sum, segment) => sum + segment.length, 0);
  const yTicks = Array.from({ length: 5 }, (_, index) => yMin + ((yMax - yMin) * index) / 4);
  const xTickIndexes = new Set();
  const tickCount = Math.min(7, visibleBuckets.length);
  // Label equal positions in elapsed time rather than equal array indexes.
  // This keeps the axis balanced when laptop-off gaps make observations uneven.
  for (let i = 0; i < tickCount; i += 1) {
    if (tickCount === 1) {
      xTickIndexes.add(0);
      continue;
    }
    const targetTime = firstTime + (i / (tickCount - 1)) * timeSpan;
    let low = 0;
    let high = visibleBuckets.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (visibleBuckets[middle].start < targetTime) low = middle + 1;
      else high = middle - 1;
    }
    const leftIndex = Math.max(0, Math.min(visibleBuckets.length - 1, high));
    const rightIndex = Math.max(0, Math.min(visibleBuckets.length - 1, low));
    const nearest = Math.abs(visibleBuckets[leftIndex].start - targetTime) <= Math.abs(visibleBuckets[rightIndex].start - targetTime)
      ? leftIndex
      : rightIndex;
    xTickIndexes.add(nearest);
  }
  const xSpacings = [];
  for (let index = 1; index < visibleBuckets.length; index += 1) {
    const spacing = xFor(index) - xFor(index - 1);
    if (spacing > 0 && Number.isFinite(spacing)) xSpacings.push(spacing);
  }
  xSpacings.sort((a, b) => a - b);
  const medianPointSpacing = xSpacings.length
    ? xSpacings[Math.floor(xSpacings.length / 2)]
    : plotWidth;
  // Narrow bars use the actual time spacing; large laptop-off gaps do not
  // make neighbouring bars falsely stretch across the missing period.
  const barWidth = Math.max(isDenseChart ? 0.85 : 2.2, Math.min(24, medianPointSpacing * 0.72));
  const stripBarWidth = isDenseChart ? Math.max(0.8, barWidth) : Math.max(4, barWidth);
  const selectedX = hoveredIndex === null ? null : xFor(hoveredIndex);
  const selectedY = selectedBucket?.average === null || !selectedBucket ? null : yFor(selectedBucket.average);
  const tooltipLeft = selectedX === null ? 50 : Math.min(88, Math.max(8, (selectedX / svgWidth) * 100));

  const handlePointerMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const localX = ((event.clientX - rect.left) / rect.width) * svgWidth;
    if (localX < margin.left || localX > svgWidth - margin.right) return;

    // Binary search keeps hover responsive even when ALL contains thousands
    // of interval observations, while selecting the nearest original reading.
    let low = 0;
    let high = visibleBuckets.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (xFor(middle) < localX) low = middle + 1;
      else high = middle - 1;
    }
    const leftIndex = Math.max(0, Math.min(visibleBuckets.length - 1, high));
    const rightIndex = Math.max(0, Math.min(visibleBuckets.length - 1, low));
    const nearestIndex = Math.abs(xFor(leftIndex) - localX) <= Math.abs(xFor(rightIndex) - localX)
      ? leftIndex
      : rightIndex;
    setHoveredIndex(nearestIndex);
  };

  const renderSegmentPath = (segment, type) => {
    if (!segment.length) return '';
    const points = segment.map(({ index, value }) => ({ x: xFor(index), y: yFor(value) }));
    if (type === 'step') {
      return points.reduce((path, point, index) => {
        if (index === 0) return `M ${point.x} ${point.y}`;
        const previous = points[index - 1];
        return `${path} L ${point.x} ${previous.y} L ${point.x} ${point.y}`;
      }, '');
    }
    return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
  };

  const latestLabel = showIntervalData ? 'LATEST NET CHANGE' : 'LATEST HOURLY AVG.';
  const latestValue = showIntervalData ? signedNumber(latest.average) : numberFormat.format(latest.average);

  return (
    <div className={`market-chart-shell${expanded ? ' is-expanded' : ''}`}>
      <div className="market-chart-header">
        <div className="market-chart-brand">
          <span className="market-chart-brand-icon"><Activity size={18} /></span>
          <div>
            <div className="market-chart-kicker">TICKET FLOW <span className="market-chart-dot" /></div>
            <h3>{showIntervalData ? '10-minute interval changes' : 'Hourly rolling count'}</h3>
            <p>{showIntervalData ? `Net change between recorded rolling 60-minute counts · Target ${pollingInterval} min · ${timezone}` : `One-hour ticket count · ${timezone}`}</p>
          </div>
        </div>
        <div className="market-chart-feed"><span className="market-feed-indicator" /> RECORDED OBSERVATIONS <span className="market-feed-divider">/</span> {showIntervalData ? `${visibleBuckets.length} INTERVALS` : `${visibleBuckets.length}H WINDOW`}</div>
      </div>

      <div className="market-chart-stats">
        {showIntervalData ? (
          <>
            <div className="market-stat market-stat-primary"><span>{latestLabel}</span><strong className={latest.average >= 0 ? 'market-positive' : 'market-negative'}>{latestValue}</strong><small>Across {formatElapsed(latest.elapsedMinutes)}</small></div>
            <div className="market-stat"><span>HIGHEST INTERVAL CHANGE</span><strong className={highest >= 0 ? 'market-positive' : 'market-negative'}>{signedNumber(highest)}</strong><small>Highest recorded net change</small></div>
            <div className="market-stat"><span>LOWEST INTERVAL CHANGE</span><strong className={lowest >= 0 ? 'market-positive' : 'market-negative'}>{signedNumber(lowest)}</strong><small>Lowest recorded net change</small></div>
            <div className="market-stat"><span>AVG. NORMAL INTERVAL</span><strong>{averageIntervalChange === null ? '—' : signedNumber(Math.round(averageIntervalChange))}</strong><small>{normalIntervalPoints.length} near-{pollingInterval}-min intervals</small></div>
            <div className="market-stat"><span>DATA GAPS</span><strong>{intervalGaps}</strong><small>Longer than expected interval</small></div>
          </>
        ) : (
          <>
            <div className="market-stat market-stat-primary"><span>{latestLabel}</span><strong>{latestValue}</strong><small>{formatDateTime(latest.start + 60 * 60 * 1000, timezone)}</small></div>
            <div className="market-stat"><span>PERIOD HIGH</span><strong>{numberFormat.format(highest)}</strong><small>Highest hourly average</small></div>
            <div className="market-stat"><span>PERIOD LOW</span><strong>{numberFormat.format(lowest)}</strong><small>Lowest hourly average</small></div>
            <div className="market-stat"><span>NET CHANGE</span><strong className={hasPositiveChange ? 'market-positive' : 'market-negative'}>{hasPositiveChange ? '+' : '−'}{integerFormat.format(Math.abs(netChange))}</strong><small>First → latest rolling count</small></div>
            <div className="market-stat"><span>DATA COVERAGE</span><strong>{coveragePercent.toFixed(1)}%</strong><small>{totalReadings.toLocaleString('en-IN')} / {expectedReadings.toLocaleString('en-IN')} expected</small></div>
          </>
        )}
      </div>

      <div className="market-chart-toolbar">
        <div className="market-toolbar-group market-range-group" aria-label="Chart date range">
          <span className="market-toolbar-label"><CalendarDays size={13} /> RANGE</span>
          {['1', '3', '7', 'ALL'].map((item) => (
            <button type="button" key={item} className={`market-tool-button${range === item ? ' active' : ''}`} onClick={() => { setRange(item); setHoveredIndex(null); }}>
              {item === 'ALL' ? 'ALL' : `${item}D`}
            </button>
          ))}
        </div>
        <div className="market-toolbar-group market-style-group" aria-label="Chart style">
          <span className="market-toolbar-label"><Layers size={13} /> STYLE</span>
          {[['bars', 'Bars'], ['line', 'Line'], ['area', 'Area'], ['step', 'Step']].map(([value, label]) => (
            <button type="button" key={value} className={`market-tool-button${chartType === value ? ' active' : ''}`} onClick={() => setChartType(value)}>{label}</button>
          ))}
        </div>
        <div className="market-toolbar-spacer" />
        <button type="button" className={`market-tool-button market-toggle-button${showIntervalData ? ' active' : ''}`} onClick={() => { setShowIntervalData((value) => !value); setHoveredIndex(null); }} title="Switch between hourly averages and net changes between consecutive observations" aria-pressed={showIntervalData}>
          <Activity size={12} /> {showIntervalData ? '10 MIN DATA ON' : '10 MIN DATA'}
        </button>
        <button type="button" className={`market-tool-button market-toggle-button${compareMode ? ' active' : ''}`} onClick={() => { setCompareMode((value) => !value); setHoveredIndex(null); }} title="Compare the same local clock-time across visible dates" aria-pressed={compareMode}>
          <Crosshair size={12} /> COMPARE
        </button>
        <button type="button" className={`market-tool-button market-toggle-button${showAverage ? ' active' : ''}`} onClick={() => setShowAverage((value) => !value)} title={showIntervalData ? 'Toggle moving average of three consecutive normal intervals' : 'Toggle 3-hour moving average'}>{showIntervalData ? 'MA 3' : 'MA 3H'}</button>
        <button type="button" className={`market-tool-button market-toggle-button${showCoverage ? ' active' : ''}`} onClick={() => setShowCoverage((value) => !value)} title={showIntervalData ? 'Toggle interval quality and data-gap markers' : 'Toggle observation coverage'}>{showIntervalData ? 'Gap status' : 'Coverage'}</button>
        <button type="button" className="market-tool-button market-scale-button" onClick={() => setScale((value) => value === 'auto' ? 'zero' : 'auto')} title="Switch vertical scale">{scale === 'auto' ? 'Auto scale' : 'Zero scale'}</button>
        <button type="button" className="market-icon-button" onClick={() => showIntervalData ? downloadIntervalCSV(visibleBuckets, timezone, pollingInterval) : downloadHourlyCSV(visibleBuckets, timezone)} title="Export visible data as CSV" aria-label="Export visible data as CSV"><Download size={15} /></button>
        <button type="button" className="market-icon-button" onClick={() => setExpanded((value) => !value)} title={expanded ? 'Collapse chart' : 'Expand chart'} aria-label={expanded ? 'Collapse chart' : 'Expand chart'}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
      </div>

      <div className="market-chart-legend">
        <span><i className="legend-mark legend-main" /> {showIntervalData ? 'Net change per observed interval' : 'Hourly average'}</span>
        {showAverage && <span><i className="legend-mark legend-average" /> {showIntervalData ? '3-interval moving average' : '3-hour moving average'}</span>}
        {showCoverage && <span><i className="legend-mark legend-coverage" /> {showIntervalData ? 'Interval status / gaps' : 'Observation coverage'}</span>}
        {compareMode && <span><i className="legend-mark" style={{ background: compareMarkerPalette[0] }} /> Same clock time across visible dates</span>}
        {densityMode && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 8px', color: '#a45c40', background: '#fff4ee', border: '1px solid #f2d6c8', borderRadius: 999, fontSize: 7, fontWeight: 800, letterSpacing: '.35px', whiteSpace: 'nowrap' }}><Layers size={11} /> SMART OVERVIEW · {visibleBuckets.length.toLocaleString('en-IN')} READINGS · {densityBinsCount.toLocaleString('en-IN')} DISPLAY BINS</span>}
        {isDenseChart && !densityMode && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 8px', color: '#a45c40', background: '#fff4ee', border: '1px solid #f2d6c8', borderRadius: 999, fontSize: 7, fontWeight: 800, letterSpacing: '.35px', whiteSpace: 'nowrap' }}><Layers size={11} /> DENSE VIEW · {visibleBuckets.length.toLocaleString('en-IN')} POINTS · FULL-DETAIL HOVER</span>}
        <span className="market-chart-hint"><Crosshair size={12} /> {compareMode ? (selectedBucket ? `Comparing ${compareClockLabel} · ${compareBuckets.length} point(s)` : 'Hover a time to compare across dates') : 'Move pointer over chart for details'}</span>
      </div>

      <div className="market-chart-stage">
        {selectedBucket && !compareMode && (
          <div className={`market-hover-card${tooltipLeft > 68 ? ' to-left' : ''}`} style={{ left: `${tooltipLeft}%` }}>
            <div className="market-hover-date">{showIntervalData ? formatDateTime(selectedBucket.start, timezone) : `${formatDate(selectedBucket.start, timezone)} · ${formatHour(selectedBucket.start, timezone)}`}</div>
            {showIntervalData ? (
              <>
                <strong className={selectedBucket.average >= 0 ? 'market-hover-increase' : 'market-hover-decrease'}>{signedNumber(selectedBucket.average)}</strong>
                <span>Net change in rolling 60-minute count over {formatElapsed(selectedBucket.elapsedMinutes)}</span>
                <div className="market-hover-meta"><span>{integerFormat.format(selectedBucket.fromCount)} → {integerFormat.format(selectedBucket.toCount)}</span><b>{selectedBucket.intervalType === 'normal' ? `~${pollingInterval} min` : selectedBucket.intervalType === 'gap' ? 'DATA GAP' : 'SHORT INTERVAL'}</b></div>
              </>
            ) : selectedBucket.average === null ? (
              <><strong className="market-hover-missing">NO READING</strong><span>This hour has no recorded observation.</span></>
            ) : (
              <><strong>{numberFormat.format(selectedBucket.average)}</strong><span>Average rolling 60-minute count</span><div className="market-hover-meta"><span>{selectedBucket.validCount} / {selectedBucket.expectedReadings} readings</span><b>{selectedBucket.coverage.toFixed(0)}% coverage</b></div></>
            )}
          </div>
        )}

        {compareMode && selectedBucket && (
          <div
            className="market-compare-card-layer"
            style={{
              position: 'absolute',
              inset: '0 auto auto 0',
              width: '100%',
              minWidth: '820px',
              height: '100%',
              zIndex: 5,
              pointerEvents: 'none',
            }}
          >
            {compareCardLayouts.map(({ bucket, index, compareIndex, markerX, lane }) => {
              const isSelected = index === hoveredIndex;
              const markerColor = isSelected
                ? compareMarkerPalette[0]
                : compareMarkerPalette[(compareIndex % (compareMarkerPalette.length - 1)) + 1];
              const leftPercent = (markerX / svgWidth) * 100;
              const edgeTransform = markerX < margin.left + compareCardWidth / 2
                ? 'translateX(0)'
                : markerX > svgWidth - margin.right - compareCardWidth / 2
                  ? 'translateX(-100%)'
                  : 'translateX(-50%)';
              const valueColor = showIntervalData
                ? (bucket.average >= 0 ? '#247b60' : '#bd4e35')
                : bucket.average === null ? '#9a7653' : '#bd4e35';
              const statusLabel = showIntervalData
                ? bucket.intervalType === 'gap' ? 'DATA GAP' : bucket.intervalType === 'short' ? 'SHORT INTERVAL' : 'NORMAL INTERVAL'
                : bucket.average === null ? 'NO OBSERVATION' : `${bucket.coverage.toFixed(0)}% COVERAGE`;
              const detailLabel = showIntervalData
                ? `Elapsed ${formatElapsed(bucket.elapsedMinutes)}`
                : bucket.average === null
                  ? 'No recorded reading for this hour'
                  : `${bucket.validCount} of ${bucket.expectedReadings} readings`;

              return (
                <div
                  key={`compare-card-${bucket.start}`}
                  className={`market-compare-point-card${isSelected ? ' is-selected' : ''}`}
                  style={{
                    position: 'absolute',
                    zIndex: isSelected ? 8 : 6,
                    top: `${((10 + lane * compareLaneHeight) / svgHeight) * 100}%`,
                    left: `${leftPercent}%`,
                    transform: edgeTransform,
                    width: `${compareCardWidth}px`,
                    minHeight: `${compareCardHeight}px`,
                    boxSizing: 'border-box',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                    padding: '9px 11px 8px',
                    border: `1px solid ${isSelected ? '#efb69f' : '#eadfd9'}`,
                    borderTop: `3px solid ${markerColor}`,
                    borderRadius: '11px',
                    background: isSelected ? '#fffaf7' : 'rgba(255,255,255,.98)',
                    boxShadow: isSelected
                      ? '0 8px 22px rgba(190,91,52,.17)'
                      : '0 4px 13px rgba(63,43,33,.09)',
                    pointerEvents: 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                    <span style={{ color: '#66564e', fontSize: '10px', fontWeight: 800, lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                      {formatDate(bucket.start, timezone)}
                    </span>
                    {isSelected && (
                      <span style={{ color: '#b9512f', background: '#ffede5', borderRadius: '999px', padding: '2px 6px', fontSize: '7px', fontWeight: 900, letterSpacing: '.45px', whiteSpace: 'nowrap' }}>
                        SELECTED
                      </span>
                    )}
                  </div>
                  <strong style={{ color: valueColor, fontSize: '17px', fontWeight: 900, lineHeight: 1.05, letterSpacing: '-.35px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {bucket.average === null
                      ? 'NO READING'
                      : showIntervalData
                        ? signedNumber(bucket.average)
                        : numberFormat.format(bucket.average)}
                  </strong>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '5px', minWidth: 0 }}>
                    <span style={{ color: '#82736b', fontSize: '8px', lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {detailLabel}
                    </span>
                    <span style={{ color: markerColor, background: `${markerColor}18`, borderRadius: '999px', padding: '3px 6px', fontSize: '7px', fontWeight: 900, letterSpacing: '.25px', whiteSpace: 'nowrap' }}>
                      {statusLabel}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <svg className={`market-chart-svg${isDenseChart ? ' is-dense' : ''}`} viewBox={`0 0 ${svgWidth} ${svgHeight}`} role="img" aria-label={showIntervalData ? 'Interactive chart of net changes between consecutive recorded rolling 60-minute ticket counts' : 'Interactive chart of hourly average rolling ticket counts with observation coverage and missing-data gaps'} onPointerMove={handlePointerMove} onPointerLeave={() => setHoveredIndex(null)}>
          <defs>
            <linearGradient id="market-area-gradient" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#35c8bd" stopOpacity="0.30" />
              <stop offset="72%" stopColor="#168f91" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#168f91" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="market-bar-gradient" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#4ad2c4" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#168f91" stopOpacity="0.34" />
            </linearGradient>
          </defs>

          <g transform={compareHeaderShift ? `translate(0 ${compareHeaderShift})` : undefined}>
            <text x="22" y="24" className="market-svg-label">{showIntervalData ? 'NET CHANGE BETWEEN OBSERVATIONS' : 'ROLLING 60-MIN COUNT'}</text>
            <text x={svgWidth - 24} y="24" textAnchor="end" className="market-svg-label">{scale === 'auto' ? 'AUTO SCALE' : 'ZERO BASELINE'}</text>

            {yTicks.map((tick, index) => {
              const y = yFor(tick);
              return <g key={`ytick-${index}`}>
                <line x1={margin.left} x2={svgWidth - margin.right} y1={y} y2={y} className="market-grid-line" />
                <text x={margin.left - 14} y={y + 4} textAnchor="end" className="market-axis-value">{formatCompactCount(tick)}</text>
              </g>;
            })}
            {showIntervalData && yMin < 0 && yMax > 0 && <line x1={margin.left} x2={svgWidth - margin.right} y1={zeroY} y2={zeroY} className="market-grid-line" strokeDasharray="5 4" />}
            {[...xTickIndexes].sort((a, b) => a - b).map((index) => <line key={`xgrid-${index}`} x1={xFor(index)} x2={xFor(index)} y1={plotTop} y2={plotBottom} className="market-grid-line vertical" />)}

            {!showIntervalData && visibleBuckets.map((point, index) => point.average === null ? <rect key={`gap-${point.start}`} x={xFor(index) - Math.max(2, barWidth / 2)} y={plotTop} width={Math.max(4, barWidth)} height={plotHeight} className="market-gap-zone" /> : null)}

            {densityMode ? (
              <g className="market-density-rendering">
                {densitySegments.map((segment, segmentIndex) => {
                  const meanPath = buildDensityMeanPath(segment, yFor, chartType === 'step' ? 'step' : 'line');
                  const firstX = segment[0].x;
                  const lastX = segment[segment.length - 1].x;
                  const meanAreaPath = `${meanPath} L ${lastX} ${zeroY} L ${firstX} ${zeroY} Z`;
                  const envelopePath = buildDensityEnvelopePath(segment, yFor);
                  return (
                    <g key={`density-segment-${segmentIndex}`}>
                      <path d={envelopePath} fill="rgba(239,106,60,.12)" stroke="rgba(217,85,45,.22)" strokeWidth=".7" vectorEffect="non-scaling-stroke" />
                      {chartType === 'area' && <path d={meanAreaPath} fill="url(#market-area-gradient)" className="market-area-fill" />}
                      {chartType === 'bars' ? segment.map((bin, binIndex) => {
                        const barWidth = Math.max(2, Math.min(5.5, (bin.last.index === bin.first.index ? 3 : xFor(bin.last.index) - xFor(bin.first.index) + 2)));
                        const positive = bin.mean >= 0;
                        return (
                          <g key={`density-bar-${binIndex}`}>
                            <line x1={bin.x} x2={bin.x} y1={yFor(bin.max)} y2={yFor(bin.min)} stroke={positive ? '#d98259' : '#bd6653'} strokeWidth="1.5" opacity=".7" vectorEffect="non-scaling-stroke" />
                            <rect x={bin.x - barWidth / 2} y={Math.min(yFor(bin.mean), zeroY)} width={barWidth} height={Math.max(1, Math.abs(zeroY - yFor(bin.mean)))} rx="1" fill={positive ? '#e8794b' : '#c75c47'} opacity=".82" />
                          </g>
                        );
                      }) : (
                        <>
                          <path d={meanPath} className={`market-price-line ${chartType === 'step' ? 'step-line' : ''}`} style={{ strokeWidth: 1.9 }} />
                          {segment.filter((bin) => bin.count > 1).map((bin, binIndex) => (
                            <line key={`density-range-${binIndex}`} x1={bin.x} x2={bin.x} y1={yFor(bin.max)} y2={yFor(bin.min)} stroke="#d9784d" strokeWidth="1.7" opacity=".62" vectorEffect="non-scaling-stroke" />
                          ))}
                          {segment.filter((bin) => bin.count === 1).map((bin, binIndex) => (
                            <circle key={`density-single-point-${binIndex}`} cx={bin.x} cy={yFor(bin.mean)} r={bin.first.bucket.intervalType === 'normal' ? 2.4 : 3.2} fill="#fff" stroke={bin.first.bucket.intervalType === 'normal' ? '#e8794b' : '#b97853'} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
                          ))}
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            ) : (
              <>
                {chartType === 'area' && displaySegments.map((segment, index) => {
                  const linePath = renderSegmentPath(segment, 'line');
                  const firstPoint = segment[0];
                  const lastPoint = segment[segment.length - 1];
                  const areaPath = `${linePath} L ${xFor(lastPoint.index)} ${zeroY} L ${xFor(firstPoint.index)} ${zeroY} Z`;
                  return <path key={`area-${index}`} d={areaPath} fill="url(#market-area-gradient)" className="market-area-fill" />;
                })}

                {chartType === 'bars' ? visibleBuckets.map((point, index) => point.average === null ? null : (
                  <rect key={`bar-${point.start}`} x={xFor(index) - barWidth / 2} y={Math.min(yFor(point.average), zeroY)} width={barWidth} height={Math.max(1, Math.abs(zeroY - yFor(point.average)))} rx={Math.min(1.5, barWidth / 2)} className={`market-data-bar${showIntervalData && point.intervalType === 'gap' ? ' interval-gap-bar' : ''}`} fill={showIntervalData ? (point.average >= 0 ? '#e8794b' : '#c75c47') : undefined} />
                )) : displaySegments.map((segment, index) => <path key={`line-${index}`} d={renderSegmentPath(segment, chartType === 'step' ? 'step' : 'line')} className={`market-price-line ${chartType === 'step' ? 'step-line' : ''}`} style={isDenseChart ? { strokeWidth: chartType === 'step' ? 1.4 : 1.65 } : undefined} />)}

                {showAverage && displayAverageSegments.map((segment, index) => <path key={`ma-${index}`} d={renderSegmentPath(segment, 'line')} className="market-average-line" style={isDenseChart ? { strokeWidth: 1.25, opacity: 0.78 } : undefined} />)}

                {chartType !== 'bars' && !isDenseChart && segments.flat().map(({ bucket, index }) => (
                  <g key={`point-${bucket.start}`}>
                    <circle cx={xFor(index)} cy={yFor(bucket.average)} r={hoveredIndex === index ? 7 : 2.8} className={`market-data-point${hoveredIndex === index ? ' is-hovered' : ''}${showIntervalData && bucket.intervalType === 'gap' ? ' interval-gap-point' : ''}`} fill={showIntervalData && bucket.intervalType === 'gap' ? '#fff4e9' : undefined} stroke={showIntervalData && bucket.intervalType === 'gap' ? '#bf8b60' : undefined} />
                  </g>
                ))}
              </>
            )}

            {showAverage && densityMode && densityAverageSegments.map((segment, index) => (
              <path key={`density-ma-${index}`} d={buildDensityMeanPath(segment, yFor, 'line')} className="market-average-line" style={{ strokeWidth: 1.35, opacity: 0.9 }} />
            ))}

            {!compareMode && selectedBucket && selectedX !== null && <g className="market-crosshair">
              <line x1={selectedX} x2={selectedX} y1={plotTop} y2={showCoverage ? coverageBottom : plotBottom} />
              {selectedY !== null && <><line x1={margin.left} x2={svgWidth - margin.right} y1={selectedY} y2={selectedY} className="horizontal-crosshair" /><circle cx={selectedX} cy={selectedY} r="8" className="market-crosshair-point" /></>}
            </g>}

            {compareMode && compareCardLayouts.map(({ bucket, index, compareIndex, lane }) => {
              const x = xFor(index);
              const color = index === hoveredIndex ? compareMarkerPalette[0] : compareMarkerPalette[(compareIndex % (compareMarkerPalette.length - 1)) + 1];
              const markerY = bucket.average === null ? null : yFor(bucket.average);
              const cardBottom = 10 + lane * compareLaneHeight + compareCardHeight;
              const lineStartY = cardBottom - compareHeaderShift;
              return <g key={`compare-marker-${bucket.start}`} pointerEvents="none">
                <line x1={x} x2={x} y1={lineStartY} y2={showCoverage ? coverageBottom : plotBottom} stroke={color} strokeWidth={index === hoveredIndex ? 2.2 : 1.5} strokeDasharray={index === hoveredIndex ? 'none' : '4 4'} opacity={index === hoveredIndex ? 0.95 : 0.72} vectorEffect="non-scaling-stroke" />
                {markerY !== null && <><circle cx={x} cy={markerY} r={index === hoveredIndex ? 8 : 6} fill={color} stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" /><line x1={x - 5} x2={x + 5} y1={markerY} y2={markerY} stroke="#fff" strokeWidth="1.2" vectorEffect="non-scaling-stroke" /></>}
              </g>;
            })}

            {showCoverage && !showIntervalData && <g>
              <line x1={margin.left} x2={svgWidth - margin.right} y1={coverageTop - 8} y2={coverageTop - 8} className="market-coverage-divider" />
              <text x="22" y={coverageTop + 20} className="market-svg-label">COVERAGE</text>
              {visibleBuckets.map((point, index) => {
                const x = xFor(index);
                const height = point.validCount ? Math.max(2, (point.coverage / 100) * 40) : 3;
                return <rect key={`coverage-${point.start}`} x={x - stripBarWidth / 2} y={coverageBottom - height} width={stripBarWidth} height={height} rx="1.5" className={point.validCount ? 'market-coverage-bar' : 'market-coverage-missing'} />;
              })}
              <text x={svgWidth - margin.right} y={coverageTop + 20} textAnchor="end" className="market-coverage-scale">100%</text>
            </g>}

            {showCoverage && showIntervalData && <g>
              <line x1={margin.left} x2={svgWidth - margin.right} y1={coverageTop - 8} y2={coverageTop - 8} className="market-coverage-divider" />
              <text x="22" y={coverageTop + 20} className="market-svg-label">INTERVALS</text>
              {visibleBuckets.map((point, index) => {
                const x = xFor(index);
                const height = point.intervalType === 'normal' ? 38 : point.intervalType === 'short' ? 23 : 9;
                const fill = point.intervalType === 'normal' ? '#efb69f' : point.intervalType === 'short' ? '#d9b28f' : '#c8b9b1';
                return <rect key={`interval-status-${point.start}`} x={x - stripBarWidth / 2} y={coverageBottom - height} width={stripBarWidth} height={height} rx="1.5" fill={fill} />;
              })}
              <text x={svgWidth - margin.right} y={coverageTop + 20} textAnchor="end" className="market-coverage-scale">GAP = LOW</text>
            </g>}

            {[...xTickIndexes].sort((a, b) => a - b).map((index) => {
              const point = visibleBuckets[index];
              return <g key={`xlabel-${point.start}`}>
                <text x={xFor(index)} y="482" textAnchor="middle" className="market-axis-date">{formatDate(point.start, timezone)}</text>
                <text x={xFor(index)} y="499" textAnchor="middle" className="market-axis-time">{formatChartAxisTime(point.start, timezone)}</text>
              </g>;
            })}
          </g>
        </svg>
      </div>

      <div className="market-chart-footer">
        {showIntervalData ? (
          <>
            <span><span className="market-footer-dot" /> {numericBuckets.length} recorded interval changes</span>
            <span>{intervalGaps} longer data gaps</span>
            <span>First: {formatDateTime(first.start, timezone)}</span>
            <span>Latest: {formatDateTime(latest.start, timezone)}</span>
          </>
        ) : (
          <>
            <span><span className="market-footer-dot" /> {numericBuckets.length} hours with recorded data</span>
            <span>{visibleBuckets.length - numericBuckets.length} hours without data</span>
            <span>First reading: {formatDateTime(first.start, timezone)}</span>
            <span>Latest reading: {formatDateTime(latest.start, timezone)}</span>
          </>
        )}
      </div>
      <div className="market-chart-disclaimer"><Info size={13} /><span>{showIntervalData
        ? `${densityMode ? 'Smart overview groups nearby interval readings into screen-resolution bands. The shaded band preserves each group’s observed minimum and maximum, while the line shows its mean; hover still reports the exact original reading. ' : ''}Each source value is the difference between two consecutive rolling 60-minute counts. It is a net change in the rolling window, not a verified count of tickets sold during that ${pollingInterval}-minute interval. Longer gaps remain separate and are never filled with invented values.`
        : 'This visualises the average of recorded rolling 60-minute ticket counts. A gap means no successful observation was recorded; it is not treated as zero sales. Candlesticks are intentionally not used because the source provides one count per hour, not open/high/low/close prices.'}</span></div>
    </div>
  );
}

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
  const rangeEnd = tracker ? new Date(Math.min(Date.now(), recordedEnd || scheduledEnd)) : null;
  const buckets = useMemo(
    () => buildHourlyBuckets(snapshots, timezone, pollingInterval, rangeStart, rangeEnd),
    [snapshots, timezone, pollingInterval, rangeStart, rangeEnd]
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
        <div><div className="eyebrow">TRENDS & CALCULATIONS <span className="eyebrow-line" /></div><h2>Hourly ticket analysis</h2><p>Hourly averages, observed interval changes and missing-data visibility.</p></div>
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
          <HourlyLineChart buckets={buckets} intervalChanges={intervalChanges} timezone={timezone} pollingInterval={pollingInterval} />

          <div className="analysis-note"><Info size={15} /><span><b>How the average is calculated:</b> add the available ticket-count readings in that clock-hour and divide by the number of valid readings. For example, 2 available readings are divided by 2, not 6. An hour with no numeric reading is shown as <b>0 — no data</b> in the table, but as a chart gap. This avoids claiming that no tickets were sold while the laptop was off.</span></div>
          <div className="analysis-note secondary"><Info size={15} /><span>The source count is for the previous rolling 60 minutes. This table averages those rolling counts by observation hour; it is not a verified total of tickets sold during that clock-hour.</span></div>

          <div className="analysis-table-heading"><h3>Hourly breakdown</h3><span>{oldestBucket ? `${formatDate(oldestBucket.start, timezone)} — ${formatDate(newestBucket.start, timezone)}` : ''}</span></div>
          <div className="table-scroll analysis-table-scroll hourly-table-scroll">
            <table className="analysis-table">
              <thead><tr><th>DATE</th><th>HOUR</th><th>AVERAGE TICKETS (ROLLING 60 MIN)</th><th>VALID READINGS</th><th>EXPECTED</th><th>COVERAGE</th></tr></thead>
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
                <thead><tr><th>PREVIOUS OBSERVATION</th><th>CURRENT OBSERVATION</th><th>ELAPSED</th><th>PREVIOUS COUNT</th><th>CURRENT COUNT</th><th>NET CHANGE</th><th>INTERVAL STATUS</th></tr></thead>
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
