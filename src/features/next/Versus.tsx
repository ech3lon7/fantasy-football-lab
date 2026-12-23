import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { versusBoard, versusIds, VERSUS_MAX, VERSUS_MIN } from "../../domain/view/versus";
import type { Model } from "../../domain/valuation";
import { fundamentalsNotice, usableFundamentals } from "../../domain/fundamentals";
import { isEditableTarget } from "../../ui/popover/keys";
import { useFeedback } from "../../ui/feel/feedback";
import { useFundamentalsData } from "./fundamentalsContext";
import { AddVersusPlayer, columnsStyle, VersusPanel } from "./versus/VersusPanels";
import { VersusField } from "./versus/VersusField";
import { VersusFundamentals, VersusNumbers, VersusRoleTeam } from "./versus/VersusDetails";
import { useVersusFullMotion, useVersusOpening } from "./versus/VersusMotion";

export function VersusView({ m, start, note, save, close }: {
  m: Model; start: string[]; note?: string; save: (ids: string[]) => void; close: () => void;
}) {
  const notify = useFeedback(), full = useVersusFullMotion();
  const [ids, setIds] = useState(() => versusIds(start.join(",")));
  const [beatId, setBeatId] = useState<string | null>(null);
  const [groups, setGroups] = useState<Set<string>>(() => new Set());
  const [numbers, setNumbers] = useState(false), [run, setRun] = useState(0);
  const raw = useFundamentalsData();
  const fundamentals = useMemo(() => usableFundamentals(raw, m), [raw, m]);
  const notice = fundamentalsNotice(raw, m);
  const board = useMemo(() => versusBoard(m, fundamentals, ids, beatId), [m, fundamentals, ids, beatId]);
  const root = useVersusOpening(full, run);
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focus.current || !root.current) return;
    const panel = focus.current === "first"
      ? root.current.querySelector<HTMLButtonElement>("[data-vs-panel]")
      : root.current.querySelector<HTMLButtonElement>('[data-vs-panel="' + CSS.escape(focus.current) + '"]');
    panel?.focus({ preventScroll: true });
    focus.current = null;
  }, [board, root]);
  function changeIds(next: string[]) { setIds(next); save(next); }
  function pick(id: string) { notify("select"); setBeatId(id); }
  function remove(id: string) {
    notify("select");
    if (board?.beat === id) setBeatId(null);
    focus.current = "first"; changeIds(ids.filter((x) => x !== id));
  }
  function add(id: string) {
    notify("select"); focus.current = id; changeIds([...ids, id]);
  }
  function clear() { notify("select"); save([]); close(); }
  function toggleGroup(name: string) {
    setGroups((old) => { const next = new Set(old); if (next.has(name)) next.delete(name); else next.add(name); return next; });
  }
  return <div className="gd-vs" ref={root} onKeyDown={(e) => {
    if (!board || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.ctrlKey || e.metaKey ||
      isEditableTarget(e.target as HTMLElement)) return;
    e.preventDefault();
    const candidates = board.players.filter((p) => p.canBeat);
    const at = candidates.findIndex((p) => p.id === board.beat);
    const next = candidates[at + (e.key === "ArrowRight" ? 1 : -1)];
    if (!next) return;
    if ((e.target as HTMLElement).closest("[data-vs-panel]")) focus.current = next.id;
    pick(next.id);
  }}>
    <header className="gd-vs-header">
      <div><h2>Versus</h2><span>Week {m.current}</span></div>
      <div className="gd-vs-actions">
        <button type="button" onClick={clear}>Clear</button>
        {full && <button type="button" onClick={() => setRun((n) => n + 1)}>Replay</button>}
      </div>
    </header>
    {note && <p className="gd-vs-status" role="status">{note}</p>}
    {!board ? <div className="gd-vs-section">
      <p>One of these players is not in the current snapshot.</p>
      <button type="button" onClick={clear}>Clear</button> <button type="button" onClick={close}>Close</button>
    </div> : <>
      <div className="gd-vs-panels" style={columnsStyle(board.players.length + (board.players.length < VERSUS_MAX ? 1 : 0))}>
        {board.players.map((p, i) => <VersusPanel key={p.id} player={p} index={i}
          canRemove={board.players.length > VERSUS_MIN} pick={() => pick(p.id)} remove={() => remove(p.id)} />)}
        {board.players.length < VERSUS_MAX && <AddVersusPlayer m={m} ids={ids} pick={add} />}
      </div>
      <div className="gd-vs-banner" role="status"><strong>{board.banner.title}</strong><span>{board.banner.why}</span></div>
      <VersusField board={board} full={full} run={run} />
      <VersusRoleTeam board={board} />
      <VersusFundamentals board={board} notice={notice} usable={!!fundamentals} open={groups} toggle={toggleGroup} />
      <VersusNumbers board={board} open={numbers} toggle={() => setNumbers(!numbers)} />
      <div className="gd-vs-close"><button type="button" className="gd-card-done" onClick={close}>Close</button></div>
    </>}
  </div>;
}
