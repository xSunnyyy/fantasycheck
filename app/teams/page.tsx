import { Suspense } from "react";
import TeamsView from "@/components/TeamsView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><TeamsView index={getIndex()} updated={<Updated ids={["pbp", "ftn", "stats", "schedules"]} />} /></Suspense>
    </>
  );
}
