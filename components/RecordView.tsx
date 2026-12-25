"use client";
import Link from "next/link";
import { useState } from "react";
import { FORMAT_INDEX, getJson, useFormat, useLoad } from "@/lib/client";
import { percent } from "@/lib/ratings";
import { mean, toRows, type Points, type Recorded, type Row } from "@/lib/types";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import SortableTable from "./SortableTable";

const ORDER = ["QB", "RB", "WR", "TE", "K", "DST"];
const FEW = 50;

/** `judged` is how many players a week the tests score at each position, so the two can be compared. */
export default function RecordView({ judged, tested, updated }: { judged: Record<string, number>; tested: Record<string, number>; updated: React.ReactNode }) {
  const [format] = useFormat();
  const [chosen, setChosen] = useState<string | null>(null);
  const { data, failed } = useLoad("record", () => getJson<{ season: number; columns: string[]; rows: never[][] }>("record.json"));
  const head = <Head title="Accuracy" updated={updated} note="How the projections this site showed at kickoff turned out, misses included."><ScoringToggle /></Head>;
  if (!data) return <>{head}<Loading failed={failed} what="record" /></>;
  const f = FORMAT_INDEX[format];
  const all = toRows<Recorded>(data.columns, data.rows);
  const weeks = [...new Set(all.map((r) => r.week))].sort((a, b) => b - a);
  // Only likely starters count: the top projections at each position each week.
  const starters = weeks.flatMap((w) => ORDER.flatMap((q) => all.filter((r) => r.week === w && r.position === q).sort((a, b) => b.points[1] - a.points[1]).slice(0, judged[q])));
  const done = starters.filter((r) => r.state === "final");
  const graded = weeks.filter((w) => all.some((r) => r.week === w && r.state === "final"));
  const waiting = all.filter((r) => r.state === "waiting").length;
  const miss = (rows: Recorded[], by: (r: Recorded) => Points) => mean(rows.map((r) => Math.abs(by(r)[f] - r.actual![f])));
  const summary = ORDER.flatMap((q): Row[] => {
    const mine = done.filter((r) => r.position === q);
    if (!mine.length) return [];
    const both = mine.filter((r) => r.usual); // compared on the same players
    return [{
      position: q, players: mine.length, sample: mine.length < FEW ? "Small sample" : "OK", miss: miss(mine, (r) => r.points), same: miss(both, (r) => r.points), usual: miss(both, (r) => r.usual!),
      bias: mean(mine.map((r) => r.points[f] - r.actual![f])), inside: mean(mine.map((r) => Number(r.actual![f] >= r.low[f] && r.actual![f] <= r.high[f]))), test: tested[q] ?? null,
    }];
  });
  const chances = done.filter((r) => r.td !== null);
  const week = graded.find((w) => String(w) === chosen) ?? graded[0];
  const absent = starters.filter((r) => r.state === "did not play");
  const shown = all.filter((r) => r.week === week && r.state === "final").map((r): Row => ({
    id: r.id, name: r.name, position: r.position, team: r.team, opp: r.opp, points: r.points[f], range: `${r.low[f].toFixed(1)} to ${r.high[f].toFixed(1)}`, actual: r.actual![f], gap: Math.round((r.actual![f] - r.points[f]) * 10) / 10, size: Math.abs(r.actual![f] - r.points[f]),
  }));
  return (
    <>
      {head}
      <p className="max-w-[80ch]">
        Recording began in week 16 of 2026, and earlier weeks can’t be added because no projections were published then. For how the method did on past seasons, see the <Link className="link" href="/status#tests">test results</Link>.
        {waiting > 0 && ` ${waiting} projections are waiting for a result. Stats usually arrive the morning after a game.`}
      </p>
      {!graded.length ? <p className="panel p-5"><strong>No results yet.</strong> Week {weeks[0]}’s projections are being saved as each game kicks off, and the first results will appear here once those stats are published.</p> : (
        <>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>{data.season} so far</h2>
            <SortableTable
              caption={`${data.season} accuracy by position`} sortBy="players" descending rows={summary}
              columns={[
                { key: "position", label: "Position", format: "text" }, { key: "players", label: "Results" }, { key: "sample", label: "Sample", format: "text" },
                { key: "miss", label: "Average miss", format: "decimal" }, { key: "test", label: "Miss in tests", title: "Half PPR, past seasons", format: "decimal" },
                { key: "same", label: "Miss, same players", title: "Players with an earlier game this season", format: "decimal" }, { key: "usual", label: "Season average’s miss", title: "Using each player’s season average as the projection", format: "decimal" },
                { key: "bias", label: "Too high by", title: "Average projection minus average result. Negative means too low.", format: "decimal" }, { key: "inside", label: "Inside the range", format: "percent" },
              ]}
            />
            <p className="max-w-[80ch] text-sm text-muted">
              Covers likely starters who played: the top {ORDER.map((q) => `${judged[q]} ${q}`).join(", ")} by projection each week. The range aims to hold 60% of results. The method is only worth using if its miss is smaller than the season average’s on the same players.
              {absent.length > 0 && ` ${absent.length} projected ${absent.length === 1 ? "starter" : "starters"} did not play and ${absent.length === 1 ? "is" : "are"} left out: ${absent.slice(0, 12).map((r) => `${r.name} (week ${r.week})`).join(", ")}${absent.length > 12 ? " and others" : ""}.`}
            </p>
            {chances.length > 0 && <p className="max-w-[80ch]">Touchdown chances added up to <strong>{chances.reduce((n, r) => n + r.td!, 0).toFixed(1)}</strong> players scoring by run or catch. <strong>{chances.filter((r) => r.scored).length}</strong> did, out of {chances.length}.</p>}
          </section>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <div className="flex flex-wrap items-end gap-3"><h2>Biggest misses first</h2><Select label="Week" value={String(week)} options={graded.map(String)} onChange={setChosen} /></div>
            <SortableTable
              key={`${week}${format}`} caption={`Week ${week} projections and results`} sortBy="size" descending limit={25} rows={shown}
              columns={[
                { key: "name", label: "Player", render: (r) => (String(r.id).startsWith("DST") ? r.name : <Link className="name" href={`/player?id=${r.id}`}>{r.name}</Link>), format: "text" }, { key: "position", label: "Pos", format: "text" }, { key: "team", label: "Team", format: "team" }, { key: "opp", label: "Opp", format: "text" },
                { key: "points", label: "Projected", format: "decimal" }, { key: "range", label: "Range", format: "text" }, { key: "actual", label: "Scored", format: "decimal" }, { key: "gap", label: "Difference", format: "change" }, { key: "size", label: "Miss", format: "decimal" },
              ]}
            />
          </section>
        </>
      )}
    </>
  );
}
