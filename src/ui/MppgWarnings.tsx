import type { JSX } from "react";
import type { MppgWarning } from "../domain/view/mppg-bar";
import { usePopovers } from "./popover/PopoverStack";

export function MppgWarningButton({ warnings, playerName }: { warnings: MppgWarning[]; playerName: string }): JSX.Element | null {
  const popovers = usePopovers();
  const n = warnings.length;
  if (!n) return null;
  return <button type="button" className="gd-mwarn" aria-label={`${n} MPPG warning${n === 1 ? "" : "s"} for ${playerName}`} onClick={(event) => {
    event.stopPropagation();
    popovers.open({ title: `${playerName} · MPPG warnings`, width: 380, render: () => <ul className="gd-mwarn-list">{warnings.map((warning) => <li key={warning.id}><b>{warning.label}</b><span>{warning.detail}</span></li>)}</ul> });
  }}>⚠ {n}</button>;
}
