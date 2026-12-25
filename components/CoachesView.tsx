"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMAT_INDEX, getJson, useFormat, useLoad } from "@/lib/client";
import { callers, people, ROLES, staff, useCoaches, weeks, type Coach } from "@/lib/coaches";
import { DEFENSE, formatMetric, OFFENSE } from "@/lib/metrics";
import { rankAllowed, rankMetric, traits } from "@/lib/ranks";
import type { Index, TeamSeason } from "@/lib/types";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import Team from "./Team";

const cell = "border-t border-line px-2.5 py-2.5 align-top";
const all = [...OFFENSE, ...DEFENSE].flatMap((g) => g.metrics);
const SHOWN = {
  off: ["off_epa_play", "off_neutral_pass_rate", "off_pace", "off_play_action_rate", "off_motion_rate", "off_personnel_11_rate", "off_personnel_12_rate"],
  def: ["def_epa_play", "def_blitz_rate", "def_pressure_rate", "def_man_rate", "def_cover3_rate", "def_nickel_rate"],
};
const GROUPS = ["QB", "RB", "WR", "TE"];

const loadSeason = (season: number, live: boolean) => Promise.all([
  getJson<TeamSeason[]>(`teams/${season}.json`), live ? getJson<TeamSeason[]>(`teams/${season - 1}.json`) : undefined,
]);

export function Names({ list, empty = "None listed" }: { list: Coach[]; empty?: string }) {
  if (!list.length) return <span className="text-muted">{empty}</span>;
  return (
    <>
      {list.map((c, i) => (
        <span key={i} className="block">
          {c.name ? <Link className="link" href={`/coaches?name=${encodeURIComponent(c.name)}`}>{c.name}</Link> : "None listed"}
          {weeks(c) && <span className="text-muted">, {weeks(c)}</span>}
          {c.name && !c.verified && (c.role === "OC" || c.role === "DC") && <span className="text-muted"> (one source)</span>}
        </span>
      ))}
    </>
  );
}

