import { signedPoints } from "../../../domain/fundamentals";
import type { VersusBoard, VersusGroup } from "../../../domain/view/versus";
import { PlayerPhoto } from "../../../ui/PlayerPhoto";
import { columnsStyle, orderStyle } from "./VersusPanels";
import { ringStyle } from "./VersusMotion";

export function VersusRoleTeam({ board }: { board: VersusBoard }) {
  return <section className="gd-vs-section gd-vs-role-team" aria-label="Role and team points">
    <h3>Role and team points</h3>
    <div className="gd-vs-columns" style={columnsStyle(board.players.length)}>
      {board.players.map((p, i) => <div key={p.id} className="gd-vs-role" style={orderStyle(i)}>
        <span className="gd-vs-badge" data-tier={p.role?.tier ?? "plain"}>
          {p.role && <small>{p.pos}</small>}<b>{p.role?.rank ?? "—"}</b>
          <i className="gd-vs-shine" aria-hidden="true" />
        </span>
        <span>{p.role ? p.label + "'s role" : "No role rank"}</span>
        <strong>{p.role?.best ? "Best role" : "\u00a0"}</strong>
      </div>)}
      {board.players.map((p, i) => <div key={p.id} className="gd-vs-team" style={orderStyle(i)}>
        <b className="gd-vs-scoreboard">{p.team ? p.team.points.toFixed(1) : "—"}</b>
        <span>{p.team ? p.team.caption + ", " + p.team.rank : "No betting line"}</span>
        <strong>{p.team?.best ? p.pos === "D/ST" ? "Fewest points" : "Most points" : "\u00a0"}</strong>
      </div>)}
    </div>
  </section>;
}

