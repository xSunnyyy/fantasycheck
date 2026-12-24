"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toRows, type Games, type Player, type Row } from "@/lib/types";
import SortableTable, { type Column } from "./SortableTable";
import Team from "./Team";

const FORMATS = { std: "Standard", half: "Half PPR", ppr: "PPR" } as const;
type Format = keyof typeof FORMATS;

const PASSING: Column[] = [
  { key: "completions", label: "Cmp", title: "Completions" }, { key: "attempts", label: "Att", title: "Pass attempts" },
  { key: "passing_yards", label: "Pass yds" }, { key: "passing_tds", label: "Pass TD" }, { key: "passing_interceptions", label: "INT", title: "Interceptions" },
];
const RUSHING: Column[] = [{ key: "carries", label: "Carries" }, { key: "rushing_yards", label: "Rush yds" }, { key: "rushing_tds", label: "Rush TD" }];
const RECEIVING: Column[] = [
  { key: "targets", label: "Targets" }, { key: "target_share", label: "Tgt share", title: "Share of the team's targets", format: "percent" },
  { key: "receptions", label: "Rec", title: "Receptions" }, { key: "receiving_yards", label: "Rec yds" }, { key: "receiving_tds", label: "Rec TD" },
  { key: "receiving_air_yards", label: "Air yds", title: "Receiving air yards" },
];
const statColumns = (position: string) =>
  position === "QB" ? [...PASSING, ...RUSHING] : position === "RB" ? [...RUSHING, ...RECEIVING] : [...RECEIVING, ...RUSHING];

/** Regular-season totals. Shares are averages of the games that have them. */
function totals(season: string, games: Row[], columns: Column[]): Row {
  const regular = games.filter((g) => g.type === "REG");
  const row: Row = { season, games: regular.length };
  for (const c of [...columns, { key: "snap_pct", format: "percent" }]) {
    const values = regular.map((g) => g[c.key]).filter((v): v is number => typeof v === "number");
    const sum = values.reduce((a, b) => a + b, 0);
    row[c.key] = values.length === 0 ? null : c.format === "percent" ? sum / values.length : sum;
  }
  for (const f of Object.keys(FORMATS)) {
    row[f] = regular.reduce((a, g) => a + Number(g[f]), 0);
    row[`${f}_avg`] = regular.length ? Number(row[f]) / regular.length : null;
  }
  return row;
}

export default function PlayerView({ players }: { players: Player[] }) {
  const id = useSearchParams().get("id");
  const player = players.find((p) => p.id === id);
  const [seasons, setSeasons] = useState<Record<string, Row[]> | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [format, setFormat] = useState<Format>("half");

  useEffect(() => {
    if (!player) return;
    const load = async (file: string) => {
      const r = await fetch(`/data/players/${player.id}/${file}.json`);
      if (!r.ok) throw new Error(r.statusText);
      return r.json();
    };
    Promise.all([load("history"), load("current")])
      .then(([history, current]: [Record<string, Games>, Games & { season: number }]) => {
        const all = Object.fromEntries(Object.entries(history).map(([y, g]) => [y, toRows(g)]));
        setSeasons({ ...all, [current.season]: toRows(current) });
      })
      .catch(() => setFailed(true));
  }, [player]);

  if (!player) return <p>That player isn’t in the data. <a className="link" href="/">See all players</a></p>;

  const stats = statColumns(player.position);
  const years = Object.keys(seasons ?? {}).sort().reverse();
  const season = chosen ?? years[0];
  const points: Column = { key: format, label: "Points", title: `${FORMATS[format]} fantasy points`, format: "decimal" };

  return (
    <>
      <div className="grid gap-1">
        <h1>{player.name}</h1>
        <dl className="flex flex-wrap gap-x-6 gap-y-1 [&_dt]:text-sm [&_dt]:text-muted [&_dd]:font-semibold">
          <div><dt>Position</dt><dd>{player.position}</dd></div>
          <div><dt>Team</dt><dd><Team team={player.team} /></dd></div>
          <div><dt>Born</dt><dd>{player.birth_date ?? "Not available"}</dd></div>
          <div><dt>First season</dt><dd>{player.rookie_season ?? "Not available"}</dd></div>
        </dl>
      </div>

      <fieldset className="flex flex-wrap items-center">
        <legend className="mb-1 text-sm text-muted">Fantasy scoring</legend>
        {(Object.keys(FORMATS) as Format[]).map((f) => (
          <button
            key={f} aria-pressed={format === f} onClick={() => setFormat(f)}
            className={`-ml-px min-h-11 cursor-pointer border border-line px-4 first-of-type:ml-0 ${format === f ? "on" : "bg-sheet"}`}
          >
            {FORMATS[f]}
          </button>
        ))}
      </fieldset>

      {failed && <p role="alert">This player’s stats didn’t load. Check your connection and reload the page.</p>}
      {!seasons && !failed && <p>Loading stats…</p>}
      {seasons && (
        <>
          <section className="grid gap-2">
            <h2>Season totals</h2>
            <p className="text-sm text-muted">Regular season only. Snap and target shares are per-game averages.</p>
            <SortableTable
              caption="Season totals" sortBy="season" descending
              rows={years.map((y) => totals(y, seasons[y], stats))}
              columns={[
                { key: "season", label: "Season", format: "text" }, { key: "games", label: "Games", title: "Games with an offensive snap or a recorded stat" },
                points, { key: `${format}_avg`, label: "Per game", format: "decimal" },
                { key: "snap_pct", label: "Snap %", format: "percent" }, ...stats,
              ]}
            />
          </section>
          <section className="grid gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2>Game log</h2>
              <label className="flex items-center gap-2 text-sm">
                Season
                <select value={season} onChange={(e) => setChosen(e.target.value)} className="min-h-11 border border-line bg-sheet px-3 text-base">
                  {years.map((y) => <option key={y}>{y}</option>)}
                </select>
              </label>
            </div>
            {seasons[season].length === 0 ? <p>No games recorded in {season}.</p> : (
              <SortableTable
                key={season} caption={`${season} game log`} sortBy="week"
                rows={seasons[season].map((g) => ({
                  ...g, stage: g.type === "REG" ? "Regular" : "Playoffs",
                  matchup: `${g.site === "A" ? "at" : "vs"} ${g.opp}${g.site === "N" ? " (neutral)" : ""}`,
                }))}
                columns={[
                  { key: "week", label: "Week" }, { key: "stage", label: "Stage", format: "text" }, { key: "team", label: "Team", format: "team" },
                  { key: "matchup", label: "Opponent", format: "text" }, { key: "result", label: "Result", format: "text" }, points,
                  { key: "snaps", label: "Snaps", title: "Offensive snaps" }, { key: "snap_pct", label: "Snap %", format: "percent" }, ...stats,
                ]}
              />
            )}
          </section>
        </>
      )}
    </>
  );
}
