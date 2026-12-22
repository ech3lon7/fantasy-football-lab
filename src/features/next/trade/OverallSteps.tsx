import type { ChainPositionChange } from "../../../domain/chain-position-impact";
import { overallStepsView } from "../../../domain/view/trade-room";
import { usePopovers } from "../../../ui/popover/PopoverStack";

// The pill opens the position-by-position calculation behind the overall total.
export function OverallSteps({
  changes,
  side,
  unit,
  className = "trade-position-net-step",
}: {
  changes: ChainPositionChange[];
  side: "Your" | "Their";
  unit: string;
  className?: string;
}) {
  const view = overallStepsView(changes);
  const popovers = usePopovers();
  const title = `${side} overall grade steps: ${view.text === "—" ? "unavailable" : view.text}`;
  return (
    <button
      type="button"
      className={`${className} ${view.tone} gd-steps-btn`}
      aria-label={`${title}. Show how it is counted.`}
      onClick={() => popovers.open({
        title,
        width: 440,
        render: () => (
          <div className="gd-popover-body">
            <h2>{title}</h2>
            {view.text === "—" && <p>This workbook has no league median for RB or WR, so steps cannot be weighed.</p>}
            {view.rows.length ? (
              <table className="gd-steps-table">
                <thead><tr><th>Position</th><th>Steps</th><th>Weight</th><th>Counts as</th></tr></thead>
                <tbody>{view.rows.map((row) => (
                  <tr key={row.position}>
                    <td>{row.position} {row.before}→{row.after}</td>
                    <td>{row.steps}</td><td>{row.weight}</td><td>{row.counts}</td>
                  </tr>
                ))}</tbody>
                <tfoot><tr><th>Total</th><td /><td /><td>{view.text}</td></tr></tfoot>
              </table>
            ) : <p>No letter grade changes.</p>}
            {view.noGrade.map((position) => <p key={position}>{position}: no grade, not counted</p>)}
            <p className="gd-quiet">Weight is what one letter is worth in lineup points. An RB or WR letter is about 1.</p>
          </div>
        ),
      })}
    >
      {view.text} {unit}
    </button>
  );
}
