import type { GameNow } from "@/lib/live";
import { TEAM_COLORS } from "@/lib/teams";
import type { Game } from "@/lib/types";
import Team from "./Team";

const MOST = 34; // few teams are ever expected to score more

/** Both teams as bars: the points betting lines expect, then the live or final score with a mark where they expected it. */
export default function Sides({ game, now }: { game: Game; now?: GameNow }) {
  const g = now ? { ...game, home_score: now.home, away_score: now.away } : game;
  const most = Math.max(MOST, g.home_score ?? 0, g.away_score ?? 0);
  const at = (points: number) => `${Math.min(100, (points / most) * 100)}%`;
  return (
    <>
      {([[g.away, g.away_implied, g.away_score], [g.home, g.home_implied, g.home_score]] as const).map(([team, implied, score]) => (
        <span key={team} className="grid grid-cols-[42px_minmax(0,1fr)_auto] items-center gap-2.5">
          <Team team={team} large />
          {score === null && implied === null ? <span className="text-sm text-muted">Expected points</span> : (
            <span aria-hidden className="relative h-2.5 rounded-full bg-band">
              <span className="block h-full rounded-full shadow-[inset_0_0_0_1px_rgb(255_255_255/.18)]" style={{ width: at(score ?? implied!), background: TEAM_COLORS[team] }} />
              {score !== null && implied !== null && <span className="absolute -inset-y-1 -ml-[1.5px] w-[3px] rounded-full bg-ink outline-2 outline-[var(--sheet)]" style={{ left: at(implied) }} />}
            </span>
          )}
          <span className="min-w-10 text-right font-bold">{score !== null && implied !== null && <span className="sr-only">expected {implied.toFixed(1)}, scored </span>}{score ?? implied?.toFixed(1) ?? <span className="text-sm font-normal text-muted">Not available</span>}</span>
        </span>
      ))}
    </>
  );
}
