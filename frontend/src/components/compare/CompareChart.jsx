import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Download, Info } from 'lucide-react';
import '../../styles/chart.css';
import useElementWidth from '../../hooks/useElementWidth.js';
import { buildTimeTicks, monotonePath, nearestIndex, niceScale } from '../charts/chartMath.js';
import { formatCompactCount, formatDateTime, formatElapsed, formatHour, formatWeekdayDate, numberFormat } from '../charts/format.js';
import SharedSwitch from './SharedSwitch.jsx';

const HOUR = 3_600_000;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const VIEWS = [
  { value: 'lines', label: 'Lines', title: 'Average tickets per hour for each movie' },
  { value: 'share', label: 'Share', title: 'Each movie’s share of the combined total, hour by hour' }
];

/* ---------------------------------------------------- static drawing */

// Everything that does not change while the pointer moves (hover only re-renders the overlay).
const PlotLayer = memo(function PlotLayer({ geo, focusId }) {
  const { plotLeft, plotRight, plotTop, plotBottom, scale, yFor, isShare, tint, bands, areas, lines, presence, presTop, ticks, axisBaseY, narrow, rowH, rowGap, hiddenIds } = geo;
  return (
    <g>
      {tint && (
        <g>
          <rect x={tint.x1} y={plotTop} width={Math.max(0, tint.x2 - tint.x1)} height={plotBottom - plotTop} className="cc-tint" />
        </g>
      )}
      {bands && <path d={bands} className="tc-gap-band" />}

      {scale.ticks.map((tick) => {
        const y = yFor(tick);
        return (
          <g key={tick}>
            <line x1={plotLeft} x2={plotRight} y1={y} y2={y} className="tc-grid" />
            <text x={plotLeft - 10} y={y + 3.5} textAnchor="end" className="tc-axis-value">{isShare ? `${tick}%` : formatCompactCount(tick)}</text>
          </g>
        );
      })}

      {isShare
        ? areas.map((area) => <path key={area.id} d={area.d} className="cc-area" style={{ fill: area.color }} />)
        : lines.map((line) => (
          <g key={line.id} className={`cc-series${focusId ? (focusId === line.id ? ' is-focus' : ' is-dim') : ''}`} style={{ '--c': line.color }}>
            {line.paths.map((d, index) => <path key={index} d={d} className="cc-line" />)}
            {line.dots.map((dot) => <circle key={dot.i} cx={dot.x} cy={dot.y} r="2.7" className="cc-dot" />)}
          </g>
        ))}

      {tint && <text x={tint.x1 + 8} y={plotTop + 14} className="cc-tint-label">Shared time</text>}
      <text x={plotLeft - 10} y={presTop + (presence.length * (rowH + rowGap) - rowGap) / 2 + 3.5} textAnchor="end" className="tc-strip-label" display={narrow ? 'none' : undefined}>Data</text>
      {presence.map((row, index) => {
        const y = presTop + index * (rowH + rowGap);
        return (
          <g key={row.id} style={{ '--c': row.color, opacity: hiddenIds.has(row.id) ? 0.35 : 1 }}>
            <line x1={plotLeft} x2={plotRight} y1={y + rowH / 2} y2={y + rowH / 2} className="cc-pres-base" />
            {row.data && <path d={row.data} className="cc-pres-data" transform={`translate(0 ${y})`} />}
            {row.nodata && <path d={row.nodata} className="cc-pres-nodata" transform={`translate(0 ${y})`} />}
          </g>
        );
      })}

      {ticks.map((tick) => (
        <g key={tick.t}>
          <line x1={tick.x} x2={tick.x} y1={axisBaseY - 4} y2={axisBaseY} className="tc-tick" />
          <text x={tick.x} y={axisBaseY + 12} textAnchor="middle" className="tc-axis-time">{tick.label}</text>
          {tick.sub && <text x={tick.x} y={axisBaseY + 27} textAnchor="middle" className="tc-axis-date">{tick.sub}</text>}
        </g>
      ))}
      <line x1={plotLeft} x2={plotRight} y1={plotBottom} y2={plotBottom} className="tc-baseline" />
    </g>
  );
});

/* -------------------------------------------------------------- chart */

