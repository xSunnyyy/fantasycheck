import { Suspense } from "react";
import PlayerView from "@/components/PlayerView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><PlayerView index={getIndex()} /></Suspense>
      <Updated ids={["stats", "snaps", "schedules", "rosters", "injuries", "pbp"]} />
    </>
  );
}
