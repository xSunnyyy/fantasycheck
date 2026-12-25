"use client";
import { useState } from "react";
import { useFormat, usePlayers } from "@/lib/client";
import { TEAM_COLORS } from "@/lib/teams";
import type { Index } from "@/lib/types";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import SortableTable from "./SortableTable";

export default function PlayersView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const { data, failed } = usePlayers();
  const [format] = useFormat();
  const [position, setPosition] = useState("All");
  const [team, setTeam] = useState("All");
  const [group, setGroup] = useState("active");
  const rows = (data ?? [])
    .filter((p) => position === "All" || p.position === position)
    .filter((p) => team === "All" || p.team === team)
    .filter((p) => ({
      active: !!p.team, all: true, rookies: p.rookie_season === index.season,
      moved: !!p.team && !!p.prev_team && p.team !== p.prev_team,
    })[group])
    .map((p) => ({ ...p, average: p.games ? p[format] / p.games : null }));

  return (
    <>
      <Head title="Players" updated={updated} note={`${index.season} regular season through week ${index.through_week}. Open a player for every season since 2016.`} />
      <div className="flex flex-wrap items-end gap-4">
        <Select label="Position" value={position} onChange={setPosition} options={["All", "QB", "RB", "FB", "WR", "TE", "K"]} />
        <Select label="Team" value={team} onChange={setTeam} options={["All", ...Object.keys(TEAM_COLORS)]} />
        <Select
          label="Show" value={group} onChange={setGroup}
          options={[["active", "On a roster"], ["rookies", "Rookies"], ["moved", "Changed teams since last season"], ["all", "Everyone since 2016"]]}
        />
        <ScoringToggle />
      </div>
      {!data ? <Loading failed={failed} what="players" /> : rows.length === 0 ? <p>No players match. Change a filter to see more.</p> : (
        <SortableTable
          key={format} caption="Players" sortBy={format} descending limit={100} rows={rows}
          columns={[
            { key: "name", label: "Player", format: "player" }, { key: "position", label: "Pos", format: "text" }, { key: "team", label: "Team", format: "team" },
            ...(group === "moved" ? [{ key: "prev_team", label: "Last team", format: "team" as const }] : []),
            { key: "games", label: "Games" }, { key: format, label: "Points", format: "decimal" }, { key: "average", label: "Per game", format: "decimal" },
            { key: "snap_pct", label: "Snap %", title: "Average share of offensive snaps", format: "percent" },
            { key: "target_share", label: "Tgt share", title: "Average share of team targets", format: "percent" },
            { key: "last", label: "Last season" },
          ]}
        />
      )}
    </>
  );
}
