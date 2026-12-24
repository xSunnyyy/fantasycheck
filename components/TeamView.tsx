"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMAT_INDEX, getJson, useFormat, useLoad } from "@/lib/client";
import { DEFENSE, formatMetric, OFFENSE } from "@/lib/metrics";
import { callers, changeNote, people, staff, useCoaches } from "@/lib/coaches";
import { rankAllowed, rankMetric, traits } from "@/lib/ranks";
import { TEAM_COLORS } from "@/lib/teams";
import type { Depth, Index, TeamSeason } from "@/lib/types";
import { Names } from "./CoachesView";
import { Loading, ScoringToggle, Select } from "./Controls";
import { RelatedNews } from "./News";

const cell = "border-t border-line px-2.5 py-1.5 whitespace-nowrap";

export default function TeamView({ index }: { index: Index }) {
  const team = useSearchParams().get("id") ?? "";
  const [season, setSeason] = useState(index.season);
  const [format] = useFormat();
  const live = season === index.season;
  const coaches = useCoaches().data;
  const { data, failed } = useLoad(`${season}`, () => Promise.all([
    getJson<TeamSeason[]>(`teams/${season}.json`), getJson<Depth>("depth.json"),
    live ? getJson<TeamSeason[]>(`teams/${season - 1}.json`).catch(() => undefined) : undefined,
  ]));
  if (!(team in TEAM_COLORS)) return <p>That team isn’t in the data. <Link className="link" href="/teams">See all teams</Link></p>;

  const [now, depth, before] = data ?? [];
  const row = now?.find((t) => t.team === team);
  const estimated = !!now && [...OFFENSE, ...DEFENSE].some((g) => g.metrics.some((m) => rankMetric(m, team, now, before).estimate));

  const groups = (title: string, list: typeof OFFENSE) => (
    <section className="grid grid-cols-[minmax(0,1fr)] content-start gap-2">
      <h2>{title}</h2>
      <div className="overflow-x-auto border border-line bg-sheet" tabIndex={0} role="region" aria-label={title}>
        <table className="w-full text-sm">
          {list.map((g) => (
            <tbody key={g.title}>
              <tr className="bg-band">
                {[g.title, team, "Rank", "League average"].map((h, i) => <th key={h} scope="col" className={`px-2.5 py-2 ${i ? "text-right" : "text-left"}`}>{h}</th>)}
              </tr>
              {g.metrics.map((m) => {
                const r = rankMetric(m, team, now!, before);
                return (
                  <tr key={m.key}>
                    <th scope="row" className="border-t border-line px-2.5 py-1.5 text-left font-semibold">
                      {m.label}{r.estimate && <span className="ml-2 bg-band px-1 text-xs">Estimate</span>}
                      {m.help && <span className="block text-xs font-normal text-muted">{m.help}</span>}
                    </th>
                    <td className={`${cell} text-right`}>{formatMetric(m, r.value)}</td>
                    <td className={`${cell} text-right`}>{r.rank ?? "Not available"}</td>
                    <td className={`${cell} text-right`}>{formatMetric(m, r.average)}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );

  return (
    <>
      <div className="grid gap-2">
        <h1 className="flex items-center gap-3"><span aria-hidden className="h-9 w-3 ring-1 ring-line" style={{ background: TEAM_COLORS[team] }} />{team}</h1>
        <div className="flex flex-wrap gap-4">
          <Select label="Season" value={String(season)} onChange={(v) => setSeason(Number(v))} options={[index.season, ...[...index.history_seasons].reverse()].map(String)} />
          <ScoringToggle />
        </div>
      </div>
      {!row || !now ? <Loading failed={failed} what="team" /> : (
        <>
          <dl className="flex flex-wrap gap-x-7 gap-y-2 [&_dt]:text-sm [&_dt]:text-muted [&_dd]:font-semibold">
            <div><dt>Record</dt><dd>{row.record.slice(0, row.record[2] ? 3 : 2).join("-")}</dd></div>
            {coaches && (
              <>
                <div><dt>Head coach</dt><dd><Names list={staff(coaches.list, season, team, "HC")} /></dd></div>
                <div><dt>Offensive coordinator</dt><dd><Names list={people(staff(coaches.list, season, team, "OC"))} /></dd></div>
                <div><dt>Calls the offense</dt><dd><Names list={callers(coaches.list, season, team, "O")} empty="Not available" /></dd></div>
                <div><dt>Defensive coordinator</dt><dd><Names list={people(staff(coaches.list, season, team, "DC"))} /></dd></div>
                <div><dt>Calls the defense</dt><dd><Names list={callers(coaches.list, season, team, "D")} empty="Not available" /></dd></div>
              </>
            )}
            <div><dt>Offense leans</dt><dd>{traits("off", team, now, before)}</dd></div>
            <div><dt>Defense leans</dt><dd>{traits("def", team, now, before)}</dd></div>
            {["RB", "WR", "TE"].map((p) => <div key={p}><dt>{p} target share</dt><dd>{row.target_split[p] === undefined ? "Not available" : `${Math.round(row.target_split[p] * 100)}%`}</dd></div>)}
          </dl>
          <p className="max-w-[80ch] text-sm text-muted">
            Regular season. Rank 1 is the highest value, which is not always the best.
            {estimated && ` Rows marked Estimate use ${season - 1} numbers, because that data is published after a season ends. ${coaches ? changeNote(coaches.list, season, team) : ""}`}
            {" "}Leans name what the team does more or less than almost anyone else.{coaches && ` Coordinators last checked ${coaches.checked}.`}
          </p>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-2">{groups("Offense", OFFENSE)}{groups("Defense", DEFENSE)}</div>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-2">
            <section className="grid gap-2">
              <h2>Fantasy points allowed per game</h2>
              <p className="text-sm text-muted">Rank 1 allows the most.</p>
              <table className="w-full border border-line bg-sheet text-sm">
                <thead className="bg-band"><tr>{["Position", "Points", "Rank"].map((h, i) => <th key={h} scope="col" className={`px-2.5 py-2 ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
                <tbody>
                  {["QB", "RB", "WR", "TE", "K"].map((p) => {
                    const a = rankAllowed(p, FORMAT_INDEX[format], team, now);
                    return <tr key={p}><th scope="row" className={`${cell} text-left`}>{p}</th><td className={`${cell} text-right`}>{a.value?.toFixed(1) ?? "Not available"}</td><td className={`${cell} text-right`}>{a.rank ?? "Not available"}</td></tr>;
                  })}
                </tbody>
              </table>
            </section>
            {live && (
              <section className="grid gap-2">
                <h2>Depth chart</h2>
                <ul className="border border-line bg-sheet text-sm">
                  {["QB", "RB", "FB", "WR", "TE", "K"].map((p) => {
                    const players = (depth?.[team] ?? []).filter(([position]) => position === p);
                    return players.length > 0 && (
                      <li key={p} className="grid grid-cols-[3rem_minmax(0,1fr)] border-t border-line px-2.5 py-2 first:border-t-0">
                        <strong>{p}</strong>
                        <ol className="flex flex-wrap gap-x-4 gap-y-1">{players.map(([, rank, id, name]) => <li key={id}>{rank}. <Link className="link" href={`/player?id=${id}`}>{name}</Link></li>)}</ol>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        </>
      )}
      <RelatedNews team={team} />
    </>
  );
}
