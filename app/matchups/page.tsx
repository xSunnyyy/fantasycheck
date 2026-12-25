import { Suspense } from "react";
import MatchupsView from "@/components/MatchupsView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><MatchupsView index={getIndex()} updated={<Updated ids={["schedules", "stats", "injuries", "inactives", "depth", "pbp", "ftn"]} />} /></Suspense>
    </>
  );
}
