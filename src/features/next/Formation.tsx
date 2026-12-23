import { RolePos } from "../../ui/RolePos";
import { useMemo, useState, type CSSProperties } from "react";
import {
  formationLineup,
  formationView,
  type BackupView,
  type FormationView,
  type SlotCardView,
} from "../../domain/view/formation";
import {
  optimizeLineup,
  moveFormationPlayer,
  pinBlocker,
  type FormationSlot,
  type OptimizeResult,
} from "../../domain/lineup-optimizer";
import { clearPins, lineupPinsKey, pinsFor, setPin } from "../../domain/lineup-pins";
import { Pin } from "lucide-react";
import { saveStarterLineup, starterLineupsKey } from "../../domain/starter-lineups";
import type { ScenarioMove } from "../../domain/roster-scenarios";
import type { PositionGrade } from "../../domain/lineups";
import type { Model, Player } from "../../domain/valuation";
import { useFeedback } from "../../ui/feel/feedback";
import { GradeBadge } from "../../ui/GradeBadge";
import { PlayerName } from "../../ui/PlayerName";
import { PlayerPhoto } from "../../ui/PlayerPhoto";
import { Chip } from "../../ui/primitives";
import { staggerIndex, useValueFlash } from "../../ui/motion";
import { startCheck, type SlotCheck } from "../../domain/start-check";
import type { Slump } from "../../domain/slump";
import { StartCheckPanel } from "./StartCheck";
import { useStartCheck } from "./startCheckContext";
import { shownSlump, SlumpChip } from "./SlumpChip";

// The photo is a translucent full-card layer; missing images retain the initials fallback.
function FieldPhoto({ player }: { player: Player }) {
  return (
    <span className="gd-fc-av">
      <PlayerPhoto player={player} size="fill" className="gd-fc-photo" />
    </span>
  );
}

// Pins are workspace preferences; buttons stay available to explain why an unavailable player cannot be pinned.
function PinButton({ player, pinned, onToggle, backup = false }: {
  player: Player;
  pinned: boolean;
  onToggle: (id: string) => void;
  backup?: boolean;
}) {
  return (
    <button
      type="button"
      className={`${backup ? "gd-fb-pin" : "gd-fc-pin"}${pinned ? " on" : ""}`}
      aria-pressed={pinned}
      aria-label={pinned ? `Unpin ${player.name}` : `Pin ${player.name}: Optimize will always start him`}
      onClick={() => onToggle(player.id)}
    >
      <Pin aria-hidden="true" />
    </button>
  );
}

function BackupRow({
  backup,
  player,
  slump,
  pinned,
  onPin,
  onMove,
}: {
  backup: BackupView;
  player: Player | null;
  slump: Slump | null;
  pinned: boolean;
  onPin: (id: string) => void;
  onMove: (id: string) => void;
}) {
  return (
    <div
      className={`gd-fc-bk gd-fb-${backup.tone}${backup.empty ? " gd-fb-none" : ""}`}
      draggable={!!player}
      onDragStart={(event) => { event.stopPropagation(); if (player) event.dataTransfer.setData("text/plain", player.id); }}
    >
      {backup.empty || !player ? (
        <span className="gd-fc-bkn">No backup</span>
      ) : (
        <>
          {/* A dedicated handle keeps the dragged player unambiguous beside links and controls. */}
          <button type="button" className="gd-fc-move" draggable aria-label={`Drag ${player.name}`} onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.setData("text/plain", player.id); }}>⋮⋮</button>
          <PinButton player={player} pinned={pinned} onToggle={onPin} backup />
          <PlayerName
            p={player}
            className="gd-fc-bkn"
            ariaLabel={`${backup.fullName}, MPPG ${backup.mppgText}`}
          >
            {/* Desktop shows the condensed short name; the phone layout shows the last name. */}
            <span className="gd-fc-bkn-short">{backup.shortName}</span>
            <span className="gd-fc-bkn-last">{backup.lastName}</span>
          </PlayerName>
          <b>{backup.mppgText}</b>
          {/* The slump chip gets its own line, or it would squeeze the name out. */}
          {slump
            ? <span className="gd-fc-chips">{backup.availabilityTag && <Chip tone="warning" title={backup.availabilityTag.title}>{backup.availabilityTag.text}</Chip>}<SlumpChip slump={slump} /></span>
            : backup.availabilityTag && <Chip tone="warning" title={backup.availabilityTag.title}>{backup.availabilityTag.text}</Chip>}
          <button type="button" className="gd-fc-move" aria-label={`Start ${player.name} in this slot`} onClick={() => onMove(player.id)}>Start</button>
        </>
      )}
    </div>
  );
}

