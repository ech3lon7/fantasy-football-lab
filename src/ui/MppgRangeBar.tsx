import { useLayoutEffect, useRef, type JSX } from "react";
import { mppgBarGeometry, type MppgBar } from "../domain/view/mppg-bar";
import { replay } from "./motion";

export function MppgRangeBar({ bar, scale, variant }: { bar: MppgBar; scale: { min: number; max: number }; variant: "card" | "row" }): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const { line, band, tick } = mppgBarGeometry(bar, scale);
  const { low, lowerMiddle, upperMiddle, high, value } = bar;
  useLayoutEffect(() => {
    const el = root.current!;
    const combined = el.querySelector<HTMLElement>(".gd-mbar-combined")!;
    combined.hidden = true;
    const allLabels = Array.from(el.querySelectorAll<HTMLElement>("span"));
    allLabels.forEach((label) => { label.style.setProperty("--mbar-shift", "0px"); });
    const labels = Array.from(el.querySelectorAll<HTMLElement>("[data-below]"));
    labels.forEach((label) => { label.hidden = false; });
    const bounds = el.getBoundingClientRect();
    const clampLabel = (label: HTMLElement) => {
      const rect = label.getBoundingClientRect();
      let shift = rect.left < bounds.left ? bounds.left - rect.left : 0;
      if (rect.right + shift > bounds.right) shift = bounds.right - rect.right;
      label.style.setProperty("--mbar-shift", `${shift}px`);
    };
    allLabels.filter((label) => label !== combined).forEach(clampLabel);
    const rects = labels.map((label) => label.getBoundingClientRect());
    labels.forEach((label, i) => {
      if (!label.hasAttribute("data-band-end")) return;
      label.hidden = rects.some((other, j) => j !== i && rects[i].left < other.right + 4 && rects[i].right + 4 > other.left);
    });
    const bad = el.querySelector<HTMLElement>(".gd-mbar-bad")!;
    const great = el.querySelector<HTMLElement>(".gd-mbar-great")!;
    const badRect = bad.getBoundingClientRect(), greatRect = great.getBoundingClientRect();
    const collide = badRect.left < greatRect.right + 4 && badRect.right + 4 > greatRect.left;
    bad.hidden = great.hidden = collide;
    combined.hidden = !collide;
    if (collide) clampLabel(combined);
    el.querySelectorAll<HTMLElement>(".m-draw").forEach((draw) => replay(draw, "m-draw"));
  }, [low, lowerMiddle, upperMiddle, high, value, scale.min, scale.max, variant]);
  const f = (n: number) => n.toFixed(1);
  return <div ref={root} className="gd-mbar" data-variant={variant} role="img" aria-label={`MPPG ${f(value)}; normal ${f(lowerMiddle)}–${f(upperMiddle)}; bad ${f(low)}; great ${f(high)}`}>
    <div className="gd-mbar-track">
      <div className="gd-mbar-line m-draw" style={{ left: `${line[0]}%`, width: `calc(${line[1]}% - ${line[0]}%)` }} />
      <div className="gd-mbar-band m-draw" style={{ left: `${band[0]}%`, width: `calc(${band[1]}% - ${band[0]}%)` }} />
      <div className="gd-mbar-tick" style={{ left: `${tick}%` }} />
      <span className="gd-mbar-value m-fade" style={{ left: `${tick}%` }}>{variant === "card" ? "MPPG " : ""}{f(value)}</span>
      <span className="gd-mbar-end gd-mbar-bad m-fade" data-below style={{ left: `${line[0]}%` }}>{variant === "card" ? "bad " : ""}{f(low)}</span>
      <span className="gd-mbar-end gd-mbar-great m-fade" data-below style={{ right: `calc(100% - ${line[1]}%)` }}>{variant === "card" ? "great " : ""}{f(high)}</span>
      <span className="gd-mbar-end gd-mbar-combined m-fade" hidden style={{ left: `calc((${line[0]}% + ${line[1]}%) / 2)` }}>{variant === "card" ? `bad ${f(low)} · great ${f(high)}` : `${f(low)}–${f(high)}`}</span>
      <span className="gd-mbar-end gd-mbar-band-end m-fade" data-below data-band-end style={{ left: `${band[0]}%` }}>{f(lowerMiddle)}</span>
      <span className="gd-mbar-end gd-mbar-band-end m-fade" data-below data-band-end style={{ left: `${band[1]}%` }}>{f(upperMiddle)}</span>
      {variant === "card" && <span className="gd-mbar-normal m-fade" style={{ left: `calc((${band[0]}% + ${band[1]}%) / 2)` }}>normal</span>}
    </div>
  </div>;
}
