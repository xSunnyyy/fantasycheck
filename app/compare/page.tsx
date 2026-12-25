import { Suspense } from "react";
import CompareView from "@/components/CompareView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><CompareView index={getIndex()} updated={<Updated ids={["stats", "snaps", "rosters", "schedules", "injuries", "inactives", "depth"]} />} /></Suspense>
    </>
  );
}
