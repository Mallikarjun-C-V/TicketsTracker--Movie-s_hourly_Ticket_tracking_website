import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { BarChart3, CalendarDays, Download, Info, Maximize2, TrendingDown, TrendingUp, X } from 'lucide-react';
import '../../styles/chart.css';
import {
  barPath,
  buildTimeTicks,
  linePath,
  localClock,
  monotonePath,
  nearestIndex,
  niceScale,
  reduceToPixels,
  stepPath
} from './chartMath.js';
import {
  formatCompactCount,
  formatDate,
  formatDateTime,
  formatElapsed,
  formatHour,
  formatWeekdayDate,
  integerFormat,
  numberFormat,
  signedNumber
} from './format.js';
import { downloadHourlyCSV, downloadIntervalCSV } from './exportCsv.js';

const HOUR_MS = 60 * 60 * 1000;
const RANGE_OPTIONS = [
  { value: '1', label: '1D', title: 'Last day' },
  { value: '3', label: '3D', title: 'Last 3 days' },
  { value: '7', label: '7D', title: 'Last 7 days' },
  { value: 'ALL', label: 'All', title: 'Everything recorded' }
];
const STYLE_OPTIONS = [
  { value: 'area', label: 'Area' },
  { value: 'line', label: 'Line' },
  { value: 'bars', label: 'Bars' },
  { value: 'step', label: 'Step' }
];
const MODE_OPTIONS = [
  { value: 'hourly', label: 'Hourly average', title: 'Average of the readings recorded in each clock-hour' },
  { value: 'changes', label: 'Change per reading', title: 'Difference between each reading and the one before it' }
];
const MAX_COMPARE_ROWS = 7;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/* ---------------------------------------------------------------- data */

function movingAverage(points, isChanges) {
  const run = [];
  return points.map((point) => {
    if (point.average === null || !Number.isFinite(point.average) || (isChanges && point.intervalType !== 'normal')) {
      run.length = 0;
      return null;
    }
    const previous = run[run.length - 1];
    if (run.length && (isChanges ? point.fromTime !== previous.start : point.start - previous.start !== HOUR_MS)) run.length = 0;
    run.push(point);
    if (run.length > 3) run.shift();
    return run.length === 3 ? run.reduce((sum, item) => sum + item.average, 0) / 3 : null;
  });
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function useElementWidth(node) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!node) return undefined;
    setWidth(Math.round(node.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0].contentRect.width);
      setWidth((current) => (Math.abs(current - next) >= 1 ? next : current));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return width;
}

/* ------------------------------------------------------ small controls */

