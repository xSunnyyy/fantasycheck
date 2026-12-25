"use client";
import { useState } from "react";
import { getJson, useLoad } from "@/lib/client";
import { DEFENSE, OFFENSE, type Metric } from "@/lib/metrics";
import type { Index, Row, TeamSeason } from "@/lib/types";
import { Head, Loading, Select } from "./Controls";
import SortableTable from "./SortableTable";

export default function TeamsView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const [season, setSeason] = useState(String(index.season));
  const [side, setSide] = useState("offense");
  const { data, failed } = useLoad(season, () => getJson<TeamSeason[]>(`teams/${season}.json`));
  const metrics = (side === "offense" ? OFFENSE : DEFENSE).flatMap((g) => g.metrics);
  const scale = (m: Metric, v: unknown) => (typeof v !== "number" ? null : m.kind === "number" ? v : v * 100);
  const unavailable = metrics.filter((m) => data && data.every((t) => t[m.key] === null));
  const shown = metrics.filter((m) => !unavailable.includes(m));
  return (
    <>
      <Head title="Teams" updated={updated} note="Regular-season tendencies. Open a team for ranks, coaches and depth chart." />
      <div className="flex flex-wrap gap-4">
        <Select label="Season" value={season} onChange={setSeason} options={[index.season, ...[...index.history_seasons].reverse()].map(String)} />
        <Select label="Side" value={side} onChange={setSide} options={[["offense", "Offense"], ["defense", "Defense"]]} />
      </div>
      {!data ? <Loading failed={failed} what="teams" /> : (
        <>
          <SortableTable
            key={side} caption={`${season} ${side}`} sortBy={side === "offense" ? "off_epa_play" : "def_epa_play"} descending={side === "offense"}
            rows={data.map((t): Row => ({
              team: t.team, record: t.record.slice(0, t.record[2] ? 3 : 2).join("-"), coach: t.head_coaches.map(([name]) => name).join(", then "),
              ...Object.fromEntries(shown.map((m) => [m.key, scale(m, t[m.key])])),
            }))}
            columns={[
              { key: "team", label: "Team", format: "team" }, { key: "record", label: "Record", format: "text" }, { key: "coach", label: "Head coach", format: "text" },
              ...shown.map((m) => ({ key: m.key, label: `${m.label}${m.kind === "number" ? "" : " %"}`, title: m.help, format: m.key.includes("epa") ? "hundredths" as const : "decimal" as const })),
            ]}
          />
          {unavailable.length > 0 && (
            <p className="max-w-[80ch] text-sm text-muted"><strong>Not available for {season}:</strong> {unavailable.map((m) => m.label.toLowerCase()).join(", ")}.</p>
          )}
        </>
      )}
    </>
  );
}
