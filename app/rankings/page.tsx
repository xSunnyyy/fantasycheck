import { Suspense } from "react";
import RankingsView from "@/components/RankingsView";
import Updated from "@/components/Updated";
import { getIndex, getWeek } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><RankingsView season={getIndex().season} week={getWeek().week} updated={<Updated ids={["stats", "team_stats", "schedules", "injuries", "inactives", "depth", "rosters"]} />} /></Suspense>
    </>
  );
}