function Segmented({ label, options, value, onChange }) {
  return (
    <div className="tc-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? 'is-active' : ''}
          aria-pressed={value === option.value}
          title={option.title}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function ToggleChip({ active, onClick, title, swatch, children, disabled = false }) {
  return (
    <button
      type="button"
      className={`tc-chip${active ? ' is-active' : ''}`}
      aria-pressed={active}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {swatch && <i className={`tc-swatch ${swatch}`} aria-hidden="true" />}
      {children}
    </button>
  );
}

function Stat({ label, value, caption, tone, primary = false, delta }) {
  return (
    <div className={`tc-stat${primary ? ' is-primary' : ''}`}>
      <span className="tc-stat-label">{label}</span>
      <strong className={tone ? `tone-${tone}` : ''}>{value}</strong>
      {delta ? (
        <span className={`tc-delta ${delta.tone}`}>
          {delta.tone === 'up' ? <TrendingUp size={12} /> : delta.tone === 'down' ? <TrendingDown size={12} /> : null}
          {delta.text}
        </span>
      ) : (
        <small>{caption}</small>
      )}
    </div>
  );
}

/* ------------------------------------------------------- static layer */

// Everything that does not change while the pointer moves. Memoised so that
// hovering only re-renders the tiny overlay and tooltip, not the whole plot.
const PlotLayer = memo(function PlotLayer({ geo, gradientId }) {
  const {
    plotLeft, plotRight, plotTop, plotBottom, baselineY, scale, yFor, isChanges, style, showAverage, showStrip,
    gapBands, areaPaths, linePaths, barsPositive, barsNegative, averagePaths, dots, stripPaths, stripTop, stripBottom,
    stripLabel, ticks, axisBaseY, narrow, zeroLineVisible
  } = geo;

  return (
    <g>
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--chart-main)', stopOpacity: 0.28 }} />
          <stop offset="100%" style={{ stopColor: 'var(--chart-main)', stopOpacity: 0.02 }} />
        </linearGradient>
      </defs>

      {gapBands && <path d={gapBands} className="tc-gap-band" />}

      {scale.ticks.map((tick) => {
        const y = yFor(tick);
        return (
          <g key={tick}>
            <line x1={plotLeft} x2={plotRight} y1={y} y2={y} className="tc-grid" />
            <text x={plotLeft - 10} y={y + 3.5} textAnchor="end" className="tc-axis-value">{formatCompactCount(tick)}</text>
          </g>
        );
      })}
      {zeroLineVisible && <line x1={plotLeft} x2={plotRight} y1={baselineY} y2={baselineY} className="tc-zero-line" />}

      {style === 'area' && areaPaths.map((d, index) => <path key={`a${index}`} d={d} fill={`url(#${gradientId})`} />)}

      {style === 'bars' ? (
        <>
          {barsPositive && <path d={barsPositive} className={isChanges ? 'tc-bar tc-bar-pos' : 'tc-bar tc-bar-main'} />}
          {barsNegative && <path d={barsNegative} className="tc-bar tc-bar-neg" />}
        </>
      ) : (
        linePaths.map((d, index) => <path key={`l${index}`} d={d} className="tc-line" />)
      )}

      {showAverage && averagePaths.map((d, index) => <path key={`m${index}`} d={d} className="tc-average-line" />)}

      {dots.map((dot) => (
        <circle
          key={dot.t}
          cx={dot.x}
          cy={dot.y}
          r={dot.isolated ? 3.6 : 2.6}
          className={dot.isolated ? 'tc-dot tc-dot-isolated' : 'tc-dot'}
        />
      ))}

      {showStrip && (
        <g>
          {!narrow && <text x={plotLeft - 10} y={stripTop + (stripBottom - stripTop) / 2 + 3.5} textAnchor="end" className="tc-strip-label">{stripLabel}</text>}
          {stripPaths.map((strip) => <path key={strip.key} d={strip.d} className={`tc-strip ${strip.className}`} />)}
        </g>
      )}

      {ticks.map((tick) => (
        <g key={tick.t}>
          <line x1={tick.x} x2={tick.x} y1={(showStrip ? stripBottom : plotBottom) + 4} y2={(showStrip ? stripBottom : plotBottom) + 8} className="tc-tick" />
          <text x={tick.x} y={axisBaseY + 12} textAnchor="middle" className="tc-axis-time">{tick.label}</text>
          {tick.sub && <text x={tick.x} y={axisBaseY + 27} textAnchor="middle" className="tc-axis-date">{tick.sub}</text>}
        </g>
      ))}
      <line x1={plotLeft} x2={plotRight} y1={plotBottom} y2={plotBottom} className="tc-baseline" />
    </g>
  );
});

/* --------------------------------------------------------------- chart */

export default function TicketChart({ buckets, intervalChanges, timezone, pollingInterval }) {
  const [mode, setMode] = useState('hourly');
  const [range, setRange] = useState('ALL');
  const [style, setStyle] = useState('area');
  const [showAverage, setShowAverage] = useState(true);
  const [showStrip, setShowStrip] = useState(true);
  const [compare, setCompare] = useState(false);
  const [zeroBase, setZeroBase] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hoverStart, setHoverStart] = useState(null);
  const [viewportHeight, setViewportHeight] = useState(() => (typeof window === 'undefined' ? 900 : window.innerHeight));

  const [stageNode, setStageNode] = useState(null);
  const shellRef = useRef(null);
  const frameRef = useRef(0);
  const pointerXRef = useRef(0);
  const width = useElementWidth(stageNode);
  const gradientId = `tc-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const isChanges = mode === 'changes';

  /* expanded view: Escape closes, page behind does not scroll */
  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setExpanded(false); };
    const onResize = () => setViewportHeight(window.innerHeight);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    onResize();
    shellRef.current?.querySelector('[data-expand-toggle]')?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [expanded]);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  /* ------------------------------------------------------------ series */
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

  const source = isChanges ? intervalPoints : buckets;
  const sourceAverage = useMemo(() => movingAverage(source, isChanges), [source, isChanges]);

  const { points, averages } = useMemo(() => {
    if (range === 'ALL' || !source.length) return { points: source, averages: sourceAverage };
    const cutoff = source[source.length - 1].start - Number(range) * 24 * HOUR_MS;
    let startIndex = source.findIndex((point) => point.start >= cutoff);
    if (startIndex < 0) startIndex = 0;
    return { points: source.slice(startIndex), averages: sourceAverage.slice(startIndex) };
  }, [source, sourceAverage, range]);

  const numeric = useMemo(() => points.filter((point) => point.average !== null && Number.isFinite(point.average)), [points]);

  /* ---------------------------------------------------------- geometry */
  const geo = useMemo(() => {
    if (!numeric.length || width < 120) return null;

    const narrow = width < 560;
    const margin = { top: 14, right: narrow ? 20 : 26, left: narrow ? 40 : 62 };
    const plotH = expanded ? clamp(viewportHeight - 430, 300, 640) : narrow ? 230 : 300;
    const stripH = showStrip ? (narrow ? 22 : 28) : 0;
    const stripGap = showStrip ? 12 : 0;
    const plotLeft = margin.left;
    const plotRight = width - margin.right;
    const plotTop = margin.top;
    const plotBottom = plotTop + plotH;
    const stripTop = plotBottom + stripGap;
    const stripBottom = stripTop + stripH;
    const axisBaseY = showStrip ? stripBottom + 8 : plotBottom + 8;
    const height = axisBaseY + 36;

    const t0 = points[0].start;
    const t1 = points[points.length - 1].start;
    const span = Math.max(1, t1 - t0);
    const stepMs = median(points.slice(1).map((point, index) => point.start - points[index].start).filter((gap) => gap > 0)) || HOUR_MS;
    const roughWidth = Math.max(40, plotRight - plotLeft - 16);
    const barW = points.length <= 1 ? 22 : clamp((stepMs / span) * roughWidth * 0.66, 1, 26);
    const inset = 10 + (style === 'bars' ? barW / 2 : 0);
    const innerW = Math.max(20, plotRight - plotLeft - inset * 2);
    const xFor = (t) => (points.length <= 1 ? plotLeft + (plotRight - plotLeft) / 2 : plotLeft + inset + ((t - t0) / span) * innerW);

    /* vertical scale */
    const values = numeric.map((point) => point.average);
    const dataMin = Math.min(...values);
    const dataMax = Math.max(...values);
    const needsZero = zeroBase || style === 'bars';
    let lo;
    let hi;
    if (isChanges) {
      const pad = Math.max((dataMax - dataMin) * 0.12, 2);
      lo = Math.min(0, dataMin - pad * 0.4);
      hi = Math.max(0, dataMax + pad * 0.6);
    } else {
      const pad = Math.max((dataMax - dataMin) * 0.16, Math.max(Math.abs(dataMax), 1) * 0.01, 4);
      lo = needsZero ? 0 : Math.max(0, dataMin - pad);
      hi = dataMax + pad;
    }
    const scale = niceScale(lo, hi, narrow ? 4 : 5);
    if (!isChanges && scale.min < 0) scale.min = 0;
    const yFor = (value) => plotBottom - ((value - scale.min) / (scale.max - scale.min)) * plotH;
    const baselineY = isChanges ? yFor(0) : plotBottom;

    /* points in pixel space */
    const xs = new Float64Array(points.length);
    const ys = new Array(points.length);
    points.forEach((point, index) => {
      xs[index] = xFor(point.start);
      ys[index] = point.average === null || !Number.isFinite(point.average) ? null : yFor(point.average);
    });

    /* continuous runs; a long gap between readings is never joined up */
    const segments = [];
    let run = [];
    points.forEach((point, index) => {
      if (ys[index] === null) {
        if (run.length) segments.push({ pts: run, isolated: false });
        run = [];
        return;
      }
      const px = { x: xs[index], y: ys[index], t: point.start, index };
      if (isChanges && point.intervalType !== 'normal') {
        if (run.length) segments.push({ pts: run, isolated: false });
        run = [];
        segments.push({ pts: [px], isolated: true });
        return;
      }
      run.push(px);
    });
    if (run.length) segments.push({ pts: run, isolated: false });

    const pixelBudget = Math.max(200, (plotRight - plotLeft) * 1.4);
    const drawPath = style === 'step' ? stepPath : style === 'line' || style === 'area' ? monotonePath : linePath;
    const drawable = segments.filter((segment) => segment.pts.length > 1);
    const linePaths = style === 'bars' ? [] : drawable.map((segment) => drawPath(reduceToPixels(segment.pts, pixelBudget)));
    const areaPaths = style === 'area'
      ? drawable.map((segment, index) => `${linePaths[index]}L${segment.pts[segment.pts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)}L${segment.pts[0].x.toFixed(1)} ${baselineY.toFixed(1)}Z`)
      : [];

    const showEveryDot = points.length <= 72 && style !== 'bars';
    const dots = style === 'bars'
      ? []
      : segments.flatMap((segment) => (segment.isolated || segment.pts.length === 1 || showEveryDot
        ? segment.pts.map((p) => ({ x: p.x, y: p.y, t: p.t, isolated: segment.isolated }))
        : []));

    /* bars: a single combined path per colour */
    let barsPositive = '';
    let barsNegative = '';
    if (style === 'bars') {
      const barPoints = reduceToPixels(numeric.map((point) => ({ x: xFor(point.start), y: yFor(point.average), v: point.average })), pixelBudget);
      for (const p of barPoints) {
        const d = barPath(p.x - barW / 2, p.y, barW, baselineY, barW >= 6 ? 3 : barW / 2);
        if (p.v >= 0) barsPositive += d; else barsNegative += d;
      }
    }

    /* moving average */
    const averageRuns = [];
    let averageRun = [];
    averages.forEach((value, index) => {
      if (value === null) {
        if (averageRun.length > 1) averageRuns.push(averageRun);
        averageRun = [];
        return;
      }
      averageRun.push({ x: xs[index], y: yFor(value) });
    });
    if (averageRun.length > 1) averageRuns.push(averageRun);
    const averagePaths = averageRuns.map((segment) => monotonePath(reduceToPixels(segment, pixelBudget)));

    /* shaded bands for clock-hours with no reading */
    let gapBands = '';
    if (!isChanges) {
      const halfHour = (HOUR_MS / span) * innerW / 2;
      let startIndex = -1;
      const flush = (endIndex) => {
        if (startIndex < 0) return;
        const x = Math.max(plotLeft, xs[startIndex] - halfHour);
        const right = Math.min(plotRight, xs[endIndex] + halfHour);
        gapBands += `M${x.toFixed(1)} ${plotTop}H${right.toFixed(1)}V${plotBottom}H${x.toFixed(1)}Z`;
        startIndex = -1;
      };
      points.forEach((point, index) => {
        if (point.average === null) { if (startIndex < 0) startIndex = index; } else flush(index - 1);
      });
      flush(points.length - 1);
    }

    /* coverage / interval-status strip */
    const stripPaths = [];
    if (showStrip) {
      const stripBarW = Math.max(1, Math.min(barW, 14));
      const groups = { main: '', soft: '', muted: '', missing: '' };
      let stripPoints = points.map((point, index) => ({ x: xs[index], point }));
      if (stripPoints.length > pixelBudget) {
        const byColumn = new Map();
        for (const entry of stripPoints) byColumn.set(Math.round(entry.x), entry);
        stripPoints = [...byColumn.values()];
      }
      for (const { x, point } of stripPoints) {
        let key;
        let ratio;
        if (isChanges) {
          key = point.intervalType === 'normal' ? 'main' : point.intervalType === 'short' ? 'soft' : 'muted';
          ratio = point.intervalType === 'normal' ? 1 : point.intervalType === 'short' ? 0.62 : 0.28;
        } else if (point.validCount) {
          key = 'main';
          ratio = Math.max(0.1, point.coverage / 100);
        } else {
          key = 'missing';
          ratio = 0.1;
        }
        const h = Math.max(2, ratio * stripH);
        groups[key] += `M${(x - stripBarW / 2).toFixed(1)} ${stripBottom}v${(-h).toFixed(1)}h${stripBarW.toFixed(1)}v${h.toFixed(1)}Z`;
      }
      if (groups.main) stripPaths.push({ key: 'main', d: groups.main, className: 'tc-strip-main' });
      if (groups.soft) stripPaths.push({ key: 'soft', d: groups.soft, className: 'tc-strip-soft' });
      if (groups.muted) stripPaths.push({ key: 'muted', d: groups.muted, className: 'tc-strip-muted' });
      if (groups.missing) stripPaths.push({ key: 'missing', d: groups.missing, className: 'tc-strip-missing' });
    }

    /* x axis */
    const maxTicks = Math.max(2, Math.floor((plotRight - plotLeft) / (narrow ? 70 : 92)));
    const ticks = buildTimeTicks(t0, t1, timezone, maxTicks)
      .map((tick) => ({ ...tick, x: xFor(tick.t) }))
      .filter((tick) => tick.x >= plotLeft - 4 && tick.x <= plotRight + 4);

    return {
      width, height, narrow, plotLeft, plotRight, plotTop, plotBottom, stripTop, stripBottom, axisBaseY,
      scale, yFor, xFor, xs, ys, baselineY, isChanges, style, showAverage, showStrip,
      gapBands, areaPaths, linePaths, barsPositive, barsNegative, averagePaths, dots, stripPaths, ticks,
      stripLabel: isChanges ? 'Gaps' : 'Coverage',
      zeroLineVisible: isChanges && scale.min < 0 && scale.max > 0
    };
  }, [numeric, points, averages, width, style, showStrip, showAverage, isChanges, zeroBase, expanded, viewportHeight, timezone]);

  /* ------------------------------------------------------------ stats */
  const stats = useMemo(() => {
    if (!numeric.length) return null;
    const values = numeric.map((point) => point.average);
    const latest = numeric[numeric.length - 1];
    const previous = numeric.length > 1 ? numeric[numeric.length - 2] : null;
    const first = numeric[0];
    const highest = Math.max(...values);
    const lowest = Math.min(...values);
    const totalReadings = points.reduce((sum, point) => sum + (point.validCount || 0), 0);
    const expectedReadings = points.reduce((sum, point) => sum + (point.expectedReadings || 0), 0);
    const normal = numeric.filter((point) => point.intervalType === 'normal');
    return {
      latest, previous, first, highest, lowest,
      net: latest.average - first.average,
      coverage: expectedReadings ? Math.min(100, (totalReadings / expectedReadings) * 100) : 0,
      totalReadings, expectedReadings,
      gaps: isChanges ? points.filter((point) => point.intervalType === 'gap').length : 0,
      normalAverage: normal.length ? normal.reduce((sum, point) => sum + point.average, 0) / normal.length : null,
      normalCount: normal.length,
      missingHours: points.length - numeric.length
    };
  }, [numeric, points, isChanges]);

  /* ------------------------------------------------------ interaction */
  const hoverIndex = useMemo(() => {
    if (hoverStart === null || !points.length) return null;
    const index = points.findIndex((point) => point.start === hoverStart);
    return index >= 0 ? index : null;
  }, [hoverStart, points]);

  const pickFromPointer = useCallback((clientX) => {
    if (!stageNode || !geo) return;
    const rect = stageNode.getBoundingClientRect();
    const localX = clientX - rect.left;
    if (localX < geo.plotLeft - 24 || localX > geo.plotRight + 24) return;
    const index = nearestIndex(geo.xs, localX);
    setHoverStart((current) => (points[index] && current !== points[index].start ? points[index].start : current));
  }, [geo, points, stageNode]);

  const handlePointerMove = (event) => {
    pointerXRef.current = event.clientX;
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      pickFromPointer(pointerXRef.current);
    });
  };
  const handlePointerLeave = (event) => {
    if (event.pointerType === 'mouse') setHoverStart(null);
  };

  const handleKeyDown = (event) => {
    if (!points.length) return;
    const current = hoverIndex === null ? points.length : hoverIndex;
    let next = null;
    if (event.key === 'ArrowLeft') next = Math.max(0, current - 1);
    else if (event.key === 'ArrowRight') next = Math.min(points.length - 1, hoverIndex === null ? points.length - 1 : current + 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = points.length - 1;
    else if (event.key === 'Escape' && hoverIndex !== null && !expanded) {
      setHoverStart(null);
      event.preventDefault();
      return;
    }
    if (next !== null) {
      event.preventDefault();
      setHoverStart(points[next].start);
    }
  };

  const changeMode = (value) => { setMode(value); setHoverStart(null); };
  const changeRange = (value) => { setRange(value); setHoverStart(null); };

  /* the same clock time on other days (compare mode) */
  const compareRows = useMemo(() => {
    if (!compare || hoverIndex === null || !geo) return [];
    const selected = points[hoverIndex];
    const tolerance = isChanges ? Math.max(3, Math.round((Number(pollingInterval) || 10) / 2)) : 30;
    const anchor = localClock(selected.start, timezone);
    const best = new Map();
    points.forEach((point, index) => {
      if (point.average === null) return;
      const clock = localClock(point.start, timezone);
      const diff = Math.abs(clock.minutes - anchor.minutes);
      const distance = Math.min(diff, 1440 - diff);
      if (distance > tolerance) return;
      const existing = best.get(clock.day);
      if (!existing || distance < existing.distance || (point.start === selected.start && distance <= existing.distance)) {
        best.set(clock.day, { index, distance, point });
      }
    });
    let rows = [...best.values()].sort((a, b) => a.point.start - b.point.start);
    if (rows.length > MAX_COMPARE_ROWS) {
      const selectedRow = rows.findIndex((row) => row.index === hoverIndex);
      const startRow = clamp(selectedRow - Math.floor(MAX_COMPARE_ROWS / 2), 0, rows.length - MAX_COMPARE_ROWS);
      rows = rows.slice(startRow, startRow + MAX_COMPARE_ROWS);
    }
    return rows;
  }, [compare, hoverIndex, points, geo, isChanges, pollingInterval, timezone]);

  const exportCsv = () => {
    if (isChanges) downloadIntervalCSV(points, timezone, pollingInterval);
    else downloadHourlyCSV(points, timezone);
  };

  /* ------------------------------------------------------------ render */
  const selected = hoverIndex === null ? null : points[hoverIndex];
  const selectedX = selected && geo ? geo.xs[hoverIndex] : null;
  const selectedY = selected && geo ? geo.ys[hoverIndex] : null;
  const tooltipFlip = Boolean(geo) && selectedX !== null && selectedX > geo.width * 0.6;

  const title = isChanges ? 'Change between readings' : 'Tickets per hour';
  const subtitle = isChanges
    ? `Rolling 60-minute count, reading to reading · every ${pollingInterval} min · ${timezone}`
    : `Average rolling 60-minute count per clock-hour · ${timezone}`;

  const announcement = selected
    ? (isChanges
      ? `${formatDateTime(selected.start, timezone)}: change of ${signedNumber(selected.average)}`
      : selected.average === null
        ? `${formatDate(selected.start, timezone)} ${formatHour(selected.start, timezone)}: no reading`
        : `${formatDate(selected.start, timezone)} ${formatHour(selected.start, timezone)}: average ${numberFormat.format(selected.average)}`)
    : '';

  const latestDelta = stats && stats.previous
    ? (() => {
      const diff = stats.latest.average - stats.previous.average;
      return {
        tone: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
        text: `${diff === 0 ? 'No change' : signedNumber(Math.round(diff * 10) / 10)} vs previous`
      };
    })()
    : null;

  return (
    <div className={`tc-shell${expanded ? ' is-expanded' : ''}`} ref={shellRef}>
      <div className="tc-header">
        <div className="tc-title">
          <h3>{title}</h3>
          <p>{subtitle}</p>
        </div>
        <div className="tc-header-actions">
          <Segmented label="Chart data" options={MODE_OPTIONS} value={mode} onChange={changeMode} />
          <button type="button" className="tc-icon-button" onClick={exportCsv} disabled={!points.length} title="Download the visible data as CSV" aria-label="Download the visible data as CSV">
            <Download size={15} />
          </button>
          <button type="button" className="tc-icon-button" data-expand-toggle onClick={() => setExpanded((value) => !value)} title={expanded ? 'Close full screen' : 'Full screen'} aria-label={expanded ? 'Close full screen' : 'Open full screen'}>
            {expanded ? <X size={16} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>

      {!stats ? (
        <div className="tc-empty">
          <BarChart3 size={22} />
          <strong>{isChanges ? 'Two readings are needed' : 'No numeric readings to plot'}</strong>
          <span>{isChanges
            ? 'Changes appear after two successful readings. Switch to Hourly average to see the data so far.'
            : 'Hours without a successful reading stay empty on the chart. They are never drawn as zero sales.'}</span>
        </div>
      ) : (
        <>
          <div className="tc-stats">
            {isChanges ? (
              <>
                <Stat primary label="Latest change" value={signedNumber(stats.latest.average)} tone={stats.latest.average >= 0 ? 'pos' : 'neg'} caption={`over ${formatElapsed(stats.latest.elapsedMinutes)}`} />
                <Stat label="Biggest rise" value={signedNumber(stats.highest)} tone={stats.highest >= 0 ? 'pos' : 'neg'} caption="Highest single change" />
                <Stat label="Biggest drop" value={signedNumber(stats.lowest)} tone={stats.lowest >= 0 ? 'pos' : 'neg'} caption="Lowest single change" />
                <Stat label="Typical change" value={stats.normalAverage === null ? '—' : signedNumber(Math.round(stats.normalAverage))} caption={`${stats.normalCount} regular readings`} />
                <Stat label="Data gaps" value={integerFormat.format(stats.gaps)} caption="Longer than expected" />
              </>
            ) : (
              <>
                <Stat primary label="Latest hour" value={numberFormat.format(stats.latest.average)} delta={latestDelta} caption={formatDateTime(stats.latest.start, timezone)} />
                <Stat label="Highest hour" value={numberFormat.format(stats.highest)} caption="Hourly average" />
                <Stat label="Lowest hour" value={numberFormat.format(stats.lowest)} caption="Hourly average" />
                <Stat label="Net change" value={`${stats.net >= 0 ? '+' : '−'}${integerFormat.format(Math.abs(Math.round(stats.net)))}`} tone={stats.net >= 0 ? 'pos' : 'neg'} caption="First to latest hour" />
                <Stat label="Coverage" value={`${stats.coverage.toFixed(0)}%`} caption={`${integerFormat.format(stats.totalReadings)} of ${integerFormat.format(stats.expectedReadings)} readings`} />
              </>
            )}
          </div>

          <div className="tc-toolbar">
            <div className="tc-toolbar-group">
              <CalendarDays size={14} className="tc-toolbar-icon" aria-hidden="true" />
              <Segmented label="Time range" options={RANGE_OPTIONS} value={range} onChange={changeRange} />
            </div>
            <Segmented label="Chart style" options={STYLE_OPTIONS} value={style} onChange={(value) => { setStyle(value); }} />
            <div className="tc-toolbar-chips">
              <ToggleChip active={showAverage} onClick={() => setShowAverage((value) => !value)} swatch="swatch-average" title={isChanges ? 'Average of 3 regular readings in a row' : '3-hour moving average'}>
                {isChanges ? 'Average of 3' : '3-hour average'}
              </ToggleChip>
              <ToggleChip active={showStrip} onClick={() => setShowStrip((value) => !value)} swatch="swatch-strip" title={isChanges ? 'Show which readings came on time and where there are gaps' : 'Show how many expected readings were recorded each hour'}>
                {isChanges ? 'Gaps' : 'Coverage'}
              </ToggleChip>
              <ToggleChip active={compare} onClick={() => { setCompare((value) => !value); }} title="Hover a time to see the same time of day on other days">
                Compare days
              </ToggleChip>
              <ToggleChip active={zeroBase || style === 'bars'} disabled={style === 'bars' || isChanges} onClick={() => setZeroBase((value) => !value)} title={style === 'bars' ? 'Bars always start at zero' : isChanges ? 'Changes always include zero' : 'Start the vertical axis at zero'}>
                Start at zero
              </ToggleChip>
            </div>
          </div>

          <div
            className="tc-stage"
            ref={setStageNode}
            tabIndex={0}
            role="group"
            aria-label={`${title}. Use the left and right arrow keys to move between readings.`}
            onKeyDown={handleKeyDown}
            onBlur={() => setHoverStart(null)}
          >
            {geo && (
            <svg
              key={`${mode}-${range}-${style}`}
              className={`tc-svg${hoverIndex !== null ? ' has-hover' : ''}`}
              width={geo.width}
              height={geo.height}
              viewBox={`0 0 ${geo.width} ${geo.height}`}
              aria-hidden="true"
              onPointerMove={handlePointerMove}
              onPointerDown={handlePointerMove}
              onPointerLeave={handlePointerLeave}
            >
              <PlotLayer geo={geo} gradientId={gradientId} />

              {selected && selectedX !== null && (
                <g className="tc-overlay" pointerEvents="none">
                  <line className="tc-crosshair" x1={selectedX} x2={selectedX} y1={geo.plotTop} y2={geo.showStrip ? geo.stripBottom : geo.plotBottom} />
                  {compare && compareRows.map((row) => {
                    const x = geo.xs[row.index];
                    const y = geo.ys[row.index];
                    return (
                      <g key={row.point.start}>
                        <line className="tc-compare-line" x1={x} x2={x} y1={geo.plotTop} y2={geo.plotBottom} />
                        {y !== null && <circle className={`tc-compare-dot${row.index === hoverIndex ? ' is-selected' : ''}`} cx={x} cy={y} r={row.index === hoverIndex ? 5.5 : 4} />}
                      </g>
                    );
                  })}
                  {!compare && selectedY !== null && (
                    <g>
                      <circle className="tc-halo" cx={selectedX} cy={selectedY} r="10" />
                      <circle className="tc-focus-dot" cx={selectedX} cy={selectedY} r="4.6" />
                    </g>
                  )}
                  {selectedY === null && <rect className="tc-missing-marker" x={selectedX - 3} y={geo.plotBottom - 6} width="6" height="6" rx="1.5" />}
                </g>
              )}
            </svg>
            )}

            {geo && selected && selectedX !== null && (
              <div
                className={`tc-tooltip${tooltipFlip ? ' is-flipped' : ''}`}
                style={{ left: selectedX, top: geo.plotTop + 6 }}
                role="status"
              >
                {isChanges ? (
                  <>
                    <div className="tc-tooltip-date">{formatDateTime(selected.start, timezone)}</div>
                    <strong className={selected.average >= 0 ? 'tone-pos' : 'tone-neg'}>{signedNumber(selected.average)}</strong>
                    <span className="tc-tooltip-note">Change in the rolling 60-minute count over {formatElapsed(selected.elapsedMinutes)}</span>
                    <div className="tc-tooltip-meta">
                      <span>{integerFormat.format(selected.fromCount)} → {integerFormat.format(selected.toCount)}</span>
                      <b className={`tc-pill ${selected.intervalType}`}>{selected.intervalType === 'normal' ? `~${pollingInterval} min` : selected.intervalType === 'gap' ? 'Data gap' : 'Short interval'}</b>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="tc-tooltip-date">{formatWeekdayDate(selected.start, timezone)} · {formatHour(selected.start, timezone)} – {formatHour(selected.start + HOUR_MS, timezone)}</div>
                    {selected.average === null ? (
                      <>
                        <strong className="tone-muted">No reading</strong>
                        <span className="tc-tooltip-note">Nothing was recorded this hour. It is not counted as zero sales.</span>
                      </>
                    ) : (
                      <>
                        <strong>{numberFormat.format(selected.average)}</strong>
                        <span className="tc-tooltip-note">Average rolling 60-minute count</span>
                        <div className="tc-tooltip-meta">
                          <span>{selected.validCount} of {selected.expectedReadings} readings</span>
                          <b className="tc-pill normal">{selected.coverage.toFixed(0)}% coverage</b>
                        </div>
                      </>
                    )}
                  </>
                )}
                {compare && compareRows.length > 1 && (
                  <ul className="tc-compare-list" aria-label="Same time on other days">
                    {compareRows.map((row) => (
                      <li key={row.point.start} className={row.index === hoverIndex ? 'is-selected' : ''}>
                        <span>{formatWeekdayDate(row.point.start, timezone)}</span>
                        <b>{isChanges ? signedNumber(row.point.average) : numberFormat.format(row.point.average)}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <span className="sr-only" aria-live="polite">{announcement}</span>
          </div>

          <div className="tc-footer">
            <span className="tc-footer-hint"><Info size={13} /> {isChanges
              ? 'Each value is the difference between two consecutive rolling 60-minute counts. It is not the number of tickets sold in that interval, and long gaps are never joined up.'
              : 'Each point averages the rolling 60-minute counts recorded in that clock-hour. An hour with no reading is left empty, never drawn as zero.'}</span>
            <span className="tc-footer-range">
              {integerFormat.format(numeric.length)} {isChanges ? 'changes' : 'hours with data'}
              {!isChanges && stats.missingHours > 0 ? ` · ${integerFormat.format(stats.missingHours)} empty` : ''}
              {' · '}{formatDateTime(points[0].start, timezone)} to {formatDateTime(points[points.length - 1].start, timezone)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