function SlotCard({
  card,
  m,
  isNew,
  flag,
  pins,
  onPin,
  onMove,
  selected,
  onSelect,
}: {
  card: SlotCardView;
  m: Model;
  isNew: boolean;
  flag: string | undefined;
  pins: string[];
  onPin: (id: string) => void;
  onMove: (id: string) => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const player = card.playerId ? (m.byId.get(card.playerId) ?? null) : null;
  const slump = player ? shownSlump(m, player) : null;
  return (
    <article className={`gd-fc m-pop gd-fc-${card.tone}${isNew ? " gd-fc-new" : ""}`} draggable={!!player} onDragStart={(event) => { if (player) event.dataTransfer.setData("text/plain", player.id); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); onMove(event.dataTransfer.getData("text/plain")); }}>
      <div className="gd-fc-ph">
        {/* Reuse the player profile's masked dot texture over the matchup-colored hero background. */}
        <span className="gd-hx-dots" aria-hidden="true" />
        {player && <PinButton player={player} pinned={pins.includes(player.id)} onToggle={onPin} />}
        <span className="gd-fc-badge" title={card.buildLine || undefined}>
          <b>{card.mppgText}</b>
          <small>MPPG</small>
        </span>
        {flag && <span className="gd-fc-flag" title={flag} role="img" aria-label={flag}>▼</span>}
        {!(card.availabilityTag && slump) && (card.availabilityTag || slump) && <span className="gd-fc-status">{card.availabilityTag && <Chip tone="warning" title={card.availabilityTag.title}>{card.availabilityTag.text}</Chip>}<SlumpChip slump={slump} /></span>}
        {card.flexPos && <span className="gd-fc-flex">{card.flexPos}</span>}
        {player ? (
          <span className="gd-fc-portrait" draggable onDragStart={(event) => event.dataTransfer.setData("text/plain", player.id)}><FieldPhoto player={player} /></span>
        ) : (
          <span className="gd-fc-av gd-fc-av-empty">—</span>
        )}
        {/* The portrait and bold player identity mirror the larger player profile. */}
        {player ? <PlayerName p={player} className="gd-fc-nm" ariaLabel={card.accessibleName}><span>{player.name.split(" ").slice(0, -1).join(" ")}</span><b>{player.name.split(" ").slice(-1)[0]}</b><small><RolePos p={player} /> · {player.nfl}</small></PlayerName> : <span className="gd-fc-nm" aria-label={card.accessibleName}>{card.shortName}</span>}
        {card.matchupLine && (
          <span className="gd-fc-mu">{card.matchupLine}</span>
        )}
        {isNew && <span className="gd-fc-newtag">▲ In</span>}
      </div>
      {/* Two chips don't fit over the photo without covering the face, so they sit under it. */}
      {card.availabilityTag && slump && <span className="gd-fc-chips"><Chip tone="warning" title={card.availabilityTag.title}>{card.availabilityTag.text}</Chip><SlumpChip slump={slump} /></span>}
      {player && <button type="button" className="gd-fc-move" onClick={() => onSelect(selected === player.id ? null : player.id)}>{selected === player.id ? "Cancel move" : "Move"}</button>}
      {selected && selected !== player?.id && <button type="button" className="gd-fc-move" onClick={() => onMove(selected)}>Place here</button>}
      {card.backups.map((backup, index) => (
        <BackupRow
          key={index}
          backup={backup}
          pinned={!!backup.playerId && pins.includes(backup.playerId)}
          onPin={onPin}
          onMove={onMove}
          player={
            backup.playerId ? (m.byId.get(backup.playerId) ?? null) : null
          }
          slump={backup.playerId && m.byId.has(backup.playerId) ? shownSlump(m, m.byId.get(backup.playerId)!) : null}
        />
      ))}
    </article>
  );
}

