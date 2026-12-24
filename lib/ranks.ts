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

/** Fantasy points per game allowed to a position, or scored by it. Rank 1 is the most. */
export function rankAllowed(position: string, format: number, team: string, list: TeamSeason[], side: "allowed" | "scored" = "allowed") {
  const value = list.find((t) => t.team === team)?.[side][position]?.[format] ?? null;
  return { value, rank: value === null ? null : 1 + list.filter((t) => (t[side][position]?.[format] ?? -1) > value).length };
}

const IDENTITY = {
  off: { off_neutral_pass_rate: "neutral passing", off_pace: "seconds between snaps", off_shotgun_rate: "shotgun", off_play_action_rate: "play action", off_motion_rate: "motion", off_personnel_11_rate: "11 personnel", off_personnel_12_rate: "12 personnel", off_personnel_21_rate: "21 personnel", off_air_yards: "air yards per attempt" },
  def: { def_blitz_rate: "blitzing", def_man_rate: "man coverage", def_cover1_rate: "Cover 1", def_cover2_rate: "Cover 2", def_cover3_rate: "Cover 3", def_cover4_rate: "Cover 4", def_nickel_rate: "nickel", def_light_box_rate: "light boxes" },
};
const EXTREME = 4;

/** What stands out about a team, measured: metrics where it ranks in the top or bottom four. */
export function traits(side: "off" | "def", team: string, now: TeamSeason[], before?: TeamSeason[]): string {
  const found = Object.entries(IDENTITY[side]).flatMap(([key, label]) => {
    const { rank, estimate } = rankMetric({ key, label }, team, now, before);
    if (rank === null || (rank > EXTREME && rank <= 32 - EXTREME)) return [];
    const text = key === "off_pace" ? (rank <= EXTREME ? "slow pace" : "fast pace") : `${rank <= EXTREME ? "high" : "low"} ${label}`;
    return [{ rank, text: estimate ? `${text} (Estimate)` : text }];
  });
  const text = found.sort((a, b) => Math.min(a.rank, 33 - a.rank) - Math.min(b.rank, 33 - b.rank)).slice(0, 4).map((f) => f.text).join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : "Near average";
}
