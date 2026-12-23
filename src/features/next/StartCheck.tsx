import { useMemo } from "react";
import { shortName } from "../../domain/fundamentals";
import { addSummary, playerVerdicts, signsFor, type Reason, type SlotCheck, type StartCheck, type Verdict } from "../../domain/start-check";
import { thingsToKnow } from "../../domain/view/things-to-know";
import type { Model } from "../../domain/valuation";
import { useOpenPlayer } from "./PlayerCard";
import { useStartCheck } from "./startCheckContext";

const points = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}`;
const Arrow = ({ up }: { up: boolean }) => <span aria-hidden="true">{up ? "▲" : "▼"}</span>;
const verdictWord = { swap: "", risky: "Risky", check: "Check first", ok: "", played: "" };

function Reasons({ reasons }: { reasons: Reason[] }) {
  if (!reasons.length) return null;
  return <ul className="gd-sc-why">{reasons.map((r) => <li key={`${r.who}/${r.text}`}>{r.who && <b>{r.who}: </b>}{r.text}</li>)}</ul>;
}

// A swap's win chance, from the head-to-head.
function Chance({ swap }: { swap: NonNullable<SlotCheck["swap"]> }) {
  if (swap.chance === null) return null;
  return <small>{swap.chance}% to score more{swap.close && !swap.slump && <b>Close call</b>}</small>;
}

// Roster: every starter with a better option or a warning, above the Optimize bar.
export function StartCheckPanel({ check, onStart }: { check: StartCheck; onStart: (id: string, index: number) => void }) {
  const openPlayer = useOpenPlayer();
  return (
    <section className="gd-sc" aria-label="Start check" data-clear={check.flagged.length ? undefined : "1"}>
      <h3>Start check</h3>
      <p className="gd-sc-headline" aria-live="polite">{check.headline}</p>
      {check.flagged.map((s) => (
        <div className="gd-sc-row" key={s.index} data-verdict={s.verdict}>
          <span className="gd-sc-slot">{s.label}</span>
          <div className="gd-sc-names">
            <span><b className="gd-sc-bad"><Arrow up={false} /> {s.name ?? "Empty"}</b>{s.mppg !== null && <> {s.mppg.toFixed(1)}</>}</span>
            {s.swap && <span><b className="gd-sc-good"><Arrow up /> {s.swap.name}</b> {s.swap.mppg.toFixed(1)}{s.swap.source === "free agent" && " · free agent"}</span>}
          </div>
          {s.reasons.length + s.against.length > 0 && <div className="gd-sc-text">
            <Reasons reasons={s.reasons} />
            {s.against.length > 0 && <><span className="gd-sc-against">The case against it</span><Reasons reasons={s.against} /></>}
          </div>}
          {s.swap
            ? <strong className={s.swap.slump ? "gd-sc-gain" : "gd-sc-gain gd-sc-good"}>{points(s.swap.gain)}<Chance swap={s.swap} /></strong>
            : <strong className="gd-sc-gain gd-sc-bad">{verdictWord[s.verdict]}</strong>}
          {s.swap && (s.swap.source === "bench"
            ? <button type="button" className="gd-sc-btn" aria-label={`Start ${s.swap.name} at ${s.label}`} onClick={() => onStart(s.swap!.id, s.index)}>Start {s.swap.short}</button>
            : <button type="button" className="gd-sc-btn" aria-label={`Open player card: ${s.swap.name}`} onClick={() => openPlayer(s.swap!.id)}>See {s.swap.short}</button>)}
        </div>
      ))}
      {check.clear && <p className="gd-sc-clear">{check.clear}</p>}
    </section>
  );
}

// This week: the red label under a flagged starter. A swap opens the better player's card. marked: the row already has a
// "Close call" chip (MPPG and the fundamentals disagree), so the label leaves those words out.
export function StarterFlag({ slot, marked }: { slot: SlotCheck | undefined; marked: boolean }) {
  const openPlayer = useOpenPlayer();
  if (!slot) return null;
  // Bench players too close to call: the first two, then how many more. Shown whatever the verdict.
  const more = slot.tossUps.length - 2;
  const tossUp = slot.tossUps.length > 0 && <span className="gd-sc-note">
    Toss-up: {slot.tossUps.slice(0, 2).map((t) => `${t.short} ${t.mppg.toFixed(1)}`).join(", ")}{more > 0 && ` and ${more} more`}
  </span>;
  if (slot.verdict === "ok") return tossUp || null;
  if (slot.verdict === "played") return <span className="gd-sc-note">Already played</span>;
  if (slot.swap) return (
    <button type="button" className="gd-sc-chip" data-tone="bad" onClick={() => openPlayer(slot.swap!.id)}>
      <Arrow up={false} /> {slot.swap.source === "bench" ? "Start" : "Free agent:"} {slot.swap.short}{slot.swap.slump
        ? `: ${shortName(slot.name!)} is in a slump`
        : `, ${points(slot.swap.gain)}${slot.swap.chance !== null ? ` · ${slot.swap.chance}%${slot.swap.close && !marked ? ", close call" : ""}` : ""}`}
    </button>
  );
  return <><span className="gd-sc-chip" data-tone="bad"><Arrow up={false} /> {verdictWord[slot.verdict]}</span><Reasons reasons={slot.reasons} />{tossUp}</>;
}

function VerdictBox({ question, verdict }: { question: string; verdict: Verdict }) {
  return (
    <div className="gd-ttk-verdict" data-tone={verdict.tone}>
      <div><span>{question}</span><strong>{verdict.tone !== "none" && <Arrow up={verdict.tone === "good"} />} {verdict.word}</strong></div>
      <p>{verdict.text}</p>
    </div>
  );
}

// Player card: what helps and hurts him this week, then whether to start him and whether he is worth having.
export function ThingsToKnow({ m, id }: { m: Model; id: string }) {
  const { data, team, lineupsRaw, now, notice } = useStartCheck(m);
  const lines = useMemo(() => thingsToKnow(m, data, id), [m, data, id]);
  const verdicts = useMemo(() => playerVerdicts(m, data, team, lineupsRaw, id, now), [m, data, team, lineupsRaw, id, now]);
  const listed = ["QB", "RB", "WR", "TE"].includes(m.byId.get(id)?.pos ?? "");
  return (
    <section className="gd-ttk" aria-label="Things to know">
      <h3>Things to know</h3>
      {lines.length > 0 && <ul>
        {lines.map((line) => (
          <li key={line.key} data-tone={line.tone}>
            <Arrow up={line.tone === "good"} />
            <div><b>{line.title}<span className="visually-hidden">{line.tone === "good" ? " (helps him)" : " (hurts him)"}</span></b>{line.detail && <small>{line.detail}</small>}</div>
            {line.points !== null && <strong>{points(line.points)}</strong>}
          </li>
        ))}
      </ul>}
      {listed && notice && <p className="gd-ttk-none">{notice}</p>}
      {listed && !notice && lines.length === 0 && <p className="gd-ttk-none">Nothing stands out this week.</p>}
      {verdicts && <VerdictBox question="Start this week" verdict={verdicts.start} />}
      {verdicts && <VerdictBox question={verdicts.roster.question} verdict={verdicts.roster} />}
    </section>
  );
}

// Free agents: the pick-up verdict and its main reason.
export function PickupVerdict({ m, id }: { m: Model; id: string }) {
  const { data, team, lineupsRaw, now } = useStartCheck(m);
  const verdict = useMemo(() => playerVerdicts(m, data, team, lineupsRaw, id, now)?.roster, [m, data, team, lineupsRaw, id, now]);
  if (!verdict) return null;
  return (
    <div className="gd-sc-pickup">
      <span className="gd-sc-chip" data-tone={verdict.tone}>{verdict.tone !== "none" && <Arrow up={verdict.tone === "good"} />} {verdict.chip}</span>
      <small>{verdict.short}</small>
    </div>
  );
}

// Swap finder: a player's strongest warning beside his name, or nothing.
export function PlayerWarning({ m, id }: { m: Model; id: string }) {
  const { data } = useStartCheck(m), p = m.byId.get(id);
  const sign = useMemo(() => (p ? signsFor(m, data, p).find((s) => s.level !== "good") : undefined), [m, data, p]);
  return sign ? <span className="gd-sc-note" data-tone="bad" title={sign.detail}><Arrow up={false} /> {sign.title}</span> : null;
}

// Before an add: a red or green summary above the cut choices. It never blocks the add.
export function BeforeYouAdd({ m, team, lineupsRaw, id, name }: { m: Model; team: string; lineupsRaw: string | undefined; id: string; name: string }) {
  const { data, now } = useStartCheck(m);
  const summary = useMemo(() => addSummary(m, data, team, lineupsRaw, id, now), [m, data, team, lineupsRaw, id, now]);
  if (!summary) return null;
  return (
    <div className="gd-sc-before" data-tone={summary.tone}>
      <h3><Arrow up={summary.tone === "good"} /> Before you add {name}</h3>
      {summary.lines.map((line) => <p key={line}>{line}</p>)}
    </div>
  );
}