function GroupCard({ group, board, open, toggle }: {
  group: VersusGroup; board: VersusBoard; open: boolean; toggle: () => void;
}) {
  const players = new Map(board.players.map((p) => [p.id, p])), beat = players.get(board.beat)!;
  // With two players the key above names both sides, so a row carries no player of its own.
  const pair = group.lanes.length === 1;
  const descriptions = group.lanes.map((lane) => {
    const label = players.get(lane.id)!.label;
    return label + (lane.toward === null ? " no fundamentals" : lane.toward === "even" ? " even" :
      (lane.toward === "other" ? " ahead by " : " behind by ") + lane.edge!.toFixed(1));
  });
  const chevron = <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={open ? "M3 10.5l5-5 5 5" : "M3 5.5l5 5 5-5"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  return <div className="gd-vs-group">
    <button type="button" className="gd-vs-group-head" aria-expanded={open}
      aria-label={group.name + ": " + descriptions.join(", ")} onClick={toggle}>
      {!pair && <span className="gd-vs-group-title"><b>{group.name}</b>{chevron}</span>}
      {group.lanes.map((lane) => {
        const p = players.get(lane.id)!;
        const leader = lane.toward === "beat" ? beat.label : lane.toward === "other" ? p.label : null;
        return <span className="gd-vs-lane" data-pair={pair} key={lane.id}>
          {pair ? <b>{group.name}</b> : <>
            <span className="gd-vs-lane-photo"><PlayerPhoto player={{ id: p.id, name: p.name, pos: p.pos, nfl: p.nfl }} size={28} /></span>
            <span className="gd-vs-lane-label">{p.label}</span>
          </>}
          <span className="gd-vs-track" aria-hidden="true">
            <i data-toward="beat" style={{ transform: "scaleX(" + (lane.toward === "beat" ? lane.share : 0) + ")" }} />
            <i data-toward="other" style={{ transform: "scaleX(" + (lane.toward === "other" ? lane.share : 0) + ")" }} />
          </span>
          <span className="gd-vs-lane-number" data-toward={lane.toward ?? undefined}>{leader && <small>{leader}</small>}<b>{lane.edge === null ? "—" : lane.edge.toFixed(1)}</b></span>
          {pair && chevron}
        </span>;
      })}
    </button>
    {open && (group.stats.length ? <table className="gd-vs-table">
      <thead><tr><th scope="col">This week</th>{board.players.map((p) => <th scope="col" key={p.id}>{p.label}</th>)}</tr></thead>
      <tbody>{group.stats.map((s) => <tr key={s.key}>
        <th scope="row">{s.label}</th>
        {s.cells.map((c, i) => <td key={board.players[i].id}>{c ? <>
          {c.value && <b>{c.value}</b>}{c.rank && <small>{c.rank}</small>}<strong>{signedPoints(c.points)}</strong>
        </> : "—"}</td>)}
      </tr>)}</tbody>
    </table> : <p className="gd-vs-muted">Nothing applies this week.</p>)}
  </div>;
}

export function VersusFundamentals({ board, notice, usable, open, toggle }: {
  board: VersusBoard; notice: string | null; usable: boolean; open: Set<string>; toggle: (name: string) => void;
}) {
  const beat = board.players.find((p) => p.beat)!, others = board.players.filter((p) => !p.beat);
  return <section className="gd-vs-section gd-vs-fundamentals" aria-label="Fundamentals">
    <h3>Fundamentals</h3>
    {notice && <p className="gd-vs-muted">{notice}</p>}
    {!usable ? !notice && <p className="gd-vs-muted">No fundamentals this week.</p> : <>
      <div className="gd-vs-columns gd-vs-rings" style={columnsStyle(board.players.length)}>
        {board.players.map((p, i) => <div key={p.id} className="gd-vs-ring" style={orderStyle(i)}>
          <span className="gd-vs-ring-face" style={ringStyle(p.fundamentals?.ring ?? 0)}>
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="42" pathLength="1" className="gd-vs-ring-track" />
              {p.fundamentals && <circle cx="50" cy="50" r="42" pathLength="1" className="gd-vs-ring-fill"
                strokeDasharray="1" strokeDashoffset={1 - p.fundamentals.ring} />}
            </svg>
            <b>{p.fundamentals ? p.fundamentals.total.toFixed(1) : "—"}</b>
          </span>
          <span>{p.label}</span>
          <strong data-toward={p.fundamentals?.toward ?? undefined}>{p.beat ? "To beat" : p.fundamentals?.gap ?? "—"}</strong>
        </div>)}
      </div>
      {board.groups.length > 0 && <>
        <div className="gd-vs-key"><span>◀ {beat.label}'s edge</span><span>{others.length === 1 ? others[0].label : "The other player"}'s edge ▶</span></div>
        <div className="gd-vs-groups" data-pair={others.length === 1}>{board.groups.map((g) =>
          <GroupCard key={g.name} group={g} board={board} open={open.has(g.name)} toggle={() => toggle(g.name)} />)}</div>
      </>}
      <p className="gd-vs-muted">Numbers are points. Tap a group to see every stat behind it, with each player's rank and the points it adds.</p>
      <ul className="gd-vs-readings">{board.players.map((p) => <li key={p.id}>
        <b>{p.label}</b>{" "}{p.beat ? "is the player to beat." : <>
          {p.reading && "v " + beat.label + ": " + p.reading + "."}
          {p.reason && " " + p.reason}
        </>}
        {p.plays && <span> Plays: {p.plays}.</span>}{p.since && <span> Trend: {p.since}</span>}
      </li>)}</ul>
    </>}
  </section>;
}

export function VersusNumbers({ board, open, toggle }: { board: VersusBoard; open: boolean; toggle: () => void }) {
  return <section className="gd-vs-section gd-vs-numbers">
    <button type="button" aria-expanded={open} onClick={toggle}>{open ? "Hide all numbers" : "Show all numbers"}</button>
    {open && <>
      <table className="gd-vs-table">
        <thead><tr><th scope="col">Number</th>{board.players.map((p) => <th scope="col" key={p.id}>{p.label}</th>)}</tr></thead>
        <tbody>{board.numbers.map((row) => <tr key={row.label}><th scope="row">{row.label}</th>
          {row.cells.map((cell, i) => <td key={board.players[i].id} data-best={cell.best}>{cell.text ?? "—"}</td>)}
        </tr>)}</tbody>
      </table>
      <p className="gd-vs-muted">Higher is better on every row. A dash means the value is unavailable, not zero.</p>
    </>}
  </section>;
}
