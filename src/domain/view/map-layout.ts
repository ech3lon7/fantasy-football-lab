import type { PastDot } from "../map-weeks";
import { BIG_GAME_TOP, hasPlayed, isShown, type MapChoice, type MapDot, type MapView } from "./player-map";

// The map's geometry: where dots, grid lines and names go on a chart of a given size. Nothing here knows about football.
export const MAP_MARGIN = { left: 46, right: 16, top: 14, bottom: 46 };
export const MAX_ZOOM = 10;
export const TAP_RADIUS = 24;
export const PHONE_NAMES = 14;
export interface MapZoom { k: number; tx: number; ty: number }
export const NO_ZOOM: MapZoom = { k: 1, tx: 0, ty: 0 };
export interface MapSize { width: number; height: number }
type Range = [number, number];
export interface MapDomain { x: Range; y: Range }

// Both axes cover every dot with a little room. Ranks run backwards, so number 1 is at the top right.
export function mapDomain(dots: Pick<MapDot, "x" | "y">[], ranks: boolean, by?: MapView): MapDomain {
  if (!dots.length) return { x: [0, 1], y: [0, 1] };
  const xs = dots.map((d) => d.x), ys = dots.map((d) => d.y);
  if (ranks) { const last = Math.max(...xs, ...ys, 2), axis = (): Range => [last * 1.03, 1 - last * 0.05]; return { x: axis(), y: axis() }; }
  const pad = (values: number[]): Range => {
    const low = Math.min(...values), high = Math.max(...values), span = high - low || 1;
    return [low - span * 0.05, high + span * 0.07];
  };
  // The chance starts at zero; a change always shows the line of no change.
  if (by === "bigGame") return { x: pad(xs), y: [0, BIG_GAME_TOP] };
  if (by === "week") { const [low, high] = pad(ys); return { x: pad(xs), y: [Math.min(low, -0.8), Math.max(high, 0.8)] }; }
  if (by === "trend") { const [low, high] = pad(ys); return { x: pad(xs), y: [Math.min(low, -0.8), Math.max(high, 0.8)] }; }
  return { x: pad(xs), y: pad(ys) };
}

const inner = (size: MapSize) => ({ width: Math.max(1, size.width - MAP_MARGIN.left - MAP_MARGIN.right), height: Math.max(1, size.height - MAP_MARGIN.top - MAP_MARGIN.bottom) });
// Zoom from 1 to 10 times, never dragged past the edge.
export function clampZoom(zoom: MapZoom, size: MapSize): MapZoom {
  const { width, height } = inner(size), k = Math.max(1, Math.min(MAX_ZOOM, zoom.k));
  return { k, tx: Math.min(0, Math.max(width * (1 - k), zoom.tx)), ty: Math.min(0, Math.max(height * (1 - k), zoom.ty)) };
}
// Zoom by a factor and keep the point under the finger or pointer where it is.
export function zoomAt(zoom: MapZoom, factor: number, x: number, y: number, size: MapSize): MapZoom {
  const k = Math.max(1, Math.min(MAX_ZOOM, zoom.k * factor)), by = k / zoom.k, px = x - MAP_MARGIN.left, py = y - MAP_MARGIN.top;
  return clampZoom({ k, tx: px - (px - zoom.tx) * by, ty: py - (py - zoom.ty) * by }, size);
}

