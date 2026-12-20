import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { str } from "../../domain/contracts";
import type { CheckData } from "../../domain/start-check";
import type { Model } from "../../domain/valuation";
import { signedPoints } from "../../domain/fundamentals";
import { FUNDAMENTAL_GROUPS } from "../../storage/nflverse-data";
import {
  bigGameList, COOLING_HOW, findOnMap, hasPlayed, isShown, mapDots, mapLines, mapNotice, mapReason, mapTitle, mapViewIds, mayHaveToSit, playedText, PLAYED_LEGEND, sittingText, MAP_POSITIONS, MAP_VIEWS,
  playerMap, readMapChoice, type MapPlayer, type MapView,
} from "../../domain/view/player-map";
import {
  MAP_MARGIN, MAX_ZOOM, NO_ZOOM, mapDomain, mapScale, markRadius, nearestDot, placeDots, placeNames, zoomAt,
  type MapSize, type MapZoom, type PlacedDot,
} from "../../domain/view/map-layout";
import { PlayerName } from "../../ui/PlayerName";
import { Segmented } from "../../ui/primitives";
import { PickupVerdict } from "./StartCheck";

const positions = [...MAP_POSITIONS, "All"] as const;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const star = (x: number, y: number, r: number) => Array.from({ length: 10 }, (_, i) => {
  const a = Math.PI * i / 5 - Math.PI / 2, d = i % 2 ? r / 2 : r;
  return `${i ? "L" : "M"}${x + d * Math.cos(a)} ${y + d * Math.sin(a)}`;
}).join(" ") + " Z";

function Mark({ x, y, r, kind }: { x: number; y: number; r: number; kind: "free" | "mine" | "owned" }) {
  return kind === "free" ? <path className="gd-map-free" d={star(x, y, r * 1.5)} />
    : kind === "mine" ? <circle className="gd-map-mine" cx={x} cy={y} r={r} />
    : <circle className="gd-map-owned" cx={x} cy={y} r={Math.max(1, r - 1)} />;
}
function Legend({ big, started }: { big?: string; started: boolean }) {
  return <div className="gd-map-legend">
    {([["free", "Free agent"], ["owned", "On a team"], ["mine", "Your team"]] as const).map(([kind, label]) =>
      <span key={kind}><svg viewBox="0 0 24 24" aria-hidden="true"><Mark x={12} y={12} r={6} kind={kind} /></svg>{label}</span>)}
    <span>Bigger: {big ?? "worth a look"}</span>
    {started && <span>{PLAYED_LEGEND}</span>}
  </div>;
}

function Details({ m, data, player: p, by, onClose, closeRef, style }: {
  m: Model; data: CheckData; player: MapPlayer; by: MapView; onClose: () => void;
  closeRef: React.RefObject<HTMLButtonElement | null>; style?: React.CSSProperties;
}) {
  const owner = p.free ? "Free agent" : p.mine ? "Your team" : str(m.dataset.tables.ModelTeams.find((t) => str(t.TeamID) === p.owner)?.TeamName);
  const reason = mapReason(p, by), lines = mapLines(m, data, p.id), actual = m.byId.get(p.id)!;
  const weekly = (by === "week" || by === "bigGame") && p.week;
  const rows = weekly ? [
    ["MPPG this week", weekly.mppg, weekly.ranks.mppg], ["Fundamentals score", weekly.fundamentals, weekly.ranks.fundamentals],
    ["Last 3", p.recent, p.ranks.recent],
  ] as const : [
    ["Season", p.average, p.ranks.average], ["Last 3", p.recent, p.ranks.recent],
    ["This week's forecast", p.forecast, p.ranks.forecast], ["Expected from here", p.expected, p.ranks.expected],
  ] as const;
  return <div className="gd-map-card" role="dialog" aria-label={p.name} style={style}>
    <h3>{p.name}</h3>
    <button ref={closeRef} type="button" className="gd-map-close" aria-label="Close" onClick={onClose}>×</button>
    <span className="gd-map-owner" data-free={p.free}>{owner}</span>
    {(by === "week" || by === "bigGame") && hasPlayed(p) && <p className="gd-map-played">{playedText(p)}</p>}
    {reason && <p>{by === "bigGame" ? <b>{reason}</b> : reason}</p>}
    {by === "bigGame" && p.week?.bigGame?.signs.map((s) => <p key={s.key}><b>{s.title}: </b>{s.detail}</p>)}
    <dl>{rows.map(([label, value, rank]) => <div key={label}>
      <dt>{label}</dt><dd>{value === null ? "—" : value.toFixed(1)}</dd><dd className="gd-map-rank">{rank === null ? "—" : `${p.pos} ${rank}`}</dd>
    </div>)}</dl>
    {weekly && <>
      <p className="gd-map-muted">Points each fundamentals group adds or takes away</p>
      <div className="gd-map-groups">{FUNDAMENTAL_GROUPS.map((name) => {
        const value = weekly.groups[name], max = Math.max(2, ...FUNDAMENTAL_GROUPS.map((g) => Math.abs(weekly.groups[g])));
        return <div key={name}><span>{name}</span><span className="gd-map-group-track" aria-hidden="true"><i data-negative={value < 0} style={{ width: `${Math.abs(value) / max * 50}%` }} /></span><b>{signedPoints(value)}</b></div>;
      })}</div>
    </>}
    {!weekly && lines.map((line) => <p key={line.title} className="gd-map-line" data-good={line.good}>{line.good ? "▲" : "▼"} {line.title}</p>)}
    {!p.mine && <div className="gd-map-verdict"><span>For your team</span><PickupVerdict m={m} id={p.id} /></div>}
    <PlayerName p={actual} className="gd-map-open">Open player card</PlayerName>
  </div>;
}

