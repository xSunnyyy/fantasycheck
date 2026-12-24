import { Suspense } from "react";
import PlayerView from "@/components/PlayerView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function PlayerPage() {
  return (
    <>
      <Suspense fallback={<p>Loading player…</p>}><PlayerView players={getIndex().players} /></Suspense>
      <Updated ids={["stats", "snaps", "schedules", "rosters"]} />
    </>
  );
}