function Table({ label, heads, children }: { label: string; heads: string[]; children: React.ReactNode }) {
  return (
    <div className="max-h-[80vh] overflow-auto panel" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full text-sm">
        <thead className="text-left"><tr>{heads.map((h, i) => <th key={h} scope="col" className={`sticky top-0 z-10 border-b border-line bg-sheet px-2.5 py-2 whitespace-nowrap ${i ? "" : "left-0 !z-20"}`}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Season({ index, coaches }: { index: Index; coaches: Coach[] }) {
  const [season, setSeason] = useState(index.season);
  const { data, failed } = useLoad(`${season}`, () => loadSeason(season, season === index.season));
  return (
    <>
      <div className="flex"><Select label="Season" value={String(season)} onChange={(v) => setSeason(Number(v))} options={[index.season, ...[...index.history_seasons].reverse()].map(String)} /></div>
      <p className="max-w-[80ch] text-sm text-muted">
        Leans are measured, not opinion: they name what a team does more or less than almost anyone else that season (top or bottom four).
        Popular scheme names such as “West Coast” are left out because no source here supports them.
      </p>
      {!data ? <Loading failed={failed} what="teams" /> : (
        <Table label={`${season} coaching staffs`} heads={["Team", "Head coach", "Offensive coordinator", "Calls the offense", "Offense leans", "Defensive coordinator", "Calls the defense", "Defense leans"]}>
          {data[0].map(({ team }) => (
            <tr key={team}>
              <th scope="row" className={`${cell} sticky left-0 bg-sheet text-left`}><Team team={team} link /></th>
              <td className={`${cell} whitespace-nowrap`}><Names list={staff(coaches, season, team, "HC")} /></td>
              <td className={`${cell} whitespace-nowrap`}><Names list={people(staff(coaches, season, team, "OC"))} /></td>
              <td className={`${cell} whitespace-nowrap`}><Names list={callers(coaches, season, team, "O")} empty="Not available" /></td>
              <td className={`${cell} min-w-56`}>{traits("off", team, ...data)}</td>
              <td className={`${cell} whitespace-nowrap`}><Names list={people(staff(coaches, season, team, "DC"))} /></td>
              <td className={`${cell} whitespace-nowrap`}><Names list={callers(coaches, season, team, "D")} empty="Not available" /></td>
              <td className={`${cell} min-w-56`}>{traits("def", team, ...data)}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Career({ name, index, rows }: { name: string; index: Index; rows: Coach[] }) {
  const [format] = useFormat();
  const seasons = [...new Set(rows.map((r) => r.season))];
  const { data, failed } = useLoad(name, () => Promise.all(seasons.map((s) => loadSeason(s, s === index.season))).then((l) => new Map(l.map((d, i) => [seasons[i], d]))));
  const sides = (["off", "def"] as const).map((side) => ({
    side, jobs: rows.filter((r) => (side === "off" ? ["HC", "OC", "OPC"] : ["HC", "DC", "DPC"]).includes(r.role)).sort((a, b) => b.season - a.season || (b.start ?? 0) - (a.start ?? 0)),
  })).filter((s) => s.jobs.length);
  return (
    <>
      <p className="max-w-[80ch] text-sm text-muted">
        NFL jobs since 2016. Every figure covers the team’s whole regular season, even when the coach held the job for part of it. Rank 1 is the highest value.
        Position columns are fantasy points per game.
      </p>
      <ScoringToggle />
      {!data ? <Loading failed={failed} what="seasons" /> : sides.map(({ side, jobs }) => {
        const metrics = SHOWN[side].map((k) => all.find((m) => m.key === k)!);
        return (
          <section key={side} className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>{side === "off" ? "Offenses" : "Defenses"}</h2>
            <Table label={side === "off" ? "Offenses" : "Defenses"} heads={["Season", "Team", "Job", ...metrics.map((m) => m.label), ...GROUPS.map((g) => (side === "off" ? `${g} points` : `${g} points allowed`)), "Source"]}>
              {jobs.map((c, i) => {
                const [now, before] = data.get(c.season)!;
                return (
                  <tr key={i} className="whitespace-nowrap">
                    <th scope="row" className={`${cell} sticky left-0 bg-sheet text-left`}>{c.season}</th>
                    <td className={cell}><Team team={c.team} link /></td>
                    <td className={cell}>
                      {ROLES[c.role]}
                      {weeks(c) && `, ${weeks(c)}`}
                      {(c.role === "OC" || c.role === "DC") && c.calls_plays !== null && <span className="block text-muted">{c.calls_plays ? "Called plays" : "Did not call plays"}</span>}
                    </td>
                    {metrics.map((m) => {
                      const r = rankMetric(m, c.team, now, before);
                      return <td key={m.key} className={cell}>{formatMetric(m, r.value)}{r.rank && <span className="block text-muted">rank {r.rank}{r.estimate && ", Estimate"}</span>}</td>;
                    })}
                    {GROUPS.map((g) => {
                      const r = rankAllowed(g, FORMAT_INDEX[format], c.team, now, side === "off" ? "scored" : "allowed");
                      return <td key={g} className={cell}>{r.value?.toFixed(1) ?? "Not available"}{r.rank && <span className="block text-muted">rank {r.rank}</span>}</td>;
                    })}
                    <td className={cell}>
                      {c.role === "HC" ? "nflverse schedule" : c.source.map((u) => <a key={u} className="link block" href={u}>{new URL(u).hostname.replace("www.", "")}</a>)}
                    </td>
                  </tr>
                );
              })}
            </Table>
          </section>
        );
      })}
    </>
  );
}

export default function CoachesView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const name = useSearchParams().get("name");
  const router = useRouter();
  const { data, failed } = useCoaches();
  const names = [...new Set((data?.list ?? []).flatMap((c) => c.name ?? []))].sort();
  const rows = (data?.list ?? []).filter((c) => c.name === name);
  return (
    <>
      <Head title={name && rows.length ? name : "Coaches"} updated={updated} />
      <div className="flex flex-wrap items-end gap-4">
        <label className="grid gap-1 text-sm text-muted">
          Find a coach
          <input
            list="coach-names" key={name ?? ""} placeholder="Type a name" className="control w-64 max-w-full !text-base !font-normal"
            onChange={(e) => names.includes(e.target.value) && router.push(`/coaches?name=${encodeURIComponent(e.target.value)}`)}
          />
          <datalist id="coach-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
        </label>
        {name && <Link className="link flex min-h-11 items-center" href="/coaches">All teams by season</Link>}
      </div>
      {data && <p className="text-sm text-muted">Coordinators and play-callers last checked {data.checked}. Head coaches update with the schedule.</p>}
      {!data ? <Loading failed={failed} what="coaches" /> : !name ? <Season index={index} coaches={data.list} /> : rows.length
        ? <Career key={name} name={name} index={index} rows={rows} /> : <p>No coach by that name has been a head coach, coordinator or known play-caller since 2016.</p>}
    </>
  );
}
