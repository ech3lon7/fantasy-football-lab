import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Model } from "../../domain/valuation";
import type { ScenarioMove } from "../../domain/roster-scenarios";
import type { MppgRange } from "../../domain/mppg-range";
import { bestLineupMove, bestSwapCutIds, cachedBestSwaps, fmt, rankBestSwaps, storeBestSwaps, swapCandidates, swapClickMoves, swapFinderView, swapPlayerView, swapRangeGeometry, swapRangeScale, type SwapContext, type SwapRow } from "../../domain/swap-finder";
import { PlayerPhoto } from "../../ui/PlayerPhoto";

const decimal = (value: number | null) => value === null ? "—" : value.toFixed(1);
const valueClass = (value: number | null) => value === null || value === 0 ? "" : value > 0 ? "gd-sf-positive" : "gd-sf-negative";
const toneWords = { good: "good matchup", neutral: "neutral matchup", bad: "bad matchup", out: "bye/out" };
const lastName = (name: string) => name.trim().split(/\s+/).slice(-1).join(" ").toUpperCase();
const rowStyle = (index: number) => ({ "--sf-index": Math.min(index, 12) }) as CSSProperties;

function SwapRangeBar({ range, value, scale, tone }: { range: MppgRange | null; value: number | null; scale: { low: number; high: number }; tone: string }) {
  if (range === null) return <span>—</span>;
  const geometry = swapRangeGeometry(range, value, scale);
  return <span className={`gd-sf-range gd-fc-${tone}`} role="img" aria-label={`Range ${decimal(range.low)} to ${decimal(range.high)}`}>
    <i className="gd-sf-outer" style={{ left: `${geometry.outerLeft}%`, width: `${geometry.outerWidth}%` }} />
    <i className="gd-sf-inner" style={{ left: `${geometry.innerLeft}%`, width: `${geometry.innerWidth}%` }} />
    {value !== null && <i className="gd-sf-tick" style={{ left: `${geometry.tick}%` }} />}
  </span>;
}

