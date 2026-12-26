import type { CSSProperties } from "react";
import { nextGenLine, type NextGenPlay } from "../../domain/view/next-gen";
import type { Model } from "../../domain/valuation";
import { useNextGen } from "../../ui/nextGenContext";

const timing = (start: number, length: number) => ({
  "--ngs-start": `${start}ms`,
  "--ngs-length": `${length}ms`,
}) as CSSProperties;

function Drawing({ play }: { play: NextGenPlay }) {
  if (play.kind === "pass") return (
    <svg className="ngs-drawing" viewBox="0 0 84 28" aria-hidden="true">
      <rect className="ngs-blue" x="20.75" y="4" width="2.5" height="20" />
      <path className="ngs-arc" d={play.path} pathLength={1} style={timing(0, 380)} />
      <circle className="ngs-ink" cx="6" cy="21" r="3" />
      <circle className="ngs-ring ngs-pass-ring" cx={play.targetX} cy="21" r="4.5" style={timing(370, 170)} />
      <ellipse className="ngs-ball ngs-pass-ball" cx="0" cy="0" rx="4" ry="2.6" style={{ ...timing(0, 400), offsetPath: `path("${play.path}")`, opacity: 0 }} />
    </svg>
  );
  const lineEnd = play.kind === "catch" ? play.catchX : play.lineX;
  const over = play.tip.from === "left";
  return (
    <svg className="ngs-drawing" viewBox="0 0 84 28" aria-hidden="true">
      <rect className="ngs-blue" x="4.75" y="4" width="2.5" height="20" />
      <rect className="ngs-ink m-draw ngs-draw" x="6" y="12.5" width={lineEnd - 6} height="3" style={timing(0, play.kind === "catch" ? 260 : over ? 320 : 300)} />
      {play.kind === "catch" && play.dots.map((x, i) => (
        <rect key={i} className="ngs-ink ngs-dot" x={x} y="12.75" width="2" height="2.5" style={timing(310 + 110 * (i + 1) / play.dots.length, 20)} />
      ))}
      {play.kind === "run" && <rect className="ngs-mark" x={play.markX - 1} y="6" width="2" height="16" />}
      <rect className={`ngs-tip m-draw ngs-draw${over ? "" : " ngs-from-right"}`} x={play.tip.x} y="10.5" width={play.tip.width} height="7" style={timing(play.kind === "catch" ? 440 : over ? 320 : 360, play.kind === "catch" ? 120 : over ? 240 : 200)} />
      {play.kind === "catch" && <circle className="ngs-ring" cx={play.catchX} cy="14" r="4.5" style={timing(250, 170)} />}
      <ellipse className={`ngs-ball ngs-${play.kind === "catch" ? "catch" : over ? "over" : "under"}-ball`} cx="0" cy="0" rx="4" ry="2.6" style={{
        ...timing(0, play.kind === "catch" || over ? 620 : 380),
        "--ngs-line-x": `${lineEnd}px`,
        "--ngs-run-x": `${play.kind === "catch" ? play.runX : lineEnd}px`,
        "--ngs-end-x": `${play.endX}px`,
        opacity: 0,
      } as CSSProperties} />
    </svg>
  );
}

export function NextGenLine({ m, id }: { m: Model; id: string }) {
  const stats = useNextGen();
  const player = m.byId.get(id);
  const line = player ? nextGenLine(m, player, stats) : null;
  if (!line) return null;
  return (
    <section key={id} className="ngs-line" aria-label="Next Gen Stats" data-tone={line.tone}>
      <div className="ngs-row" aria-hidden="true">
        <Drawing play={line.play} />
        <span className="ngs-text m-fade">{line.text}</span>
        <span className="ngs-label">Next Gen Stats</span>
      </div>
      <span className="visually-hidden">{line.spoken}</span>
    </section>
  );
}
