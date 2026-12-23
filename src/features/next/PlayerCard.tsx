import { mppgBar, mppgBarScale, mppgWarnings } from "../../domain/view/mppg-bar";
import { MppgRangeBar } from "../../ui/MppgRangeBar";
import { MppgWarningButton } from "../../ui/MppgWarnings";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { PlayerPopoverContext } from "../../ui/PlayerName";
import { PlayerStockChart } from "../../ui/PlayerStockChart";
import { NextRefreshScenarios } from "../../ui/NextRefreshScenarios";
import { LabelWhy } from "../../ui/LabelWhy";
import { usePopovers } from "../../ui/popover/PopoverStack";
import { isEditableTarget } from "../../ui/popover/keys";
import { playerCard, type Provenance } from "../../domain/view/player-card";
import { labelTone } from "../../domain/view/labels";
import type { Model } from "../../domain/valuation";
import { Chip } from "../../ui/primitives";
import { Radar } from "./Radar";
import { PlayerEvidence } from "./PlayerEvidence";
import { VersusView } from "./Versus";
import { addToVersus, versusPresent } from "../../domain/view/versus";
import { mppgMethodNote } from "../../domain/mppg";
import { forecastReasons } from "../../domain/weekly-forecast";
import { useFeedback } from "../../ui/feel/feedback";
import { PlayerHero } from "./PlayerHero";
import { calculatePlayerTiers } from "../../domain/player-tier";
import { heroShade } from "../../domain/view/player-hero";
import { staggerIndex } from "../../ui/motion";
import { addPlayerPlan, type AddPlan } from "../../domain/add-player";
import type { ScenarioMove } from "../../domain/roster-scenarios";
import { swapClickMoves, type SwapContext, type SwapRow } from "../../domain/swap-finder";
import { AddPlayerPanel } from "./AddPlayerPanel";
import { ThingsToKnow } from "./StartCheck";
import { shownSlump, SlumpChip } from "./SlumpChip";
import { NumbersBreakdown } from "./NumbersBreakdown";
import { useStartCheck } from "./startCheckContext";
import { addSummary } from "../../domain/start-check";

export interface PlayerAdding {
  team: string;
  context: () => SwapContext | null;
  apply: (moves: ScenarioMove[], text: { added: string; cut?: string; ir: boolean; verdict?: string }) => { ok: boolean; message: string };
  buildTrade: (owner: string, playerId: string) => void;
}

export const tabs = ["story", "numbers", "why", "calc"] as const;
export type CardTab = (typeof tabs)[number];
const tabLabels: Record<CardTab, string> = {
  story: "Story",
  numbers: "Numbers",
  why: "Why the labels",
  calc: "Calculation",
};
// Remember the last tab in the existing string-valued filter record; unknown values open on Story.
export const cardTabKey = "cardLastTab";
export const readCardTab = (raw?: string): CardTab =>
  tabs.find((t) => t === raw) ?? "story";

// Glyph pairs with colour so provenance never relies on colour alone.
const glyph: Record<Provenance, string> = { fact: "●", espn: "◆", model: "▲" };

interface Opener {
  openPlayer: (id: string, list?: string[]) => void;
  // Choose a player for the two-player comparison; the comparison opens once two are chosen.
  addToVersus: (id: string) => void;
  openVersus: () => void;
}

// Read the ids of the rows around a clicked link, so any marked table lets the card step to the next player.
export function listFromAnchor(anchor: HTMLElement): string[] | undefined {
  const row = anchor.closest("[data-player-row]");
  const siblings = row?.parentElement?.querySelectorAll(
    ":scope > [data-player-row]",
  );
  if (!siblings) return undefined;
  const ids: string[] = [];
  siblings.forEach((r) => {
    const href = r
      .querySelector<HTMLAnchorElement>('a[href^="#/player/"]')
      ?.getAttribute("href");
    const id = href?.split("/")[2];
    if (id && !ids.includes(id)) ids.push(id);
  });
  return ids.length > 1 ? ids : undefined;
}

