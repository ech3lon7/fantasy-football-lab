import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { versusSuggestions, type VersusPlayer } from "../../../domain/view/versus";
import type { Model } from "../../../domain/valuation";
import { PlayerPhoto } from "../../../ui/PlayerPhoto";

export const orderStyle = (index: number) => ({ "--vs-i": index }) as CSSProperties;
export const columnsStyle = (count: number) => ({ "--vs-count": count }) as CSSProperties;

export function VersusPanel({ player: p, index, canRemove, pick, remove }: {
  player: VersusPlayer; index: number; canRemove: boolean; pick: () => void; remove: () => void;
}) {
  return <div className="gd-vs-panel-wrap" style={orderStyle(index)}>
    <button type="button" className="gd-vs-panel" data-vs-panel={p.id}
      aria-label={p.name + ", " + p.pos + ", " + p.nfl + (p.beat ? ". Player to beat" : ". Make him the player to beat")}
      aria-pressed={p.beat} aria-disabled={!p.canBeat} data-beat={p.beat} onClick={() => p.canBeat && pick()}
      style={{ background: p.colors.background }}>
      <span className="gd-vs-dots" aria-hidden="true" />
      <span className="gd-vs-shade" aria-hidden="true" />
      <span className="gd-vs-team-mark" aria-hidden="true">{p.nfl}</span>
      <span className="gd-versus-photo"><PlayerPhoto player={{ id: p.id, name: p.name, pos: p.pos, nfl: p.nfl }} size="fill" /></span>
      <span className="gd-vs-bottom-shade" aria-hidden="true" />
      <span className="gd-vs-panel-text">
        <span>{p.first}</span><strong>{p.last}</strong><span>{p.pos} · {p.nfl}</span>
      </span>
      {p.beat && <><span className="gd-vs-frame" aria-hidden="true" /><span className="gd-vs-beat-tag">To beat</span></>}
    </button>
    {canRemove && <button type="button" className="gd-vs-remove" aria-label={"Remove " + p.name} onClick={remove}>×</button>}
  </div>;
}

export function AddVersusPlayer({ m, ids, pick }: { m: Model; ids: string[]; pick: (id: string) => void }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(""), [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null), tile = useRef<HTMLButtonElement>(null);
  const restore = useRef(false), listId = useId();
  const suggestions = useMemo(() => text.trim().length >= 2 ? versusSuggestions(m, ids, text) : [], [m, ids, text]);
  useLayoutEffect(() => {
    if (open) input.current?.focus();
    else if (restore.current) { restore.current = false; tile.current?.focus(); }
  }, [open]);
  function choose(id: string) {
    setOpen(false); setText(""); setActive(-1); pick(id);
  }
  if (!open) return <button type="button" ref={tile} className="gd-vs-add" onClick={() => setOpen(true)}>Add player</button>;
  return <div className="gd-vs-search" data-own-escape="" onKeyDown={(e) => {
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); restore.current = true;
      setOpen(false); setText(""); setActive(-1);
    }
  }}>
    <label>Add player
      <input ref={input} role="combobox" aria-autocomplete="list" aria-controls={listId}
        aria-expanded={suggestions.length > 0} aria-activedescendant={active >= 0 ? listId + "-" + active : undefined}
        value={text} onChange={(e) => { setText(e.target.value); setActive(-1); }}
        onKeyDown={(e) => {
          if ((e.key === "ArrowDown" || e.key === "ArrowUp") && suggestions.length) {
            e.preventDefault();
            setActive((i) => e.key === "ArrowDown" ? (i + 1) % suggestions.length : i <= 0 ? suggestions.length - 1 : i - 1);
          } else if (e.key === "Enter" && suggestions[active]) {
            e.preventDefault(); choose(suggestions[active].id);
          }
        }} />
    </label>
    <ul id={listId} role="listbox" aria-label="Player suggestions" hidden={!suggestions.length}>
      {suggestions.map((p, i) => <li key={p.id} role="presentation">
        <button type="button" role="option" id={listId + "-" + i} aria-selected={active === i}
          tabIndex={-1} onClick={() => choose(p.id)}><b>{p.name}</b><small>{p.pos} · {p.nfl}</small></button>
      </li>)}
    </ul>
    {text.trim().length >= 2 && !suggestions.length && <p role="status">No one here matches "{text}".</p>}
  </div>;
}