export interface MapScale { x: (value: number) => number; y: (value: number) => number; ticksX: number[]; ticksY: number[] }
export function mapScale(domain: MapDomain, zoom: MapZoom, size: MapSize, ranks: boolean): MapScale {
  const { width, height } = inner(size), { left, top } = MAP_MARGIN, [x0, x1] = domain.x, [y0, y1] = domain.y;
  const atX = (px: number) => x0 + ((px - left - zoom.tx) / zoom.k / width) * (x1 - x0);
  const atY = (py: number) => y0 + (1 - (py - top - zoom.ty) / zoom.k / height) * (y1 - y0);
  const ticks = (a: number, b: number, count: number) => niceTicks(a, b, count).filter((t) => !ranks || (t >= 1 && Number.isInteger(t)));
  return {
    x: (v) => left + zoom.tx + (zoom.k * width * (v - x0)) / (x1 - x0),
    y: (v) => top + zoom.ty + zoom.k * height * (1 - (v - y0) / (y1 - y0)),
    ticksX: ticks(atX(left), atX(left + width), size.width < 600 ? 5 : 9), ticksY: ticks(atY(top + height), atY(top), 7),
  };
}
// Round steps of 1, 2 or 5, at most about `count` of them.
export function niceTicks(a: number, b: number, count: number): number[] {
  const low = Math.min(a, b), high = Math.max(a, b);
  if (!(high > low)) return [];
  const raw = (high - low) / count, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((s) => s * power).find((s) => s >= raw) ?? power * 10;
  const ticks: number[] = [];
  for (let i = Math.ceil(low / step); i * step <= high + 1e-9; i++) ticks.push(Number((i * step).toFixed(4)));
  return ticks;
}

// shown: he fits the Show choice; the others are faded. started: his game has begun, on the two weekly charts that show it. named: he gets a name when there is room.
export interface PlacedDot { id: string; x: number; y: number; marked: boolean; shown: boolean; started: boolean; selected: boolean; named: boolean; priority: number; text: string }
export interface PlacedName { id: string; x: number; y: number; anchor: "start" | "middle" | "end"; leader: boolean }
type Box = [number, number, number, number];
const dotRadius = (marked: boolean, k: number) => (marked ? 7.5 : 5.5) * Math.min(1.7, 1 + (k - 1) * 0.12);
export const markRadius = dotRadius;

// helped: free agents the map rings for your team; they are always named when there is room.
// Dots in screen pixels, in drawing order: faded ones first, then started games, then plain ones, then marked ones, with free agents on top.
export function placeDots(dots: MapDot[], scale: MapScale, zoom: MapZoom, show: MapChoice["show"], selected: string | null, by?: MapView, phone = false, helped: ReadonlySet<string> = new Set()): PlacedDot[] {
  const weekly = by === "week" || by === "bigGame", begun = (p: MapDot["player"]) => weekly && hasPlayed(p);
  // Trending names everyone. On a phone, the two weekly charts name the 14 that matter most until you zoom in.
  const rank = ({ player: p, y, marked }: MapDot) => (marked ? 20 : 0) + (helped.has(p.id) ? 30 : 0) + (p.free ? 6 : 0) + (p.mine ? 5 : 0) - p.ranks.average / 200 + (by === "bigGame" ? y * 60 : 0) - (begun(p) ? 15 : 0);
  const few = phone && zoom.k < 1.6 && weekly
    ? new Set(dots.filter((d) => (d.marked || helped.has(d.player.id)) && isShown(d.player, show)).sort((a, b) => rank(b) - rank(a)).slice(0, PHONE_NAMES).map((d) => d.player.id)) : null;
  return dots.map((d) => {
    const { player: p, x, y, marked, arrow } = d;
    const shown = isShown(p, show), chosen = p.id === selected, started = begun(p), score = started ? p.week!.played!.score : null;
    return { free: p.free, dot: {
      id: p.id, x: scale.x(x), y: scale.y(y), marked, shown, started, selected: chosen,
      named: shown && (chosen || (few ? few.has(p.id) : marked || helped.has(p.id) || by === "trend" || show !== "all" || zoom.k >= 1.6 || (p.mine && zoom.k > 1.2))),
      priority: (chosen ? 100 : 0) + rank(d),
      text: `${arrow ? (arrow > 0 ? "▲ " : "▼ ") : ""}${p.short}${p.out ? " (out)" : ""}${score === null ? "" : ` ${score.toFixed(1)}`}`,
    } };
  }).sort((a, b) => Number(a.dot.shown) - Number(b.dot.shown) || Number(b.dot.started) - Number(a.dot.started) || Number(a.dot.marked) - Number(b.dot.marked) || Number(a.free) - Number(b.free)).map(({ dot }) => dot);
}

