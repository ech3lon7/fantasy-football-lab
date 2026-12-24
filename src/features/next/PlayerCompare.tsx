import { playerCompare } from "../../domain/view/player-compare";
import type { Model } from "../../domain/valuation";
import { staggerIndex } from "../../ui/motion";
import { RankBar } from "./RankBar";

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
      </div>
      {card.rows.map((row, i) => (
        <div key={row.key} className="gd-cmp-row m-fade" style={{ "--i": staggerIndex(i) } as React.CSSProperties}>
          <div aria-hidden="true">
            <b>{row.label}</b>
            <small>{row.sub}</small>
          </div>
          {row.dot !== null && <RankBar tone={row.tone} dot={row.dot} before={row.before} line={row.line} marks={row.marks} />}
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
