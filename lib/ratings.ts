import { getJson, useLoad } from "./client";
import type { Stats } from "./score";
import type { Points } from "./types";

export type Rating = {
  id: string; name: string; position: string; team: string; opp: string; home: number; status: string | null;
  points: Points; low: Points; high: Points; games: number; reasons: [number, string][];
  lines?: Partial<Record<keyof typeof LINES, number>>;
  /** Chance of a rushing or receiving touchdown, 0 to 1. */
  td?: number;
  /** Expected stats, for leagues with their own scoring rules. */
  stats?: Stats;
};
/** A regular who is out or may be, and the teammate who takes his job. `points` is the backup without him, `before` with him playing. */
export type Absence = { id: string; name: string; position: string; team: string; status: string; backup: string; backup_name: string; points: Points; before: Points | null; stats?: Stats; stats_before?: Stats };
export type Ratings = { season: number; week: number; rows: Rating[]; /** Players who are out and have no projection anyway. */
  unrated_out?: string[];
  absent?: Absence[]; swing?: number | null; before: { season?: number; week?: number; points?: Record<string, Points> } };
export type DraftPlayer = {
  id: string; name: string; position: string; team: string; rookie: boolean; points: Points; low: Points; high: Points;
  adp: Record<"std" | "half" | "ppr" | "superflex", number | null>; why: string;
};
export type Draft = { season: number; model: "draft" | "draft_early"; uses: Record<string, string>; rows: DraftPlayer[]; unmatched: { name: string }[] };
export type Props = {
  use: boolean; seasons?: [number, number]; tests?: Test[]; expert?: { without: number; with: number; expert: number; weeks: number } | null;
};
export type Test = { name: string; miss: number; order: number | null };
export type PositionModel = {
  /** Custom scoring on one example rule: average miss without and with the adjustment. */
  stats?: { example: string; miss: [number, number]; inside: number };
  used: string; groups?: string[]; dropped?: string[]; tests: Test[]; seasons: [number, number]; inside?: number; judged?: number;
  expert?: Record<string, number> | null; adp_order?: number; rookie_miss?: number | null; rookies_tested?: number; props?: Props;
  /** Average miss and lean in bad-weather games, without and with weather. */
  weather?: { kept: string[]; miss: [number, number]; lean: [number, number]; results: number };
  touchdowns?: { used: string; tests: Test[]; seasons: [number, number]; calibration: [number, number][] };
};
export type Model = { trained_through: [number, number]; matchup: { use: boolean; games: number; seasons: [number, number]; calibration: [number, number, number][] } } & Record<"weekly" | "draft" | "draft_early", Record<string, PositionModel>>;

const LINES = { pass_yds: "passing yards", pass_td: "passing touchdowns", rush_yds: "rushing yards", rec_yds: "receiving yards", rec: "catches" };
/** The over/under lines on a player, or null when none are posted. */
export const propLines = (r: Rating | undefined) => {
  const listed = (Object.keys(LINES) as (keyof typeof LINES)[]).filter((k) => r?.lines?.[k] !== undefined);
  return listed.length ? listed.map((k) => `${r!.lines![k]} ${LINES[k]}`).join(", ") : null;
};
export const percent = (n: number) => `${Math.round(n * 100)}%`;
export const SMALL_SAMPLE = 6;
/** Changes smaller than this are noise. */
export const change = (r: Rating, before: Ratings["before"], f: number) => {
  const old = before.points?.[r.id];
  return old ? Math.round((r.points[f] - old[f]) * 10) / 10 : null;
};
export const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)}`;
export const useRatings = () => useLoad("ratings", () => getJson<Ratings>("ratings.json"));
export const useDraft = (when: boolean) => useLoad(when ? "draft" : null, () => getJson<Draft>("draft.json"));

/** Starters per position in a 12-team league, counting a share of the flex spots. */
const REPLACEMENT: Record<string, number> = { QB: 12, RB: 30, WR: 36, TE: 12, K: 12, DST: 12 };
const TIER_GAP = 15;

export type Drafted = DraftPlayer & { over: number; tier: number; rank: number | null; value: number | null; pick: number | null };

/** Points over a replacement starter decide the overall order. Kickers and defenses are left out of it. */
export function rankBoard(rows: DraftPlayer[], f: number, format: "std" | "half" | "ppr", superflex: boolean): Drafted[] {
  const out: Drafted[] = [];
  for (const position of Object.keys(REPLACEMENT)) {
    const group = rows.filter((r) => r.position === position).sort((a, b) => b.points[f] - a.points[f]);
    const last = group[Math.min(group.length, superflex && position === "QB" ? 24 : REPLACEMENT[position]) - 1];
    let [tier, top] = [0, Infinity];
    for (const r of group) {
      if (r.points[f] <= top - TIER_GAP) [tier, top] = [tier + 1, r.points[f]];
      out.push({ ...r, over: r.points[f] - last.points[f], tier, rank: null, value: null, pick: r.adp[superflex ? "superflex" : format] });
    }
  }
  const skill = out.filter((r) => r.position !== "K" && r.position !== "DST").sort((a, b) => b.over - a.over);
  skill.forEach((r, i) => { r.rank = i + 1; });
  // Compared within a position: across positions a gap would only reflect the replacement levels above.
  for (const position of Object.keys(REPLACEMENT)) {
    const listed = out.filter((r) => r.position === position && r.pick !== null); // already in projected order
    const market = new Map([...listed].sort((a, b) => a.pick! - b.pick!).map((r, i) => [r.id, i]));
    listed.forEach((r, i) => { r.value = market.get(r.id)! - i; });
  }
  return out;
}