// One slot wrapper: the field grid column comes from the view model, and the media queries clear it.
function Slot({
  card,
  m,
  index,
  isNew,
  flag,
  pins,
  onPin,
  onMove,
  selected,
  onSelect,
}: {
  card: SlotCardView;
  m: Model;
  index: number;
  isNew: boolean;
  flag: string | undefined;
  pins: string[];
  onPin: (id: string) => void;
  onMove: (id: string, index: number) => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  return (
    <div
      className="gd-fs"
      data-slot={card.slot}
      data-label={card.label}
      style={
        {
          "--gd-col": card.column,
          "--gd-stagger": index,
          "--i": staggerIndex(index),
        } as CSSProperties
      }
    >
      <SlotCard card={card} m={m} isNew={isNew} flag={flag} pins={pins} onPin={onPin} onMove={(id) => onMove(id, card.index)} selected={selected} onSelect={onSelect} />
      <div className="gd-fs-lab">
        <b>{card.label}</b>
        <GradeBadge grade={card.grade} tone={card.gradeTone} />
      </div>
    </div>
  );
}

function FormationKey() {
  return (
    <div className="gd-fm-key">
      <b>This week's lineup</b>
      <span>
        Shows the lineup you saved this week, or your ESPN lineup. Optimize swaps in the highest-MPPG starters;
        pin a player to keep him starting. Under each card, the next two
        players who would fill the slot.
      </span>
      <span className="gd-fm-sw">
        <i className="gd-fc-good" />
        Good matchup
      </span>
      <span className="gd-fm-sw">
        <i className="gd-fc-mid" />
        Neutral
      </span>
      <span className="gd-fm-sw">
        <i className="gd-fc-bad" />
        Bad matchup
      </span>
      <span className="gd-fm-sw">
        <i className="gd-fc-out" />
        Bye / out
      </span>
    </div>
  );
}

function signed(value: number) {
  return `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}`;
}

// The line matches E10.7: "Start Marquise Dunn at FLEX over Cole Brannigan +1.9".
function changeLine(
  change: OptimizeResult["changes"][number],
  label: string,
) {
  const start = change.outName
    ? `Start ${change.inName} at ${label} over ${change.outName}`
    : `Start ${change.inName} at ${label}`;
  return `${start}${change.pinned ? " (pinned)" : ""} ${signed(change.gain)}`;
}

function FormationBar({
  view,
  optimized,
  manual,
  preview,
  labels,
  onOptimize,
  onUndo,
  onCopy,
  onSave,
  pins,
  pinNames,
  conflictNames,
  onClearPins,
}: {
  view: FormationView;
  optimized: OptimizeResult | null;
  manual: boolean;
  preview: OptimizeResult;
  labels: Map<number, string>;
  onOptimize: () => void;
  onUndo: () => void;
  onCopy: () => void;
  onSave: () => void;
  pins: string[];
  pinNames: string[];
  conflictNames: string[];
  onClearPins: () => void;
}) {
  const canOptimize = preview.changes.length > 0 && preview.conflicts.length === 0;
  const label = manual ? "Unsaved lineup" : optimized ? "Optimized lineup" : view.source;
  const totalFlash = useValueFlash(view.total);
  return (
    <div className="gd-fm-bar">
      <div className="gd-fm-tot">
        <small>{label} · MPPG</small>
        <b className={totalFlash}><span key={view.total}>{view.total.toFixed(1)}</span></b>
        <span>± {view.spread.toFixed(1)}</span>
      </div>
      {manual ? (
        <><span className="gd-fm-hint">Save these lineup changes in the app. ESPN is unchanged.</span><div className="gd-fm-acts"><button type="button" className="gd-fm-opt" onClick={onSave}>Save lineup</button><button type="button" className="gd-fm-opt gd-fm-ghost" onClick={onUndo}>Undo</button></div></>
      ) : optimized ? (
        <>
          <div className="gd-fm-res">
            <b>
              {signed(optimized.gain)} MPPG this week ·{" "}
              {optimized.currentTotal.toFixed(1)} →{" "}
              {optimized.optimizedTotal.toFixed(1)}
            </b>
            {optimized.changes.map((change) => (
              <span
                key={`${change.slotIndex}/${change.inId}`}
                className="gd-fm-ch"
              >
                {changeLine(
                  change,
                  labels.get(change.slotIndex) ?? change.slot,
                )}
              </span>
            ))}
            <span className="gd-fm-note">
              Set these in ESPN; this app never changes your ESPN lineup.
            </span>
          </div>
          <div className="gd-fm-acts">
            <button type="button" className="gd-fm-opt" onClick={onSave}>
              Save lineup
            </button>
            <button type="button" className="gd-fm-opt gd-fm-ghost" onClick={onCopy}>
              Copy changes
            </button>
            <button type="button" className="gd-fm-opt gd-fm-ghost" onClick={onUndo}>
              Undo
            </button>
          </div>
        </>
      ) : (
        <>
          <span className="gd-fm-hint">
            {preview.conflicts.length
              ? `Conflicting pins: ${conflictNames.join(", ")}.`
              : canOptimize
              ? preview.gain > 0
                ? `Optimizing gains ${signed(preview.gain)} MPPG with ${preview.changes.length} ${preview.changes.length === 1 ? "change" : "changes"}.`
                : `Optimizing takes out a player in a slump (${signed(preview.gain)} MPPG).`
              : "Already your best lineup."}
          </span>
          <button
            type="button"
            className="gd-fm-opt"
            disabled={!canOptimize}
            onClick={onOptimize}
          >
            {canOptimize || preview.conflicts.length ? "⚡ Optimize lineup" : "✓ Lineup is optimal"}
          </button>
        </>
      )}
      {pins.length > 0 && (
        <div className="gd-fm-pins">
          <Pin aria-hidden="true" />
          <span>
            {pins.length} pinned: {pinNames.join(", ")}. Optimize always starts them.
            {preview.pinCost !== null && ` Pins cost ${preview.pinCost.toFixed(1)} MPPG against the unpinned best.`}
          </span>
          <button type="button" onClick={onClearPins}>Clear pins</button>
        </div>
      )}
    </div>
  );
}

const flagText = (s: SlotCheck) => (s.swap?.slump ? `Start check: ${s.name} is in a slump, start ${s.swap.name}` : s.swap ? `Start check: ${s.swap.name} is ${s.swap.gain.toFixed(1)} better` : `Start check: ${s.reasons[0]?.text ?? "warning"}`);

// The Roster formation: Optimize bar, then the two field rows, the line of scrimmage, the key and special teams.
export function Formation({
  m,
  team,
  grades,
  mine,
  filters,
  onFilters,
  onSaveSimulation,
}: {
  // Whether this is your own team; only your lineup is checked.
  mine: boolean;
  m: Model;
  team: string;
  grades: PositionGrade[];
  filters: Record<string, string>;
  onFilters: (patch: Record<string, string>) => void;
  onSaveSimulation: (move: ScenarioMove) => boolean;
}) {
  const notify = useFeedback();
  // Hypothetical scenarios carry their own starter selections; live rosters use the saved app selection.
  const raw = m.simulation ? m.simulation.lineupsRaw : filters[starterLineupsKey];
  const pinsRaw = filters[lineupPinsKey];
  const pins = useMemo(() => pinsFor(pinsRaw, team, m.current), [pinsRaw, team, m.current]);
  const base = useMemo(
    () => formationLineup(m, team, raw),
    [m, team, raw],
  );
  const preview = useMemo(
    () => optimizeLineup(m, team, { current: base.lineup, pins }),
    [m, team, base, pins],
  );
  // The optimized result is view state only; the component's key resets it on a new import or simulation.
  const [optimized, setOptimized] = useState<OptimizeResult | null>(null);
  // Manual rearrangements stay as a draft until the user saves the exact slots.
  const [manual, setManual] = useState<FormationSlot[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const lineup = manual ?? optimized?.slots ?? base.lineup;
  const view = useMemo(
    () => formationView(m, team, grades, lineup, base.source),
    [m, team, grades, lineup, base.source],
  );
  const inputs = useStartCheck(m);
  const check = useMemo(() => (mine ? startCheck(m, inputs.data, team, lineup, inputs.now) : null), [m, inputs, team, lineup, mine]);
  const flags = new Map((check?.flagged ?? []).map((s) => [s.index, flagText(s)]));
  const labels = new Map(
    view.cards.map((card) => [card.index, card.label] as const),
  );
  const changed = new Set(
    optimized ? optimized.changes.map((change) => change.slotIndex) : [],
  );
  const copyLines = optimized
    ? optimized.changes.map((change) =>
        changeLine(
          change,
          labels.get(change.slotIndex) ?? change.slot,
        ),
      )
    : [];
  const line = view.cards.filter((card) => card.row === 1),
    back = view.cards.filter(
      (card) =>
        card.row === 2 && card.slot !== "K" && card.slot !== "D/ST",
    ),
    special = view.cards.filter(
      (card) => card.slot === "K" || card.slot === "D/ST",
    );

  function optimize() {
    setManual(null);
    setOptimized(preview);
    setToast("");
    notify("success");
  }

  // Reject unavailable pins with a visible reason and save valid selections only in workspace filters.
  function togglePin(id: string) {
    const reason = pinBlocker(m, team, id);
    if (!pins.includes(id) && reason) {
      setToast(`${m.byId.get(id)?.name ?? id} has no MPPG this week (${reason}), so he cannot be pinned.`);
      notify("caution");
      return;
    }
    onFilters({ [lineupPinsKey]: setPin(pinsRaw, team, m.current, id, !pins.includes(id)) });
    setOptimized(null);
    setToast("");
    notify("select");
  }

  function undo() {
    setManual(null);
    setSelected(null);
    setOptimized(null);
    setToast("");
  }

  // Persist the exact optimized slot assignments without changing the imported ESPN roster.
  function save() {
    const pending = manual ?? optimized?.slots;
    if (!pending) return;
    const assignments = [...pending].sort((a, b) => a.index - b.index).map((slot) => slot.playerId);
    const ids = assignments.filter((id): id is string => id !== null);
    try {
      if (m.simulation) {
        if (!onSaveSimulation({ kind: "lineup", team, ids, assignments })) return;
      } else {
        onFilters({ [starterLineupsKey]: saveStarterLineup(m, team, ids, raw, assignments) });
      }
      setOptimized(null);
      setManual(null);
      setToast("Lineup saved in the app. ESPN is unchanged.");
      notify("success");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Could not save lineup.");
      notify("caution");
    }
  }

  // All drag, click and keyboard actions share the same position-safe move rule.
  function move(id: string, index: number) {
    try {
      setManual(moveFormationPlayer(m, team, lineup, id, index));
      setOptimized(null);
      setSelected(null);
      setToast("Lineup changed. Save lineup to keep it.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Could not move player.");
    }
  }

  function copy() {
    const text = copyLines.join("\n");
    const write = navigator.clipboard?.writeText(text);
    if (!write) {
      setToast(`Clipboard unavailable. ${copyLines.join(" ")}`);
      return;
    }
    // Confirm copying only after the browser accepts the clipboard write.
    void write.then(() => setToast("Change lines copied.")).catch(() => {
      setToast(`Clipboard unavailable. ${copyLines.join(" ")}`);
    });
  }

  return (
    <>
      {base.errors.length > 0 && (
        <p className="gd-fm-error">{base.errors.join(" ")}</p>
      )}
      {base.note && <p className="gd-muted" role="status">{base.note}</p>}
      {check && lineup.some((s) => s.playerId) && <StartCheckPanel check={check} onStart={move} />}
      <div
        className={`gd-fm${optimized ? " gd-fm-optimized" : ""}`}
        role="group"
        aria-label="This week's lineup in formation"
      >
        <div
          onKeyDown={(event) => {
            if (event.key === "Escape" && optimized) {
              event.stopPropagation();
              undo();
            }
          }}
        >
          <FormationBar
            view={view}
            optimized={optimized}
            manual={manual !== null}
            preview={preview}
            labels={labels}
            onOptimize={optimize}
            onUndo={undo}
            onCopy={copy}
            onSave={save}
            pins={pins}
            pinNames={pins.map((id) => m.byId.get(id)?.name.split(" ").slice(-1)[0] ?? id)}
            conflictNames={preview.conflicts.map((id) => m.byId.get(id)?.name ?? id)}
            onClearPins={() => {
              onFilters({ [lineupPinsKey]: clearPins(pinsRaw, team) });
              setOptimized(null);
              setToast("");
            }}
          />
          {toast && (
            <p role="status" className="gd-fm-toast">
              {toast}
            </p>
          )}
        </div>
        <div className="gd-fm-line">
          {line.map((card, index) => (
            <Slot
              key={card.label}
              card={card}
              m={m}
              index={index}
              isNew={changed.has(card.index)}
              flag={flags.get(card.index)}
              pins={pins}
              onPin={togglePin}
              onMove={move}
              selected={selected}
              onSelect={setSelected}
            />
          ))}
        </div>
        <div className="gd-fm-los" aria-hidden="true" />
        <div className="gd-fm-back">
          <FormationKey />
          {back.map((card, index) => (
            <Slot
              key={card.label}
              card={card}
              m={m}
              index={line.length + index}
              isNew={changed.has(card.index)}
              flag={flags.get(card.index)}
              pins={pins}
              onPin={togglePin}
              onMove={move}
              selected={selected}
              onSelect={setSelected}
            />
          ))}
          <div className="gd-fm-st">
            <span className="gd-fm-st-h">Special teams</span>
            <div className="gd-fm-st-row">
              {special.map((card, index) => (
                <Slot
                  key={card.label}
                  card={card}
                  m={m}
                  index={line.length + back.length + index}
                  isNew={changed.has(card.index)}
                  flag={flags.get(card.index)}
                  pins={pins}
                  onPin={togglePin}
                  onMove={move}
                  selected={selected}
                  onSelect={setSelected}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
