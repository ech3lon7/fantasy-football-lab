import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { replay } from "../../../ui/motion";

const subscribe = (notify: () => void) => {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-animation"] });
  return () => observer.disconnect();
};
const isFull = () => document.documentElement.dataset.animation === "full";
export const useVersusFullMotion = () => useSyncExternalStore(subscribe, isFull, () => false);

// Restart the opening on the same element so Replay keeps focus.
export function useVersusOpening(full: boolean, run: number) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !full) return;
    replay(el, "gd-vs-opening");
    const timer = window.setTimeout(() => el.classList.remove("gd-vs-opening"), 8200);
    return () => { window.clearTimeout(timer); el.classList.remove("gd-vs-opening"); };
  }, [full, run]);
  return root;
}

// Count the displayed chance while keeping its final accessible value constant.
export function VersusChance({ chance, beat, run, full }: { chance: number; beat: string; run: number; full: boolean }) {
  const [shown, setShown] = useState(full ? 0 : chance);
  const current = useRef(shown), previous = useRef<{ beat: string; run: number } | null>(null);
  useLayoutEffect(() => {
    const opening = !previous.current || previous.current.run !== run;
    previous.current = { beat, run };
    if (!full) { current.current = chance; setShown(chance); return; }
    const from = opening ? 0 : current.current, duration = opening ? 1900 : 600;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const value = from + (chance - from) * (1 - (1 - t) ** 3);
      current.current = value; setShown(value);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [chance, beat, run, full]);
  return <>
    <span aria-hidden="true">{Math.round((full ? shown : chance) * 100)}%</span>
    <span className="visually-hidden">{Math.round(chance * 100)}%</span>
  </>;
}

export const ringStyle = (ring: number) => ({ "--vs-offset": 1 - ring } as CSSProperties);
