import { Suspense } from "react";
import CoachesView from "@/components/CoachesView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><CoachesView index={getIndex()} /></Suspense>
      <Updated ids={["schedules", "pbp", "ftn", "stats"]} />
    </>
  );
}
