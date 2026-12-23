import { RolePos } from "../../ui/RolePos";
import { addPlayerPlan, type AddPlan } from "../../domain/add-player";
import { AddPlayerPanel } from "./AddPlayerPanel";
import { mppgBar, mppgBarScale, mppgWarnings } from "../../domain/view/mppg-bar";
import { MppgRangeBar } from "../../ui/MppgRangeBar";
import { MppgWarningButton } from "../../ui/MppgWarnings";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Model } from "../../domain/valuation";
import type { ScenarioMove } from "../../domain/roster-scenarios";
import { bestLineupMove, bestSwapCutIds, cachedBestSwaps, cachedCandidates, candidatePlan, scoreSwap, finishCandidates, fmt, rankBestSwaps, rowAction, storeBestSwaps, swapClickMoves, swapFinderView, swapPlayerView, type CandidateResult, type SwapContext, type SwapRow } from "../../domain/swap-finder";
import { backupLastName, cardNameParts } from "../../domain/view/formation";
import { PlayerPhoto } from "../../ui/PlayerPhoto";
import { firstOpen, flipSiblings, MOTION_SLOW, replay, staggerIndex, useValueFlash } from "../../ui/motion";
import { useOpenPlayer } from "./PlayerCard";
import { headToHead, usableFundamentals } from "../../domain/fundamentals";
import { useFundamentalsData } from "./fundamentalsContext";
import { HeadToHeadView } from "./HeadToHead";
import { Chip } from "../../ui/primitives";
import { PlayerWarning } from "./StartCheck";
import { useStartCheck } from "./startCheckContext";
import { addSummary } from "../../domain/start-check";

const decimal = (value: number | null) => value === null ? "—" : value.toFixed(1);
const valueClass = (value: number | null) => value === null || value === 0 ? "" : value > 0 ? "gd-sf-positive" : "gd-sf-negative";
const toneWords = { good: "good matchup", neutral: "neutral matchup", bad: "bad matchup", out: "bye/out" };
const rowStyle = (index: number) => ({ "--i": staggerIndex(index) }) as CSSProperties;

function RowActionButton({ ctx, row, apply, fail }: {
  ctx: SwapContext; row: ReturnType<typeof swapFinderView>["rows"][number];
  apply: (moves: ScenarioMove[], message: string) => void;
  fail: (message: string) => void;
}) {
  const [title, setTitle] = useState<{ ctx: SwapContext; text: string }>();
  const actionName = `${row.starter ? "Bench" : "Start"} ${row.player.name}`;
  const describe = () => {
    const action = rowAction(ctx, row.player.id);
    if (action) setTitle({ ctx, text: `${actionName}${row.starter ? "" : ` at ${action.slot}`} (${fmt(action.week)})` });
  };
  return <button title={title?.ctx === ctx ? title.text : actionName} onPointerEnter={describe} onFocus={describe} onClick={() => {
    const action = rowAction(ctx, row.player.id);
    if (!action) { fail(`${row.player.name} can't start in any open slot.`); return; }
    apply([action.move], row.starter
      ? `Benched ${row.player.name} (${fmt(action.week)} this week). Kept — Undo steps back.`
      : `Started ${row.player.name} at ${action.slot} (${fmt(action.week)} this week). Kept — Undo steps back.`);
  }}>{row.starter ? "Bench" : "Start"}</button>;
}

