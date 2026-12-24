import SortableTable from "@/components/SortableTable";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Home() {
  const index = getIndex();
  return (
    <>
      <div className="grid gap-2">
        <h1>Players</h1>
        <p className="max-w-[70ch]">
          A sample of {index.players.length} players, with {index.history_seasons.join(", ")} complete and {index.season} through
          week {index.through_week}. Every player and all seasons since 2016 arrive in Phase 2.
        </p>
        <Updated ids={["stats", "rosters"]} />
      </div>
      <SortableTable
        caption="Players" sortBy="name" rows={index.players}
        columns={[
          { key: "name", label: "Player", format: "player" }, { key: "position", label: "Position", format: "text" },
          { key: "team", label: "Team", format: "team" }, { key: "rookie_season", label: "First season" },
        ]}
      />
    </>
  );
}
