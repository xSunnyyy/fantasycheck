"use client";
import { useState } from "react";
import { FORMATS, getJson, useFormat, useLoad } from "@/lib/client";
import { staff, useCoaches } from "@/lib/coaches";
import { traits } from "@/lib/ranks";
import { formatDay, type Index, type Movement, type Row, type TeamSeason, type Usage } from "@/lib/types";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import SortableTable, { type Column } from "./SortableTable";

const KINDS: [string, string][] = [["All", "All moves"], ["trade", "Trades"], ["other", "Signings and others"], ["rookie", "Rookies"]];

const pair = (key: keyof Usage, label: string, title: string, format: Column["format"]): Column[] => [
  { key: `before_${key}`, label: `${label} before`, title: `${title}, before the move`, format }, { key: `after_${key}`, label: `${label} after`, title: `${title}, with the new team this season`, format },
];

export default function MovementView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const [season, setSeason] = useState(index.season);
  const [kind, setKind] = useState("All");
  const [position, setPosition] = useState("All");
  const [team, setTeam] = useState("All");
  const [format] = useFormat();
  const live = season === index.season;
  const { data, failed } = useLoad(`${season}`, () => Promise.all([
    getJson<Movement>(`movement/${season}.json`), getJson<TeamSeason[]>(`teams/${season}.json`), live ? getJson<TeamSeason[]>(`teams/${season - 1}.json`) : undefined,
  ]));
  const coaches = useCoaches();
  const ready = data && coaches.data;

  const rows = !ready ? [] : data[0].moves
    .filter((m) => (kind === "All" || m.kind === kind) && (position === "All" || m.position === position) && (team === "All" || m.to === team))
    .map((m): Row => ({
      id: m.id, name: m.name, position: m.position, from: m.from ?? "Entered the NFL", to: m.to, how: m.how,
      when: m.date ? formatDay(m.date) : m.week ? `Before week ${m.week}` : m.after ? "Before the season" : "Hasn’t played yet",
      ...Object.fromEntries((["before", "after"] as const).flatMap((k) => Object.entries(m[k] ?? {}).map(([f, v]) => [`${k}_${f}`, v]))),
      vacated_targets: data[0].vacated[m.to]?.targets ?? null, vacated_carries: data[0].vacated[m.to]?.carries ?? null,
      coordinator: staff(coaches.data!.list, season, m.to, "OC").at(-1)?.name ?? "None listed", scheme: traits("off", m.to, data[1], data[2]),
    }));

  return (
    <>
      <Head title="Movement" updated={updated}><ScoringToggle /></Head>
      <div className="flex flex-wrap gap-4">
        <Select label="Season" value={String(season)} onChange={(v) => setSeason(Number(v))} options={[index.season, ...index.history_seasons.slice(1).reverse()].map(String)} />
        <Select label="Move" value={kind} onChange={setKind} options={KINDS} />
        <Select label="Position" value={position} onChange={setPosition} options={["All", "QB", "RB", "FB", "WR", "TE", "K"]} />
        <Select label="New team" value={team} onChange={setTeam} options={["All", ...(data?.[1] ?? []).map((t) => t.team)]} />
      </div>
      <p className="max-w-[80ch] text-sm text-muted">
        Regular-season averages per game. Before is the last season played, or earlier this season for a midseason move. Vacated shows how much of the new team’s
        targets and carries last season went to players who haven’t played for it this season.
        {live && " The trades list stops in April 2026, so later trades appear as “Not a listed trade”."}
      </p>
      {!ready ? <Loading failed={failed || coaches.failed} what="moves" /> : rows.length === 0 ? <p>No moves match these filters.</p> : (
        <SortableTable
          key={`${season}${format}`} caption={`${season} player movement`} rows={rows} sortBy={`after_${format}`} descending limit={50}
          columns={[
            { key: "name", label: "Player", format: "player" }, { key: "position", label: "Pos", format: "text" }, { key: "from", label: "From", format: "text" },
            { key: "to", label: "To", format: "team" }, { key: "how", label: "How", format: "text" }, { key: "when", label: "When", format: "text" },
            ...pair("games", "Games", "Games", undefined), ...pair(format, "Points", `${FORMATS[format]} points per game`, "decimal"),
            ...pair("snap_pct", "Snap %", "Share of offensive snaps", "percent"), ...pair("target_share", "Tgt share", "Share of the team's targets", "percent"),
            ...pair("carries", "Carries", "Carries per game", "decimal"), ...pair("ypt", "Yds/tgt", "Receiving yards per target", "decimal"),
            ...pair("ypc", "Yds/car", "Rushing yards per carry", "decimal"), ...(position === "QB" ? pair("ypa", "Yds/att", "Passing yards per attempt", "decimal") : []),
            { key: "vacated_targets", label: "Vacated tgts", title: "Share of the new team's targets last season that left", format: "percent" },
            { key: "vacated_carries", label: "Vacated carries", title: "Share of the new team's carries last season that left", format: "percent" },
            { key: "coordinator", label: "New coordinator", title: "Offensive coordinator, latest this season", format: "text" }, { key: "scheme", label: "New offense leans", title: "Top or bottom four in the league", format: "text" },
          ]}
        />
      )}
    </>
  );
}