type Point = { x: number; y: number };
type Gesture = { points: Map<number, Point>; travel: number; multi: boolean; distance: number | null };

function BigGameList({ rows, startedRows, selected, more, onMore, onPick }: {
  rows: ReturnType<typeof bigGameList>; startedRows: ReturnType<typeof bigGameList>; selected: string | null; more: boolean; onMore: () => void;
  onPick: (id: string, button: HTMLButtonElement) => void;
}) {
  return <aside className="gd-map-list">
    <h3>Likeliest big games</h3>
    {!rows.length ? <p>{startedRows.length ? "Every game here has started." : "Nobody here matches. Choose another position or team."}</p> : <ol>
      {rows.slice(0, more ? 25 : 8).map(({ player: p, chance, usual, why }, i) => <li key={p.id}>
        <button type="button" className="gd-map-list-row" aria-pressed={selected === p.id} onClick={(e) => onPick(p.id, e.currentTarget)}>
          <span className="gd-map-list-rank">{i + 1}</span>
          <b>{p.name}{(p.free || p.mine) && <span className="gd-map-list-tag" data-mine={p.mine}>{p.free ? "Free agent" : "Your team"}</span>}</b>
          <strong>{chance}</strong><small>{p.pos} v {p.week!.opponent} · MPPG {p.week!.mppg.toFixed(1)}</small><small>usually {usual}</small>
          {why && <small className="gd-map-list-why">{why}</small>}
        </button>
      </li>)}
    </ol>}
    {rows.length > 8 && <button type="button" className="gd-map-more" onClick={onMore}>{more ? "Show fewer" : `Show ${Math.min(25, rows.length) - 8} more`}</button>}
    {startedRows.length > 0 && <>
      <h3>Already started</h3><ol>
        {startedRows.slice(0, 5).map(({ player: p, chance, score }, i) => <li key={p.id}>
          <button type="button" className="gd-map-list-row" aria-pressed={selected === p.id} onClick={(e) => onPick(p.id, e.currentTarget)}>
            <span className="gd-map-list-rank">{i + 1}</span>
            <b>{p.name}{(p.free || p.mine) && <span className="gd-map-list-tag" data-mine={p.mine}>{p.free ? "Free agent" : "Your team"}</span>}</b>
            <strong>{score}</strong><small>{p.pos} v {p.week!.opponent} · MPPG {p.week!.mppg.toFixed(1)}</small><small>chance {chance}</small>
          </button>
        </li>)}
      </ol>
    </>}
  </aside>;
}

