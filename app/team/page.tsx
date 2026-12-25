import { Suspense } from "react";
import TeamView from "@/components/TeamView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><TeamView index={getIndex()} updated={<Updated ids={["pbp", "ftn", "stats", "depth", "schedules"]} />} /></Suspense>
    </>
  );
}
