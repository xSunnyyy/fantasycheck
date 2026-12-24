import { getJson, useLoad } from "./client";
import { formatDay, toRows, type Table } from "./types";

export type Role = "HC" | "OC" | "DC" | "OPC" | "DPC";
export type Coach = {
  season: number; team: string; role: Role; name: string | null; start: number | null; end: number | null;
  calls_plays: boolean | null; scheme: string | null; source: string[]; verified: boolean;
};
type File = Table & { checked: string };
export const ROLES: Record<Role, string> = {
  HC: "Head coach", OC: "Offensive coordinator", DC: "Defensive coordinator", OPC: "Called offensive plays", DPC: "Called defensive plays",
};

export const useCoaches = () => useLoad("coaches", () => getJson<File>("coaches.json").then((t) => ({ checked: formatDay(t.checked), list: toRows<Coach>(t.columns, t.rows) })));

export const staff = (all: Coach[], season: number, team: string, role: Role) =>
  all.filter((c) => c.season === season && c.team === team && c.role === role);

/** One entry per person. A coordinator who only gained or lost play-calling is still one stint. */
export function people(list: Coach[]): Coach[] {
  const out: Coach[] = [];
  for (const c of list) {
    const last = out.at(-1);
    if (last && last.name === c.name) out[out.length - 1] = { ...last, end: c.end };
    else out.push(c);
  }
  return out;
}

/** "Weeks 1 to 8", or nothing for a full season. */
export function weeks(c: Coach): string {
  if ((c.start ?? 1) === 1 && c.end === null) return c.start === null ? "weeks not recorded" : "";
  if (c.end === null) return `from week ${c.start}`;
  return c.start === c.end ? `week ${c.start}` : `weeks ${c.start} to ${c.end}`;
}

/** Everyone known to have called plays on one side, coordinator or not. */
export function callers(all: Coach[], season: number, team: string, side: "O" | "D"): Coach[] {
  return [...staff(all, season, team, `${side}C`), ...staff(all, season, team, `${side}PC`)]
    .filter((c) => c.calls_plays).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

const latest = (list: Coach[]) => list.filter((c) => c.end === null).map((c) => c.name).join(" and ") || null;

/** Whether the people behind last season's tendencies are still in charge. */
export function changeNote(all: Coach[], season: number, team: string): string {
  const heads = (y: number) => staff(all, y, team, "HC").at(-1)?.name ?? null;
  const parts = ([["head coach", heads(season - 1), heads(season)], ...(["OC", "DC"] as const).map((r) =>
    [ROLES[r].toLowerCase(), latest(staff(all, season - 1, team, r)), latest(staff(all, season, team, r))])] as [string, string | null, string | null][])
    .filter(([, a, b]) => a !== b).map(([role, a, b]) => `${role} (${a ?? "none listed"} to ${b ?? "none listed"})`);
  return parts.length ? `${team} changed ${parts.join(", ")}, so treat its estimates with extra caution.` : `${team} kept its head coach and both coordinators.`;
}
