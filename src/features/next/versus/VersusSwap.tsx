import { RolePos } from "../../../ui/RolePos";
import { Fragment, useId, useMemo, useRef, useState } from "react";
import { SWAP_POSITIONS, versusSuggestions, type SwapPlayer, type SwapPosition } from "../../../domain/view/versus";
import type { Model } from "../../../domain/valuation";
import { PlayerPhoto } from "../../../ui/PlayerPhoto";

// The strip under the photos: tap a small photo to put a player in or take him out.
export function VersusSwap({ m, ids, strip, position, choose, joining, tap, cancel }: {
  m: Model; ids: string[]; strip: { mine: SwapPlayer[]; free: SwapPlayer[] }; position: SwapPosition;
  choose: (position: SwapPosition) => void; joining: SwapPlayer | null; tap: (id: string) => void; cancel: () => void;
}) {
  const groups = [["Your team", strip.mine], ["Free agents", strip.free]] as const;
  return <section className="gd-vs-swap" aria-label="Swap players">
    <div className="gd-vs-swap-head">
      <strong role="status">{joining ? `Who should ${joining.last} replace?` : "Tap to swap players in or out"}</strong>
      {joining ? <button type="button" className="gd-vs-cancel" onClick={cancel}>Cancel</button> : <>
        <div role="group" aria-label="Position" className="gd-vs-positions">
          {SWAP_POSITIONS.map((x) => <button key={x} type="button" aria-pressed={x === position} onClick={() => choose(x)}>{x}</button>)}
        </div>
        <FindAnyone m={m} ids={ids} pick={tap} />
      </>}
    </div>
    <div key={position} className="gd-vs-chips" role="group" aria-label="Players to swap in or out">
      {groups.map(([title, list]) => list.length > 0 && <Fragment key={title}>
        <span className="gd-vs-chips-title">{title}</span>
        {list.map((p) => {
          const on = ids.includes(p.id), value = p.mppg === null ? p.short : p.mppg.toFixed(1);
          return <button key={p.id} type="button" className="gd-vs-chip" data-vs-chip={p.id} data-out={p.mppg === null} data-joining={p.id === joining?.id} aria-pressed={on}
            aria-label={`${p.name}, ${p.noMppg ?? `${value} MPPG`}`} onClick={() => tap(p.id)}>
            <span className="gd-vs-chip-photo"><PlayerPhoto player={p} size={56} />
              {on && <svg className="gd-vs-check" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l2.7 2.7L10 3.5" /></svg>}</span>
            <b>{p.last}</b><small>{value}</small>
          </button>;
        })}
      </Fragment>)}
    </div>
  </section>;
}

function FindAnyone({ m, ids, pick }: { m: Model; ids: string[]; pick: (id: string) => void }) {
  const [text, setText] = useState(""), [active, setActive] = useState(-1), listId = useId(), input = useRef<HTMLInputElement>(null);
  const found = useMemo(() => text.trim().length >= 2 ? versusSuggestions(m, ids, text) : [], [m, ids, text]);
  const clear = () => { setText(""); setActive(-1); };
  const choose = (id: string) => { clear(); input.current?.focus(); pick(id); };
  return <div className="gd-vs-find" data-own-escape={text ? "" : undefined} onKeyDown={(e) => {
    if (e.key === "Escape" && text) { e.preventDefault(); e.stopPropagation(); clear(); input.current?.focus(); }
  }}>
    <input ref={input} type="text" role="combobox" aria-label="Find anyone" placeholder="Find anyone" aria-autocomplete="list" aria-controls={listId}
      aria-expanded={found.length > 0} aria-activedescendant={active >= 0 ? listId + "-" + active : undefined}
      value={text} onChange={(e) => { setText(e.target.value); setActive(-1); }}
      onKeyDown={(e) => {
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found.length) {
          e.preventDefault();
          setActive((i) => e.key === "ArrowDown" ? (i + 1) % found.length : i <= 0 ? found.length - 1 : i - 1);
        } else if (e.key === "Enter" && found[active]) { e.preventDefault(); choose(found[active].id); }
      }} />
    <ul id={listId} role="listbox" aria-label="Player suggestions" hidden={!found.length}>
      {found.map((p, i) => <li key={p.id} role="presentation">
        <button type="button" role="option" id={listId + "-" + i} aria-selected={active === i} tabIndex={-1} onClick={() => choose(p.id)}>
          <b>{p.name}</b><small><RolePos p={p} /> · {p.nfl}</small></button>
      </li>)}
    </ul>
    {text.trim().length >= 2 && !found.length && <p role="status">No one here matches "{text}".</p>}
  </div>;
}
