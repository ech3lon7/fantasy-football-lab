import { openDB } from "idb";
import type { Workspace } from "../domain/contracts";
import { mapWeeksSchema, NO_WEEKS, recordWeek, type MapWeeks } from "../domain/map-weeks";
import { mapFirstSchema, NO_FIRST, recordFirst, type MapFirst } from "../domain/view/map-team";
import type { CheckData } from "../domain/start-check";
import type { Model } from "../domain/valuation";

// Saved map weeks stay on this device, in their own record: the synced settings have no room for them.
const db = () => openDB("fantasy-football-lab", 1, { upgrade(d) { d.createObjectStore("current"); } });
const key = (owner: string) => `map-weeks:${owner}`;

export async function readMapWeeks(owner: string): Promise<MapWeeks> {
  const parsed = mapWeeksSchema.safeParse(await (await db()).get("current", key(owner)));
  return parsed.success ? parsed.data : NO_WEEKS;
}
// One transaction, so two open tabs can't lose each other's players. Returns the saved weeks after it.
export async function recordMapWeek(owner: string, m: Model, data: CheckData, now: number): Promise<MapWeeks> {
  const tx = (await db()).transaction("current", "readwrite");
  const workspace = (await tx.store.get(owner)) as Workspace | undefined, raw: unknown = await tx.store.get(key(owner));
  const parsed = mapWeeksSchema.safeParse(raw ?? NO_WEEKS);
  // Never write for a deleted account, and never overwrite a record this version can't read.
  if (!parsed.success || !workspace) { await tx.done; return parsed.success ? parsed.data : NO_WEEKS; }
  const next = recordWeek(parsed.data, m, data, now);
  if (next !== parsed.data) await tx.store.put(next, key(owner));
  await tx.done;
  return next;
}

// Each player's first MPPG of the week, for the trails. Same rules as above.
const firstKey = (owner: string) => `map-first:${owner}`;
export async function recordMapFirst(owner: string, m: Model, data: CheckData, now: number): Promise<MapFirst> {
  const tx = (await db()).transaction("current", "readwrite");
  const workspace = (await tx.store.get(owner)) as Workspace | undefined, raw: unknown = await tx.store.get(firstKey(owner));
  const parsed = mapFirstSchema.safeParse(raw ?? NO_FIRST);
  if (!parsed.success || !workspace) { await tx.done; return parsed.success ? parsed.data : NO_FIRST; }
  const next = recordFirst(parsed.data, m, data, now);
  if (next !== parsed.data) await tx.store.put(next, firstKey(owner));
  await tx.done;
  return next;
}
