import type { CSSProperties } from "react";
import { nextGenLine, type NextGenPlay } from "../../domain/view/next-gen";
import type { Model } from "../../domain/valuation";
import { useNextGen } from "../../ui/nextGenContext";

const timing = (start: number, length: number) => ({
  "--ngs-start": `${start}ms`,
  "--ngs-length": `${length}ms`,
}) as CSSProperties;
const draw = (fromRight: boolean) => `m-draw ngs-draw${fromRight ? " ngs-from-right" : ""}`;

function Drawing({ play }: { play: NextGenPlay }) {
  const { tip } = play;
  const under = tip.from === "right";
  const ys = [7, 14, 21];
  return (
    <svg className="ngs-drawing" viewBox="0 0 84 28" aria-hidden="true">
      <rect className="ngs-blue" x={play.lineX - 1.25} y="4" width="2.5" height="20" />
      {play.kind === "throw" ? <>
        {!play.ring && <rect className={`ngs-tip ${draw(!under)}`} x={tip.x} y="18" width={tip.width} height="6" style={timing(380, 180)} />}
        <rect className="ngs-mark" x={play.markX - 1} y="14" width="2" height="12" />
        <path className="ngs-arc" d={play.path!} pathLength={1} style={timing(0, 380)} />
        {play.passer && <circle className="ngs-ink" cx="6" cy="21" r="3" />}
        {play.ring && <circle className="ngs-ring ngs-throw-ring" cx={play.endX} cy="21" r="4.5" style={timing(370, 170)} />}
        <ellipse className="ngs-ball ngs-throw-ball" cx="0" cy="0" rx="4" ry="2.6" style={{ ...timing(0, 400), offsetPath: `path("${play.path}")`, opacity: 0 }} />
      </> : play.kind === "workload" ? <>
        {ys.map((y, i) => <rect key={y} className={`ngs-ink ${draw(false)}`} x="6" y={y - 1} width={play.nearX - 6} height="2" style={timing(40 * i, 300)} />)}
        {ys.map((y, i) => <rect key={y} className={`ngs-tip ${draw(under)}`} x={tip.x} y={y - 2} width={tip.width} height="4" style={timing((under ? 360 : 320) + 40 * i, under ? 120 : 160)} />)}
        <rect className="ngs-mark" x={play.markX - 1} y="2" width="2" height="24" />
      </> : <>
        <rect className={`ngs-ink ${draw(false)}`} x="6" y="12.5" width={play.kind === "after" ? 14 : play.nearX - 6} height="3" style={timing(0, play.kind === "after" ? 130 : under ? 380 : 320)} />
        {play.kind === "after" && play.dots.map((x, i) => <rect key={i} className="ngs-ink ngs-dot" x={x} y="12.75" width="2" height="2.5" style={timing(180 + 160 * (i + 1) / play.dots.length, 20)} />)}
        <rect className={`ngs-tip ${draw(under)}`} x={tip.x} y="10.5" width={tip.width} height="7" style={timing(under ? 400 : 320, under ? 160 : 240)} />
        <rect className="ngs-mark" x={play.markX - 1} y="6" width="2" height="16" />
        {play.kind === "after" && <circle className="ngs-ring" cx="20" cy="14" r="4.5" style={timing(130, 170)} />}
        <ellipse className={`ngs-ball ngs-${play.kind}-ball`} cx="0" cy="0" rx="4" ry="2.6" style={{
          ...timing(0, 620),
          "--ngs-near-x": `${play.nearX}px`,
          "--ngs-end-x": `${play.endX}px`,
          opacity: 0,
        } as CSSProperties} />
      </>}
    </svg>
  );
}

export function NextGenLine({ m, id }: { m: Model; id: string }) {
  const stats = useNextGen();
  const player = m.byId.get(id);
  const line = player ? nextGenLine(m, player, stats) : null;
  if (!line) return null;
  return (
    <section key={id} className="ngs-line" aria-label="Next Gen Stats">
      <div className="ngs-box">
        <div className="ngs-label">Next Gen Stats · {line.games}</div>
        {line.rows.map((row) => (
          <div key={row.reason} className="ngs-row" data-tone={row.tone}>
            <Drawing play={row.play} />
            <span className="ngs-text m-fade"><b>{row.name}:</b>{" "}<span>{row.text},</span>{" "}<span className="ngs-change">{row.change}</span></span>
          </div>
        ))}
      </div>
    </section>
  );
}
