import { num } from "../../domain/contracts";
import { playedHistory } from "../../domain/opportunity";
import { allNumbers } from "../../domain/view/player-compare";
import type { Provenance } from "../../domain/view/player-card";
import type { Model, Player } from "../../domain/valuation";
import { fmt, Signal } from "../../ui/components";

const glyph: Record<Provenance, string> = { fact: "●", espn: "◆", model: "▲" };
const source: Record<Provenance, string> = { fact: "recorded", espn: "from ESPN", model: "worked out by the app" };

// The Numbers tab's drawer: every number once, the games, the missing ones, the notes and the imported fields.
export function AllNumbers({ m, p }: { m: Model; p: Player }) {
  const numbers = allNumbers(m, p.id);
  if (!numbers) return null;
  const scores = playedHistory(m.dataset).get(p.id) ?? [];
  return (
    <details className="gd-an">
      <summary>All numbers</summary>
      <p className="gd-an-key" aria-hidden="true">● Recorded ◆ ESPN ▲ Worked out by the app</p>
      {numbers.groups.map((g) => (
        <div key={g.title}>
          <h4>{g.title}</h4>
          <dl className="gd-an-grid">
            {g.items.map((x) => (
              <div key={x.label}>
                <dt>
                  <span aria-hidden="true" className={`gd-an-${x.provenance}`}>{glyph[x.provenance]}</span> {x.label}
                  <span className="visually-hidden"> {source[x.provenance]}</span>
                </dt>
                <dd>{x.signal ? <Signal text={x.display!} /> : x.display}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      <details>
        <summary>Game by game</summary>
        {scores.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Week</th>
                  <th>Points</th>
                  <th>Carries</th>
                  <th>Targets</th>
                  <th>Catches</th>
                </tr>
              </thead>
              <tbody>
                {scores.map((r) => (
                  <tr key={num(r.Week)} className="fact">
                    <td>{r.Week}</td>
                    <td>{fmt(r.Points)}</td>
                    {["RushAttempts", "Targets", "Receptions"].map((key) => (
                      <td key={key} className={r[key] == null ? "muted" : "fact"}>
                        {fmt(r[key], 0)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No verified completed-game history available.</p>
        )}
      </details>
      {numbers.unavailable.length > 0 && (
        <details>
          <summary>Not available ({numbers.unavailable.length})</summary>
          <dl className="gd-an-grid">
            {numbers.unavailable.map((x) => (
              <div key={x.label}>
                <dt>{x.label}</dt>
                <dd className="gd-an-missing">— {x.reason}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      <details>
        <summary>Notes</summary>
        {numbers.notes.map((note) => <p key={note}>{note}</p>)}
      </details>
      <details>
        <summary>Raw workbook fields</summary>
        <dl className="gd-an-grid">
          {Object.entries(p.raw).map(([label, value]) => (
            <div key={label} className={value === null ? "muted" : /Project/.test(label) ? "projection" : "fact"}>
              <dt>{label}</dt>
              <dd>{value === null ? "n.a." : String(value)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </details>
  );
}
