"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMATS, loadPlayer, useFormat, useLoad, usePlayers } from "@/lib/client";
import { regular, statColumns, summarize } from "@/lib/stats";
import type { Index, Player } from "@/lib/types";
import { Loading, ScoringToggle, Select } from "./Controls";
import PlayerSearch from "./PlayerSearch";
import Team from "./Team";

const MAX = 4;
const th = "sticky left-0 border-t border-line bg-sheet px-2.5 py-1.5 text-left font-semibold";
const td = "border-t border-line px-2.5 py-1.5 text-right whitespace-nowrap";

export default function CompareView({ index }: { index: Index }) {
  const router = useRouter();
  const ids = [...new Set((useSearchParams().get("ids") ?? "").split(",").filter(Boolean))].slice(0, MAX);
  const list = usePlayers();
  const players = ids.map((id) => list.data?.find((p) => p.id === id)).filter((p): p is Player => !!p);
  const { data, failed } = useLoad(players.length ? players.map((p) => p.id).join() : null, () => Promise.all(players.map((p) => loadPlayer(p, index.season))));
  const [format] = useFormat();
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
    <div className="overflow-x-auto border border-line bg-sheet" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="bg-band">
            <td className="sticky left-0 bg-band" />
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

  return (
    <>
      <div className="grid gap-1"><h1>Compare players</h1><p>Pick two to four players. The highest value in each row is marked “high”.</p></div>
      <div className="flex flex-wrap items-center gap-3">
        {players.length < MAX && (
          <div className="w-64"><PlayerSearch label="Add a player" exclude={ids} onPick={(p) => go([...ids, p.id])} /></div>
        )}
        {players.map((p) => (
          <button key={p.id} onClick={() => go(ids.filter((i) => i !== p.id))} className="min-h-11 cursor-pointer border border-line bg-sheet px-3">Remove {p.name}</button>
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
            <h2>{season} regular season</h2>
            {table(`${season} comparison`, rows.map((r) => {
              const values = summaries.map((s) => s?.[r.key]);
              const top = best(values);
              return (
                <tr key={r.key}>
                  <th scope="row" className={th}>{r.label}</th>
                  {values.map((v, i) => (
                    <td key={players[i].id} className={td}>
                      {v === top && top !== null && <span className="on mr-2 px-1 text-xs">high</span>}{show(v, r.percent, r.decimal)}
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
