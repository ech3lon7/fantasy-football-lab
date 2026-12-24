import { useMemo } from "react";
import type { Model } from "../../domain/valuation";
import { breakdown, type Breakdown, type BreakdownGroup, type BreakdownStat } from "../../domain/view/breakdown";
import { staggerIndex } from "../../ui/motion";
import { useStartCheck } from "./startCheckContext";
import { RankBar } from "./RankBar";

const tone = (points: string) => points.startsWith("+") ? "plus" : points.startsWith("−") ? "minus" : "even";

function Stat({ stat, i }: { stat: BreakdownStat; i: number }) {
  return (
    <div className="gd-nb-row m-fade" style={{ "--i": staggerIndex(i) } as React.CSSProperties}>
      <div className="gd-nb-row-visible" aria-hidden="true">
        <div className="gd-nb-row-label">
          <strong>{stat.label}</strong>
          {stat.value && <span>{stat.value}</span>}
        </div>
        {stat.rank && <RankBar tone={stat.rank.tone} dot={stat.rank.dot} before={stat.rank.before} line={stat.rank.line} marks={stat.rank.marks} />}
        <div className="gd-nb-row-place">
          {stat.rank ? <><strong>{stat.rank.place}</strong><span>of {stat.rank.of}</span></> : <span className="gd-nb-reason">{stat.reason}</span>}
        </div>
      </div>
      <span className="visually-hidden">{stat.spoken}</span>
    </div>
  );
}

function Group({ group, offset }: { group: BreakdownGroup; offset: number }) {
  return (
    <div className="gd-nb-group">
      <div className="gd-nb-group-heading">
        <h4>{group.name}</h4>
        <strong data-tone={tone(group.points)}>{group.points}</strong>
      </div>
      {group.stats.map((stat, i) => <Stat key={stat.key} stat={stat} i={offset + i} />)}
      {group.changes.map((change, i) => (
        <div key={change.key} className="gd-nb-row gd-nb-change m-fade" style={{ "--i": staggerIndex(offset + group.stats.length + i) } as React.CSSProperties}>
          <div className="gd-nb-row-visible" aria-hidden="true">
            <span className="gd-nb-arrow">{change.up ? "▲" : "▼"}</span>
            <div className="gd-nb-change-label"><strong>{change.label}</strong>{change.detail && <span>{change.detail}</span>}</div>
            <strong className="gd-nb-change-points" data-tone={tone(change.points)}>{change.points}</strong>
          </div>
          <span className="visually-hidden">{change.spoken}</span>
        </div>
      ))}
      {!group.stats.length && !group.changes.length && <p className="gd-nb-empty">{group.empty}</p>}
    </div>
  );
}

function Groups({ result }: { result: Breakdown }) {
  let next = 0;
  const rows = result.groups.map((group) => {
    const offset = next;
    next += group.stats.length + group.changes.length;
    return { group, offset };
  });
  const first = rows[0], last = rows[rows.length - 1], middle = rows.slice(1, -1);
  return <div className="gd-nb-groups">
    {first && <Group group={first.group} offset={first.offset} />}
    <div className="gd-nb-middle-groups">{middle.map(({ group, offset }) => <Group key={group.name} group={group} offset={offset} />)}</div>
    {last && <Group group={last.group} offset={last.offset} />}
  </div>;
}

function Content({ result }: { result: Breakdown }) {
  return <>
    <div className="gd-nb-heading">
      <h3 className="gd-nb-title">Fundamentals this week</h3>
      {result.total !== null && <strong className="gd-nb-total">{result.total.toFixed(1)}</strong>}
    </div>
    {result.total === null ? <p className="gd-nb-message">He isn't expected to play this week, so there's no score to break down.</p> : <>
      <p className="gd-nb-average">{result.average} {result.key}</p>
      {result.hasBoth && <div className="gd-nb-key"><span><i className="gd-nb-key-season" aria-hidden="true" />Season</span><span><i className="gd-nb-key-now" aria-hidden="true" />Last 3 games, when both are shown</span></div>}
      <Groups result={result} />
    </>}
  </>;
}

export function NumbersBreakdown({ m, id }: { m: Model; id: string }) {
  const { data, notice } = useStartCheck(m);
  const player = m.byId.get(id);
  const result = useMemo(() => data.fundamentals ? breakdown(m, data.fundamentals, id) : null, [m, data.fundamentals, id]);
  if (!player || !["QB", "RB", "WR", "TE"].includes(player.pos)) return null;
  return (
    <section className="gd-nb-section" aria-label="Fundamentals this week">
      {notice ? <><div className="gd-nb-heading"><h3 className="gd-nb-title">Fundamentals this week</h3></div><p className="gd-nb-message">{notice}</p></>
        : !result ? <><div className="gd-nb-heading"><h3 className="gd-nb-title">Fundamentals this week</h3></div><p className="gd-nb-message">No fundamentals for him this week.</p></>
          : <Content result={result} />}
    </section>
  );
}
