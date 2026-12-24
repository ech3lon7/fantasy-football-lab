import type { Tone } from "../../domain/view/player-compare";

// A place on a row's bar, 0 left to 1 right, 8px in from each end.
const at = (n: number) => `calc(${n * 100}% + ${8 - 16 * n}px)`;

export function RankBar({ tone, dot, before, line, marks }: {
  tone: Tone | null;
  dot: number;
  before: number | null;
  line: number | null;
  marks: number[];
}) {
  const low = before === null ? 0 : Math.min(before, dot), span = before === null ? 0 : Math.abs(dot - before);
  return (
    <div className="gd-cmp-bar" data-tone={tone} aria-hidden="true">
      <span className="gd-cmp-track" />
      {marks.map((mark, i) => <span key={i} className="gd-cmp-mark" style={{ left: at(mark) }} />)}
      {line !== null && <span className="gd-cmp-line" style={{ left: at(line) }} />}
      {before !== null && <span className="gd-cmp-link" style={{ left: at(low), width: `calc(${span * 100}% - ${span * 16}px)` }} />}
      {before !== null && <span className="gd-cmp-before" style={{ left: at(before) }} />}
      <span className="gd-cmp-dot" style={{ left: at(dot) }} />
    </div>
  );
}