export function SwapFinder({ real, m, team, filters, tryPair, onUndo, onRedo, onBackToLive, canUndo, canRedo }: {
  real: Model; m: Model; team: string; filters: Record<string, string>;
  tryPair: (moves: ScenarioMove[], message?: string) => { ok: boolean; message: string };
  onUndo: () => boolean; onRedo: () => boolean; onBackToLive?: () => void; canUndo: boolean; canRedo: boolean;
}) {
  const scenario = m.simulation!.scenario;
  const lineupsRaw = m.simulation!.lineupsRaw;
  const signature = JSON.stringify(scenario);
  const ctx = useMemo<SwapContext>(() => ({ real, projected: m, scenario, team, lineupsRaw }), [real, m, scenario, team, lineupsRaw]);
  const view = useMemo(() => swapFinderView(ctx), [ctx]);
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [first] = useState(() => !sessionStorage.getItem("ffl-sf-opened"));
  useEffect(() => { sessionStorage.setItem("ffl-sf-opened", "1"); }, []);
  const [best, setBest] = useState<SwapRow[] | undefined>(() => cachedBestSwaps(ctx));
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const runId = useRef(0);
  useEffect(() => {
    const run = ++runId.current;
    const cached = cachedBestSwaps(ctx);
    setBest(cached);
    if (cached !== undefined) return;
    const ids = bestSwapCutIds(ctx);
    let done = 0;
    const rows: SwapRow[] = [];
    setProgress({ done, total: ids.length });
    const step = () => {
      if (run !== runId.current) return;
      if (done < ids.length) {
        rows.push(...swapCandidates(ctx, ids[done]).rows.filter((row) => row.addId !== null));
        done++;
        setProgress({ done, total: ids.length });
      }
      if (done < ids.length) timer = setTimeout(step, 0);
      else {
        const result = rankBestSwaps(rows);
        storeBestSwaps(ctx, result);
        setBest(result);
      }
    };
    let timer = setTimeout(step, 0);
    return () => { ++runId.current; clearTimeout(timer); };
  }, [ctx, signature]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setSelected(null); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const selectedView = selected && m.byId.get(selected)?.owner === team ? swapPlayerView(ctx, selected) : null;
  const candidates = useMemo(() => selectedView ? swapCandidates(ctx, selectedView.player.id) : null, [ctx, selectedView?.player.id]);
  const replacements = candidates?.rows.map((row) => ({ row, view: row.addId === null ? null : swapPlayerView(ctx, row.addId) })) ?? [];
  const scale = swapRangeScale([selectedView?.mppg.range ?? null, ...replacements.map((entry) => entry.view?.mppg.range ?? null)]);
  const apply = (moves: ScenarioMove[], message: string) => setStatus(tryPair(moves, message));
  const swap = (row: SwapRow) => {
    const cut = m.byId.get(row.cutId)!.name;
    const message = row.addId === null
      ? `Cut ${cut} (${fmt(row.week)} this week, ${fmt(row.rest)}/wk rest of season). Kept — Undo steps back.`
      : `Add ${m.byId.get(row.addId)!.name}, cut ${cut} (${fmt(row.week)} this week, ${fmt(row.rest)}/wk rest of season). Kept — Undo steps back.`;
    apply(swapClickMoves(ctx, row), message);
  };
  return <section className="gd-sf" aria-label="Swap finder" data-feel={filters.animation} data-first={first ? "1" : undefined}>
    <section className="gd-sf-list" aria-label="Simulation roster">
      <header><h2>Roster</h2><span className="gd-sf-count" data-over={view.excess > 0 ? "1" : undefined}>{view.active}/{view.capacity}</span></header>
      {view.excess > 0 && <p>Roster is {view.active}/{view.capacity} — cut {view.excess} to make it legal</p>}
      {view.rows.map((row, index) => <div key={`${signature}/${row.player.id}`} style={rowStyle(index)} className="gd-sf-roster-row" data-player={row.player.id} data-selected={selected === row.player.id ? "1" : undefined} data-added={row.added ? "1" : undefined}>
        <small>{row.label}</small><PlayerPhoto player={row.player} size={30} />
        <button className="gd-sf-name" aria-pressed={selected === row.player.id} onClick={() => setSelected(selected === row.player.id ? null : row.player.id)}>{row.player.name}</button>
        <b className="gd-sf-number">{decimal(row.mppg.value)}</b>
        {row.action && <button title={`${row.starter ? "Bench" : "Start"} ${row.player.name}${row.starter ? "" : ` at ${row.action.slot}`} (${fmt(row.action.week)})`} onClick={() => apply([row.action!.move], row.starter
          ? `Benched ${row.player.name} (${fmt(row.action!.week)} this week). Kept — Undo steps back.`
          : `Started ${row.player.name} at ${row.action!.slot} (${fmt(row.action!.week)} this week). Kept — Undo steps back.`)}>{row.starter ? "Bench" : "Start"}</button>}
      </div>)}
    </section>
    {!selectedView ? <section className="gd-sf-best" aria-label="Best swaps"><h2>Best swaps this week</h2>
      {best === undefined ? <p role="status">Checking free agents… {progress.done}/{progress.total}</p> : best.length === 0 ? <p>No free agent improves this week's lineup or the rest of the season.</p> : best.map((row, index) => <div className="gd-sf-best-row" style={rowStyle(index)} key={`${signature}/${row.cutId}/${row.addId}`}>
        <PlayerPhoto player={m.byId.get(row.addId!)!} size={30} /><div><b>Add {m.byId.get(row.addId!)!.name} · cut {m.byId.get(row.cutId)!.name}</b><p><span className={valueClass(row.week)}>{fmt(row.week)} this week</span> · <span className={valueClass(row.rest)}>{fmt(row.rest)}/wk rest of season</span></p></div>
        <button onClick={() => setSelected(row.cutId)}>Compare</button><button onClick={() => swap(row)}>Swap</button>
      </div>)}
    </section> : <section className="gd-sf-pick" aria-label="Replacement finder"><h2>Replace {selectedView.player.name}?</h2>
      <article key={selectedView.player.id} className={`gd-sf-card gd-fc gd-fc-ph gd-fc-${selectedView.tone}`}>
        <span className="gd-hx-dots" /><span className="gd-sf-portrait"><PlayerPhoto player={selectedView.player} size="fill" /></span>
        <strong className="gd-sf-badge">{decimal(selectedView.mppg.value)}</strong>
        <div className="gd-sf-card-name"><span>{selectedView.player.name.split(/\s+/).slice(0, -1).join(" ")}</span><b>{lastName(selectedView.player.name)}</b><span>{selectedView.player.pos} · {selectedView.player.nfl}</span>{selectedView.player.injury && selectedView.player.injury.toUpperCase() !== "ACTIVE" && <span>{selectedView.player.injury}</span>}<small>vs {selectedView.matchup?.opponent ?? "—"} · {toneWords[selectedView.tone]}</small></div>
      </article>
      <div className="gd-sf-card-range"><SwapRangeBar range={selectedView.mppg.range} value={selectedView.mppg.value} scale={scale} tone={selectedView.tone} /><small>bad · normal · great</small></div>
      {candidates?.blocked ? <p className="gd-sf-blocked">Undroppable in ESPN — he can't be cut, so no swap is possible</p> : <table className="gd-sf-table"><thead><tr><th>Replacement</th><th>MPPG</th><th>Range</th><th>Season EPPG</th><th>Best lineup wk {m.current}</th><th>Rest of season /wk</th><th /></tr></thead><tbody>
        {replacements.map(({ row, view: replacement }, index) => <tr style={rowStyle(index)} key={`${signature}/${selected}/${row.addId ?? "cut"}`}>
          <td className="gd-sf-replacement">{replacement ? <><PlayerPhoto player={replacement.player} size={28} /><div><b>{replacement.player.name}</b><small>{replacement.player.pos} · {replacement.player.nfl} vs {replacement.matchup?.opponent ?? "—"}{replacement.player.injury && replacement.player.injury.toUpperCase() !== "ACTIVE" ? ` · ${replacement.player.injury}` : ""} · <span>FA</span></small></div></> : "Nobody — just cut him"}</td>
          <td data-label="MPPG" className="gd-sf-number">{decimal(row.mppg)}</td><td className="gd-sf-table-range">{replacement ? <SwapRangeBar range={replacement.mppg.range} value={row.mppg} scale={scale} tone={replacement.tone} /> : "—"}</td>
          <td data-label="Season EPPG" className="gd-sf-number">{decimal(row.eppg)} {row.eppg !== null && <span className={valueClass(row.eppgDiff)}>({fmt(row.eppgDiff)})</span>}</td>
          <td data-label={`Best lineup wk ${m.current}`} className={`gd-sf-number ${valueClass(row.week)}`}>{fmt(row.week)}</td><td data-label="Rest of season /wk" className={`gd-sf-number ${valueClass(row.rest)}`}>{fmt(row.rest)}</td>
          <td className="gd-sf-action"><button onClick={() => swap(row)}>{row.addId === null ? "Cut" : "Swap"}</button></td>
        </tr>)}
      </tbody></table>}
    </section>}
    <section className="gd-sf-strip" aria-label="Simulation lineup">
      <div role="status" className="gd-sf-status" data-ok={status?.ok ? "1" : "0"}>{status?.message}</div>
      <div className="gd-sf-strip-controls"><strong className="gd-sf-total">Live {decimal(view.liveTotal)} → {decimal(view.total)}</strong><span className="gd-sf-diff">{fmt(view.diff)}</span>
        {view.bestGain > 0 && <><span>Best lineup would add {fmt(view.bestGain)}</span><button onClick={() => apply([bestLineupMove(ctx)], `Best lineup set (${fmt(view.bestGain)} this week). Kept — Undo steps back.`)}>Use best lineup</button></>}
        <button disabled={!canUndo} onClick={onUndo}>Undo</button><button disabled={!canRedo} onClick={onRedo}>Redo</button><button onClick={onBackToLive}>Back to live</button>
      </div>
      <div className="gd-sf-mini-list">{view.slots.map((slot) => <div key={`${slot.index}/${slot.playerId ?? "empty"}`} className={`gd-sf-mini gd-fc gd-fc-ph gd-fc-${slot.view?.tone ?? "neutral"}`} data-label={slot.label} data-slot={slot.slot} data-changed={slot.changed ? "1" : undefined}>
        {slot.view && <span className="gd-sf-portrait"><PlayerPhoto player={slot.view.player} size="fill" /></span>}<small>{slot.label}</small><span className="gd-sf-mini-nm">{slot.view ? slot.view.player.name.trim().split(/\s+/).at(-1) : "—"}</span>
      </div>)}</div>
      <p className="gd-sf-history">{view.history.map((row, index) => `${index + 1}. ${row.label} (${fmt(row.delta)})`).join(" · ")}</p>
    </section>
  </section>;
}
