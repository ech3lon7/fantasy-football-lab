import { RolePos } from "../../../ui/RolePos";
import type { CSSProperties } from "react";
import type { SwapPlayer } from "../../../domain/view/versus";
import { PlayerPhoto } from "../../../ui/PlayerPhoto";
import type { Slump } from "../../../domain/slump";
import { SlumpChip } from "../SlumpChip";

export const orderStyle = (index: number) => ({ "--vs-i": index }) as CSSProperties;
export const columnsStyle = (count: number) => ({ "--vs-count": count }) as CSSProperties;

export function VersusPanel({ player: p, index, beat, canBeat, dim, asking, arrived, slump, pick, remove }: {
  player: Pick<SwapPlayer, "id" | "name" | "first" | "last" | "pos" | "nfl" | "colors">; index: number;
  beat: boolean; canBeat: boolean; dim: boolean; asking: boolean; arrived: boolean; slump?: Slump | null; pick: () => void; remove: () => void;
}) {
  return <div className={"gd-vs-panel-wrap" + (arrived ? " gd-vs-arrived" : "")} style={orderStyle(index)}>
    <button type="button" className="gd-vs-panel" data-vs-panel={p.id}
      aria-label={asking ? "Replace " + p.name : p.name + ", " + p.pos + ", " + p.nfl + (beat ? ". Player to beat" : canBeat ? ". Make him the player to beat" : "") + (slump ? ". In a slump" : "")}
      aria-pressed={asking ? undefined : beat} aria-disabled={!asking && !canBeat} data-beat={beat} data-dim={dim} onClick={() => (asking || canBeat) && pick()}
      style={{ background: p.colors.background }}>
      <span className="gd-vs-dots" aria-hidden="true" />
      <span className="gd-vs-shade" aria-hidden="true" />
      <span className="gd-vs-team-mark" aria-hidden="true">{p.nfl}</span>
      <span className="gd-versus-photo"><PlayerPhoto player={{ id: p.id, name: p.name, pos: p.pos, nfl: p.nfl }} size="fill" /></span>
      <span className="gd-vs-bottom-shade" aria-hidden="true" />
      <span className="gd-vs-panel-text">
        <span>{p.first}</span><strong>{p.last}</strong><span><RolePos p={p} /> · {p.nfl}</span>
        <SlumpChip slump={slump} />
      </span>
      {asking && <span className="gd-vs-replace" aria-hidden="true">Replace</span>}
      {beat && <><span className="gd-vs-frame" aria-hidden="true" /><span className="gd-vs-beat-tag">To beat</span></>}
    </button>
    {!asking && <button type="button" className="gd-vs-remove" aria-label={"Remove " + p.name} onClick={remove}>×</button>}
  </div>;
}
