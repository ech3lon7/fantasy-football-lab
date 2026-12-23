import type { VersusBoard } from "../../../domain/view/versus";
import { PlayerPhoto } from "../../../ui/PlayerPhoto";
import { VersusChance } from "./VersusMotion";
import { orderStyle } from "./VersusPanels";

export function VersusField({ board, full, run }: { board: VersusBoard; full: boolean; run: number }) {
  const beat = board.players.find((p) => p.beat)!;
  const other = board.players.find((p) => !p.beat)!;
  const hasField = board.players.some((p) => p.mppg !== null);
  return <section className="gd-vs-section gd-vs-points" aria-label="This week's points">
    <h3>This week's points</h3>
    <p>Each player runs to his MPPG. The pale strip is his floor to ceiling. The yellow line is {beat.label}.</p>
    {hasField ? <>
      <div className="gd-vs-field-grid">
        <div className="gd-vs-field-labels">{board.players.map((p) => <div key={p.id}>
          <b>{p.label}</b><strong>{p.mppg === null ? "—" : p.mppg.toFixed(1)}</strong>
        </div>)}</div>
        <div className="gd-vs-field-wrap" aria-hidden="true">
          <div className="gd-vs-ticks">{board.field.ticks.map((tick) =>
            <span key={tick} style={{ left: tick / board.field.max * 100 + "%" }}>{tick}</span>)}</div>
          <div className="gd-vs-field">
            {board.field.ticks.map((tick) => <i key={tick} className="gd-vs-yard" style={{ left: tick / board.field.max * 100 + "%" }} />)}
            {beat.at !== null && <span className="gd-vs-line-track" style={{ transform: "translateX(" + beat.at * 100 + "%)" }}><i /></span>}
            {board.players.map((p, i) => <div key={p.id} className="gd-vs-field-lane" style={orderStyle(i)}>
              {p.strip && <span className="gd-vs-strip" style={{ left: p.strip.left * 100 + "%", width: p.strip.width * 100 + "%" }} />}
              {p.at !== null && <span className="gd-vs-run" style={{ width: p.at * 100 + "%" }}>
                <span className="gd-vs-field-photo" data-beat={p.beat} style={{ background: p.colors.background }}>
                  <PlayerPhoto player={{ id: p.id, name: p.name, pos: p.pos, nfl: p.nfl }} size="fill" />
                </span>
              </span>}
            </div>)}
          </div>
        </div>
        <div className="gd-vs-field-chances">{board.players.map((p) => <div key={p.id}>
          {p.noMppg !== null ? <><strong>—</strong><small>{p.noMppg}</small></> : p.beat ? board.beatChance === null ? <b>To beat</b> : <>
            <strong><span className="visually-hidden">chance to outscore {other.label} </span><VersusChance chance={board.beatChance} beat={beat.id} run={run} full={full} /></strong>
            <small>To beat</small>
          </> : <>
            <strong>{p.chance === null ? "—" : <><span className="visually-hidden">chance to outscore {beat.label} </span><VersusChance chance={p.chance} beat={beat.id} run={run} full={full} /></>}</strong>
            {p.mppgGap !== null && <small>{p.mppgGap}</small>}
          </>}
        </div>)}</div>
      </div>
      <p className="gd-vs-field-note">{board.beatChance === null ? `The percentage is each player's chance to outscore ${beat.label}. It is an estimate` : "The percentages are each player's chance to outscore the other. They are estimates"} from past scores, not a prediction. Tap another photo to change who they have to beat.</p>
    </> : <p>No one here has an MPPG this week.</p>}
  </section>;
}
