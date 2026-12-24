import { PARTICIPATION, type Metric } from "./metrics";
import type { TeamSeason } from "./types";

export type Ranked = { value: number | null; rank: number | null; average: number | null; estimate: boolean };

/** A team's value with its league rank (1 is highest). Falls back to last season for data published after a season ends. */
export function rankMetric(metric: Metric, team: string, now: TeamSeason[], before?: TeamSeason[]): Ranked {
  const known = (list?: TeamSeason[]) => (list ?? []).filter((t) => typeof t[metric.key] === "number");
  const estimate = known(now).length === 0 && PARTICIPATION.test(metric.key) && known(before).length > 0;
  const list = known(estimate ? before : now);
  const value = (list.find((t) => t.team === team)?.[metric.key] as number | undefined) ?? null;
  return {
    value, estimate, rank: value === null ? null : 1 + list.filter((t) => Number(t[metric.key]) > value).length,
    average: list.length ? list.reduce((a, t) => a + Number(t[metric.key]), 0) / list.length : null,
  };
}

/** Fantasy points allowed to a position. Rank 1 allows the most, so it is the best matchup. */
export function rankAllowed(position: string, format: number, team: string, list: TeamSeason[]) {
  const value = list.find((t) => t.team === team)?.allowed[position]?.[format] ?? null;
  return { value, rank: value === null ? null : 1 + list.filter((t) => (t.allowed[position]?.[format] ?? -1) > value).length };
}

/** Why last season may not carry over. */
export function coachNote(team: string, now: TeamSeason[], before?: TeamSeason[]) {
  const [current, last] = [now, before].map((l) => l?.find((t) => t.team === team)?.coaches.at(-1));
  if (!current || !last) return "";
  return current === last ? `${team} kept head coach ${current}.` : `${team} changed head coach from ${last} to ${current}, so treat these with extra caution.`;
}
