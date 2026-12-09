import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Download, Info } from 'lucide-react';
import '../../styles/chart.css';
import useElementWidth from '../../hooks/useElementWidth.js';
import { barPath, buildTimeTicks, linePath, monotonePath, nearestIndex, niceScale, reduceToPixels, stepPath } from '../charts/chartMath.js';
import {
  formatCompactCount, formatDateTime, formatDayMonth, formatElapsed, formatHour, formatWeekdayDate, integerFormat, numberFormat, signedNumber
} from '../charts/format.js';

const HOUR = 3_600_000;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const MODES = [
  { value: 'hourly', label: 'Hourly average', title: 'Average of the readings recorded in each clock-hour' },
  { value: 'changes', label: 'Change per reading', title: 'Difference between each reading and the one before it' }
];
const AXES = [
  { value: 'stitched', label: 'Stitched', title: 'Sessions placed one after another, with the days between them removed' },
  { value: 'calendar', label: 'Calendar', title: 'Real dates, with the time between sessions left empty' }
];
const STYLES = [
  { value: 'area', label: 'Area' },
  { value: 'line', label: 'Line' },
  { value: 'bars', label: 'Bars' },
  { value: 'step', label: 'Step' }
];

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function Segmented({ label, options, value, onChange }) {
  return (
    <div className="tc-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" className={value === option.value ? 'is-active' : ''} aria-pressed={value === option.value} title={option.title} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Chip({ active, disabled, onClick, title, swatch, children }) {
  return (
    <button type="button" className={`tc-chip${active ? ' is-active' : ''}`} aria-pressed={active} disabled={disabled} title={title} onClick={onClick}>
      {swatch && <i className={`tc-swatch ${swatch}`} aria-hidden="true" />}
      {children}
    </button>
  );
}

/* ----------------------------------------------------- static drawing */

const PlotLayer = memo(function PlotLayer({ geo, gradientId }) {
  const {
    plotLeft, plotRight, plotTop, plotBottom, baselineY, scale, yFor, isChanges, style, showAverage, showStrip, stripTop, stripBottom,
    sessionBands, separators, labels, gapBands, areaPaths, linePaths, barsPositive, barsNegative, averagePaths, dots, stripPaths, ticks,
    axisBaseY, narrow, stripLabel, zeroLineVisible
  } = geo;
  return (
    <g>
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--chart-main)', stopOpacity: 0.28 }} />
          <stop offset="100%" style={{ stopColor: 'var(--chart-main)', stopOpacity: 0.02 }} />
        </linearGradient>
      </defs>
      {sessionBands && <path d={sessionBands} className="mg-session-band" />}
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

      {separators.map((x) => <line key={x} x1={x} x2={x} y1={plotTop - 6} y2={showStrip ? stripBottom : plotBottom} className="mg-separator" />)}
      {labels.map((label) => <text key={label.s} x={label.x} y={plotTop - 10} className="mg-session-label">{label.text}</text>)}

      {style === 'area' && areaPaths.map((d, index) => <path key={`a${index}`} d={d} fill={`url(#${gradientId})`} />)}
      {style === 'bars' ? (
        <>
          {barsPositive && <path d={barsPositive} className={isChanges ? 'tc-bar tc-bar-pos' : 'tc-bar tc-bar-main'} />}
          {barsNegative && <path d={barsNegative} className="tc-bar tc-bar-neg" />}
        </>
      ) : linePaths.map((d, index) => <path key={`l${index}`} d={d} className="tc-line" />)}
      {showAverage && averagePaths.map((d, index) => <path key={`m${index}`} d={d} className="tc-average-line" />)}
      {dots.map((dot) => <circle key={`${dot.s}-${dot.t}`} cx={dot.x} cy={dot.y} r={dot.isolated ? 3.6 : 2.6} className={dot.isolated ? 'tc-dot tc-dot-isolated' : 'tc-dot'} />)}

      {showStrip && (
        <g>
          {!narrow && <text x={plotLeft - 10} y={stripTop + (stripBottom - stripTop) / 2 + 3.5} textAnchor="end" className="tc-strip-label">{stripLabel}</text>}
          {stripPaths.map((strip) => <path key={strip.key} d={strip.d} className={`tc-strip ${strip.className}`} />)}
        </g>
      )}

      {ticks.map((tick) => (
        <g key={`${tick.x}-${tick.label}`}>
          <line x1={tick.x} x2={tick.x} y1={axisBaseY - 4} y2={axisBaseY} className="tc-tick" />
          <text x={tick.x} y={axisBaseY + 12} textAnchor="middle" className="tc-axis-time">{tick.label}</text>
          {tick.sub && <text x={tick.x} y={axisBaseY + 27} textAnchor="middle" className="tc-axis-date">{tick.sub}</text>}
        </g>
      ))}
      <line x1={plotLeft} x2={plotRight} y1={plotBottom} y2={plotBottom} className="tc-baseline" />
    </g>
  );
});

/* --------------------------------------------------------------- chart */

export default function MergedChart({ merged, onExport }) {
  const [mode, setMode] = useState('hourly');
  const [axis, setAxis] = useState('stitched');
  const [style, setStyle] = useState('area');
  const [showAverage, setShowAverage] = useState(true);
  const [showStrip, setShowStrip] = useState(true);
  const [zeroBase, setZeroBase] = useState(false);
  const [hover, setHover] = useState(null);
  const [stageNode, setStageNode] = useState(null);
  const width = useElementWidth(stageNode);
  const frameRef = useRef(0);
  const pointerRef = useRef(0);
  const gradientId = `mg-fill-${useMemo(() => Math.random().toString(36).slice(2, 9), [])}`;
  const isChanges = mode === 'changes';
  const tz = merged.timezone;

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);
  useEffect(() => { setHover(null); }, [mode, axis, style]);

  /* every point with its position (x, in hours) on the chosen axis, plus a 3-point average inside each session */
  const items = useMemo(() => {
    const xKey = axis === 'stitched' ? 'sx' : 'cx';
    const out = [];
    for (const session of merged.sessions) {
      const list = isChanges ? session.intervals : session.points.filter((p) => p.state !== 'untracked');
      const run = [];
      for (const p of list) {
        const value = isChanges ? p.average : (p.state === 'data' ? p.average : null);
        const regular = isChanges ? p.intervalType === 'normal' : true;
        if (value === null || !Number.isFinite(value) || !regular) {
          run.length = 0;
          out.push({ ...p, x: p[xKey], v: value !== null && Number.isFinite(value) ? value : null, ma: null });
          continue;
        }
        const previous = run[run.length - 1];
        if (previous && (isChanges ? p.fromT !== previous.t : p.t - previous.t !== HOUR)) run.length = 0;
        run.push(p);
        if (run.length > 3) run.shift();
        out.push({ ...p, x: p[xKey], v: value, ma: run.length === 3 ? run.reduce((sum, item) => sum + item.average, 0) / 3 : null });
      }
    }
    return out;
  }, [merged, isChanges, axis]);

  const ordered = useMemo(() => [...items].sort((a, b) => a.x - b.x || a.s - b.s), [items]);
  const numeric = useMemo(() => items.filter((item) => item.v !== null), [items]);

  /* ----------------------------------------------------------- geometry */
  const geo = useMemo(() => {
    if (!numeric.length || width < 160) return null;
    const narrow = width < 560;
    const margin = { top: 28, right: narrow ? 18 : 26, left: narrow ? 40 : 62 };
    const plotH = narrow ? 230 : 300;
    const stripH = showStrip ? (narrow ? 22 : 28) : 0;
    const plotLeft = margin.left;
    const plotRight = width - margin.right;
    const plotTop = margin.top;
    const plotBottom = plotTop + plotH;
    const stripTop = plotBottom + (showStrip ? 12 : 0);
    const stripBottom = stripTop + stripH;
    const axisBaseY = (showStrip ? stripBottom : plotBottom) + 8;
    const height = axisBaseY + 36;
    const xKey = axis === 'stitched' ? 'sx' : 'cx';

    const bands = merged.sessions.map((session) => ({
      s: session.index,
      x1: session.points[0][xKey] - 0.5,
      x2: session.points[session.points.length - 1][xKey] + 0.5
    }));
    const domMin = Math.min(...bands.map((b) => b.x1));
    const domMax = Math.max(...bands.map((b) => b.x2));
    const span = Math.max(1, domMax - domMin);
    const innerW = Math.max(20, plotRight - plotLeft - 8);
    const xPx = (x) => plotLeft + 4 + ((x - domMin) / span) * innerW;
    const pxPerHour = innerW / span;

    /* vertical scale */
    const values = numeric.map((item) => item.v);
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

    /* continuous runs, never joined across a session boundary */
    const segments = [];
    let run = [];
    let runSession = -1;
    const flush = () => { if (run.length) segments.push({ pts: run, isolated: false }); run = []; };
    for (const item of items) {
      if (item.s !== runSession) { flush(); runSession = item.s; }
      if (item.v === null) { flush(); continue; }
      const px = { x: xPx(item.x), y: yFor(item.v), t: item.t, s: item.s };
      if (isChanges && item.intervalType !== 'normal') { flush(); segments.push({ pts: [px], isolated: true }); continue; }
      run.push(px);
    }
    flush();

    const pixelBudget = Math.max(200, (plotRight - plotLeft) * 1.4);
    const drawPath = style === 'step' ? stepPath : style === 'line' || style === 'area' ? monotonePath : linePath;
    const drawable = segments.filter((segment) => segment.pts.length > 1);
    const linePaths = style === 'bars' ? [] : drawable.map((segment) => drawPath(reduceToPixels(segment.pts, pixelBudget)));
    const areaPaths = style === 'area'
      ? drawable.map((segment, index) => `${linePaths[index]}L${segment.pts[segment.pts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)}L${segment.pts[0].x.toFixed(1)} ${baselineY.toFixed(1)}Z`)
      : [];
    const showEveryDot = numeric.length <= 72 && style !== 'bars';
    const dots = style === 'bars' ? [] : segments.flatMap((segment) => (segment.isolated || segment.pts.length === 1 || showEveryDot ? segment.pts.map((p) => ({ ...p, isolated: segment.isolated })) : []));

    /* bars */
    const spacing = median(numeric.slice(1).map((item, index) => item.x - numeric[index].x).filter((gap) => gap > 0)) || 1;
    const barW = clamp(spacing * pxPerHour * 0.66, 1, 26);
    let barsPositive = '';
    let barsNegative = '';
    if (style === 'bars') {
      const barPoints = reduceToPixels(numeric.map((item) => ({ x: xPx(item.x), y: yFor(item.v), v: item.v })), pixelBudget);
      for (const p of barPoints) {
        const d = barPath(p.x - barW / 2, p.y, barW, baselineY, barW >= 6 ? 3 : barW / 2);
        if (p.v >= 0) barsPositive += d; else barsNegative += d;
      }
    }

    /* 3-point average */
    const averageRuns = [];
    let averageRun = [];
    let averageSession = -1;
    const flushAverage = () => { if (averageRun.length > 1) averageRuns.push(averageRun); averageRun = []; };
    for (const item of items) {
      if (item.s !== averageSession) { flushAverage(); averageSession = item.s; }
      if (item.ma === null) { flushAverage(); continue; }
      averageRun.push({ x: xPx(item.x), y: yFor(item.ma) });
    }
    flushAverage();
    const averagePaths = averageRuns.map((segment) => monotonePath(reduceToPixels(segment, pixelBudget)));

    /* alternate sessions are shaded; the line between sessions marks where a new run starts */
    let sessionBands = '';
    const separators = [];
    const labels = [];
    bands.forEach((band, i) => {
      const x1 = clamp(xPx(band.x1), plotLeft, plotRight);
      const x2 = clamp(xPx(band.x2), plotLeft, plotRight);
      if (i % 2 === 1) sessionBands += `M${x1.toFixed(1)} ${plotTop}H${x2.toFixed(1)}V${plotBottom}H${x1.toFixed(1)}Z`;
      if (i > 0) separators.push(+x1.toFixed(1));
      if (x2 - x1 >= 24) labels.push({ s: band.s, x: x1 + 6, text: `S${band.s + 1}` });
    });

    /* hours inside a session where nothing was recorded */
    let gapBands = '';
    if (!isChanges) {
      const half = (pxPerHour * 0.5);
      let startPx = null;
      let endPx = null;
      let lastSession = -1;
      const flushGap = () => {
        if (startPx !== null) gapBands += `M${(startPx - half).toFixed(1)} ${plotTop}H${(endPx + half).toFixed(1)}V${plotBottom}H${(startPx - half).toFixed(1)}Z`;
        startPx = null;
      };
      for (const item of items) {
        if (item.s !== lastSession) { flushGap(); lastSession = item.s; }
        if (item.state === 'nodata') { const px = xPx(item.x); if (startPx === null) startPx = px; endPx = px; } else flushGap();
      }
      flushGap();
    }

    /* coverage / interval-status strip */
    const stripPaths = [];
    if (showStrip) {
      const stripBarW = clamp(barW, 1, 14);
      const groups = { main: '', soft: '', muted: '', missing: '' };
      let entries = ordered.map((item) => ({ x: xPx(item.x), item }));
      if (entries.length > pixelBudget) {
        const byColumn = new Map();
        for (const entry of entries) byColumn.set(Math.round(entry.x), entry);
        entries = [...byColumn.values()];
      }
      for (const { x, item } of entries) {
        let key;
        let ratio;
        if (isChanges) {
          key = item.intervalType === 'normal' ? 'main' : item.intervalType === 'short' ? 'soft' : 'muted';
          ratio = item.intervalType === 'normal' ? 1 : item.intervalType === 'short' ? 0.62 : 0.28;
        } else if (item.state === 'data') {
          key = 'main';
          ratio = Math.max(0.1, item.coverage / 100);
        } else { key = 'missing'; ratio = 0.1; }
        const h = Math.max(2, ratio * stripH);
        groups[key] += `M${(x - stripBarW / 2).toFixed(1)} ${stripBottom}v${(-h).toFixed(1)}h${stripBarW.toFixed(1)}v${h.toFixed(1)}Z`;
      }
      if (groups.main) stripPaths.push({ key: 'main', d: groups.main, className: 'tc-strip-main' });
      if (groups.soft) stripPaths.push({ key: 'soft', d: groups.soft, className: 'tc-strip-soft' });
      if (groups.muted) stripPaths.push({ key: 'muted', d: groups.muted, className: 'tc-strip-muted' });
      if (groups.missing) stripPaths.push({ key: 'missing', d: groups.missing, className: 'tc-strip-missing' });
    }

    /* x axis */
    let ticks = [];
    if (axis === 'calendar') {
      const maxTicks = Math.max(2, Math.floor((plotRight - plotLeft) / (narrow ? 70 : 92)));
      const startT = merged.tMin;
      const endT = merged.tMin + domMax * HOUR;
      ticks = buildTimeTicks(startT, endT, tz, maxTicks).map((tick) => ({ ...tick, x: xPx((tick.t - merged.tMin) / HOUR) }));
    } else {
      for (const session of merged.sessions) {
        const band = bands[session.index];
        const x1 = xPx(band.x1);
        const x2 = xPx(band.x2);
        ticks.push({ x: clamp(xPx(band.x1 + 0.5), plotLeft, plotRight), label: formatDayMonth(session.window.start, tz), sub: `Session ${session.index + 1}` });
        const room = x2 - x1;
        if (room > 220) {
          const extra = buildTimeTicks(session.window.start, session.window.end, tz, Math.max(1, Math.floor(room / 120)));
          for (const tick of extra) {
            const x = xPx(session.points[0].sx + (tick.t - session.first) / HOUR);
            if (x - x1 > 60 && x2 - x > 40) ticks.push({ x, label: tick.label, sub: tick.sub });
          }
        }
      }
    }
    ticks = ticks.filter((tick) => tick.x >= plotLeft - 4 && tick.x <= plotRight + 4);

    return {
      width, height, narrow, plotLeft, plotRight, plotTop, plotBottom, stripTop, stripBottom, axisBaseY, scale, yFor, baselineY, isChanges, style, showAverage, showStrip,
      sessionBands: sessionBands || null, gapBands: gapBands || null, separators, labels, areaPaths, linePaths, barsPositive, barsNegative, averagePaths, dots, stripPaths, ticks,
      stripLabel: isChanges ? 'Gaps' : 'Coverage', zeroLineVisible: isChanges && scale.min < 0 && scale.max > 0,
      xs: Float64Array.from(ordered, (item) => xPx(item.x)), ys: ordered.map((item) => (item.v === null ? null : yFor(item.v)))
    };
  }, [numeric, items, ordered, width, style, showStrip, showAverage, isChanges, zeroBase, axis, merged, tz]);

  /* ------------------------------------------------------- interaction */
  const pick = useCallback(() => {
    if (!stageNode || !geo) return;
    const rect = stageNode.getBoundingClientRect();
    const x = pointerRef.current - rect.left;
    if (x < geo.plotLeft - 24 || x > geo.plotRight + 24) return;
    setHover(nearestIndex(geo.xs, x));
  }, [stageNode, geo]);
  const onPointerMove = (event) => {
    pointerRef.current = event.clientX;
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => { frameRef.current = 0; pick(); });
  };
  const onPointerLeave = (event) => { if (event.pointerType === 'mouse') setHover(null); };
  const onKeyDown = (event) => {
    if (!ordered.length) return;
    const last = ordered.length - 1;
    let next = null;
    if (event.key === 'ArrowLeft') next = hover === null ? last : Math.max(0, hover - 1);
    else if (event.key === 'ArrowRight') next = hover === null ? last : Math.min(last, hover + 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') { setHover(null); return; }
    if (next !== null) { event.preventDefault(); setHover(next); }
  };

  const selected = hover !== null && hover < ordered.length ? ordered[hover] : null;
  const selectedX = selected && geo ? geo.xs[hover] : null;
  const selectedY = selected && geo ? geo.ys[hover] : null;
  const flip = Boolean(geo) && selectedX !== null && selectedX > geo.width * 0.6;
  const sessionNumber = selected ? selected.s + 1 : 0;

  return (
    <div className="tc-shell mg-chart">
      <div className="tc-header">
        <div className="tc-title">
          <h3>{isChanges ? 'Change per reading, all sessions' : 'Tickets per hour, all sessions'}</h3>
          <p>{merged.name} · {merged.sessions.length} sessions · {axis === 'stitched' ? 'placed one after another, gaps between runs removed' : 'real calendar time'} · {tz}</p>
        </div>
        <div className="tc-header-actions">
          <Segmented label="Chart data" options={MODES} value={mode} onChange={setMode} />
          <button type="button" className="tc-icon-button" onClick={() => onExport(mode)} title="Download the merged data as CSV" aria-label="Download the merged data as CSV"><Download size={15} /></button>
        </div>
      </div>

      <div className="tc-toolbar">
        <Segmented label="Time axis" options={AXES} value={axis} onChange={setAxis} />
        <Segmented label="Chart style" options={STYLES} value={style} onChange={setStyle} />
        <div className="tc-toolbar-chips">
          <Chip active={showAverage} onClick={() => setShowAverage((v) => !v)} swatch="swatch-average" title="Average of 3 in a row, restarted for each session">{isChanges ? 'Average of 3' : '3-hour average'}</Chip>
          <Chip active={showStrip} onClick={() => setShowStrip((v) => !v)} swatch="swatch-strip" title={isChanges ? 'Show which readings came on time and where there are gaps' : 'Show how many expected readings were recorded each hour'}>{isChanges ? 'Gaps' : 'Coverage'}</Chip>
          <Chip active={zeroBase || style === 'bars'} disabled={style === 'bars' || isChanges} onClick={() => setZeroBase((v) => !v)} title={style === 'bars' ? 'Bars always start at zero' : isChanges ? 'Changes always include zero' : 'Start the vertical axis at zero'}>Start at zero</Chip>
        </div>
      </div>

      <div
        className="tc-stage"
        ref={setStageNode}
        tabIndex={0}
        role="group"
        aria-label="Merged sessions chart. Use the left and right arrow keys to move between readings."
        onKeyDown={onKeyDown}
        onBlur={() => setHover(null)}
      >
        {!numeric.length && (
          <div className="tc-empty mg-chart-empty">
            <BarChart3 size={22} />
            <strong>{isChanges ? 'Two readings in a session are needed' : 'No readings to plot yet'}</strong>
            <span>The merged sessions have no numeric readings for this view. Hours with no reading are never drawn as zero.</span>
          </div>
        )}
        {geo && (
          <svg
            key={`${mode}-${axis}-${style}`}
            className={`tc-svg${selected ? ' has-hover' : ''}`}
            width={geo.width}
            height={geo.height}
            viewBox={`0 0 ${geo.width} ${geo.height}`}
            aria-hidden="true"
            onPointerMove={onPointerMove}
            onPointerDown={onPointerMove}
            onPointerLeave={onPointerLeave}
          >
            <PlotLayer geo={geo} gradientId={gradientId} />
            {selected && selectedX !== null && (
              <g className="tc-overlay" pointerEvents="none">
                <line className="tc-crosshair" x1={selectedX} x2={selectedX} y1={geo.plotTop} y2={geo.showStrip ? geo.stripBottom : geo.plotBottom} />
                {selectedY !== null ? (
                  <g>
                    <circle className="tc-halo" cx={selectedX} cy={selectedY} r="10" />
                    <circle className="tc-focus-dot" cx={selectedX} cy={selectedY} r="4.6" />
                  </g>
                ) : <rect className="tc-missing-marker" x={selectedX - 3} y={geo.plotBottom - 6} width="6" height="6" rx="1.5" />}
              </g>
            )}
          </svg>
        )}

        {geo && selected && selectedX !== null && (
          <div className={`tc-tooltip${flip ? ' is-flipped' : ''}`} style={{ left: selectedX, top: geo.plotTop + 6 }} role="status">
            {isChanges ? (
              <>
                <div className="tc-tooltip-date"><b className="mg-badge">S{sessionNumber}</b> {formatDateTime(selected.t, tz)}</div>
                <strong className={selected.average >= 0 ? 'tone-pos' : 'tone-neg'}>{signedNumber(selected.average)}</strong>
                <span className="tc-tooltip-note">Change in the rolling 60-minute count over {formatElapsed(selected.elapsedMinutes)}</span>
                <div className="tc-tooltip-meta">
                  <span>{integerFormat.format(selected.fromCount)} → {integerFormat.format(selected.toCount)}</span>
                  <b className={`tc-pill ${selected.intervalType}`}>{selected.intervalType === 'normal' ? 'On time' : selected.intervalType === 'gap' ? 'Data gap' : 'Short interval'}</b>
                </div>
              </>
            ) : (
              <>
                <div className="tc-tooltip-date"><b className="mg-badge">S{sessionNumber}</b> {formatWeekdayDate(selected.t, tz)} · {formatHour(selected.t, tz)} – {formatHour(selected.t + HOUR, tz)}</div>
                {selected.v === null ? (
                  <>
                    <strong className="tone-muted">No reading</strong>
                    <span className="tc-tooltip-note">Nothing was recorded this hour. It is not counted as zero sales.</span>
                  </>
                ) : (
                  <>
                    <strong>{numberFormat.format(Math.round(selected.v * 10) / 10)}</strong>
                    <span className="tc-tooltip-note">Average rolling 60-minute count</span>
                    <div className="tc-tooltip-meta">
                      <span>{selected.n} of {selected.expected} readings</span>
                      <b className="tc-pill normal">{Math.round(selected.coverage)}% coverage</b>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div className="tc-footer">
        <span className="tc-footer-hint"><Info size={13} /> {axis === 'stitched'
          ? 'Sessions are placed one after another and the days between runs are removed, so the axis is not a real clock. Shaded blocks are alternate sessions, and the dashed lines mark where a new run starts. Hover for the real date and time.'
          : 'Real dates on the axis. The empty stretches between shaded blocks are the days when no session was running. Lines are never joined across a session.'}</span>
        <span className="tc-footer-range">{integerFormat.format(numeric.length)} {isChanges ? 'changes' : 'hours with data'}</span>
      </div>
    </div>
  );
}
