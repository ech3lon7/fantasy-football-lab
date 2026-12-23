import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { addToVersus, replaceInVersus, swapStart, swapStrip, versusBoard, versusWaiting, VERSUS_MAX, VERSUS_MIN } from "../../domain/view/versus";
import type { Model } from "../../domain/valuation";
import { fundamentalsNotice, usableFundamentals } from "../../domain/fundamentals";
import { isEditableTarget } from "../../ui/popover/keys";
import { useFeedback } from "../../ui/feel/feedback";
import { useFundamentalsData } from "./fundamentalsContext";
import { columnsStyle, VersusPanel } from "./versus/VersusPanels";
import { VersusField } from "./versus/VersusField";
import { VersusFundamentals, VersusNumbers, VersusRoleTeam } from "./versus/VersusDetails";
import { VersusSwap } from "./versus/VersusSwap";
import { useVersusFullMotion, useVersusOpening } from "./versus/VersusMotion";

export function VersusView({ m, team, start, joining, save, close }: {
  m: Model; team: string; start: string[]; joining?: string; save: (ids: string[]) => void; close: () => void;
}) {
  const notify = useFeedback(), full = useVersusFullMotion();
  const [ids, setIds] = useState(start);
  // The player waiting to replace someone, when four are already in.
  const [next, setNext] = useState<string | null>(joining ?? null);
  const [cleared, setCleared] = useState<{ ids: string[]; beatId: string | null } | null>(null);
  const [position, setPosition] = useState(() => swapStart(m, start));
  const [arrived, setArrived] = useState<string | null>(null);
  const [beatId, setBeatId] = useState<string | null>(null);
  const [groups, setGroups] = useState<Set<string>>(() => new Set());
  const [numbers, setNumbers] = useState(false), [run, setRun] = useState(0);
  const raw = useFundamentalsData();
  const fundamentals = useMemo(() => usableFundamentals(raw, m), [raw, m]);
  const notice = fundamentalsNotice(raw, m);
  const board = useMemo(() => versusBoard(m, fundamentals, ids, beatId), [m, fundamentals, ids, beatId]);
  const strip = useMemo(() => swapStrip(m, team, position), [m, team, position]);
  const waiting = useMemo(() => (board ? null : versusWaiting(m, ids)), [m, ids, board]);
  const joins = useMemo(() => (next ? versusWaiting(m, [next])[0] ?? null : null), [m, next]);
  const root = useVersusOpening(full && !!board, run);
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focus.current || !root.current) return;
    const find = (selector: string) => root.current!.querySelector<HTMLElement>(selector);
    const id = CSS.escape(focus.current);
    const target = focus.current === "first" ? find("[data-vs-panel]") ?? find("[data-vs-chip]")
      : find('[data-vs-panel="' + id + '"]') ?? find('[data-vs-chip="' + id + '"]') ?? find('[role="combobox"]');
    target?.focus({ preventScroll: true });
    focus.current = null;
  }, [ids, beatId, next, root]);
  function changeIds(list: string[], joined: string | null = null) {
    setIds(list); setArrived(joined); setNext(null); setCleared(null); save(list);
  }
  function pick(id: string) { notify("select"); setBeatId(id); }
  function remove(id: string) {
    notify("select");
    if (beatId === id) setBeatId(null);
    changeIds(ids.filter((x) => x !== id));
  }
  function replace(id: string) {
    if (!next) return;
    notify("select");
    if (beatId === id) setBeatId(null);
    focus.current = next; changeIds(replaceInVersus(ids, id, next), next);
  }
  // One tap puts a player in or takes him out; with four in, the next tap chooses who leaves.
  function tap(id: string) {
    if (next) { if (id === next) cancel(); else if (ids.includes(id)) replace(id); else { notify("select"); setNext(id); } return; }
    if (ids.includes(id)) { remove(id); return; }
    const added = addToVersus(ids, id);
    notify("select");
    if (added.full) { focus.current = "first"; setNext(id); } else changeIds(added.ids, id);
  }
  function cancel() { notify("select"); focus.current = next; setNext(null); }
  function clear() { notify("select"); const before = { ids, beatId }; changeIds([]); setBeatId(null); setCleared(before); }
  function undo() { if (!cleared) return; notify("select"); setBeatId(cleared.beatId); changeIds(cleared.ids); }
  function toggleGroup(name: string) {
    setGroups((old) => { const next = new Set(old); if (next.has(name)) next.delete(name); else next.add(name); return next; });
  }
  const columns = Math.min(VERSUS_MAX, Math.max(VERSUS_MIN, ids.length + 1));
  return <div className="gd-vs" ref={root} data-own-escape={next ? "" : undefined} onKeyDown={(e) => {
    if (e.key === "Escape" && next) { e.preventDefault(); e.stopPropagation(); cancel(); return; }
    if (!board || next || (e.target as HTMLElement).closest(".gd-vs-swap") || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.ctrlKey || e.metaKey ||
      isEditableTarget(e.target as HTMLElement)) return;
    e.preventDefault();
    const candidates = board.players.filter((p) => p.canBeat);
    const at = candidates.findIndex((p) => p.id === board.beat);
    const other = candidates[at + (e.key === "ArrowRight" ? 1 : -1)];
    if (!other) return;
    if ((e.target as HTMLElement).closest("[data-vs-panel]")) focus.current = other.id;
    pick(other.id);
  }}>
    <header className="gd-vs-header">
      <div><h2>Versus</h2><span>Week {m.current}</span></div>
      <div className="gd-vs-actions">
        {(ids.length > 0 || cleared) && <button type="button" data-undo={!ids.length} onClick={ids.length ? clear : undo}>{ids.length ? "Clear" : "Undo clear"}</button>}
        {full && board && <button type="button" onClick={() => setRun((n) => n + 1)}>Replay</button>}
      </div>
    </header>
    <div className="gd-vs-panels" style={columnsStyle(columns)}>
      {(board?.players ?? waiting!).map((p, i) => {
        const inBoard = board?.players[i], beat = !next && !!inBoard?.beat;
        return <VersusPanel key={p.id} player={p} index={i} beat={beat} canBeat={!!inBoard?.canBeat} dim={!next && !!inBoard && !beat}
          asking={!!next} arrived={p.id === arrived} slump={inBoard?.slump} pick={() => (next ? replace(p.id) : pick(p.id))} remove={() => { focus.current = "first"; remove(p.id); }} />;
      })}
      {Array.from({ length: columns - ids.length }, (_, i) => <div key={"empty" + i} className="gd-vs-empty">Tap a player below</div>)}
    </div>
    <VersusSwap m={m} ids={ids} strip={strip} position={position} choose={(x) => { notify("select"); setPosition(x); }}
      joining={joins} tap={tap} cancel={cancel} />
    <div className="gd-vs-banner" role="status">
      <strong>{board?.banner.title ?? (ids.length ? "One more" : "Pick players")}</strong>
      <span>{board?.banner.why ?? (ids.length ? "Tap one more player to compare." : "Tap two to four players to compare them.")}</span>
    </div>
    {board && <>
      <VersusField board={board} full={full} run={run} />
      <VersusRoleTeam board={board} />
      <VersusFundamentals board={board} notice={notice} usable={!!fundamentals} open={groups} toggle={toggleGroup} />
      <VersusNumbers board={board} open={numbers} toggle={() => setNumbers(!numbers)} />
    </>}
    <div className="gd-vs-close"><button type="button" className="gd-card-done" onClick={close}>Close</button></div>
  </div>;
}
