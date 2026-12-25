"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMAT_INDEX, FORMATS, loadPlayer, useFormat, useLoad, usePlayers } from "@/lib/client";
import { outlook, useLive } from "@/lib/live";
import { percent, propLines, useRatings } from "@/lib/ratings";
import { regular, statColumns, summarize } from "@/lib/stats";
import { ROSTER_STATUS } from "@/lib/teams";
import type { Index, Player } from "@/lib/types";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import PlayerSearch from "./PlayerSearch";
import { Clock, Field, LiveNote } from "./Projection";
import Team from "./Team";

const MAX = 4;
const GROUPS: [string, (key: string) => boolean][] = [
  ["passing", (k) => ["completions", "attempts", "rz_attempts"].includes(k) || k.startsWith("passing_")],
  ["receiving", (k) => ["targets", "receptions", "rz_targets", "target_share", "air_yards_share"].includes(k) || k.startsWith("receiving_")],
  ["rushing", (k) => ["carries", "rz_carries"].includes(k) || k.startsWith("rushing_")],
  ["kicking", (k) => k.startsWith("fg_") || k.startsWith("pat_")],
];
const unavailable = <span className="text-[15px] text-muted">Not available</span>;

export default function CompareView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const router = useRouter();
  const ids = [...new Set((useSearchParams().get("ids") ?? "").split(",").filter(Boolean))].slice(0, MAX);
  const list = usePlayers();
  const players = ids.map((id) => list.data?.find((p) => p.id === id)).filter((p): p is Player => !!p);
  const { data, failed } = useLoad(players.length ? players.map((p) => p.id).join() : null, () => Promise.all(players.map((p) => loadPlayer(p, index.season))));
  const [format] = useFormat();
  const ratings = useRatings();
  const live = useLive(players.flatMap((p) => p.team ?? []));
  const [chosen, setChosen] = useState(String(index.season));
  const [mode, setMode] = useState("average");
  const go = (next: string[]) => router.replace(`/compare${next.length ? `?ids=${next.join(",")}` : ""}`);

  const years = [...new Set((data ?? []).flatMap((d) => Object.keys(d.seasons)))].sort().reverse();
  const season = years.includes(chosen) ? chosen : years[0];
  // Each stat once, in the order of the first player it matters to.
  const stats = [...new Map(players.flatMap((p) => statColumns(p.position)).map((c) => [c.key, c])).values()];
  const summaries = (data ?? []).map((d) => (d.seasons[season] ? summarize(regular(d.seasons[season]), stats, mode === "average") : null));
  const show = (value: number, percent: boolean, decimal: boolean) => (percent ? `${Math.round(value * 100)}%` : value.toFixed(decimal ? 1 : 0));
  const best = (values: unknown[], low = false) => {
    const numbers = values.filter((v): v is number => typeof v === "number");
    const top = low ? Math.min(...numbers) : Math.max(...numbers);
    return numbers.length > 1 && numbers.filter((v) => v === top).length === 1 ? top : null;
  };
  const rows = [
    { key: "games", label: "Games", percent: false, decimal: false },
    { key: `${format}${mode === "average" ? "_avg" : ""}`, label: `${FORMATS[format]} points`, percent: false, decimal: true },
    { key: "snap_pct", label: "Snap %", percent: true, decimal: false },
    ...stats.filter((c) => c.key !== "other").map((c) => ({ key: c.key, label: c.title ?? c.label, percent: c.format === "percent", decimal: mode === "average" })),
  ];
  const groups = GROUPS.map(([name, has]) => [name, rows.filter((r) => has(r.key))] as const).filter(([, list]) => list.length).sort((a, b) => rows.indexOf(a[1][0]) - rows.indexOf(b[1][0]));
  const general = rows.filter((r) => !groups.some(([, list]) => list.includes(r)));

  const line = (label: string, cells: React.ReactNode[], note?: string) => (
    <tr key={label}>
      <th scope="row">{label}{note && <span className="block text-[13px] font-normal text-muted">{note}</span>}</th>
      {cells.map((c, i) => <td key={players[i].id}>{c}</td>)}
    </tr>
  );
  /** Numbers side by side, with the best one in bold. */
  const numbers = (label: string, values: unknown[], text: (v: number) => string, { low = false, mark = true, missing = unavailable, note, under }: { low?: boolean; mark?: boolean; missing?: React.ReactNode; note?: string; under?: (i: number) => string } = {}) => {
    const top = mark ? best(values, low) : null;
    return line(label, values.map((v, i) => (typeof v !== "number" ? missing : (
      <>
        {v === top ? <strong className="best">{text(v)}<span className="sr-only">, best</span></strong> : text(v)}
        {under && <span className="block text-[13px] text-muted">{under(i)}</span>}
      </>
    ))), note);
  };
  const group = (title: string, body: React.ReactNode) => (
    <tbody key={title}>
      <tr className="group"><th scope="rowgroup" colSpan={players.length + 1}>{title}</th></tr>
      {body}
    </tbody>
  );

  const f = FORMAT_INDEX[format];
  const week = players.map((p) => ratings.data?.rows.find((r) => r.id === p.id));
  const rated = week.map((r) => (r && r.status !== "Out" ? r : undefined)); // an Out player has no projection
  const real = players.map((p, i) => { const now = live.of(p.id, week[i]?.team ?? p.team); return now?.points && (now.listed || now.missed || rated[i]) ? now : undefined; });
  const status = players.map(({ id, status }, i) => (
    week[i] ? week[i].status ?? "No injury report" : ratings.data?.unrated_out?.includes(id) ? "Out" : (status && status !== "ACT" && ROSTER_STATUS[status]) || "Not rated this week"
  ));
  const stat = (r: (typeof rows)[number]) => numbers(r.label, summaries.map((s) => s?.[r.key]), (v) => show(v, r.percent, r.decimal), r.key === "passing_interceptions" ? { low: true, mark: players.every((p) => p.position === "QB") } : {});

  return (
    <>
      <Head title="Compare" updated={updated} note="Pick two to four players. The best number in each row is in bold." />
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
          {rated.some(Boolean) && (
            <Field f={f} title={`${ratings.data ? `Week ${ratings.data.week}` : "This week’s"} projection, ${FORMATS[format]}`} rows={players.map((p, i) => ({
              key: p.id, id: p.id, name: p.name, team: p.team, points: rated[i]?.points[f] ?? null, low: rated[i]?.low[f], high: rated[i]?.high[f], now: real[i],
              detail: week[i] ? <>{p.position} {week[i].home < 0 ? "at" : "vs"} {week[i].opp}<Clock now={real[i]} />{week[i].status && `, ${week[i].status}`}</> : `${p.position}, not rated this week`,
            }))} />
          )}
          <div className="versus panel" style={{ "--players": players.length } as React.CSSProperties} tabIndex={0} role="region" aria-label="Side by side">
            <table>
              <caption className="sr-only">Side by side</caption>
              <colgroup><col className="label" />{players.map((p) => <col key={p.id} />)}</colgroup>
              <thead>
                <tr>
                  <td />
                  {players.map((p) => (
                    <th key={p.id} scope="col">
                      <Link className="name" href={`/player?id=${p.id}`}>{p.name}</Link>
                      <span className="mt-1 flex items-center justify-center gap-2"><Team team={p.team} /> {p.position}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              {group(ratings.data ? `Week ${ratings.data.week} (Estimate)` : "This week (Estimate)", !ratings.data ? <tr><td colSpan={players.length + 1}><Loading failed={ratings.failed} what="projections" /></td></tr> : <>
                {real.some(Boolean) && numbers(`${FORMATS[format]} points scored`, real.map((n) => (n?.missed ? null : n?.points![f])), (v) => v.toFixed(1), { missing: <span className="text-[15px] text-muted">Not yet</span>, under: (i) => (real[i]!.state === "live" ? `Live, ${real[i]!.clock}` : "Final") })}
                {numbers(`Projected ${FORMATS[format]} points`, rated.map((r, i) => r && outlook(real[i], f, r.id, { points: r.points[f], low: 0, high: 0 }).points), (v) => v.toFixed(1))}
                {numbers("Touchdown chance", rated.map((r) => r?.td), percent, { note: "Rushing or receiving" })}
                {line("DraftKings lines", rated.map((r) => propLines(r)?.split(", ").map((l) => <span key={l} className="block text-[15px]">{l}</span>) ?? unavailable))}
                {line("Status", status.map((s) => <span key={s} className="text-[15px]">{s}</span>))}
              </>)}
              {group(`${season} regular season`, general.map(stat))}
              {groups.map(([name, list]) => group(`${season} ${name}${mode === "average" ? " per game" : " totals"}`, list.map(stat)))}
              {stats.some((c) => c.key === "other") && group("Everything else", numbers("Other points", summaries.map((s) => s?.other), (v) => v.toFixed(1), { note: "2-point conversions, return and trick-play scores, lost fumbles" }))}
              {group(`${FORMATS[format]} points per game by season`, years.map((y) => {
                const games = data.map((d) => regular(d.seasons[y] ?? []));
                return numbers(y, games.map((g) => (g.length ? Number(summarize(g, [])[`${format}_avg`]) : null)), (v) => v.toFixed(1), { missing: <span className="text-[15px] text-muted">Did not play</span>, under: (i) => `${games[i].length} ${games[i].length === 1 ? "game" : "games"}` });
              }))}
            </table>
          </div>
          <LiveNote live={live} />
          <p className="text-sm text-muted">Projections use past games, betting lines, player props, weather and official reports. The range covers the middle 6 in 10 past results. <Link className="link" href="/status#tests">How it tested</Link></p>
        </>
      )}
    </>
  );
}