// A saved week's dots: picks are big, and picks and hits are named. On a phone, only the 14 that matter most until you zoom in.
export function placePast(dots: PastDot[], scale: MapScale, zoom: MapZoom, show: MapChoice["show"], selected: string | null, phone = false): PlacedDot[] {
  const matters = (d: PastDot) => d.marked || d.mark === "hit", rank = (d: PastDot) => (d.marked ? 20 : 0) + (d.mark === "hit" ? 10 : 0) + (d.player.mine ? 5 : 0) + (d.player.score ?? 0) / 10;
  const few = phone && zoom.k < 1.6 ? new Set(dots.filter((d) => matters(d) && isShown(d.player, show)).sort((a, b) => rank(b) - rank(a)).slice(0, PHONE_NAMES).map((d) => d.player.id)) : null;
  return dots.map((d): PlacedDot => {
    const { player: p } = d, shown = isShown(p, show), chosen = p.id === selected;
    return {
      id: p.id, x: scale.x(d.x), y: scale.y(d.y), marked: d.marked, shown, started: false, selected: chosen,
      named: shown && (chosen || (few ? few.has(p.id) : matters(d) || show !== "all" || zoom.k >= 1.6)),
      priority: (chosen ? 100 : 0) + rank(d), text: `${p.short}${p.score === null ? "" : ` ${p.score.toFixed(1)}`}`,
    };
  }).sort((a, b) => Number(a.shown) - Number(b.shown) || Number(a.marked) - Number(b.marked));
}

// Put each name beside its dot without covering a dot or another name. A marked or chosen player with no room there gets
// his name farther out with a line to his dot; anyone else goes unnamed until you zoom in.
export function placeNames(dots: PlacedDot[], k: number, size: MapSize): PlacedName[] {
  const { left, top } = MAP_MARGIN, { width, height } = inner(size), right = left + width, bottom = top + height;
  const boxes: Box[] = dots.filter((d) => d.shown).map((d) => { const r = dotRadius(d.marked, k); return [d.x - r, d.y - r, d.x + r, d.y + r]; });
  const placed: PlacedName[] = [];
  const named = dots.filter((d) => d.named && d.x > left && d.x < right && d.y > top && d.y < bottom).sort((a, b) => b.priority - a.priority);
  for (const d of named) {
    const r = dotRadius(d.marked, k) + 2.5, w = d.text.length * (d.marked ? 7.2 : 6.7) + 2;
    const spots: [number, number, PlacedName["anchor"], boolean][] = [
      [r + 3, 4, "start", false], [-r - 3, 4, "end", false], [0, -r - 4, "middle", false], [0, r + 13, "middle", false],
      [r, -r, "start", false], [-r, -r, "end", false], [r, r + 9, "start", false], [-r, r + 9, "end", false],
    ];
    if (d.marked || d.selected) for (const far of [30, 46, 64, 84, 106]) for (let i = 0; i < 16; i++) {
      const angle = (Math.PI / 8) * i - Math.PI / 2, cos = Math.cos(angle);
      spots.push([cos * far, Math.sin(angle) * far + 4, cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle", true]);
    }
    for (const [dx, dy, anchor, leader] of spots) {
      const x = d.x + dx, y = d.y + dy, x0 = x - (anchor === "end" ? w : anchor === "middle" ? w / 2 : 0), box: Box = [x0, y - 11, x0 + w, y + 3];
      if (box[0] < left || box[2] > right || box[1] < top || box[3] > bottom) continue;
      if (boxes.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) continue;
      boxes.push(box);
      placed.push({ id: d.id, x, y, anchor, leader });
      break;
    }
  }
  return placed;
}

// The dot nearest a tap, within 24 pixels.
export function nearestDot<T extends { x: number; y: number }>(dots: T[], x: number, y: number): T | null {
  let best: T | null = null, distance = TAP_RADIUS;
  for (const d of dots) { const q = Math.hypot(d.x - x, d.y - y); if (q < distance) { distance = q; best = d; } }
  return best;
}
