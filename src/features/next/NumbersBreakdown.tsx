import { useId, useMemo, useState } from "react";
import { fundamentalsFor } from "../../domain/fundamentals";
import type { Model } from "../../domain/valuation";
import { breakdown, type Breakdown, type BreakdownLine, type BreakdownTile } from "../../domain/view/breakdown";
import { useStartCheck } from "./startCheckContext";

const position = (n: number) => Math.max(0, Math.min(1, n));
const dotLeft = (n: number) => `calc(${n * 100}% + ${7 - 14 * n}px)`;
const tone = (points: string) => points.startsWith("+") ? "plus" : points.startsWith("−") ? "minus" : "even";

function RankBar({ line }: { line: BreakdownLine }) {
  const now = position(line.now!), season = line.season === null ? null : position(line.season);
  const left = season === null ? now : Math.min(now, season), right = season === null ? now : Math.max(now, season);
  return (
    <div className="gd-nb-bar" aria-hidden="true">
      <div className="gd-nb-bar-track"><span /><span /><span /></div>
      {season !== null && <>
        <span className="gd-nb-bar-link" style={{ left: dotLeft(left), width: `calc(${(right - left) * 100}% - ${(right - left) * 14}px)` }} />
        <span className="gd-nb-dot gd-nb-dot-season" style={{ left: dotLeft(season) }} />
      </>}
      <span className="gd-nb-dot gd-nb-dot-now" style={{ left: dotLeft(now) }} />
    </div>
  );
}

function RankKey({ pos, season }: { pos: string; season: boolean }) {
  return (
    <div className="gd-nb-key">
      <span>Worst {pos}</span>
      {season && <span className="gd-nb-key-legend">
        Season<i className="gd-nb-key-season" aria-hidden="true" /><i className="gd-nb-key-link" aria-hidden="true" /><i className="gd-nb-key-now" aria-hidden="true" />Last 3
      </span>}
      <span>Best {pos}</span>
    </div>
  );
}

function Line({ line }: { line: BreakdownLine }) {
  return (
    <div className="gd-nb-line">
      <div className="gd-nb-line-head">
        <div className="gd-nb-line-label">
          <strong>{line.label}</strong>{" "}
          {line.value && <span className="gd-nb-value">{line.value}</span>}
          {line.detail && <div className="gd-nb-detail">{line.detail}</div>}
        </div>
        <div className="gd-nb-line-numbers">
          {line.rank && <span className="gd-nb-rank">{line.rank}</span>}
          <strong className="gd-nb-points" data-tone={tone(line.points)}>{line.points}</strong>
        </div>
      </div>
      {line.now !== null && <RankBar line={line} />}
    </div>
  );
}

function TilePanel({ tile, pos, id }: { tile: BreakdownTile; pos: string; id: string }) {
  const hasBar = tile.lines.some((line) => line.now !== null);
  const hasSeason = tile.lines.some((line) => line.now !== null && line.season !== null);
  const split = Math.ceil(tile.lines.length / 2);
  const columns = tile.lines.length > 1 ? [tile.lines.slice(0, split), tile.lines.slice(split)] : [tile.lines];
  return (
    <div className="gd-nb-panel" id={id}>
      <h4 className="gd-nb-panel-title">{tile.name}</h4>
      {tile.lines.length === 0 ? <p className="gd-nb-empty">{tile.reason}</p> :
        <div className="gd-nb-columns">
          {columns.map((lines, i) => <div className="gd-nb-column" key={i}>
            {hasBar && <div className="gd-nb-column-key"><RankKey pos={pos} season={hasSeason} /></div>}
            {lines.map((line) => <Line key={line.key} line={line} />)}
          </div>)}
        </div>}
      {tile.note && <p className="gd-nb-note">A high rank can cost points when another stat already counts the same thing.</p>}
    </div>
  );
}

function Tiles({ result }: { result: Breakdown }) {
  const [open, setOpen] = useState<string | null>("Role");
  const panelId = useId();
  const selected = result.tiles.find((tile) => tile.name === open);
  return <>
    <div className="gd-nb-tiles">
      {result.tiles.map((tile) => <button
        key={tile.name} type="button" className="gd-nb-tile" data-word={tile.word}
        aria-expanded={open === tile.name} aria-controls={open === tile.name ? panelId : undefined}
        onClick={() => setOpen(open === tile.name ? null : tile.name)}
      >
        <span className="gd-nb-tile-name">{tile.name}</span>
        <span className="gd-nb-tile-score"><span>{tile.word}</span><span>{tile.points}</span></span>
        <span className="gd-nb-tile-reason">{tile.reason}</span>
      </button>)}
    </div>
    {selected && <TilePanel tile={selected} pos={result.pos} id={panelId} />}
  </>;
}

export function NumbersBreakdown({ m, id }: { m: Model; id: string }) {
  const { data, notice } = useStartCheck(m);
  const player = m.byId.get(id), row = data.fundamentals ? fundamentalsFor(data.fundamentals, id) : null;
  const result = useMemo(() => data.fundamentals && row ? breakdown(data.fundamentals, row) : null, [data.fundamentals, row]);
  if (!player || !["QB", "RB", "WR", "TE"].includes(player.pos)) return null;
  return (
    <section className="gd-nb-section" aria-label="Fundamentals this week">
      <div className="gd-nb-heading">
        <div>
          <h3 className="gd-nb-title">Fundamentals this week</h3>
          {!notice && result && result.total !== null && <p className="gd-nb-average">An average {result.pos} scores {result.average.toFixed(1)}</p>}
        </div>
        {!notice && result && result.total !== null && <strong className="gd-nb-total">{result.total.toFixed(1)}</strong>}
      </div>
      {notice ? <p className="gd-nb-message">{notice}</p> : !result ? <p className="gd-nb-message">No fundamentals for him this week.</p>
        : result.total === null ? <p className="gd-nb-message">He isn't expected to play this week, so there's no score to break down.</p>
        : <Tiles key={id} result={result} />}
    </section>
  );
}