export function SwapFinder({ real, m, team, mine, filters, tryPair, onUndo, onRedo, onBackToLive, canUndo, canRedo }: {
  real: Model; m: Model; team: string; mine: boolean; filters: Record<string, string>;
  tryPair: (moves: ScenarioMove[], message?: string) => { ok: boolean; message: string };
  onUndo: () => boolean; onRedo: () => boolean; onBackToLive?: () => void; canUndo: boolean; canRedo: boolean;
}) {
  const scenario = m.simulation!.scenario;
  const lineupsRaw = m.simulation!.lineupsRaw;
  const signature = JSON.stringify(scenario);
  const ctx = useMemo<SwapContext>(() => ({ real, projected: m, scenario, team, lineupsRaw }), [real, m, scenario, team, lineupsRaw]);
  const view = useMemo(() => swapFinderView(ctx), [ctx]);
  const totalFlash = useValueFlash(view.total);
  const diffFlash = useValueFlash(view.diff);
  const countFlash = useValueFlash(`${view.active}/${view.capacity}`);
  const openPlayer = useOpenPlayer();
  const listRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const beforeRef = useRef<Map<Element, DOMRect> | null>(null);
  const [addPanel, setAddPanel] = useState<{ ctx: SwapContext; addId: string; plan: AddPlan } | null>(null);
  const addOpener = useRef<string | null>(null);
  const cancelAdd = () => {
    const id = addOpener.current;
    setAddPanel(null);
    requestAnimationFrame(() => {
      if (id !== null) document.querySelector<HTMLButtonElement>(`.gd-sf [data-add-id="${CSS.escape(id)}"]`)?.focus();
    });
  };
  const currentAddPanel = addPanel?.ctx === ctx ? addPanel : null;
  const [selected, setSelected] = useState<string | null>(null);
  const fundamentalsRaw = useFundamentalsData();
  const fundamentals = useMemo(() => usableFundamentals(fundamentalsRaw, m), [fundamentalsRaw, m]);
  const check = useStartCheck(m);
  const [duelOpen, setDuelOpen] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [first, setFirst] = useState(() => firstOpen("swap-finder"));
  // The slow first build lasts as long as the longest build at ×2.6 (≈ 2.5 s); later changes play at normal speed.
  useEffect(() => {
    if (!first) return;
    const timer = setTimeout(() => setFirst(false), 2600 * MOTION_SLOW);
    return () => clearTimeout(timer);
  }, [first]);
  const [bestState, setBest] = useState<{ ctx: SwapContext; rows: SwapRow[] }>();
  const best = bestState?.ctx === ctx ? bestState.rows : cachedBestSwaps(ctx);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const runId = useRef(0);
  const selectionRunId = useRef(0);
  const selectionActive = useRef(false);
  const selectedView = view.rows.find((row) => row.player.id === selected) ?? null;
  const selectedId = selectedView?.player.id;
  useLayoutEffect(() => {
    if (cardRef.current) replay(cardRef.current, "m-swipe-in-r");
  }, [selectedId]);
  useLayoutEffect(() => {
    if (status?.message && statusRef.current) replay(statusRef.current, "m-fade");
  }, [status?.message]);
  // Removed roster rows leave a gap; the siblings close it with a transform-only FLIP.
  useLayoutEffect(() => {
    if (beforeRef.current && listRef.current) {
      flipSiblings(listRef.current, beforeRef.current);
      beforeRef.current = null;
    }
  }, [signature]);
  const [candidateState, setCandidateState] = useState<{ ctx: SwapContext; cutId: string; done: number; total: number; result?: CandidateResult }>();
  const candidates = selectedId ? cachedCandidates(ctx, selectedId) ?? (candidateState?.ctx === ctx && candidateState.cutId === selectedId ? candidateState.result : undefined) : undefined;
  const selectionProgress = candidateState?.ctx === ctx && candidateState.cutId === selectedId ? candidateState : { done: 0, total: 0 };
  useEffect(() => {
    const run = ++selectionRunId.current;
    if (!selectedId || cachedCandidates(ctx, selectedId) !== undefined) {
      selectionActive.current = false;
      return;
    }
    selectionActive.current = true;
    let plan: ReturnType<typeof candidatePlan> | undefined;
    let done = 0;
    const scored: SwapRow[] = [];
    setCandidateState({ ctx, cutId: selectedId, done, total: 0 });
    const step = () => {
      if (run !== selectionRunId.current) return;
      plan ??= candidatePlan(ctx, selectedId);
      if (plan.blocked) {
        selectionActive.current = false;
        setCandidateState({ ctx, cutId: selectedId, done, total: 0, result: cachedCandidates(ctx, selectedId) });
        return;
      }
      for (let count = 0; count < 4 && done < plan.toScore.length; count++, done++) scored.push(scoreSwap(ctx, selectedId, plan.toScore[done]));
      if (done < plan.toScore.length) {
        setCandidateState({ ctx, cutId: selectedId, done, total: plan.toScore.length });
        timer = setTimeout(step, 0);
      } else {
        const result = finishCandidates(ctx, selectedId, scored);
        selectionActive.current = false;
        setCandidateState({ ctx, cutId: selectedId, done, total: plan.toScore.length, result });
      }
    };
    let timer: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => { timer = setTimeout(step, 0); });
    return () => { ++selectionRunId.current; selectionActive.current = false; cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [ctx, selectedId]);
  useEffect(() => {
    const run = ++runId.current;
    const cached = cachedBestSwaps(ctx);
    setBest(cached === undefined ? undefined : { ctx, rows: cached });
    if (cached !== undefined) return;
    const ids = bestSwapCutIds(ctx);
    let done = 0;
    let plan: ReturnType<typeof candidatePlan> | undefined;
    let offset = 0;
    let scored: SwapRow[] = [];
    const rows: SwapRow[] = [];
    setProgress({ done, total: ids.length });
    const step = () => {
      if (run !== runId.current) return;
      if (selectionActive.current) { timer = setTimeout(step, 0); return; }
      if (done < ids.length) {
        const cutId = ids[done];
        let result = cachedCandidates(ctx, cutId);
        if (result === undefined) {
          plan ??= candidatePlan(ctx, cutId);
          if (plan.blocked) result = cachedCandidates(ctx, cutId);
          else {
            for (let count = 0; count < 4 && offset < plan.toScore.length; count++, offset++) scored.push(scoreSwap(ctx, cutId, plan.toScore[offset]));
            if (offset === plan.toScore.length) result = finishCandidates(ctx, cutId, scored);
          }
        }
        if (result !== undefined) {
          rows.push(...result.rows.filter((row) => row.addId !== null));
          done++;
          plan = undefined;
          offset = 0;
          scored = [];
        }
        setProgress({ done, total: ids.length });
      }
      if (done < ids.length) timer = setTimeout(step, 0);
      else {
        const result = rankBestSwaps(rows);
        storeBestSwaps(ctx, result);
        setBest({ ctx, rows: result });
      }
    };
    let timer = setTimeout(step, 0);
    return () => { ++runId.current; clearTimeout(timer); };
  }, [ctx, signature]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { if (currentAddPanel) cancelAdd(); else setSelected(null); } };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [currentAddPanel]);
  const replacements = candidates?.rows.map((row) => ({ row, view: row.addId === null ? null : swapPlayerView(ctx, row.addId) })) ?? [];
  const replacementIds = replacements.flatMap(({ row }) => row.addId === null ? [] : [row.addId]);
  const starterIds = view.slots.flatMap((slot) => slot.playerId === null ? [] : [slot.playerId]);
  const nameParts = selectedView ? cardNameParts(selectedView.player) : null;
  const selectedBar = selectedView ? mppgBar(selectedView.mppg) : null;
  const scale = mppgBarScale([selectedBar, ...replacements.map((entry) => entry.view ? mppgBar(entry.view.mppg) : null)]);
  const apply = (moves: ScenarioMove[], message: string) => setStatus(tryPair(moves, message));
  const add = (addId: string) => {
    const plan = addPlayerPlan(ctx, addId, mine);
    if (plan.kind === "add") {
      const name = m.byId.get(addId)!.name, verdict = addSummary(m, check.data, team, lineupsRaw, addId, check.now)?.short;
      apply(plan.moves, `${plan.ir ? `Added ${name} to the IR spot.` : `Added ${name}.`}${verdict ? ` ${verdict}` : ""} Kept — Undo steps back.`);
    } else {
      addOpener.current = addId;
      setAddPanel({ ctx, addId, plan });
    }
  };
  // A delayed cut must apply on top of whatever changed while its row was leaving.
  const latestTryPair = useRef(tryPair);
  latestTryPair.current = tryPair;
  const swap = (row: SwapRow) => {
    const cut = m.byId.get(row.cutId)!.name;
    const message = row.addId === null
      ? `Cut ${cut} (${fmt(row.week)} this week, ${fmt(row.rest)}/wk rest of season). Kept — Undo steps back.`
      : `Add ${m.byId.get(row.addId)!.name}, cut ${cut} (${fmt(row.week)} this week, ${fmt(row.rest)}/wk rest of season). Kept — Undo steps back.`;
    const container = listRef.current;
    const removed = container?.querySelector<HTMLElement>(`[data-player="${row.cutId}"]`);
    const animate = !!container && !!removed && document.documentElement.dataset.animation === "full";
    if (animate) {
      beforeRef.current = new Map(
        Array.from(container!.children).map((child) => [child, child.getBoundingClientRect()]),
      );
      removed!.classList.add("m-removing");
    }
    const moves = swapClickMoves(ctx, row);
    if (!animate) { apply(moves, message); return; }
    setTimeout(() => {
      const result = latestTryPair.current(moves, message);
      if (!result.ok) removed!.classList.remove("m-removing");
      setStatus(result);
    }, 200 * MOTION_SLOW);
  };
  return <section className="gd-sf" aria-label="Swap finder" data-feel={filters.animation} data-first={first ? "1" : undefined}>
    <section ref={listRef} className="gd-sf-list" aria-label="Simulation roster">
      <header><h2>Roster</h2><span className={`gd-sf-count ${countFlash}`} data-over={view.excess > 0 ? "1" : undefined}><span key={`${view.active}/${view.capacity}`}>{view.active}/{view.capacity}</span></span></header>
      {view.excess > 0 && <p>Roster is {view.active}/{view.capacity} — cut {view.excess} to make it legal</p>}
      {view.rows.map((row, index) => <div key={row.player.id} style={rowStyle(index)} className={`gd-sf-roster-row${row.added ? " gd-fcswap" : " m-pop"}`} data-player={row.player.id} data-selected={selected === row.player.id ? "1" : undefined} data-added={row.added ? "1" : undefined}>
        <small className="m-fade">{row.label}</small><PlayerPhoto player={row.player} size={30} />
        <button className="gd-sf-name" aria-pressed={selected === row.player.id} onClick={() => setSelected(selected === row.player.id ? null : row.player.id)}>{row.player.name}</button>
        <b className="gd-sf-number m-fade">{decimal(row.mppg.value)}</b>
        {row.canAct && <RowActionButton ctx={ctx} row={row} apply={apply} fail={(message) => setStatus({ ok: false, message })} />}
      </div>)}
    </section>
    {currentAddPanel ? <AddPlayerPanel ctx={ctx} addId={currentAddPanel.addId} addName={m.byId.get(currentAddPanel.addId)!.name} plan={currentAddPanel.plan} onCut={(row) => { swap(row); setAddPanel(null); }} onBuildTrade={() => {}} onCancel={cancelAdd} /> : !selectedView ? <section className="gd-sf-best" aria-label="Best swaps"><h2>Best swaps this week</h2>
      {best === undefined ? <p role="status">Checking free agents… {progress.done}/{progress.total}</p> : best.length === 0 ? <p>No free agent improves this week's lineup or the rest of the season.</p> : best.map((row, index) => <div className="gd-sf-best-row m-pop" style={rowStyle(index)} key={`${signature}/${row.cutId}/${row.addId}`}>
        <div><b>Add <button type="button" className="gd-sf-plink" aria-label={`Open player card: ${m.byId.get(row.addId!)!.name}`} onClick={() => openPlayer(row.addId!, [row.addId!, row.cutId])}><PlayerPhoto player={m.byId.get(row.addId!)!} size={30} />{m.byId.get(row.addId!)!.name}</button> · cut <button type="button" className="gd-sf-plink" aria-label={`Open player card: ${m.byId.get(row.cutId)!.name}`} onClick={() => openPlayer(row.cutId, [row.addId!, row.cutId])}>{m.byId.get(row.cutId)!.name}</button></b><p><span className={valueClass(row.week)}>{fmt(row.week)} this week</span> · <span className={valueClass(row.rest)}>{fmt(row.rest)}/wk rest of season</span></p><PlayerWarning m={m} id={row.addId!} /></div>
        <button onClick={() => setSelected(row.cutId)}>Compare</button><button onClick={() => swap(row)}>Swap</button><button data-add-id={row.addId} aria-label={`Add ${m.byId.get(row.addId!)!.name}`} onClick={() => add(row.addId!)}>Add</button>
      </div>)}
    </section> : <section className="gd-sf-pick" aria-label="Replacement finder"><h2>Replace {selectedView.player.name}?</h2>
      <article ref={cardRef} className={`gd-sf-card gd-fc gd-fc-ph gd-fc-${selectedView.tone} m-swipe-in-r`}>
        <span className="gd-hx-dots" /><span className="gd-sf-portrait"><PlayerPhoto player={selectedView.player} size="fill" /></span>
        <strong className="gd-sf-badge">{decimal(selectedView.mppg.value)}</strong>
        <button type="button" className="gd-sf-card-name gd-sf-plink" aria-label={`Open player card: ${selectedView.player.name}`} onClick={() => openPlayer(selectedView.player.id)}>{nameParts!.first && <span>{nameParts!.first}</span>}<b>{nameParts!.last}</b><span><RolePos p={selectedView.player} /> · {selectedView.player.nfl}</span>{selectedView.player.injury && selectedView.player.injury.toUpperCase() !== "ACTIVE" && <span>{selectedView.player.injury}</span>}<small className="m-fade">vs {selectedView.matchup?.opponent ?? "—"} · {toneWords[selectedView.tone]}</small></button>
      </article>
      <div className="gd-sf-card-range"><MppgWarningButton warnings={mppgWarnings(selectedView.mppg, selectedView.player.pos)} playerName={selectedView.player.name} />{selectedBar && <MppgRangeBar variant="card" bar={selectedBar} scale={mppgBarScale([selectedBar])} />}{selectedView.mppg.value === null && <small>{selectedView.mppg.reason}</small>}</div>
      {candidates === undefined ? <p role="status">Finding replacements… {selectionProgress.done}/{selectionProgress.total}</p> : candidates.blocked ? <p className="gd-sf-blocked">Undroppable in ESPN — he can't be cut, so no swap is possible</p> : <table className="gd-sf-table" data-cut-id={candidates.rows[0]?.cutId}><thead><tr><th>Replacement</th><th>MPPG</th><th>bad · normal · great</th><th>Season EPPG</th><th>Best lineup wk {m.current}</th><th>Rest of season /wk</th><th /></tr></thead><tbody>
        {replacements.map(({ row, view: replacement }, index) => {
          // Free agents replacing a starter get the fundamentals head-to-head against him (§6.1).
          const duel = fundamentals && selectedView.starter && row.addId !== null ? headToHead(m, fundamentals, selectedView.player.id, row.addId) : null;
          const duelKey = `${selectedView.player.id}/${row.addId}`;
          return <Fragment key={`${signature}/${selected}/${row.addId ?? "cut"}`}><tr className="m-pop" style={rowStyle(index)}>
          <td className="gd-sf-replacement">{replacement ? <button type="button" className="gd-sf-plink" aria-label={`Open player card: ${replacement.player.name}`} onClick={() => openPlayer(replacement.player.id, replacementIds)}><PlayerPhoto player={replacement.player} size={28} /><span className="gd-sf-replacement-ident"><b>{replacement.player.name}</b><small className="m-fade"><RolePos p={replacement.player} /> · {replacement.player.nfl} vs {replacement.matchup?.opponent ?? "—"}{replacement.player.injury && replacement.player.injury.toUpperCase() !== "ACTIVE" ? ` · ${replacement.player.injury}` : ""} · <span>FA</span></small></span></button> : "Nobody — just cut him"}
            {replacement && <PlayerWarning m={m} id={replacement.player.id} />}
            {duel && <span className="gd-sf-fund">Fundamentals: {duel.fundamentals.text ?? "—"}{duel.closeCall && <Chip tone="warning">Close call</Chip>}<button type="button" aria-expanded={duelOpen === duelKey} aria-label={`Head-to-head: ${selectedView.player.name} v ${replacement!.player.name}`} onClick={() => setDuelOpen(duelOpen === duelKey ? null : duelKey)}>Head-to-head</button></span>}</td>
          <td data-label="MPPG" className="gd-sf-number m-fade">{decimal(row.mppg)}{replacement && <MppgWarningButton warnings={mppgWarnings(replacement.mppg, replacement.player.pos)} playerName={replacement.player.name} />}{replacement?.mppg.value === null && <small>{replacement.mppg.reason}</small>}</td><td className="gd-sf-table-range">{replacement && mppgBar(replacement.mppg) && <MppgRangeBar variant="row" bar={mppgBar(replacement.mppg)!} scale={scale} />}</td>
          <td data-label="Season EPPG" className="gd-sf-number m-fade">{decimal(row.eppg)} {row.eppg !== null && <span className={valueClass(row.eppgDiff)}>({fmt(row.eppgDiff)})</span>}</td>
          <td data-label={`Best lineup wk ${m.current}`} className={`gd-sf-number m-fade ${valueClass(row.week)}`}>{fmt(row.week)}</td><td data-label="Rest of season /wk" className={`gd-sf-number m-fade ${valueClass(row.rest)}`}>{fmt(row.rest)}</td>
          <td className="gd-sf-action"><button onClick={() => swap(row)}>{row.addId === null ? "Cut" : "Swap"}</button>{row.addId !== null && <button data-add-id={row.addId} aria-label={`Add ${m.byId.get(row.addId)!.name}`} onClick={() => add(row.addId!)}>Add</button>}</td>
        </tr>{duel && duelOpen === duelKey && <tr className="gd-sf-h2h"><td colSpan={7}><HeadToHeadView h2h={duel} sides /></td></tr>}</Fragment>;
        })}
      </tbody></table>}
    </section>}
    <section className="gd-sf-strip" aria-label="Simulation lineup">
      <div role="status" className="gd-sf-status" data-ok={status?.ok ? "1" : "0"}>{status?.message}</div>
      <div className="gd-sf-strip-controls"><strong className={`gd-sf-total ${totalFlash}`}><span key={view.total}>Live {decimal(view.liveTotal)} → {decimal(view.total)}</span></strong><span className={`gd-sf-diff ${diffFlash}`}><span key={view.diff}>{fmt(view.diff)}</span></span>
        {view.bestGain > 0 && <><span>Best lineup would add {fmt(view.bestGain)}</span><button onClick={() => apply([bestLineupMove(ctx)], `Best lineup set (${fmt(view.bestGain)} this week). Kept — Undo steps back.`)}>Use best lineup</button></>}
        <button disabled={!canUndo} onClick={onUndo}>Undo</button><button disabled={!canRedo} onClick={onRedo}>Redo</button><button onClick={onBackToLive}>Back to live</button>
      </div>
      <div className="gd-sf-mini-list">{view.slots.map((slot) => <div key={`${slot.index}/${slot.playerId ?? "empty"}`} className={`gd-sf-mini gd-fc gd-fc-ph gd-fc-${slot.view?.tone ?? "neutral"}`} data-label={slot.label} data-slot={slot.slot} data-changed={slot.changed ? "1" : undefined}>
        {slot.view && <span className="gd-sf-portrait"><PlayerPhoto player={slot.view.player} size="fill" /></span>}<small>{slot.label}</small>{slot.view ? <button type="button" className="gd-sf-plink" aria-label={`Open player card: ${slot.view.player.name}`} onClick={() => openPlayer(slot.view!.player.id, starterIds)}><span className="gd-sf-mini-nm">{backupLastName(slot.view.player)}</span></button> : <span className="gd-sf-mini-nm">—</span>}
      </div>)}</div>
      <p className="gd-sf-history">{view.history.map((row, index) => `${index + 1}. ${row.label} (${fmt(row.delta)})`).join(" · ")}</p>
    </section>
  </section>;
}
