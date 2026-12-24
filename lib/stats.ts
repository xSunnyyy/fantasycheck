import type { Format } from "./client";
import { mean, type Row } from "./types";
import type { Column } from "@/components/SortableTable";

const PASSING: Column[] = [
  { key: "completions", label: "Cmp", title: "Completions" }, { key: "attempts", label: "Att", title: "Pass attempts" },
  { key: "passing_yards", label: "Pass yds" }, { key: "passing_tds", label: "Pass TD" }, { key: "passing_interceptions", label: "INT", title: "Interceptions" },
  { key: "rz_attempts", label: "RZ att", title: "Pass attempts inside the 20" },
];
const RUSHING: Column[] = [
  { key: "carries", label: "Carries" }, { key: "rushing_yards", label: "Rush yds" }, { key: "rushing_tds", label: "Rush TD" },
  { key: "rz_carries", label: "RZ car", title: "Carries inside the 20" },
];
const RECEIVING: Column[] = [
  { key: "targets", label: "Targets" }, { key: "target_share", label: "Tgt share", title: "Share of the team's targets", format: "percent" },
  { key: "receptions", label: "Rec", title: "Receptions" }, { key: "receiving_yards", label: "Rec yds" }, { key: "receiving_tds", label: "Rec TD" },
  { key: "receiving_air_yards", label: "Air yds", title: "Receiving air yards" },
  { key: "air_yards_share", label: "Air share", title: "Share of the team's air yards", format: "percent" },
  { key: "rz_targets", label: "RZ tgt", title: "Targets inside the 20" },
];
const KICKING: Column[] = [
  { key: "fg_made", label: "FG" }, { key: "fg_att", label: "FG att" }, { key: "fg_made_40_49", label: "FG 40-49" }, { key: "fg_made_50_59", label: "FG 50-59" },
  { key: "fg_made_60_", label: "FG 60+" }, { key: "pat_made", label: "XP" }, { key: "pat_att", label: "XP att" },
];

export function statColumns(position: string): Column[] {
  if (position === "K") return KICKING;
  if (position === "QB") return [...PASSING, ...RUSHING];
  return position === "RB" || position === "FB" ? [...RUSHING, ...RECEIVING] : [...RECEIVING, ...RUSHING];
}

export const regular = (games: Row[]) => games.filter((g) => g.type === "REG");

/** Totals, or per-game averages. Shares are always averaged over the games that have them. */
export function summarize(games: Row[], columns: Column[], perGame = false): Row {
  const row: Row = { games: games.length, snap_pct: mean(games.map((g) => g.snap_pct)) };
  for (const c of columns) {
    const average = mean(games.map((g) => g[c.key]));
    row[c.key] = average === null || perGame || c.format === "percent" ? average : games.reduce((a, g) => a + Number(g[c.key] ?? 0), 0);
  }
  for (const f of ["std", "half", "ppr"] as Format[]) {
    row[f] = games.reduce((a, g) => a + Number(g[f]), 0);
    row[`${f}_avg`] = games.length ? Number(row[f]) / games.length : null;
  }
  return row;
}
