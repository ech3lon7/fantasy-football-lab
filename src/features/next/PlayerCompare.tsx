import type { CSSProperties } from "react";
import { playerCompare, type CompareRow, type CompareWeek } from "../../domain/view/player-compare";
import type { Model } from "../../domain/valuation";
import { staggerIndex } from "../../ui/motion";

// A place on a row's bar, 0 left to 1 right, 8px in from each end.
const at = (n: number) => `calc(${n * 100}% + ${8 - 16 * n}px)`;
const order = (i: number) => ({ "--i": staggerIndex(i) }) as CSSProperties;

function Weeks({ weeks, average, spoken }: { weeks: CompareWeek[]; average: number | null; spoken: string }) {
  const max = Math.max(...weeks.map((w) => w.points ?? 0), average ?? 0);
  const height = (points: number) => `${(points / max) * 100}%`;
  return (
    <div className="gd-cmp-weeks">
      <div className="gd-cmp-bars" aria-hidden="true">
        {weeks.map((w, i) => w.points === null
          ? <span key={w.week} className="gd-cmp-none">–</span>
          : <i key={w.week} className="m-draw-y" data-above={w.above} style={{ ...order(i), height: w.points > 0 ? height(w.points) : "2px" }} />)}
        {average !== null && average > 0 && <span className="gd-cmp-average" style={{ bottom: height(average) }} />}
      </div>
      <div className="gd-cmp-axis" aria-hidden="true">
        <span>Week 1</span>
        {average !== null && <span>Average {average.toFixed(1).replace("-", "−")}</span>}
        <span>Week {weeks[weeks.length - 1].week}</span>
      </div>
      <span className="visually-hidden">{spoken}</span>
    </div>
  );
}

function Bar({ row, dot }: { row: CompareRow; dot: number }) {
  const low = row.before === null ? 0 : Math.min(row.before, dot), span = row.before === null ? 0 : Math.abs(dot - row.before);
  return (
    <div className="gd-cmp-bar" data-tone={row.tone} aria-hidden="true">
      <span className="gd-cmp-track" />
      {row.marks.map((mark, i) => <span key={i} className="gd-cmp-mark" style={{ left: at(mark) }} />)}
      {row.line !== null && <span className="gd-cmp-line" style={{ left: at(row.line) }} />}
      {row.before !== null && <span className="gd-cmp-link" style={{ left: at(low), width: `calc(${span * 100}% - ${span * 16}px)` }} />}
      {row.before !== null && <span className="gd-cmp-before" style={{ left: at(row.before) }} />}
      <span className="gd-cmp-dot" style={{ left: at(dot) }} />
    </div>
  );
}

// The Numbers tab's "How he compares" panel. Every number, rank, colour and place comes from the domain.
export function PlayerCompare({ m, id }: { m: Model; id: string }) {
  const card = playerCompare(m, id);
  if (!card) return null;
  return (
    <section className="gd-cmp" aria-label="How he compares">
      <h3>How he compares</h3>
      <div className="gd-cmp-top">
        <div>
          <div className="gd-cmp-headline">{card.headline}</div>
          {card.detail && <div className="gd-cmp-detail">{card.detail}</div>}
        </div>
        {card.weeks.length > 0 && <Weeks weeks={card.weeks} average={card.average} spoken={card.weeksSpoken} />}
      </div>
      {card.rows.map((row, i) => (
        <div key={row.key} className="gd-cmp-row m-fade" style={order(i)}>
          <div aria-hidden="true">
            <b>{row.label}</b>
            <small>{row.sub}</small>
          </div>
          {row.dot !== null && <Bar row={row} dot={row.dot} />}
          <div className="gd-cmp-value" data-wide={row.rank === null} aria-hidden="true">
            <strong>{row.display ?? "—"}</strong>
            <small>{row.rank ?? row.reason}</small>
          </div>
          <span className="visually-hidden">{row.spoken}</span>
        </div>
      ))}
      <div className="gd-cmp-key">
        <span>Lower</span>
        <span>{card.key}</span>
        <span>Higher</span>
      </div>
    </section>
  );
}
