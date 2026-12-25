import { Suspense } from "react";
import PlayersView from "@/components/PlayersView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><PlayersView index={getIndex()} updated={<Updated ids={["stats", "snaps", "rosters"]} />} /></Suspense>
    </>
  );
}
