import { TEAM_COLORS } from "@/lib/teams";
import type { Game } from "@/lib/types";
import Team from "./Team";

const MOST = 34; // few teams are ever expected to score more

/** Both teams: the final score, or the points betting lines expect drawn as bars. */
export default function Sides({ game: g }: { game: Game }) {
  return (
    <>
      {([[g.away, g.away_implied, g.away_score], [g.home, g.home_implied, g.home_score]] as const).map(([team, implied, score]) => (
        <span key={team} className="grid grid-cols-[42px_minmax(0,1fr)_auto] items-center gap-2.5">
          <Team team={team} large />
          {score !== null || implied === null ? <span className="text-sm text-muted">{score !== null ? "" : "Expected points"}</span> : (
            <span aria-hidden className="h-2.5 rounded-full bg-band">
              <span className="block h-full rounded-full shadow-[inset_0_0_0_1px_rgb(255_255_255/.18)]" style={{ width: `${Math.min(100, (implied / MOST) * 100)}%`, background: TEAM_COLORS[team] }} />
            </span>
          )}
          <span className="min-w-10 text-right font-bold">{score ?? implied?.toFixed(1) ?? <span className="text-sm font-normal text-muted">Not available</span>}</span>
        </span>
      ))}
    </>
  );
}