export default function CompareChart({ model, shared, sharedOnly, onSharedOnlyChange, hidden, onToggleHidden, timezone, onExport }) {
  const [view, setView] = useState('lines');
  const [hover, setHover] = useState(null); // { i, focus }
  const [legendFocus, setLegendFocus] = useState(null);
  const [stageNode, setStageNode] = useState(null);
  const width = useElementWidth(stageNode);
  const frameRef = useRef(0);
  const pointerRef = useRef({ x: 0, y: 0 });
  const hiddenIds = useMemo(() => new Set(hidden), [hidden]);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);
  useEffect(() => { setHover(null); }, [sharedOnly, view]);

  const visible = useMemo(() => model.series.filter((s) => !hiddenIds.has(s.id)), [model, hiddenIds]);
  const isShare = view === 'share';
  const canDraw = visible.length > 0 && (!isShare || visible.length > 1);

  /* ------------------------------------------------------- geometry */
  const geo = useMemo(() => {
    if (!model || width < 160 || !canDraw) return null;
    const { series, hours, count } = model;
    const narrow = width < 560;
    const margin = { top: 14, right: narrow ? 18 : 26, left: narrow ? 40 : 62 };
    const plotH = narrow ? 230 : 300;
    const plotLeft = margin.left;
    const plotRight = width - margin.right;
    const plotTop = margin.top;
    const plotBottom = plotTop + plotH;
    const rowH = 6;
    const rowGap = 4;
    const presTop = plotBottom + 14;
    const presH = series.length * (rowH + rowGap) - rowGap;
    const axisBaseY = presTop + presH + 8;
    const height = axisBaseY + 36;
    const inset = 12;
    const innerW = Math.max(20, plotRight - plotLeft - inset * 2);
    const step = count > 1 ? innerW / (count - 1) : innerW;
    const xs = new Float64Array(count);
    for (let i = 0; i < count; i += 1) xs[i] = count === 1 ? (plotLeft + plotRight) / 2 : plotLeft + inset + i * step;
    const tx = (t) => (count === 1 ? xs[0] : plotLeft + inset + ((t - hours[0]) / ((count - 1) * HOUR)) * innerW);

    /* vertical scale */
    let scale;
    let yFor;
    if (isShare) {
      scale = { min: 0, max: 100, ticks: [0, 25, 50, 75, 100] };
      yFor = (v) => plotBottom - (v / 100) * plotH;
    } else {
      let maxValue = 0;
      for (const s of visible) for (const p of s.points) if (p.state === 'data' && p.average > maxValue) maxValue = p.average;
      scale = niceScale(0, Math.max(maxValue * 1.08, 5), narrow ? 4 : 5);
      scale.min = 0;
      yFor = (v) => plotBottom - ((v - scale.min) / (scale.max - scale.min)) * plotH;
    }

    /* lines */
    const lines = [];
    if (!isShare) {
      for (const s of visible) {
        const runs = [];
        let run = [];
        s.points.forEach((p, i) => {
          if (p.state === 'data') run.push({ x: xs[i], y: yFor(p.average), i });
          else { if (run.length) runs.push(run); run = []; }
        });
        if (run.length) runs.push(run);
        lines.push({
          id: s.id,
          color: s.color,
          paths: runs.filter((r) => r.length > 1).map((r) => monotonePath(r)),
          dots: count <= 60 ? runs.flat() : runs.filter((r) => r.length === 1).flat()
        });
      }
    }

    /* share (100% stacked area; only hours where every shown movie has data) */
    const areas = [];
    if (isShare) {
      const valid = [];
      for (let i = 0; i < count; i += 1) if (visible.every((s) => s.points[i].state === 'data')) valid.push(i);
      const runs = [];
      let run = [];
      valid.forEach((i) => {
        if (run.length && i !== run[run.length - 1] + 1) { runs.push(run); run = []; }
        run.push(i);
      });
      if (run.length) runs.push(run);
      const half = Math.min(step, 24) / 2;
      visible.forEach((s, k) => {
        let d = '';
        for (const r of runs) {
          const upper = [];
          const lower = [];
          for (const i of r) {
            const total = visible.reduce((sum, v) => sum + v.points[i].average, 0) || 1;
            const before = visible.slice(0, k).reduce((sum, v) => sum + v.points[i].average, 0);
            lower.push({ x: xs[i], y: yFor((before / total) * 100) });
            upper.push({ x: xs[i], y: yFor(((before + s.points[i].average) / total) * 100) });
          }
          if (r.length === 1) { upper.unshift({ x: upper[0].x - half, y: upper[0].y }); upper.push({ x: upper[0].x + half * 2, y: upper[1].y }); lower.unshift({ x: lower[0].x - half, y: lower[0].y }); lower.push({ x: lower[0].x + half * 2, y: lower[1].y }); }
          d += `M${upper.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}L${[...lower].reverse().map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z`;
        }
        areas.push({ id: s.id, color: s.color, d });
      });
    }

    /* data presence rows: recorded / tracked but nothing recorded / not tracking */
    const cell = Math.max(1, Math.min(18, step * 0.84));
    const presence = series.map((s) => {
      let data = '';
      let nodata = '';
      s.points.forEach((p, i) => {
        if (p.state === 'untracked') return;
        const piece = `M${(xs[i] - cell / 2).toFixed(1)} 0h${cell.toFixed(1)}v${rowH}h${(-cell).toFixed(1)}Z`;
        if (p.state === 'data') data += piece; else nodata += piece;
      });
      return { id: s.id, color: s.color, data, nodata };
    });

    /* lines: hours when nobody shown recorded anything. share: hours when someone shown has no data */
    let bands = '';
    let bandStart = -1;
    const flush = (end) => {
      if (bandStart < 0) return;
      const x1 = Math.max(plotLeft, xs[bandStart] - step / 2);
      const x2 = Math.min(plotRight, xs[end] + step / 2);
      bands += `M${x1.toFixed(1)} ${plotTop}H${x2.toFixed(1)}V${plotBottom}H${x1.toFixed(1)}Z`;
      bandStart = -1;
    };
    for (let i = 0; i < count; i += 1) {
      const isGap = isShare
        ? visible.every((s) => s.points[i].state !== 'untracked') && !visible.every((s) => s.points[i].state === 'data')
        : visible.some((s) => s.points[i].state !== 'untracked') && !visible.some((s) => s.points[i].state === 'data');
      if (isGap) { if (bandStart < 0) bandStart = i; } else flush(i - 1);
    }
    flush(count - 1);

    /* the shared stretch, marked when the whole combined timeline is shown */
    const tint = !sharedOnly && shared
      ? { x1: clamp(tx(shared.start), plotLeft, plotRight), x2: clamp(tx(shared.end), plotLeft, plotRight) }
      : null;

    const maxTicks = Math.max(2, Math.floor((plotRight - plotLeft) / (narrow ? 70 : 92)));
    const ticks = (count > 1 ? buildTimeTicks(hours[0], hours[count - 1], timezone, maxTicks) : [{ t: hours[0], label: formatHour(hours[0], timezone), sub: '' }])
      .map((tick) => ({ ...tick, x: tx(tick.t) }))
      .filter((tick) => tick.x >= plotLeft - 4 && tick.x <= plotRight + 4);

    return { width, height, narrow, plotLeft, plotRight, plotTop, plotBottom, presTop, axisBaseY, rowH, rowGap, scale, yFor, xs, isShare, lines, areas, presence, bands: bands || null, tint, ticks, hiddenIds };
  }, [model, width, canDraw, isShare, visible, sharedOnly, shared, timezone, hiddenIds]);

  /* ------------------------------------------------------ interaction */
  const pick = useCallback(() => {
    if (!stageNode || !geo) return;
    const rect = stageNode.getBoundingClientRect();
    const x = pointerRef.current.x - rect.left;
    const y = pointerRef.current.y - rect.top;
    if (x < geo.plotLeft - 24 || x > geo.plotRight + 24) return;
    const i = nearestIndex(geo.xs, x);
    let focus = null;
    if (!isShare && y <= geo.plotBottom + 6) {
      let best = Infinity;
      for (const s of visible) {
        const p = s.points[i];
        if (p.state !== 'data') continue;
        const distance = Math.abs(geo.yFor(p.average) - y);
        if (distance < best) { best = distance; focus = s.id; }
      }
    }
    setHover((current) => (current && current.i === i && current.focus === focus ? current : { i, focus }));
  }, [stageNode, geo, isShare, visible]);

  const onPointerMove = (event) => {
    pointerRef.current = { x: event.clientX, y: event.clientY };
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => { frameRef.current = 0; pick(); });
  };
  const onPointerLeave = (event) => { if (event.pointerType === 'mouse') setHover(null); };
  const onKeyDown = (event) => {
    if (!model) return;
    const last = model.count - 1;
    const current = hover ? hover.i : null;
    let next = null;
    if (event.key === 'ArrowLeft') next = current === null ? last : Math.max(0, current - 1);
    else if (event.key === 'ArrowRight') next = current === null ? last : Math.min(last, current + 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') { setHover(null); return; }
    if (next !== null) { event.preventDefault(); setHover({ i: next, focus: null }); }
  };

  /* --------------------------------------------------------- tooltip */
  const hoverIndex = hover && model && hover.i < model.count ? hover.i : null;
  const focusId = legendFocus || (hover ? hover.focus : null);
  const tooltip = useMemo(() => {
    if (hoverIndex === null) return null;
    const rows = visible.map((s) => ({ s, p: s.points[hoverIndex] }));
    const withData = rows.filter((r) => r.p.state === 'data').sort((a, b) => b.p.average - a.p.average);
    const others = rows.filter((r) => r.p.state !== 'data').sort((a, b) => (a.p.state === 'nodata' ? -1 : 1) - (b.p.state === 'nodata' ? -1 : 1));
    const total = withData.reduce((sum, r) => sum + r.p.average, 0);
    const allHaveData = withData.length === rows.length;
    return { withData, others, total, allHaveData, leader: withData[0] || null };
  }, [hoverIndex, visible]);

  const stats = useMemo(() => {
    const hoursText = `${model.count} ${model.count === 1 ? 'hour' : 'hours'}`;
    return { hoursText };
  }, [model]);

  const tooltipX = hoverIndex !== null && geo ? geo.xs[hoverIndex] : null;
  const flip = geo && tooltipX !== null && tooltipX > geo.width * 0.58;
  const domain = model.domain;
  const subtitle = sharedOnly
    ? `Only the time every movie was tracked: ${formatDateTime(domain.start, timezone)} → ${formatDateTime(domain.end, timezone)} · ${formatElapsed((domain.end - domain.start) / 60000)}`
    : `Full combined timeline: ${formatDateTime(domain.start, timezone)} → ${formatDateTime(domain.end, timezone)}${shared ? ' · shared time is shaded' : ''}`;

  return (
    <div className="tc-shell cc-shell">
      <div className="tc-header">
        <div className="tc-title">
          <h3>{isShare ? 'Share of combined tickets' : 'Tickets per hour, side by side'}</h3>
          <p>{subtitle}</p>
        </div>
        <div className="tc-header-actions">
          <div className="tc-segmented" role="group" aria-label="Chart view">
            {VIEWS.map((option) => (
              <button key={option.value} type="button" className={view === option.value ? 'is-active' : ''} aria-pressed={view === option.value} title={option.title} onClick={() => setView(option.value)}>{option.label}</button>
            ))}
          </div>
          <button type="button" className="tc-icon-button" onClick={onExport} title="Download the hour-by-hour data as CSV" aria-label="Download the hour-by-hour data as CSV"><Download size={15} /></button>
        </div>
      </div>

      <div className="tc-toolbar cc-toolbar">
        <SharedSwitch checked={sharedOnly} onChange={onSharedOnlyChange} />
        <div className="cc-legend" role="group" aria-label="Movies (click to show or hide)">
          {model.series.map((s) => {
            const off = hiddenIds.has(s.id);
            return (
              <button
                key={s.id}
                type="button"
                className={`cc-legend-item${off ? ' is-off' : ''}`}
                aria-pressed={!off}
                style={{ '--c': s.color }}
                title={off ? 'Show this movie' : 'Hide this movie'}
                onClick={() => onToggleHidden(s.id)}
                onMouseEnter={() => setLegendFocus(s.id)}
                onMouseLeave={() => setLegendFocus(null)}
                onFocus={() => setLegendFocus(s.id)}
                onBlur={() => setLegendFocus(null)}
              >
                <i />{s.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="tc-stage cc-stage"
        ref={setStageNode}
        tabIndex={0}
        role="group"
        aria-label="Movie comparison chart. Use the left and right arrow keys to move between hours."
        onKeyDown={onKeyDown}
        onBlur={() => setHover(null)}
      >
        {!canDraw && (
          <div className="tc-empty cc-empty">
            <BarChart3 size={22} />
            <strong>{visible.length === 0 ? 'All movies are hidden' : 'Share needs two or more movies'}</strong>
            <span>{visible.length === 0 ? 'Use the movie names above to show them again.' : 'Show another movie, or switch back to Lines.'}</span>
          </div>
        )}
        {geo && (
          <svg
            key={`${view}-${sharedOnly}`}
            className={`tc-svg${hoverIndex !== null ? ' has-hover' : ''}`}
            width={geo.width}
            height={geo.height}
            viewBox={`0 0 ${geo.width} ${geo.height}`}
            aria-hidden="true"
            onPointerMove={onPointerMove}
            onPointerDown={onPointerMove}
            onPointerLeave={onPointerLeave}
          >
            <PlotLayer geo={geo} focusId={focusId} />
            {hoverIndex !== null && (
              <g pointerEvents="none">
                <line className="tc-crosshair" x1={tooltipX} x2={tooltipX} y1={geo.plotTop} y2={geo.presTop + model.series.length * (geo.rowH + geo.rowGap) - geo.rowGap} />
                {!isShare && visible.map((s) => {
                  const p = s.points[hoverIndex];
                  if (p.state !== 'data') return null;
                  return <circle key={s.id} className="cc-focus-dot" style={{ '--c': s.color }} cx={tooltipX} cy={geo.yFor(p.average)} r={focusId === s.id ? 5.6 : 4.4} />;
                })}
              </g>
            )}
          </svg>
        )}

        {geo && tooltip && tooltipX !== null && (
          <div className={`tc-tooltip cc-tooltip${flip ? ' is-flipped' : ''}`} style={{ left: tooltipX, top: geo.plotTop + 6 }} role="status">
            <div className="tc-tooltip-date">{formatWeekdayDate(model.hours[hoverIndex], timezone)} · {formatHour(model.hours[hoverIndex], timezone)} – {formatHour(model.hours[hoverIndex] + HOUR, timezone)}</div>
            <ul className="cc-rows">
              {tooltip.withData.map((row, index) => (
                <li key={row.s.id} className={focusId === row.s.id ? 'is-focus' : ''} style={{ '--c': row.s.color }}>
                  <i />
                  <span className="cc-row-name">{row.s.label}</span>
                  <b>{isShare
                    ? (tooltip.allHaveData ? `${((row.p.average / tooltip.total) * 100).toFixed(0)}%` : numberFormat.format(Math.round(row.p.average * 10) / 10))
                    : numberFormat.format(Math.round(row.p.average * 10) / 10)}</b>
                  {!isShare && index > 0 && tooltip.leader && <small>−{numberFormat.format(Math.round((tooltip.leader.p.average - row.p.average) * 10) / 10)}</small>}
                  {!isShare && index === 0 && tooltip.withData.length > 1 && <em>Leading</em>}
                  {isShare && tooltip.allHaveData && <small>{numberFormat.format(Math.round(row.p.average))}</small>}
                </li>
              ))}
              {tooltip.others.map((row) => (
                <li key={row.s.id} className="is-none" style={{ '--c': row.s.color }}>
                  <i />
                  <span className="cc-row-name">{row.s.label}</span>
                  <b>{row.p.state === 'nodata' ? 'No data' : 'Not tracking'}</b>
                </li>
              ))}
            </ul>
            {isShare && !tooltip.allHaveData && <span className="tc-tooltip-note">Shares are only drawn for hours when every shown movie has data. Shaded hours are missing data for at least one movie.</span>}
          </div>
        )}
      </div>

      <div className="tc-footer">
        <span className="tc-footer-hint"><Info size={13} /> Each point is the average rolling 60-minute count in that clock-hour. The strip under the chart shows, for every movie, hours with readings (solid), hours tracked but with no reading (faint), and hours before it started or after it ended (blank). No reading is never drawn as zero.</span>
        <span className="tc-footer-range">{stats.hoursText} · {model.series.length} movies</span>
      </div>
    </div>
  );
}
