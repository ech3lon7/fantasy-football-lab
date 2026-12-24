import { useLayoutEffect, useState, useId, useRef } from "react";
import {
  DEFAULT_LEAGUE_AVG_VOLUME,
  getTargetVolumeBenchmark,
  type ExpectedTrendPoint,
  type PlayerTrendSummary,
  type PlayerTrendPoint,
} from "../domain/player-trend";
import { replay } from "./motion";

// Renders an interactive, responsive stock-style chart showing Fast MA, Slow MA, and hollow volume bars
export function PlayerStockChart({
  trend,
  expected,
  playerName,
  position,
  leagueAvgVolume,
  height = 220,
}: {
  trend: PlayerTrendSummary;
  expected: ExpectedTrendPoint | null;
  playerName: string;
  position: string;
  leagueAvgVolume?: number;
  height?: number;
}) {
  const [activePoint, setActivePoint] = useState<PlayerTrendPoint | ExpectedTrendPoint | null>(null);
  const chartId = useId();
  const svg = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    svg.current
      ?.querySelectorAll<SVGElement>(".stock-volume-bar")
      .forEach((el) => replay(el as unknown as HTMLElement, "m-draw-y"));
  }, [trend]);

  if (!trend.series || trend.series.length === 0) {
    return (
      <div className="player-stock-chart-empty muted">
        No completed game history available for trend analysis.
      </div>
    );
  }

  const series = trend.series;
  const latest = trend.latest;
  const activeExpected = expected !== null && activePoint?.week === expected.week;

  // Chart layout dimensions and padding
  const svgWidth = 600;
  const svgHeight = height;
  const padLeft = 45;
  const padRight = 25;
  const padTop = 25;
  const padBottom = 35;
  const plotWidth = svgWidth - padLeft - padRight;
  const plotHeight = svgHeight - padTop - padBottom;

  // Determine scaling boundaries for fantasy points (Y axis)
  const maxPoints = Math.max(
    ...series.map((s) => Math.max(s.points, s.fastMA, s.slowMA)),
    ...(expected ? [expected.points, expected.fastMA, expected.slowMA] : []),
    15,
  );
  const yMax = Math.ceil(maxPoints / 5) * 5;
  const yMin = 0;

  // Determine league average volume benchmark
  const leagueAvg =
    leagueAvgVolume !== undefined && Number.isFinite(leagueAvgVolume)
      ? leagueAvgVolume
      : (DEFAULT_LEAGUE_AVG_VOLUME[position] ?? 5.0);

  // Position-specific target volume benchmark (e.g. RB 18 touches, WR 7 targets, TE 6 targets)
  const targetBenchmark = getTargetVolumeBenchmark(position);
  const targetVolume = targetBenchmark?.value ?? 0;

  // Determine volume scaling boundaries (smaller subtle volume bars)
  const maxVolume = Math.max(
    ...series.map((s) => s.volume ?? 0),
    leagueAvg * 1.25,
    targetVolume * 1.15,
    5,
  );
  const volumeMaxHeight = plotHeight * 0.22;
  const avgLineY = padTop + plotHeight - ((leagueAvg / maxVolume) * volumeMaxHeight);
  const targetLineY =
    targetVolume > 0
      ? padTop + plotHeight - ((targetVolume / maxVolume) * volumeMaxHeight)
      : null;

  // Prevent collision between league average label and target benchmark label if they are vertically close
  let avgLabelY = avgLineY - 4;
  let targetLabelY = targetLineY !== null ? targetLineY - 4 : 0;
  if (targetLineY !== null && Math.abs(avgLineY - targetLineY) < 14) {
    if (targetLineY < avgLineY) {
      targetLabelY = targetLineY - 4;
      avgLabelY = avgLineY + 11;
    } else {
      avgLabelY = avgLineY - 4;
      targetLabelY = targetLineY + 11;
    }
  }

  // Coordinate mapping functions
  const xCount = series.length + (expected ? 1 : 0);
  const getX = (index: number) => {
    if (xCount === 1) return padLeft + plotWidth / 2;
    return padLeft + (index / (xCount - 1)) * plotWidth;
  };

  const getY = (val: number) => {
    const clamped = Math.max(yMin, Math.min(yMax, val));
    return padTop + plotHeight - ((clamped - yMin) / (yMax - yMin)) * plotHeight;
  };

  const getVolumeHeight = (vol: number) => {
    return (vol / maxVolume) * volumeMaxHeight;
  };

  // Build SVG path strings for raw points, Fast MA curve, and Slow MA curve
  const pointsPath = series
    .map((s, i) => `${i === 0 ? "M" : "L"} ${getX(i)} ${getY(s.points)}`)
    .join(" ");

  const fastMaPath = series
    .map((s, i) => `${i === 0 ? "M" : "L"} ${getX(i)} ${getY(s.fastMA)}`)
    .join(" ");

  const slowMaPath = series
    .map((s, i) => `${i === 0 ? "M" : "L"} ${getX(i)} ${getY(s.slowMA)}`)
    .join(" ");

  // Fast MA area fill path closed along the bottom baseline
  const areaFillPath = `${fastMaPath} L ${getX(series.length - 1)} ${padTop + plotHeight} L ${getX(0)} ${padTop + plotHeight} Z`;

  // Y-axis grid tick marks (4 intervals)
  const yTicks = [0, yMax * 0.33, yMax * 0.66, yMax];

  return (
    <div className="player-stock-chart-container" role="region" aria-label={`Performance stock trend chart for ${playerName}`}>
      {/* Legend and active status strip */}
      <div className="stock-chart-header">
        <div className="stock-chart-legend">
          <span className="legend-item fast-ma">
            <span className="legend-swatch solid" />
            Fast MA (2-game)
          </span>
          <span className="legend-item slow-ma">
            <span className="legend-swatch dashed" />
            Slow MA (5-game)
          </span>
          <span className="legend-item raw-pts">
            <span className="legend-swatch dotted" />
            Points
          </span>
          <span className="legend-item volume">
            <span className="legend-swatch hollow" />
            {position === "QB" ? "Pass Att." : "Touches"}
          </span>
          {leagueAvg > 0 && (
            <span className="legend-item league-avg">
              <span className="legend-swatch dashed-gold" />
              Lg Avg ({leagueAvg.toFixed(1)})
            </span>
          )}
          {targetBenchmark && (
            <span className="legend-item target-benchmark">
              <span className="legend-swatch dashed-blue" />
              {targetBenchmark.label}
            </span>
          )}
          {expected && <span className="legend-item" style={{ color: "var(--gd-model)" }}><span className="legend-swatch" style={{ width: 8, height: 8, flex: "none", border: "2px solid var(--gd-model)", borderRadius: "50%", background: "transparent" }} />Expected (MPPG)</span>}
        </div>
        {latest && (
          <div className={`stock-status-badge ${latest.tone}`}>
            {latest.badge} · {latest.label}
          </div>
        )}
      </div>

      {/* SVG Stock Chart Visual Canvas */}
      <div className="stock-chart-svg-wrap">
        <svg
          ref={svg}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="player-stock-svg"
          preserveAspectRatio="xMidYMid meet"
          onMouseLeave={() => setActivePoint(null)}
        >
          <defs>
            {/* Linear gradient fill under the Fast MA line */}
            <linearGradient id={`gradient-${chartId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--gd-ink)" stopOpacity="0.14" />
              <stop offset="100%" stopColor="var(--gd-ink)" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Horizontal grid lines and Y-axis scale values */}
          {yTicks.map((tick, i) => (
            <g key={i}>
              <line
                x1={padLeft}
                y1={getY(tick)}
                x2={svgWidth - padRight}
                y2={getY(tick)}
                className="stock-grid-line"
              />
              <text
                x={padLeft - 8}
                y={getY(tick) + 4}
                className="stock-axis-label"
                textAnchor="end"
              >
                {Math.round(tick)}
              </text>
            </g>
          ))}

          {/* Gold-dashed lightly visible league average volume baseline across the whole chart */}
          {leagueAvg > 0 && (
            <g className="stock-league-avg-group">
              <line
                x1={padLeft}
                y1={avgLineY}
                x2={svgWidth - padRight}
                y2={avgLineY}
                className="stock-league-avg-line"
              />
              <text
                x={svgWidth - padRight - 4}
                y={avgLabelY}
                className="stock-league-avg-label"
                textAnchor="end"
              >
                Lg Avg ({leagueAvg.toFixed(1)})
              </text>
            </g>
          )}

          {/* Blue-dashed target volume benchmark line (e.g. 18 Touches for RB, 7 Targets for WR) */}
          {targetBenchmark && targetLineY !== null && (
            <g className="stock-target-vol-group">
              <line
                x1={padLeft}
                y1={targetLineY}
                x2={svgWidth - padRight}
                y2={targetLineY}
                className="stock-target-vol-line"
              />
              <text
                x={svgWidth - padRight - 4}
                y={targetLabelY}
                className="stock-target-vol-label"
                textAnchor="end"
              >
                {targetBenchmark.label}
              </text>
            </g>
          )}

          {/* Smaller hollow volume bars at the bottom representing touches/opportunities */}
          {series.map((s, i) => {
            const barWidth = Math.max(plotWidth / (series.length * 3.8), 6);
            const x = getX(i) - barWidth / 2;
            const barH = getVolumeHeight(s.volume ?? 0);
            const y = padTop + plotHeight - barH;
            return (
              <rect
                key={`vol-${s.week}`}
                x={x}
                y={y}
                width={barWidth}
                height={barH}
                rx={2}
                className="stock-volume-bar"
              />
            );
          })}

          {/* Gradient area fill under Fast MA */}
          <path d={areaFillPath} fill={`url(#gradient-${chartId})`} className="stock-area-fill" />

          {/* Raw points dotted line and data nodes */}
          <path d={pointsPath} className="stock-points-line" />
          {series.map((s, i) => (
            <circle
              key={`pt-${s.week}`}
              cx={getX(i)}
              cy={getY(s.points)}
              r={3}
              className="stock-point-node"
            />
          ))}

          {/* Slow MA baseline dashed anchor curve */}
          <path d={slowMaPath} className="stock-slow-ma-line" />

          {/* Fast MA primary responsive momentum curve */}
          <path d={fastMaPath} className="stock-fast-ma-line" />

          {expected && (() => {
            const x1 = getX(series.length - 1), x2 = getX(series.length), last = series[series.length - 1];
            const pointLabelY = Math.max(12, Math.min(getY(expected.points), getY(expected.fastMA), getY(expected.slowMA)) - 11);
            return <>
              <path d={`M ${x1} ${getY(last.slowMA)} L ${x2} ${getY(expected.slowMA)}`} className="stock-expected-slow-line" fill="none" stroke="var(--gd-model)" strokeWidth="2" strokeDasharray="8 6" strokeLinecap="round" />
              <path d={`M ${x1} ${getY(last.fastMA)} L ${x2} ${getY(expected.fastMA)}`} className="stock-expected-fast-line" fill="none" stroke="var(--gd-model)" strokeWidth="3" strokeLinecap="round" />
              <path d={`M ${x1} ${getY(last.points)} L ${x2} ${getY(expected.points)}`} className="stock-expected-points-line" fill="none" stroke="var(--gd-model)" strokeWidth="1.8" strokeDasharray="2 5" strokeLinecap="round" />
              <circle cx={x2} cy={getY(expected.slowMA)} r="3.5" fill="var(--gd-surface)" stroke="var(--gd-model)" strokeWidth="2" />
              <circle cx={x2} cy={getY(expected.fastMA)} r="3.5" fill="var(--gd-surface)" stroke="var(--gd-model)" strokeWidth="2" />
              <circle cx={x2} cy={getY(expected.points)} r="5" fill="var(--gd-surface)" stroke="var(--gd-model)" strokeWidth="2" />
              <text x={x2} y={pointLabelY} fill="var(--gd-model)" fontSize="12" fontWeight="700" textAnchor="middle">{expected.points.toFixed(1)}</text>
            </>;
          })()}

          {/* X-axis week indicators along bottom baseline */}
          {series.map((s, i) => (
            <text
              key={`lbl-${s.week}`}
              x={getX(i)}
              y={svgHeight - 10}
              className="stock-week-label"
              textAnchor="middle"
            >
              W{s.week}
            </text>
          ))}
          {expected && <text x={getX(series.length)} y={svgHeight - 10} className="stock-week-label" style={{ fill: "var(--gd-model)" }} textAnchor="middle">W{expected.week}</text>}

          {/* Interactive hover crosshair and nodes */}
          {activePoint && (
            <g className="stock-interactive-overlay">
              {(() => {
                const idx = series.findIndex((p) => p.week === activePoint.week);
                const point = activeExpected ? expected : series[idx];
                if (!point) return null;
                const x = getX(activeExpected ? series.length : idx);
                return (
                  <>
                    <line
                      x1={x}
                      y1={padTop}
                      x2={x}
                      y2={padTop + plotHeight}
                      className="stock-crosshair-line"
                    />
                    <circle
                      cx={x}
                      cy={getY(point.fastMA)}
                      r={5}
                      className="stock-focus-node fast"
                    />
                    <circle
                      cx={x}
                      cy={getY(point.slowMA)}
                      r={4}
                      className="stock-focus-node slow"
                    />
                  </>
                );
              })()}
            </g>
          )}

          {/* Invisible interactive hover targets centered on data points */}
          {series.map((s, i) => {
            const x = getX(i) - 18;
            const yMinPt = Math.min(getY(s.points), getY(s.fastMA), getY(s.slowMA)) - 16;
            const yMaxPt = Math.max(getY(s.points), getY(s.fastMA), getY(s.slowMA)) + 16;
            const targetY = Math.max(padTop, yMinPt);
            const targetHeight = Math.max(36, yMaxPt - yMinPt);
            return (
              <rect
                key={`hit-${s.week}`}
                x={x}
                y={targetY}
                width={36}
                height={targetHeight}
                rx={18}
                fill="transparent"
                onMouseEnter={() => setActivePoint(s)}
                onMouseLeave={() => setActivePoint(null)}
                onTouchStart={() => setActivePoint(s)}
                className="stock-hit-area"
              />
            );
          })}
          {expected && (() => {
            const yMinPt = Math.min(getY(expected.points), getY(expected.fastMA), getY(expected.slowMA)) - 16;
            const yMaxPt = Math.max(getY(expected.points), getY(expected.fastMA), getY(expected.slowMA)) + 16;
            return <rect key={`hit-${expected.week}`} x={getX(series.length) - 18} y={Math.max(padTop, yMinPt)} width={36} height={Math.max(36, yMaxPt - yMinPt)} rx={18} fill="transparent" onMouseEnter={() => setActivePoint(expected)} onMouseLeave={() => setActivePoint(null)} onTouchStart={() => setActivePoint(expected)} className="stock-hit-area" />;
          })()}
        </svg>

        {/* Floating tooltip inspection card anchored dynamically to the hovered data point */}
        {activePoint && (() => {
          const activeIndex = series.findIndex((p) => p.week === activePoint.week);
          if (!activeExpected && activeIndex < 0) return null;
          const activePast = activePoint as PlayerTrendPoint;
          const x = getX(activeExpected ? series.length : activeIndex);
          const targetY = Math.min(getY(activePoint.points), getY(activePoint.fastMA));
          const isNearTop = targetY < 80;
          const isNearLeft = x < svgWidth * 0.25;
          const isNearRight = x > svgWidth * 0.75;
          const transX = isNearRight ? "-85%" : isNearLeft ? "-15%" : "-50%";
          const transY = isNearTop ? "16px" : "calc(-100% - 12px)";
          const tooltipStyle: React.CSSProperties = {
            left: `${(x / svgWidth) * 100}%`,
            top: `${(targetY / svgHeight) * 100}%`,
            transform: `translate(${transX}, ${transY})`,
          };
          return (
            <div className="stock-tooltip-popover" style={tooltipStyle}>
              <div className="tooltip-week-title">Week {activePoint.week}{activeExpected ? ", expected" : ""}</div>
              {activeExpected ? <>
                <div className="tooltip-stat-row"><span className="tooltip-label">Points (MPPG):</span><strong>{activePoint.points.toFixed(1)}</strong></div>
                <div className="tooltip-stat-row"><span className="tooltip-label">Fast MA would be:</span><span>{activePoint.fastMA.toFixed(1)}</span></div>
                <div className="tooltip-stat-row"><span className="tooltip-label">Slow MA would be:</span><span>{activePoint.slowMA.toFixed(1)}</span></div>
              </> : <>
              <div className="tooltip-stat-row">
                <span className="tooltip-label">Points:</span>
                <strong>{activePoint.points.toFixed(1)}</strong>
              </div>
              <div className="tooltip-stat-row">
                <span className="tooltip-label">Fast MA (2G):</span>
                <span>{activePoint.fastMA.toFixed(1)}</span>
              </div>
              <div className="tooltip-stat-row">
                <span className="tooltip-label">Slow MA (5G):</span>
                <span>{activePoint.slowMA.toFixed(1)}</span>
              </div>
              {position === "QB" ? <>
                <div className="tooltip-stat-row"><span className="tooltip-label">Pass Att:</span><span>{activePast.volume === null ? "—" : Math.round(activePast.volume)}</span></div>
                <div className="tooltip-stat-row"><span className="tooltip-label">Carries:</span><span>{activePast.carries ?? "—"}</span></div>
              </> : ["RB", "WR", "TE"].includes(position) ? <>
                <div className="tooltip-stat-row"><span className="tooltip-label">Carries:</span><span>{activePast.carries ?? "—"}</span></div>
                <div className="tooltip-stat-row"><span className="tooltip-label">Targets:</span><span>{activePast.targets ?? "—"}</span></div>
                <div className="tooltip-stat-row"><span className="tooltip-label">Catches:</span><span>{activePast.catches ?? "—"}</span></div>
              </> : null}
              </>}
            </div>
          );
        })()}
      </div>
      {expected && <span className="visually-hidden">Week {expected.week}, expected: {expected.points.toFixed(1)} points, Fast MA {expected.fastMA.toFixed(1)}, Slow MA {expected.slowMA.toFixed(1)}.</span>}
    </div>
  );
}
