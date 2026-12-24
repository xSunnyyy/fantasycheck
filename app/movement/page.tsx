import { Suspense } from "react";
import MovementView from "@/components/MovementView";
import Updated from "@/components/Updated";
import { getIndex } from "@/lib/data";

export default function Page() {
  return (
    <>
      <Suspense fallback={<p>Loading…</p>}><MovementView index={getIndex()} /></Suspense>
      <Updated ids={["stats", "rosters", "trades", "snaps"]} />
    </>
  );
}