// The card itself: coloured header, four tabs, and left and right keys to step through the list it was opened from.
function CardView({
  m,
  start,
  list,
  startTab,
  scrollToChart,
  saveTab,
  addToVersus,
  adding,
  close,
}: {
  m: Model;
  start: string;
  list?: string[];
  startTab: CardTab;
  scrollToChart: boolean;
  saveTab: (tab: CardTab) => void;
  addToVersus: (id: string) => void;
  adding: () => PlayerAdding;
  close: () => void;
}) {
  const notify = useFeedback();
  const [id, setId] = useState(start),
    [tab, setTab] = useState<CardTab>(startTab),
    chart = useRef<HTMLDivElement>(null),
    cardView = useRef<HTMLDivElement>(null),
    swipe = useRef<{ x: number; y: number } | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const check = useStartCheck(m);
  const [addPanel, setAddPanel] = useState<{ ctx: SwapContext | null; plan: AddPlan } | null>(null);
  const card = useMemo(() => playerCard(m, id), [m, id]),
    p = m.byId.get(id),
    at = list ? list.indexOf(id) : -1;
  // Tiers are display only; they rank every player once per snapshot.
  const tiers = useMemo(() => calculatePlayerTiers(m), [m]);
  const step = useCallback(
    (by: number) => {
      if (!list || at < 0) return;
      const next = list[at + by];
      if (next) {
        notify("tap");
        setId(next);
        setAddPanel(null);
      }
    },
    [list, at, notify],
  );
  useEffect(() => {
    if (!list || at < 0) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !cardView.current || cardView.current.closest("[inert]")) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target && (isEditableTarget(target) || target.closest('[role="radiogroup"], [role="listbox"], [role="menu"]'))) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      step(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [list, at, step]);
  // The chart badge opens the card scrolled to the moving-average chart.
  useEffect(() => {
    if (scrollToChart) chart.current?.scrollIntoView({ block: "nearest" });
  }, [scrollToChart]);
  if (!card || !p)
    return (
      <div className="gd-popover-body">
        <h2>Player unavailable</h2>
        <p>This player is not in the current snapshot.</p>
      </div>
    );
  const h = card.header;
  const cancelAdd = () => { setAddPanel(null); requestAnimationFrame(() => addButton.current?.focus()); };
  const applyAdd = (ctx: SwapContext, moves: ScenarioMove[], ir: boolean, cut?: SwapRow) => {
    // An add without a cut has no panel to confirm, so its verdict goes in the notice.
    const verdict = cut ? undefined : addSummary(ctx.projected, check.data, ctx.team, ctx.lineupsRaw, id, check.now)?.short;
    const result = adding().apply(moves, { added: p.name, ...(cut ? { cut: ctx.projected.byId.get(cut.cutId)!.name } : {}), ir, ...(verdict ? { verdict } : {}) });
    if (result.ok) close();
    else setAddPanel({ ctx, plan: { kind: "denied", message: result.message } });
  };
  const add = () => {
    const ctx = adding().context();
    if (!ctx) { setAddPanel({ ctx: null, plan: { kind: "denied", message: "Import a workbook before changing a simulation." } }); return; }
    const plan = addPlayerPlan(ctx, id, true);
    if (plan.kind === "add") applyAdd(ctx, plan.moves, plan.ir);
    else setAddPanel({ ctx, plan });
  };
  return (
    <div
      ref={cardView}
      className="gd-card-view"
      onTouchStart={(e) => {
        const t = e.touches[0];
        swipe.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = swipe.current,
          t = e.changedTouches[0];
        swipe.current = null;
        if (!start) return;
        const dx = t.clientX - start.x,
          dy = t.clientY - start.y;
        // A mostly sideways swipe steps to the next or previous player; a long downward swipe from the top closes the sheet.
        if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy))
          step(dx < 0 ? 1 : -1);
        else if (
          dy > 110 &&
          dy > 2 * Math.abs(dx) &&
          (e.currentTarget.closest(".gd-popover")?.scrollTop ?? 0) === 0
        )
          close();
      }}
    >
      <header
        className="gd-card-head gd-hx"
        style={
          {
            "--tc": h.colors.background,
            "--hx-mid": `${Math.round(heroShade(h.colors.background) * 1000) / 10}%`,
          } as React.CSSProperties
        }
      >
        <PlayerHero
          p={p}
          h={h}
          info={tiers.get(id)}
          chips={
            <>
              {h.injury && h.injury.toUpperCase() !== "ACTIVE" && (
                <Chip tone="warning">{h.injury}</Chip>
              )}
              <SlumpChip slump={shownSlump(m, p)} />
              {h.labels.map((label) => (
                <Chip key={label} tone={labelTone(label)}>
                  {label}
                </Chip>
              ))}
            </>
          }
        />
        <div className="gd-card-nums">
          {/* 3.2 ▲ MPPG · Week N leads */}
          <div
            className="gd-card-stat gd-card-mppg m-pop"
            style={{ "--i": 0 } as React.CSSProperties}
            aria-label="Matchup points per game"
          >
            <small className="m-fade">
              ▲ MPPG · WEEK {m.current}{" "}
              <MppgWarningButton warnings={mppgWarnings(h.mppg, p.pos)} playerName={p.name} />{" "}
              <span
                role="button"
                tabIndex={0}
                aria-label="MPPG method explanation"
                title={mppgMethodNote(m)}
                style={{ cursor: "help", opacity: 0.8 }}
              >
                ⓘ
              </span>
            </small>
            <strong style={{ fontSize: "72px", lineHeight: 0.9 }}>
              {h.mppg.value !== null ? h.mppg.value.toFixed(1) : "—"}
            </strong>
            {mppgBar(h.mppg) && <MppgRangeBar variant="card" scale={mppgBarScale([mppgBar(h.mppg)])} bar={mppgBar(h.mppg)!} />}
            {h.mppg.forecast && (
              <small className="gd-mppg-mix m-fade">
                Forecast {h.mppg.forecast.entry.model.toFixed(1)} · ESPN {h.mppg.espnWeekly!.toFixed(1)} · Old MPPG {h.mppg.forecast.oldValue.toFixed(1)}
              </small>
            )}
            {h.mppg.value === null && <small className="m-fade">{h.mppg.reason || "Unavailable"}</small>}
          </div>
          <div
            className="gd-card-stat gd-card-eppg m-pop"
            style={{ "--i": 1 } as React.CSSProperties}
            aria-label="Expected points per game"
          >
            <small className="m-fade">▲ EXPECTED PPG · SEASON</small>
            <strong style={{ fontSize: "54px", lineHeight: 1 }}>{h.eppg ?? "—"}</strong>
            {h.floor !== null && h.ceiling !== null ? (
              <small className="m-fade">
                Next game floor {h.floor} · ceiling {h.ceiling}
              </small>
            ) : (
              <small className="m-fade" title={h.rangeReason}>Range unavailable</small>
            )}
          </div>
          <div className="gd-card-stat m-pop" style={{ "--i": 2 } as React.CSSProperties}>
            <small className="m-fade">● RECENT 3</small>
            <strong>{h.recent ?? "—"}</strong>
          </div>
          <div className="gd-card-stat m-pop" style={{ "--i": 3 } as React.CSSProperties}>
            <small className="m-fade">▲ SURPLUS</small>
            <strong>{h.surplus ?? "—"}</strong>
          </div>
        </div>
        <div className="gd-card-actions">
          {p.owner === adding().team ? <span>On your roster</span> : <button type="button" className="gd-card-versus" ref={addButton} onClick={add}>Add to roster</button>}
          <button
            type="button"
            className="gd-card-versus"
            onClick={() => {
              notify("select");
              addToVersus(id);
            }}
          >
            Add to versus
          </button>
          {list && at >= 0 && (
            <div className="gd-card-step">
              <button
                type="button"
                aria-label="Previous player"
                aria-disabled={at === 0}
                onClick={() => step(-1)}
              >
                ‹
              </button>
              <span aria-live="polite">
                {at + 1} of {list.length}
              </span>
              <button
                type="button"
                aria-label="Next player"
                aria-disabled={at === list.length - 1}
                onClick={() => step(1)}
              >
                ›
              </button>
            </div>
          )}
        </div>
      </header>
      {addPanel && <AddPlayerPanel ctx={addPanel.ctx} addId={id} addName={p.name} plan={addPanel.plan} onCancel={cancelAdd}
        onCut={(row) => { if (addPanel.ctx) applyAdd(addPanel.ctx, swapClickMoves(addPanel.ctx, row), false, row); }}
        onBuildTrade={() => { if (addPanel.plan.kind === "trade") { adding().buildTrade(addPanel.plan.owner, id); close(); location.hash = "#/trade"; } }} />}
      <div
        className="gd-tabs gd-ptabs"
        role="tablist"
        aria-label="Player card sections"
      >
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`gd-tab-${t}`}
            aria-selected={tab === t}
            aria-controls="gd-tabpanel"
            onClick={() => {
              notify("tap");
              setTab(t);
              saveTab(t);
            }}
          >
            {tabLabels[t]}
          </button>
        ))}
      </div>
      <div
        className="gd-tabpanel"
        id="gd-tabpanel"
        role="tabpanel"
        aria-labelledby={`gd-tab-${tab}`}
      >
        {tab === "story" && (
          <>
            <section
              className="gd-card-matchups gd-story-panel"
              style={{ marginBottom: "18px" }}
              aria-label="Rest of season matchups"
            >
              <div
                className="gd-card-matchups-head"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <span className="gd-kick m-fade">MATCHUPS · REST OF SEASON</span>
                <span style={{ fontSize: "13px", opacity: 0.85, fontWeight: 600 }}>
                  {card.matchups.filter((mu) => mu.tone === "soft").length} soft ·{" "}
                  {card.matchups.filter((mu) => mu.tone === "tough").length} tough
                </span>
              </div>
              <div className="mu-strip" role="list" aria-label="Rest of season matchups">
                {card.matchups.map((mu, index) => (
                  <div
                    key={mu.week}
                    className="mu-cell m-pop"
                    style={{ "--i": staggerIndex(4 + index) } as React.CSSProperties}
                    data-tone={mu.tone}
                    role="listitem"
                  >
                    <small className="m-fade">W{mu.week}</small>
                    <b>{mu.bye ? "BYE" : mu.opponent}</b>
                    <span>
                      {mu.bye
                        ? "—"
                        : mu.diff !== null
                        ? `${mu.diff > 0 ? "+" : ""}${mu.diff.toFixed(1)}`
                        : "—"}
                    </span>
                  </div>
                ))}
              </div>
              <p
                style={{
                  margin: "8px 0 0",
                  fontSize: "11.5px",
                  opacity: 0.75,
                  lineHeight: 1.4,
                }}
              >
                Green = defence allows more than average to {h.pos}s · sand = average · red = allows less.
                From each defence's points allowed to the position in completed games. Context only:
                Expected PPG does not use it.
              </p>
            </section>
            <div className="gd-story-grid">
              <div className="gd-story-left">
                <ThingsToKnow m={m} id={id} />
                <NextRefreshScenarios m={m} p={p} defaultOpen />
                {h.blendLine && <small className="gd-blend">{h.blendLine}</small>}
                <ul className="gd-story">
                  {card.story.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
              <div className="gd-story-right">
                <div
                  ref={chart}
                  className="gd-story-panel"
                  role="region"
                  aria-label={`Moving-average chart for ${h.name}`}
                >
                  <span className="gd-kick m-fade">
                    Performance momentum &amp; moving averages
                  </span>
                  <PlayerStockChart
                    trend={card.chart.trend}
                    playerName={h.name}
                    position={h.pos}
                    leagueAvgVolume={card.chart.leagueAvgVolume}
                    height={200}
                  />
                </div>
                <div className="gd-story-panel">
                  <span className="gd-kick m-fade">Profile vs average {h.pos}</span>
                  <Radar axes={card.radar} />
                </div>
              </div>
            </div>
          </>
        )}
        {tab === "numbers" && (
          <>
            <NumbersBreakdown m={m} id={id} />
            {card.numbers.groups.map((g) => (
              <section
                key={g.provenance}
                className={`gd-numbers gd-${g.provenance}`}
              >
                <h3>
                  <span aria-hidden="true">{glyph[g.provenance]}</span>{" "}
                  {g.title}
                </h3>
                <dl>
                  {g.items.map((x) => (
                    <div key={x.label}>
                      <dt>{x.label}</dt>
                      <dd>{x.display}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            <PlayerEvidence p={p} m={m} />
            {card.numbers.unavailable.length > 0 && (
              <details className="gd-unavailable">
                <summary>
                  Unavailable ({card.numbers.unavailable.length})
                </summary>
                <dl>
                  {card.numbers.unavailable.map((x) => (
                    <div key={x.label}>
                      <dt>{x.label}</dt>
                      <dd>— {x.reason}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </>
        )}
        {tab === "why" && <LabelWhy p={p} m={m} />}
        {tab === "calc" && (
          <>
            <ol className="gd-calc">
              {card.calculation.map((s) => (
                <li key={s.label}>
                  <span>
                    <b>{s.label}</b>
                    <small>{s.note}</small>
                  </span>
                  <strong>{s.display ?? "—"}</strong>
                </li>
              ))}
            </ol>
            {h.mppg.buildLine && <><h4 className="gd-calc-sub">MPPG this week</h4><p className="gd-calc-mppg">{h.mppg.buildLine}</p></>}
            {h.mppg.forecast && forecastReasons(h.mppg.forecast.entry).length > 0 && <><h4 className="gd-calc-sub">Why the forecast differs from an average player</h4><p className="gd-calc-why">{forecastReasons(h.mppg.forecast.entry).join(" · ")}</p></>}
            <p className="gd-status">{card.status}</p>
          </>
        )}
      </div>
      <button type="button" className="gd-card-done" onClick={close}>
        Close
      </button>
    </div>
  );
}

const OpenPlayerContext = createContext<Opener | null>(null);

// Let any screen open the player card by id, optionally with the list it should step through.
export function useOpenPlayer(): Opener["openPlayer"] {
  const opener = useContext(OpenPlayerContext);
  return opener ? opener.openPlayer : () => {};
}

// Let a screen add a player to the comparison or reopen it.
export function useVersus(): Pick<Opener, "addToVersus" | "openVersus"> {
  const opener = useContext(OpenPlayerContext);
  return {
    addToVersus: opener ? opener.addToVersus : () => {},
    openVersus: opener ? opener.openVersus : () => {},
  };
}

// Open the one player card from anywhere; replaces the anchored popover while the preview is on.
export function PlayerCardProvider({
  m,
  lastTab,
  saveTab,
  versusRaw,
  saveVersus,
  returnRoute = "overview",
  adding,
  children,
}: {
  m: Model | null;
  lastTab: CardTab;
  saveTab: (tab: CardTab) => void;
  // The saved comparison pair, as "idA,idB".
  versusRaw: string;
  saveVersus: (raw: string) => void;
  returnRoute?: string;
  adding: PlayerAdding;
  children: ReactNode;
}) {
  const popovers = usePopovers(),
    [active, setActive] = useState<string | null>(null),
    keyRef = useRef<number | null>(null),
    versusKey = useRef<number | null>(null),
    latest = useRef({ m, lastTab, saveTab, versusRaw, saveVersus, returnRoute, adding });
  latest.current = { m, lastTab, saveTab, versusRaw, saveVersus, returnRoute, adding };
  // Open the saved comparison above any open card.
  const openVersus = useCallback(
    (ids?: string[], joining?: string) => {
      const model = latest.current.m;
      if (!model) return;
      const selected = ids ?? versusPresent(model, latest.current.versusRaw);
      // Only one Versus is open at a time.
      if (versusKey.current !== null) popovers.close(versusKey.current);
      const mine = popovers.open({
        title: "Versus",
        width: 1040,
        flush: true,
        render: (close) => (
          <VersusView m={latest.current.m ?? model} team={latest.current.adding.team} start={selected} joining={joining}
            save={(next) => latest.current.saveVersus(next.join(","))} close={close} />
        ),
        onClose: () => { if (versusKey.current === mine) versusKey.current = null; },
      });
      versusKey.current = mine;
    },
    [popovers],
  );
  const addVersus = useCallback(
    (id: string) => {
      const model = latest.current.m;
      if (!model) return;
      const { ids, full } = addToVersus(versusPresent(model, latest.current.versusRaw), id);
      if (!full) latest.current.saveVersus(ids.join(","));
      openVersus(ids, full ? id : undefined);
    },
    [openVersus],
  );
  const openPlayer = useCallback(
    (id: string, list?: string[], target?: "chart", trigger?: string) => {
      const model = latest.current.m;
      if (!model) return;
      // Replacing a card must not look like the person closing it, so forget the old key first.
      if (keyRef.current !== null) {
        const old = keyRef.current;
        keyRef.current = null;
        popovers.close(old);
      }
      const name = model.byId.get(id)?.name ?? "Player";
      let mine = -1;
      mine = popovers.open({
        title: name,
        flush: true,
        onClose: () => {
          if (keyRef.current !== mine) return;
          keyRef.current = null;
          setActive(null);
          // A card opened from a #/player/ address returns that address to This week when it closes.
          if (location.hash.startsWith("#/player/"))
            location.hash = `#/${latest.current.returnRoute}`;
        },
        render: (close) => (
          <CardView
            // Read the newest calculation, so a card opened while nightly data loads or a setting changes is not left behind.
            m={latest.current.m ?? model}
            start={id}
            list={list}
            startTab={target === "chart" ? "story" : latest.current.lastTab}
            scrollToChart={target === "chart"}
            saveTab={(t) => latest.current.saveTab(t)}
            addToVersus={(pid) => addVersus(pid)}
            adding={() => latest.current.adding}
            close={close}
          />
        ),
      });
      keyRef.current = mine;
      setActive(trigger ?? id);
    },
    [popovers],
  );
  // Never keep a card from another snapshot open.
  const seenHash = useRef(m?.dataset.hash);
  useEffect(() => {
    // Mounting, or the first model arriving, is not a change; only one snapshot replacing another closes the card.
    const previous = seenHash.current;
    if (previous === m?.dataset.hash) return;
    seenHash.current = m?.dataset.hash;
    if (previous !== undefined && keyRef.current !== null) {
      const key = keyRef.current;
      keyRef.current = null;
      popovers.close(key);
      setActive(null);
    }
  }, [m?.dataset.hash, popovers]);
  const opener = useMemo(
    () => ({
      openPlayer: (id: string, list?: string[]) => openPlayer(id, list),
      addToVersus: addVersus,
      openVersus: () => openVersus(),
    }),
    [openPlayer, addVersus, openVersus],
  );
  const context = useMemo(
    () => ({
      activeTrigger: active,
      open: (
        id: string,
        anchor: HTMLElement,
        trigger: string,
        target?: "chart",
      ) => openPlayer(id, listFromAnchor(anchor), target, trigger),
    }),
    [active, openPlayer],
  );
  return (
    <OpenPlayerContext.Provider value={opener}>
      <PlayerPopoverContext.Provider value={context}>
        {children}
      </PlayerPopoverContext.Provider>
    </OpenPlayerContext.Provider>
  );
}

// Open the card for the player in a #/player/:id route and send the address back to This week when it closes.
export function PlayerRouteOpener({
  route,
  ready,
}: {
  route: string;
  // The card can open only once the model has loaded, so a fresh page load with a player address still opens it.
  ready: boolean;
}) {
  const [head, id] = route.split("/"),
    openPlayer = useOpenPlayer(),
    lastOpenedRoute = useRef<string | null>(null);
  useEffect(() => {
    if (head !== "player") {
      lastOpenedRoute.current = null;
      return;
    }
    if (!id || !ready || lastOpenedRoute.current === route) return;
    lastOpenedRoute.current = route;
    openPlayer(id);
    // Open once per route change, not when the opener function is recreated.
  }, [head, id, ready, route]);
  return null;
}
