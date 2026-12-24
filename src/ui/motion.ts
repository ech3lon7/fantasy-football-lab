import { useEffect, useRef, useState } from "react";

// Full-mode motion is multiplied by this (1 = normal speed); it must equal --m-slow in motion.css.
export const MOTION_SLOW = 1;

export function firstOpen(screen: string): boolean {
  try {
    const key = "ffl-motion-opened:" + screen;
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}

export function staggerIndex(i: number): number { return Math.min(i, 12); }

export function swipeDirection(from: string, to: string, order: readonly string[]): "r" | "l" {
  return order.indexOf(to) > order.indexOf(from) ? "r" : "l";
}

export function useValueFlash<T>(value: T): string {
  const previous = useRef(value);
  const [flashing, setFlashing] = useState(false);
  useEffect(() => {
    if (Object.is(previous.current, value)) return;
    previous.current = value;
    setFlashing(true);
    const timer = setTimeout(() => setFlashing(false), 200 * MOTION_SLOW);
    return () => clearTimeout(timer);
  }, [value]);
  return flashing ? "m-flash-on" : "";
}

export function replay(el: HTMLElement, className: string): void {
  el.classList.remove(className);
  el.getBoundingClientRect();
  el.classList.add(className);
}

const full = () => document.documentElement.dataset.animation === "full";

export function swipeOutClone(el: HTMLElement, dir: "r" | "l", ms: number, blur: boolean): void {
  if (!full()) return;
  const parent = el.parentElement;
  if (!parent) return;
  if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
  const scaled = ms * MOTION_SLOW;
  const clone = el.cloneNode(true) as HTMLElement;
  clone.classList.add("m-leaving");
  clone.dataset.swipe = dir;
  clone.dataset.blur = String(blur);
  clone.inert = true;
  clone.setAttribute("aria-hidden", "true");
  clone.style.left = `${el.offsetLeft}px`;
  clone.style.top = `${el.offsetTop}px`;
  clone.style.width = `${el.getBoundingClientRect().width}px`;
  clone.style.setProperty("--m-leave", `${scaled}ms`);
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  const timer = setTimeout(() => clone.remove(), scaled);
  clone.addEventListener("animationend", (event) => {
    if (event.target !== clone) return;
    clearTimeout(timer);
    clone.remove();
  });
  parent.append(clone);
}

export function flipSiblings(container: HTMLElement, before: Map<Element, DOMRect>): void {
  if (!full()) return;
  for (const child of Array.from(container.children)) {
    const old = before.get(child);
    if (!old || !(child instanceof HTMLElement)) continue;
    const after = child.getBoundingClientRect();
    child.style.transition = "none";
    child.style.transform = `translate(${old.left - after.left}px, ${old.top - after.top}px)`;
    requestAnimationFrame(() => {
      child.style.transition = `transform ${200 * MOTION_SLOW}ms ease-out`;
      child.style.transform = "none";
      setTimeout(() => { child.style.removeProperty("transition"); child.style.removeProperty("transform"); }, 200 * MOTION_SLOW);
    });
  }
}