export function ScoutingMap({ m, data, team, now, filters, onFilters }: {
  m: Model; data: CheckData; team: string; now: number; filters: Record<string, string>; onFilters: (patch: Record<string, string>) => void;
}) {
  const teams = m.dataset.tables.ModelTeams.map((t) => ({ id: str(t.TeamID), name: str(t.TeamName) }));
  const choice = readMapChoice(filters, teams.map((t) => t.id)), { by, position, show, cooling } = choice;
  const [sitting, setSitting] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { setSitting(new Set()); }, [m.current]);
  const map = useMemo(() => playerMap(m, data, team, now, sitting), [m, data, team, now, sitting]);
  const dots = useMemo(() => mapDots(map, by, position, cooling), [map, by, position, cooling]);
  const players = useMemo(() => new Map(dots.map((d) => [d.player.id, d.player])), [dots]);
  const domain = useMemo(() => mapDomain(dots, by === "ranks", by), [dots, by]);
  const [zoom, setZoom] = useState<MapZoom>(NO_ZOOM), zoomRef = useRef<MapZoom>(NO_ZOOM);
  const [size, setSize] = useState<MapSize>({ width: 900, height: 640 });
  const [selected, setSelected] = useState<string | null>(null), [text, setText] = useState("");
  const [more, setMore] = useState(false);
  const [cardHeight, setCardHeight] = useState(0);
  const chart = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  const rowOpener = useRef<HTMLButtonElement | null>(null);
  const gesture = useRef<Gesture>({ points: new Map(), travel: 0, multi: false, distance: null });
  const clipId = useId(), view = MAP_VIEWS[by], notice = mapNotice(map, by);
  const scale = useMemo(() => mapScale(domain, zoom, size, by === "ranks"), [domain, zoom, size, by]);
  const placed = useMemo(() => placeDots(dots, scale, zoom, show, selected, by, size.width < 600), [dots, scale, zoom, show, selected, by, size.width]);
  const names = useMemo(() => placeNames(placed, zoom.k, size), [placed, zoom.k, size]);
  const player = selected ? dots.find((d) => d.player.id === selected)?.player : undefined;
  const point = selected ? placed.find((d) => d.id === selected) : undefined;
  const found = useMemo(() => findOnMap(map, by, position, text, cooling), [map, by, position, text, cooling]);
  const list = useMemo(() => by === "bigGame" ? bigGameList(map, position, show) : [], [map, by, position, show]);
  const startedList = useMemo(() => by === "bigGame" ? bigGameList(map, position, show, true) : [], [map, by, position, show]);
  const questionable = by === "bigGame" ? mayHaveToSit(map, position) : [];
  const sittingNames = mayHaveToSit(map, "All").filter((p) => sitting.has(p.id)).map((p) => p.name);
  const hasDots = dots.length > 0;
  useEffect(() => { if (selected && !player) setSelected(null); }, [selected, player]);
  const applyZoom = useCallback((next: MapZoom) => { zoomRef.current = next; setZoom(next); }, []);
  const reset = () => applyZoom(NO_ZOOM);
  const zoomAround = useCallback((factor: number, at: Point) => {
    applyZoom(zoomAt(zoomRef.current, factor, at.x, at.y, size));
  }, [applyZoom, size]);
  const plot = { x: MAP_MARGIN.left, y: MAP_MARGIN.top, width: Math.max(1, size.width - MAP_MARGIN.left - MAP_MARGIN.right), height: Math.max(1, size.height - MAP_MARGIN.top - MAP_MARGIN.bottom) };
  const inside = (d: PlacedDot) => d.x >= plot.x && d.x <= plot.x + plot.width && d.y >= plot.y && d.y <= plot.y + plot.height;
  const at = useCallback((e: { clientX: number; clientY: number }): Point => {
    const box = chart.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }, []);
  useLayoutEffect(() => {
    const el = chart.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth, height = el.clientHeight;
      if (width && height) setSize((old) => old.width === width && old.height === height ? old : { width, height });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el); measure();
    return () => observer.disconnect();
  }, [hasDots]);
  useLayoutEffect(() => {
    const card = closeRef.current?.parentElement;
    if (!card) return;
    const measure = () => setCardHeight(card.getBoundingClientRect().height);
    const observer = new ResizeObserver(measure);
    observer.observe(card); measure();
    return () => observer.disconnect();
  }, [selected, by]);
  useLayoutEffect(() => {
    if (!selected) return;
    closeRef.current?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 760px)").matches) chart.current?.scrollIntoView({ block: "start" });
  }, [selected]);
  const close = useCallback(() => {
    const id = selected;
    setSelected(null);
    const row = rowOpener.current;
    rowOpener.current = null;
    if (id) requestAnimationFrame(() => row ? row.focus() : svg.current?.querySelector<SVGGElement>(`[data-map-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
  }, [selected]);
  useEffect(() => {
    if (!selected) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault(); e.stopImmediatePropagation(); close();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [selected, close]);
  useEffect(() => {
    const el = chart.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest(".gd-map-card") || (zoomRef.current.k <= 1 && e.deltaY > 0)) return;
      e.preventDefault(); zoomAround(Math.exp(-e.deltaY * 0.0016), at(e));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoomAround, at, hasDots]);
  const pointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest("button, a, .gd-map-card")) return;
    const g = gesture.current;
    if (!g.points.size) { g.travel = 0; g.multi = false; g.distance = null; }
    g.points.set(e.pointerId, at(e));
    if (g.points.size > 1) g.multi = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const pointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current, old = g.points.get(e.pointerId);
    if (!old) return;
    const next = at(e), dx = next.x - old.x, dy = next.y - old.y;
    g.travel += Math.hypot(dx, dy); g.points.set(e.pointerId, next);
    if (g.points.size >= 2) {
      const [a, b] = [...g.points.values()], distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (g.distance && distance) zoomAround(distance / g.distance, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      g.distance = distance;
    } else if (zoomRef.current.k > 1 && g.travel > 6 && !g.multi) {
      const z = zoomRef.current;
      const nextZoom = { ...z, tx: z.tx + dx, ty: z.ty + dy };
      // A unit zoom around the plot origin clamps the translation through the shared geometry.
      applyZoom(zoomAt(nextZoom, 1, plot.x, plot.y, size));
    }
  };
  const pointerUp = (e: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = gesture.current;
    if (!g.points.has(e.pointerId)) return;
    g.points.delete(e.pointerId); g.distance = null;
    if (cancelled || g.multi || g.travel > 6) return;
    const p = at(e), hit = nearestDot(placed.filter((d) => d.shown && inside(d)), p.x, p.y);
    if (hit) { rowOpener.current = null; setSelected(hit.id); }
    else if (selected) close();
  };
  const center = () => point ? { x: point.x, y: point.y } : { x: size.width / 2, y: size.height / 2 };
  const search = (value: string) => {
    setText(value);
    const match = findOnMap(map, by, position, value, cooling);
    if (!match) return;
    const patch: Record<string, string> = {};
    if (position !== "All" && match.pos !== position) patch.scoutingMapPosition = match.pos;
    if (!isShown(match, show)) patch.scoutingMapShow = "all";
    if (Object.keys(patch).length) onFilters(patch);
    rowOpener.current = null; reset(); setSelected(match.id);
  };
  const diagonal = by === "breakout" || by === "ranks";
  const low = Math.max(Math.min(...domain.x), Math.min(...domain.y)), high = Math.min(Math.max(...domain.x), Math.max(...domain.y));
  const labelAt = low + (high - low) * 0.75, lx = scale.x(labelAt), ly = scale.y(labelAt);
  const angle = Math.atan2(scale.y(high) - scale.y(low), scale.x(high) - scale.x(low)) * 180 / Math.PI;
  const typical = position === "All" ? null : map.typical[position];
  const selectedStyle = point ? {
    left: clamp(point.x + 330 < size.width ? point.x + 20 : point.x - 330, 6, Math.max(6, size.width - 316)),
    top: clamp(point.y - cardHeight / 2, 6, Math.max(6, size.height - cardHeight - 6)),
  } : undefined;
  return <div className="gd-map-view">
    <div className="gd-map-views" role="group" aria-label="Map by">{(["This week", "The season"] as const).map((group) =>
      <div key={group} className="gd-map-view-group" role="group" aria-label={group}>
        <h3>{group}</h3><div>{mapViewIds.filter((id) => MAP_VIEWS[id].group === group).map((id) =>
          <button type="button" key={id} aria-pressed={by === id} onClick={() => { reset(); setSelected(null); setMore(false); onFilters({ scoutingMapBy: id }); }}>
            <b>{MAP_VIEWS[id].label}</b><small>{MAP_VIEWS[id].summary}</small>
          </button>)}</div>
      </div>)}</div>
    <div className="gd-map-controls">
      <Segmented label="Position" options={by === "bigGame" ? positions.filter((p) => p !== "QB") : positions} value={position} onChange={(p) => { reset(); setSelected(null); onFilters({ scoutingMapPosition: p }); }} />
      <label>Show <select aria-label="Show" value={show} onChange={(e) => onFilters({ scoutingMapShow: e.target.value })}>
        <option value="all">Everyone</option><option value="free">Free agents</option><option value="owned">Players on teams</option>
        <option value={team}>My team</option>{teams.filter((t) => t.id !== team).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
      {by === "trend" && <button type="button" className="gd-map-cooling" role="switch" aria-checked={cooling} onClick={() => {
        reset(); setSelected(null); onFilters({ scoutingMapCooling: cooling ? "off" : "on" });
      }}><i aria-hidden="true" />Cooling off</button>}
      <label className="gd-map-search">Find a player <input type="search" placeholder="Find a player" value={text} onChange={(e) => search(e.target.value)} /></label>
    </div>
    {text.trim().length >= 2 && !found && <p role="status">No one on this map matches "{text.trim()}".</p>}
    <section className="gd-map-panel">
      <h2 role="status">{mapTitle(dots, by, position, cooling)}</h2><p>{by === "trend" && cooling ? COOLING_HOW : view.how}</p>
      {questionable.length > 0 && <div className="gd-map-if" role="group" aria-label="Questionable. Who sits?">
        <span>Questionable. Who sits?</span>{questionable.map((p) => <button type="button" key={p.id} aria-pressed={sitting.has(p.id)} onClick={() => {
          setSitting((old) => { const next = new Set(old); if (next.has(p.id)) next.delete(p.id); else next.add(p.id); return next; });
          setSelected(null);
        }}>{p.name}</button>)}
      </div>}
      {by === "bigGame" && sittingNames.length > 0 && <div className="gd-map-what" role="status">
        <span>{sittingText(sittingNames)}</span><button type="button" onClick={() => { setSitting(new Set()); setSelected(null); }}>Clear</button>
      </div>}
      <Legend big={view.big} started={placed.some((d) => d.started)} />
      {notice && <div className="gd-banner" role="note">{notice}</div>}
      <div className="gd-map-body" data-list={by === "bigGame"}>
      {!dots.length ? <p>{notice ?? "No one to show here."}</p> :
        <div ref={chart} className="gd-map-chart" data-zoomed={zoom.k > 1}
          onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={(e) => pointerUp(e)} onPointerCancel={(e) => pointerUp(e, true)}>
          <svg ref={svg} width="100%" height="100%" viewBox={`0 0 ${size.width} ${size.height}`} role="group" aria-label="Player map">
            <defs><clipPath id={clipId}><rect x={plot.x} y={plot.y} width={plot.width} height={plot.height} /></clipPath></defs>
            {scale.ticksX.map((t) => <g key={t}><line className="gd-map-grid" x1={scale.x(t)} x2={scale.x(t)} y1={plot.y} y2={plot.y + plot.height} />
              <text className="gd-map-tick" x={scale.x(t)} y={plot.y + plot.height + 17} textAnchor="middle">{t}</text></g>)}
            {scale.ticksY.map((t) => <g key={t}><line className="gd-map-grid" x1={plot.x} x2={plot.x + plot.width} y1={scale.y(t)} y2={scale.y(t)} />
              <text className="gd-map-tick" x={plot.x - 7} y={scale.y(t) + 4} textAnchor="end">{by === "bigGame" ? `${Math.round(t * 100)}%` : by === "trend" && t > 0 ? `+${t}` : t}</text></g>)}
            <text className="gd-map-axis" x={plot.x + plot.width / 2} y={size.height - 8} textAnchor="middle">{view.across}{by !== "ranks" && " →"}</text>
            <text className="gd-map-axis" x={13} y={plot.y + plot.height / 2} textAnchor="middle" transform={`rotate(-90 13 ${plot.y + plot.height / 2})`}>{view.up}{by !== "ranks" && " →"}</text>
            <g clipPath={`url(#${clipId})`}>
              {by === "week" && position !== "All" && map.week.cutoffs[position] && (() => {
                const cut = map.week.cutoffs[position]!, x = scale.x(cut.mppg), y = scale.y(cut.fundamentals);
                return <>{x >= plot.x && x <= plot.x + plot.width && <line className="gd-map-ref" x1={x} x2={x} y1={plot.y} y2={plot.y + plot.height} />}
                  {y >= plot.y && y <= plot.y + plot.height && <><line className="gd-map-ref" x1={plot.x} x2={plot.x + plot.width} y1={y} y2={y} />
                    <text className="gd-map-reftext" x={plot.x + plot.width - 4} y={y - 5} textAnchor="end">{view.line}</text></>}
                </>;
              })()}
              {by === "trend" && scale.y(0) >= plot.y && scale.y(0) <= plot.y + plot.height && <>
                <line className="gd-map-ref" x1={plot.x} x2={plot.x + plot.width} y1={scale.y(0)} y2={scale.y(0)} />
                <text className="gd-map-reftext" x={plot.x + 6} y={scale.y(0) + 15}>{view.line}</text>
              </>}
              {diagonal && <><line className="gd-map-ref" x1={scale.x(low)} y1={scale.y(low)} x2={scale.x(high)} y2={scale.y(high)} />
                {lx > plot.x && lx < plot.x + plot.width && ly > plot.y && ly < plot.y + plot.height &&
                  <text className="gd-map-reftext" x={lx} y={ly + 17} transform={`rotate(${angle < -90 ? angle + 180 : angle} ${lx} ${ly})`}>{view.line}</text>}</>}
              {by === "best" && typical !== null && <><line className="gd-map-ref" x1={plot.x} x2={plot.x + plot.width} y1={scale.y(typical)} y2={scale.y(typical)} />
                <text className="gd-map-reftext" x={plot.x + plot.width - 4} y={scale.y(typical) + 16} textAnchor="end">{view.line}: {typical.toFixed(1)}</text></>}
              {placed.map((d) => {
                const p = players.get(d.id)!, r = markRadius(d.marked, zoom.k);
                const owner = p.free ? "Free agent" : p.mine ? "Your team" : teams.find((t) => t.id === p.owner)?.name ?? "";
                return <g key={d.id} data-map-id={d.id} className="gd-map-dot" data-shown={d.shown} data-started={d.started}
                  role={d.shown ? "button" : undefined} tabIndex={d.shown && inside(d) ? 0 : undefined}
                  aria-label={d.shown ? `${p.name}, ${p.pos} ${p.ranks.average}, ${owner}${d.started ? ", game started" : ""}` : undefined}
                  onKeyDown={(e) => { if (d.shown && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); rowOpener.current = null; setSelected(d.id); } }}>
                  {d.selected && <circle className="gd-map-selected" cx={d.x} cy={d.y} r={r + 6} />}
                  <Mark x={d.x} y={d.y} r={r} kind={p.free ? "free" : p.mine ? "mine" : "owned"} />
                </g>;
              })}
              {names.map((n) => {
                const d = placed.find((p) => p.id === n.id)!;
                const arrow = dots.find((p) => p.player.id === n.id)!.arrow;
                return <g key={n.id} className="gd-map-name" data-marked={d.marked} data-started={d.started} aria-hidden="true">
                  {n.leader && <line className="gd-map-leader" x1={d.x} y1={d.y} x2={n.x} y2={n.y - 4} />}
                  <text x={n.x} y={n.y} textAnchor={n.anchor}>{arrow !== 0 && <tspan data-up={arrow > 0}>{arrow > 0 ? "▲ " : "▼ "}</tspan>}{d.text.replace(/^[▲▼] /, "")}</text>
                </g>;
              })}
            </g>
          </svg>
          <div className="gd-map-zoom">
            <button type="button" aria-label="Zoom in" disabled={zoom.k >= MAX_ZOOM} onClick={() => zoomAround(1.6, center())}>+</button>
            <button type="button" aria-label="Zoom out" disabled={zoom.k <= 1} onClick={() => zoomAround(1 / 1.6, center())}>−</button>
            <button type="button" aria-label="Show everyone" disabled={zoom.k <= 1} onClick={reset}>All</button>
          </div>
          {player && point && <Details m={m} data={data} player={player} by={by} onClose={close} closeRef={closeRef} style={selectedStyle} />}
        </div>}
      {by === "bigGame" && <BigGameList rows={list} startedRows={startedList} selected={selected} more={more} onMore={() => setMore(!more)} onPick={(id, button) => {
        rowOpener.current = button;
        if (selected === id) close(); else setSelected(id);
      }} />}
      </div>
      {view.note && <p>{view.note}</p>}
      <p>Scroll, pinch or use the buttons to zoom. Names appear as you zoom in. Tap any dot for details.</p>
    </section>
  </div>;
}
