import { Fragment, useId, useState, type CSSProperties } from "react";
import {
  challengerBars, shortName, signedPoints, type FundamentalStat, type HeadToHead, type LeadBar, type StarterComparisons,
} from "../../domain/fundamentals";
import { Chip } from "../../ui/primitives";

const CLOSE_CALL_NOTE = "MPPG and the fundamentals pick different players. Close calls are near coin flips; lineups keep using MPPG.";
const total = (x: number | null) => (x === null ? "—" : x.toFixed(1));
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

function StatList({ name, stats }: { name: string; stats: FundamentalStat[] }) {
  return (
    <div>
      <b>{name}</b>
      {stats.length === 0 ? <p className="gd-muted">Nothing applies this week.</p> : (
        <ul>
          {stats.map((s) => (
            <li key={s.key}>
              <span>{s.label}</span>
              <span>{s.value}{s.rank && <small> · {s.rank}</small>} <b>{signedPoints(s.points)}</b></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Head-to-head as edge bars (approved design B): both verdicts, one bar per group toward whoever has the edge, a
// one-line reason, then Plays and Trend. A group's bar opens both players' stats for that group.
// "sides" puts each player's edge on his own side, the first player on the left (Versus and the Swap finder). Without it
// the first player's edge points right, like his lead in This week's ladder above it.
export function HeadToHeadView({ h2h, sides = false }: { h2h: HeadToHead; sides?: boolean }) {
  const [open, setOpen] = useState<string[]>([]);
  const id = useId();
  const { a, b, fundamentals: f, mppg } = h2h;
  const [sa, sb] = [shortName(a.name), shortName(b.name)];
  const [left, right] = sides ? (["a", "b"] as const) : (["b", "a"] as const), last = { a: sa, b: sb };
  const toggle = (name: string) => setOpen((now) => (now.includes(name) ? now.filter((x) => x !== name) : [...now, name]));
  return (
    <section className="gd-h2h" aria-label={`Head-to-head: ${a.name} v ${b.name}`}>
      {h2h.closeCall && <p className="gd-h2h-close"><Chip tone="warning">Close call</Chip> {CLOSE_CALL_NOTE}</p>}
      {h2h.missing && <p className="gd-muted">{h2h.missing}</p>}
      <div className="gd-h2h-verdicts">
        <div className="gd-h2h-verdict" data-kind="fundamentals" data-winner={f.better === "a" || f.better === "b" ? f.better : undefined}>
          <small>Fundamentals</small>
          <b>{f.text ?? "—"}</b>
          <span>{total(f.a)} v {total(f.b)}</span>
        </div>
        <div className="gd-h2h-verdict" data-kind="mppg">
          <small>MPPG</small>
          <b>{mppg.text ?? "—"}</b>
          <span>{total(mppg.a)} v {total(mppg.b)}{mppg.odds && <> · {mppg.odds}</>}</span>
        </div>
      </div>
      {h2h.groups.length > 0 && (
        <div className="gd-h2h-edges">
          <p className="gd-h2h-sides" aria-hidden="true"><span data-side={left}>◀ {last[left]}'s edge</span><span data-side={right}>{last[right]}'s edge ▶</span></p>
          {h2h.groups.map((g) => {
            const shown = open.includes(g.name);
            const who = g.toward === "a" ? `${sa}'s edge` : g.toward === "b" ? `${sb}'s edge` : "even";
            return (
              <Fragment key={g.name}>
                <button
                  type="button" className="gd-h2h-edge" aria-expanded={shown} aria-controls={`${id}-${g.name}`}
                  aria-label={`${g.name}: ${who}${g.toward === "even" ? "" : ` by ${Math.abs(g.edge).toFixed(1)}`}`} onClick={() => toggle(g.name)}
                >
                  <span className="gd-h2h-edge-name">{g.name}</span>
                  <span className="gd-h2h-edge-half" data-half="left" data-side={left}>{g.toward === left && <i style={{ width: pct(g.share) }} />}</span>
                  <span className="gd-h2h-edge-half" data-half="right" data-side={right}>{g.toward === right && <i style={{ width: pct(g.share) }} />}</span>
                  <b className="gd-h2h-edge-value" data-side={sides ? g.toward : undefined}>{g.toward === "even" ? "0.0" : sides ? Math.abs(g.edge).toFixed(1) : signedPoints(g.edge)}</b>
                </button>
                {shown && (
                  <div className="gd-h2h-pair" id={`${id}-${g.name}`}><StatList name={a.name} stats={g.aStats} /><StatList name={b.name} stats={g.bStats} /></div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}
      {h2h.reason && <p className="gd-h2h-reason">{h2h.reason}</p>}
      <dl className="gd-h2h-facts">
        <dt>Plays</dt><dd>{sa}: {h2h.plays.a ?? "—"} · {sb}: {h2h.plays.b ?? "—"}</dd>
        {(h2h.since.a || h2h.since.b) && <><dt>Trend</dt><dd>{h2h.since.a && <span>{sa}: {h2h.since.a}</span>}{h2h.since.b && <span>{sb}: {h2h.since.b}</span>}</dd></>}
      </dl>
    </section>
  );
}

function LeadTrack({ bar, zero, kind }: { bar: LeadBar; zero: number; kind: "fundamentals" | "mppg" }) {
  const style = { "--zero": pct(zero) } as CSSProperties;
  return (
    <span className="gd-h2h-lead" data-kind={kind} style={style}>
      <span className="gd-h2h-lead-track">
        {bar.width > 0 && <i data-side={bar.toward === "b" ? "b" : "a"} style={{ left: pct(bar.left), width: pct(bar.width) }} />}
      </span>
      <b>{bar.lead === null ? "—" : signedPoints(bar.lead)}</b>
    </span>
  );
}

// A starter's challengers on This week (approved design B): bench players first, then the top free agents, each with
// the starter's lead by the fundamentals and by MPPG; tapping one opens the head-to-head under it.
export function StarterCompare({ name, item }: { name: string; item: StarterComparisons }) {
  const [shown, setShown] = useState<string | null>(null);
  const id = useId();
  const scale = challengerBars(item.comparisons);
  const starter = shortName(name);
  return (
    <div className="gd-h2h-panel" role="region" aria-label={`${name} head-to-heads`}>
      {item.since && <p className="gd-h2h-trend">{item.since}</p>}
      {item.comparisons.length === 0 ? <p className="gd-muted">No bench player or free agent has fundamentals for this spot.</p> : (
        <div className="gd-h2h-ladder">
          <p className="gd-h2h-ladder-head"><span>Who could start instead</span><span>{starter}'s lead</span></p>
          <p className="gd-h2h-legend" aria-hidden="true"><span data-kind="fundamentals">Fundamentals</span><span data-kind="mppg">MPPG</span></p>
          {item.comparisons.map((c, i) => {
            const open = shown === c.opponent.id;
            const row = scale.rows[i];
            return (
              <Fragment key={c.opponent.id}>
                <button
                  type="button" className="gd-h2h-challenger" data-close={c.h2h.closeCall ? "1" : undefined} aria-expanded={open}
                  aria-controls={`${id}-${c.opponent.id}`} onClick={() => setShown(open ? null : c.opponent.id)}
                  aria-label={`v ${c.opponent.name} (${c.source}). Fundamentals: ${c.h2h.fundamentals.text ?? "—"}. MPPG: ${c.h2h.mppg.text ?? "—"}.${c.h2h.closeCall ? " Close call." : ""}`}
                >
                  <span className="gd-h2h-who"><b>{c.opponent.name}</b><small>{c.source}</small>{c.h2h.closeCall && <Chip tone="warning">Close call</Chip>}</span>
                  <span className="gd-h2h-leads">
                    <LeadTrack bar={row.fundamentals} zero={scale.zero} kind="fundamentals" />
                    <LeadTrack bar={row.mppg} zero={scale.zero} kind="mppg" />
                  </span>
                </button>
                {open && <div className="gd-h2h-item" id={`${id}-${c.opponent.id}`}><HeadToHeadView h2h={c.h2h} /></div>}
              </Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
