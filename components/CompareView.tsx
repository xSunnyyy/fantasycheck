"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMAT_INDEX, FORMATS, loadPlayer, useFormat, useLoad, usePlayers } from "@/lib/client";
import { percent, propLines, useRatings, type Rating } from "@/lib/ratings";
import { regular, statColumns, summarize } from "@/lib/stats";
import { ROSTER_STATUS } from "@/lib/teams";
import type { Index, Player } from "@/lib/types";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import PlayerSearch from "./PlayerSearch";
import { Field } from "./Projection";
import Team from "./Team";

const MAX = 4;
const th = "sticky left-0 min-w-32 border-t border-line bg-sheet px-2.5 py-2.5 text-left font-semibold";
const td = "border-t border-line px-2.5 py-2.5 text-right whitespace-nowrap";

export default function CompareView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const router = useRouter();
  const ids = [...new Set((useSearchParams().get("ids") ?? "").split(",").filter(Boolean))].slice(0, MAX);
  const list = usePlayers();
  const players = ids.map((id) => list.data?.find((p) => p.id === id)).filter((p): p is Player => !!p);
  const { data, failed } = useLoad(players.length ? players.map((p) => p.id).join() : null, () => Promise.all(players.map((p) => loadPlayer(p, index.season))));
  const [format] = useFormat();
  const ratings = useRatings();
  const [chosen, setChosen] = useState(String(index.season));
  const [mode, setMode] = useState("average");
  const go = (next: string[]) => router.replace(`/compare${next.length ? `?ids=${next.join(",")}` : ""}`);

  const years = [...new Set((data ?? []).flatMap((d) => Object.keys(d.seasons)))].sort().reverse();
  const season = years.includes(chosen) ? chosen : years[0];
  // Each stat once, in the order of the first player it matters to.
  const stats = [...new Map(players.flatMap((p) => statColumns(p.position)).map((c) => [c.key, c])).values()];
  const summaries = (data ?? []).map((d) => (d.seasons[season] ? summarize(regular(d.seasons[season]), stats, mode === "average") : null));
  const show = (value: unknown, percent: boolean, decimal: boolean) =>
    typeof value !== "number" ? <span className="text-muted">Not available</span> : percent ? `${Math.round(value * 100)}%` : value.toFixed(decimal ? 1 : 0);
  const best = (values: unknown[]) => {
    const numbers = values.filter((v): v is number => typeof v === "number");
    const top = Math.max(...numbers);
    return numbers.length > 1 && numbers.filter((v) => v === top).length === 1 ? top : null;
  };
  const rows = [
    { key: "games", label: "Games", percent: false, decimal: false },
    { key: `${format}${mode === "average" ? "_avg" : ""}`, label: `${FORMATS[format]} points`, percent: false, decimal: true },
    { key: "snap_pct", label: "Snap %", percent: true, decimal: false },
    ...stats.map((c) => ({ key: c.key, label: c.title ?? c.label, percent: c.format === "percent", decimal: mode === "average" })),
  ];

  const table = (caption: string, body: React.ReactNode) => (
    <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <td className="sticky left-0 bg-sheet" />
            {players.map((p) => (
              <th key={p.id} scope="col" className="px-2.5 py-2 text-right align-top">
                <Link className="link" href={`/player?id=${p.id}`}>{p.name}</Link>
                <span className="block font-normal">{p.position}, <Team team={p.team} /></span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  );

  const f = FORMAT_INDEX[format];
  const week = players.map((p) => ratings.data?.rows.find((r) => r.id === p.id));
  const rated = week.map((r) => (r && r.status !== "Out" ? r : undefined)); // an Out player has no projection
  const high = <span className="pill on mr-2">high</span>;
  const projected = best(rated.map((r) => r?.points[f]));
  const likeliest = best(rated.map((r) => r?.td));
  const unavailable = <span className="text-muted">Not available</span>;
  const projection: [string, (r: Rating | undefined, i: number) => React.ReactNode][] = [
    [`Projected ${FORMATS[format]} points`, (r) => (r ? <>{r.points[f] === projected && high}{r.points[f].toFixed(1)}</> : unavailable)],
    ["Chance of a rushing or receiving TD", (r) => (r?.td === undefined ? unavailable : <>{r.td === likeliest && high}{percent(r.td)}</>)],
    ["DraftKings lines", (r) => <span className="inline-block max-w-44 whitespace-normal">{propLines(r) ?? unavailable}</span>],
    ["Status", (_, i) => {
      const { status } = players[i];
      return week[i] ? week[i].status ?? "No injury report" : ratings.data?.unrated_out?.includes(players[i].id) ? "Out" : (status && status !== "ACT" && ROSTER_STATUS[status]) || "Not rated this week";
    }],
  ];

  return (
    <>
      <Head title="Compare" updated={updated} note="Pick two to four players. The highest value in each row is marked “high”." />
      <div className="flex flex-wrap items-center gap-3">
        {players.length < MAX && (
          <div className="w-64"><PlayerSearch label="Add a player" exclude={ids} onPick={(p) => go([...ids, p.id])} /></div>
        )}
        {players.map((p) => (
          <button key={p.id} onClick={() => go(ids.filter((i) => i !== p.id))} className="control">Remove {p.name}</button>
        ))}
      </div>
      {!list.data && ids.length > 0 && <Loading failed={list.failed} what="players" />}
      {players.length === 1 && <p>Add at least one more player to compare.</p>}
      {players.length > 1 && !data && <Loading failed={failed} what="stats" />}
      {players.length > 1 && data && (
        <>
          <div className="flex flex-wrap items-end gap-4">
            <Select label="Season" value={season} onChange={setChosen} options={years} />
            <Select label="Show" value={mode} onChange={setMode} options={[["average", "Per game"], ["total", "Totals"]]} />
            <ScoringToggle />
          </div>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>{ratings.data ? `Week ${ratings.data.week} projection` : "This week’s projection"} <span className="pill">Estimate</span></h2>
            {rated.some(Boolean) && (
              <Field title={`${FORMATS[format]} points`} rows={players.map((p, i) => ({
                key: p.id, id: p.id, name: p.name, team: p.team, points: rated[i]?.points[f] ?? null, low: rated[i]?.low[f], high: rated[i]?.high[f],
                detail: week[i] ? `${p.position} ${week[i].home < 0 ? "at" : "vs"} ${week[i].opp}${week[i].status ? `, ${week[i].status}` : ""}` : `${p.position}, not rated this week`,
              }))} />
            )}
            {!ratings.data ? <Loading failed={ratings.failed} what="projections" /> : table("This week’s projection", projection.map(([label, show]) => (
              <tr key={label}>
                <th scope="row" className={th}>{label}</th>
                {rated.map((r, i) => <td key={players[i].id} className={td}>{show(r, i)}</td>)}
              </tr>
            )))}
            <p className="text-sm text-muted">Based on past games, betting lines, player props and official reports. The range covers the middle 6 in 10 past results. <Link className="link" href="/status#tests">How it tested</Link></p>
          </section>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>{season} regular season</h2>
            {table(`${season} comparison`, rows.map((r) => {
              const values = summaries.map((s) => s?.[r.key]);
              const top = best(values);
              return (
                <tr key={r.key}>
                  <th scope="row" className={th}>{r.label}</th>
                  {values.map((v, i) => (
                    <td key={players[i].id} className={td}>
                      {v === top && top !== null && high}{show(v, r.percent, r.decimal)}
                    </td>
                  ))}
                </tr>
              );
            }))}
          </section>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>{FORMATS[format]} points per game by season</h2>
            {table("Points per game by season", years.map((y) => (
              <tr key={y}>
                <th scope="row" className={th}>{y}</th>
                {data.map((d) => {
                  const games = regular(d.seasons[y] ?? []);
                  return (
                    <td key={d.player.id} className={td}>
                      {games.length ? `${Number(summarize(games, [])[`${format}_avg`]).toFixed(1)} in ${games.length} ${games.length === 1 ? "game" : "games"}` : <span className="text-muted">Did not play</span>}
                    </td>
                  );
                })}
              </tr>
            )))}
          </section>
        </>
      )}
    </>
  );
}
