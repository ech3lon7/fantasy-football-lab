import { useEffect, useRef, useState } from "react";
import { sortCutRows, type AddPlan } from "../../domain/add-player";
import { BeforeYouAdd } from "./StartCheck";
import { fmt, scoreSwap, type SwapContext, type SwapRow } from "../../domain/swap-finder";

export function AddPlayerPanel({ ctx, addId, addName, plan, onCut, onBuildTrade, onCancel }: {
  ctx: SwapContext | null; addId: string; addName: string; plan: AddPlan;
  onCut: (row: SwapRow) => void; onBuildTrade: () => void; onCancel: () => void;
}) {
  const root = useRef<HTMLElement>(null);
  const runId = useRef(0);
  const [scored, setScored] = useState<{ done: number; total: number; rows?: SwapRow[] }>({ done: 0, total: plan.kind === "cut" ? plan.cutIds.length : 0 });
  const [all, setAll] = useState(false);
  useEffect(() => { root.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, []);
  useEffect(() => {
    const run = ++runId.current;
    setAll(false);
    if (plan.kind !== "cut" || !ctx) return;
    const rows: SwapRow[] = [];
    let done = 0;
    setScored({ done, total: plan.cutIds.length });
    const step = () => {
      if (run !== runId.current) return;
      for (let count = 0; count < 4 && done < plan.cutIds.length; count++, done++) rows.push(scoreSwap(ctx, plan.cutIds[done], addId));
      setScored({ done, total: plan.cutIds.length, ...(done === plan.cutIds.length ? { rows: sortCutRows(ctx, rows) } : {}) });
      if (done < plan.cutIds.length) timer = setTimeout(step, 0);
    };
    let timer = setTimeout(step, 0);
    return () => { ++runId.current; clearTimeout(timer); };
  }, [ctx, addId, plan]);
  if (plan.kind !== "trade" && plan.kind !== "denied" && plan.kind !== "cut") return null;
  const tone = (value: number | null) => value === null || value === 0 ? "" : value > 0 ? "gd-sf-positive" : "gd-sf-negative";
  return <section className="gd-add" aria-label={`Add ${addName}`} ref={root}>
    {plan.kind !== "denied" && ctx && <BeforeYouAdd m={ctx.projected} team={ctx.team} lineupsRaw={ctx.lineupsRaw} id={addId} name={addName} />}
    <p role="status">{plan.message}</p>
    {plan.kind === "trade" && <button type="button" onClick={onBuildTrade}>Build a trade</button>}
    {plan.kind === "cut" && ctx && <>
      {scored.rows === undefined ? <p role="status">Checking cuts… {scored.done}/{scored.total}</p> : <>
        <table className="gd-sf-table gd-add-table"><thead><tr><th>Cut</th><th>EPPG</th><th>Best lineup wk {ctx.projected.current}</th><th>Rest of season /wk</th><th /></tr></thead><tbody>
          {(all ? scored.rows : scored.rows.slice(0, 6)).map((row) => {
            const cut = ctx.projected.byId.get(row.cutId)!;
            return <tr key={row.cutId}><td className="gd-add-name">{cut.name}</td><td data-label="EPPG">{cut.expected === null ? "—" : cut.expected.toFixed(1)}</td><td data-label={`Best lineup wk ${ctx.projected.current}`} className={tone(row.week)}>{fmt(row.week)}</td><td data-label="Rest of season /wk" className={tone(row.rest)}>{fmt(row.rest)}</td><td className="gd-sf-action"><button type="button" aria-label={`Cut ${cut.name} and add ${addName}`} onClick={() => onCut(row)}>Cut + add</button></td></tr>;
          })}
        </tbody></table>
        {!all && scored.rows.length > 6 && <button type="button" onClick={() => setAll(true)}>Show all ({scored.rows.length})</button>}
      </>}
    </>}
    <button type="button" onClick={onCancel}>Cancel</button>
  </section>;
}
