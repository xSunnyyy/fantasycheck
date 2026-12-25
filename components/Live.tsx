"use client";
import Link from "next/link";
import { FORMAT_INDEX } from "@/lib/client";
import { useLive } from "@/lib/live";
import type { Rating } from "@/lib/ratings";
import { formatSpread, type Game } from "@/lib/types";
import Sides from "./Game";
import { Clock, Delta, PlayerLine, Score } from "./Projection";

/** The home page's game cards. `when` is each kickoff, already written out. */
export function GameCards({ games }: { games: (Game & { when: string })[] }) {
  const live = useLive([]);
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3">
      {games.map((g) => {
        const now = live.games[g.id];
        return (
          <li key={g.id}>
            <Link href={`/matchups?game=${g.id}`} className="card grid gap-2 px-4 pt-4 pb-3 hover:outline-2 hover:outline-[var(--range)]">
              <Sides game={g} now={now} />
              <span className="mt-1 flex flex-wrap justify-between gap-x-2 text-[13px] text-muted">
                {now?.state === "live" ? <strong className="live text-ink"><span className="sr-only">Live, </span>{now.clock}</strong> : <span>{now ? "Final" : g.when}</span>}
                <span>{g.spread === null ? "Spread not available" : formatSpread(g)}</span><span>{g.total === null ? "Total not available" : `Total ${g.total}`}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Half-PPR projections that moved most, with real points once each game starts. */
export function Movers({ rows }: { rows: (Pick<Rating, "id" | "name" | "position" | "team" | "opp" | "home" | "points"> & { move: number })[] }) {
  const live = useLive([...new Set(rows.map((r) => r.team))]);
  const f = FORMAT_INDEX.half;
  return (
    <ul className="mt-1">
      {rows.map((r) => {
        const now = live.of(r.id, r.team);
        return (
          <PlayerLine key={r.id} team={r.team} id={r.id} name={r.name} detail={<>{r.position} {r.home < 0 ? "at" : "vs"} {r.opp}<Clock now={now} /></>}>
            <Score now={now} id={r.id} points={r.points[f]} f={f} /><Delta value={r.move} />
          </PlayerLine>
        );
      })}
    </ul>
  );
}
