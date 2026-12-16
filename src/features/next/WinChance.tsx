import { useMemo, type JSX } from "react";
import type { Model } from "../../domain/valuation";
import { winChance, winPercent, type WinSide } from "../../domain/win-chance";
import { usePopovers } from "../../ui/popover/PopoverStack";

function Side({ side, round }: { side: WinSide; round: string }) {
  return (
    <section aria-label={side.name}>
      <h3>{side.name}</h3>
      <p>
        <b>{side.expected.toFixed(1)}</b> expected for {round} · <span>normal {side.low.toFixed(1)}–{side.high.toFixed(1)}</span>
      </p>
      <ul>
        {side.recorded !== null && <li><span>Points so far</span><b>{side.recorded.toFixed(1)}</b></li>}
        {side.starters.map((x) => (
          <li key={x.id}><span><small>{x.slot}</small> {x.name}</span><b>{x.value.toFixed(1)}</b></li>
        ))}
        {side.later.map((x) => (
          <li key={x.week}><span>Week {x.week}, by Expected PPG</span><b>{x.expected.toFixed(1)}</b></li>
        ))}
      </ul>
    </section>
  );
}

// The win chance under This week's matchup line; its details open in a popover.
export function WinChanceBar({ m, team, pins, lineupsRaw }: { m: Model; team: string; pins: string[]; lineupsRaw?: string }): JSX.Element | null {
  const popovers = usePopovers();
  const result = useMemo(() => winChance(m, team, pins, lineupsRaw), [m, team, pins, lineupsRaw]);
  if (!result) return null;
  if (result.kind === "unavailable") return <p className="gd-win-none">No win chance: {result.reason}.</p>;
  const { chance, mine, theirs, weeks, saved } = result;
  const round = weeks.length > 1 ? `weeks ${weeks[0]}–${weeks.at(-1)}` : `Week ${weeks[0]}`;
  return (
    <button
      type="button"
      className="gd-win"
      aria-label={`${winPercent(chance)} to win against ${theirs.name}. Show both lineups.`}
      onClick={() =>
        popovers.open({
          title: `${winPercent(chance)} to win · ${round}`,
          width: 640,
          render: () => (
            <div className="gd-win-detail">
              <h2 className="gd-h2">{winPercent(chance)} to win · {round}</h2>
              <div className="gd-win-sides">
                <Side side={mine} round={round} />
                <Side side={theirs} round={round} />
              </div>
              <p className="gd-muted">
                Uses your opponent's best available lineup. Yours is {saved ? "the one you saved on Roster" : "your best one, keeping players you locked on Roster"}. From 10,000 simulated finishes.
              </p>
            </div>
          ),
        })
      }
    >
      <strong>{winPercent(chance)} to win</strong>
      <span className="gd-win-bar" aria-hidden="true"><i style={{ width: `${chance * 100}%` }} /></span>
    </button>
  );
}
