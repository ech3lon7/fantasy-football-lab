import { type ReactNode } from "react";
import type { ScenarioMove } from "../../domain/roster-scenarios";
import { depthChart, type DepthTile } from "../../domain/view/roster";
import type { PositionGrade } from "../../domain/lineups";
import type { Model, Player } from "../../domain/valuation";
import { starterLineupsKey } from "../../domain/starter-lineups";
import { PlayerName } from "../../ui/PlayerName";
import { PlayerPhoto } from "../../ui/PlayerPhoto";
import { Chip } from "../../ui/primitives";
import { staggerIndex } from "../../ui/motion";
import { labelTone } from "../../domain/view/labels";
import { StarterLineupEditor } from "../StarterLineupEditor";
import { SimulationNote } from "./SimulationIssuePopover";
import { GradeBadge } from "../../ui/GradeBadge";
import { Formation } from "./Formation";
import { SwapFinder } from "./SwapFinder";

export { GradeBadge };

// The recent-games strip: one bar per played game on the group's scale, with gaps for unrecorded scores and byes marked.
function Strip({ tile, max }: { tile: DepthTile; max: number }) {
  if (tile.strip.length === 0)
    return <span className="gd-strip-na">No games yet</span>;
  return (
    <span
      className="gd-strip"
      role="img"
      aria-label={`Recent scores: ${tile.strip
        .map((s) =>
          s.isBye
            ? "bye"
            : s.points === null
              ? "unavailable"
              : s.points.toFixed(1),
        )
        .join(", ")}`}
    >
      {tile.strip.map((s) => (
        <i
          key={s.week}
          title={`Week ${s.week}: ${s.isBye ? "Bye" : s.points === null ? "unavailable" : s.points.toFixed(1)}`}
          style={{
            height: s.isBye
              ? 6
              : s.points === null
                ? 2
                : `${Math.max(4, (Math.max(0, s.points) / max) * 100)}%`,
            opacity:
              s.isBye || s.points === null
                ? undefined
                : Math.max(0.35, Math.min(1, 0.35 + 0.65 * (s.points / max))),
          }}
          data-gap={s.points === null && !s.isBye ? "" : undefined}
          data-bye={s.isBye ? "" : undefined}
        />
      ))}
    </span>
  );
}

// One roster tile: starters have a yellow edge and solid outline, bench players a faint outline.
export function PlayerTile({
  tile,
  player,
  max,
  index,
  onCut,
}: {
  tile: DepthTile;
  player: Player;
  max: number;
  index: number;
  onCut?: (id: string) => void;
}) {
  return (
    <article
      className="gd-tile m-pop"
      style={{ "--i": staggerIndex(index) } as React.CSSProperties}
      data-role={tile.role}
      data-player-row=""
    >
      {/* League roster tiles use a soft full-card portrait behind their statistics. */}
      <span className="gd-tile-photo"><PlayerPhoto player={player} size="fill" /></span>
      <div className="gd-tile-ident">
        <PlayerName
          p={player}
          className="player-link gd-tile-name"
          ariaLabel={`${tile.name} ${tile.pos} · ${tile.nfl}`}
        >
          <b>{tile.name}</b>
          <small>
            {tile.role === "Starter" ? `Starter · ${tile.slot}` : tile.role}
          </small>
        </PlayerName>
      </div>
      <div className="gd-tile-side">
        <span className="gd-tile-mppg" style={{ marginRight: "8px" }}>
          <small>MPPG</small>
          <strong style={{ fontWeight: 800 }}>{tile.mppg ?? tile.mppgReason ?? "—"}</strong>
        </span>
        <span className="gd-tile-eppg">
          <small>EPPG</small>
          {tile.eppg ?? "—"}
        </span>
        {onCut && (
          <button
            type="button"
            className="gd-tile-cut"
            aria-label={`Cut ${tile.name}`}
            title={`Cut ${tile.name} from simulation`}
            onClick={(e) => {
              e.stopPropagation();
              onCut(tile.id);
            }}
          >
            Cut
          </button>
        )}
      </div>
      <Strip tile={tile} max={max} />
      {(tile.labels.length > 0 ||
        (tile.injury && tile.injury.toUpperCase() !== "ACTIVE")) && (
        <span className="gd-tile-badges">
          {tile.labels.slice(0, 3).map((l) => (
            <Chip key={l} tone={labelTone(l)}>
              {l}
            </Chip>
          ))}
          {tile.injury && tile.injury.toUpperCase() !== "ACTIVE" && (
            <Chip tone="warning">{tile.injury}</Chip>
          )}
        </span>
      )}
    </article>
  );
}

// The Roster screen: the simulator, the depth chart for the active roster, and the marked-starters editor.
export function Roster({
  real,
  m,
  team,
  mine,
  grades,
  filters,
  onFilters,
  simulator,
  tryPair,
  onApplyDrop,
  onSwitchToLive,
  undoScenario,
  redoScenario,
}: {
  // Applies a cut and an add to a hypothetical roster; returns whether it worked.
  tryPair: (moves: ScenarioMove[], message?: string) => { ok: boolean; message: string };
  m: Model;
  real: Model;
  team: string;
  mine: boolean;
  grades: PositionGrade[];
  filters: Record<string, string>;
  onFilters: (patch: Record<string, string>) => void;
  simulator: ReactNode;
  onApplyDrop?: (team: string, playerId: string) => void;
  onSwitchToLive?: () => void;
  undoScenario: () => boolean;
  redoScenario: () => boolean;
}) {
  const chart = depthChart(m, team, grades);
  return (
    <div className="gd-roster">
      {simulator}
      <div data-scenario-root>
      {m.simulation ? <>
        <SimulationNote simulation={m.simulation} team={team} onApplyDrop={onApplyDrop} onSwitchToLive={onSwitchToLive} />
        <SwapFinder real={real} m={m} team={team} mine={mine} filters={filters} tryPair={tryPair} onUndo={undoScenario} onRedo={redoScenario} onBackToLive={onSwitchToLive} canUndo={m.simulation.scenario.cursor > 0} canRedo={m.simulation.scenario.cursor < m.simulation.scenario.moves.length} />
      </> : null}
      <section aria-label="Depth chart" className="gd-depth">
        <h2>{m.simulation ? `Depth chart · ${m.simulation.scenario.name}` : "Depth chart"}</h2>
        {!m.simulation && <SimulationNote
          simulation={m.simulation}
          team={team}
          onApplyDrop={onApplyDrop}
          onSwitchToLive={onSwitchToLive}
        />}
        <Formation
          key={m.simulation ? `${team}/${m.dataset.hash}/${m.simulation.scenario.id}/${m.simulation.scenario.cursor}/${filters[starterLineupsKey] ?? ""}` : `${team}/${m.dataset.hash}/live//${filters[starterLineupsKey] ?? ""}`}
          m={m}
          team={team}
          grades={grades}
          mine={mine}
          filters={filters}
          onFilters={onFilters}
          onSaveSimulation={(move) => tryPair([move]).ok}
        />
        {chart.every((group) => group.tiles.length === 0) && (
          <p>No players on this roster.</p>
        )}
      </section>
      {/* Starter choices keep their own saved setting; the editor is hidden while a simulation is active, as before. */}
      {!m.simulation && (
        <StarterLineupEditor
          key={`${team}/${m.dataset.hash}/${filters[starterLineupsKey] ?? ""}`}
          m={m}
          team={team}
          filters={filters}
          change={onFilters}
        />
      )}
      </div>
    </div>
  );
}
