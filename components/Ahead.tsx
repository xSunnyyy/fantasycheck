"use client";
import { FORMAT_INDEX, getJson, useFormat, useLoad, type Format } from "@/lib/client";
import { rankAllowed } from "@/lib/ranks";
import { ordinal } from "@/lib/team";
import type { TeamSeason, Week } from "@/lib/types";

export type Later = { week: number; opp: string | null; home: number; level: "Easy" | "Average" | "Hard" | null; rank: number | null };

/** A function giving a team's remaining games and how much each opponent allows to a position. */
export function useAhead(scoring?: Format): { week?: Week; ahead?: (team: string | null, position: string, most?: number) => Later[]; failed: boolean } {
  const [shared] = useFormat();
  const format = scoring ?? shared;
  const week = useLoad("week", () => getJson<Week>("week.json"));
  const teams = useLoad(week.data ? `teams${week.data.season}` : null, () => getJson<TeamSeason[]>(`teams/${week.data!.season}.json`));
  if (!week.data || !teams.data) return { week: week.data, failed: week.failed || teams.failed };
  const { ahead, byes, week: now } = week.data;
  return { week: week.data, failed: false, ahead: (team, position, most = 4) => {
    if (!team) return [];
    const games: Later[] = (ahead[team] ?? []).map(([w, opp, home]) => {
      const { rank } = rankAllowed(position === "FB" ? "RB" : position, FORMAT_INDEX[format], opp, teams.data!);
      return { week: w, opp, home, rank, level: rank === null ? null : rank <= 8 ? "Easy" : rank > 24 ? "Hard" : "Average" };
    });
    if (byes[team] > now) games.push({ week: byes[team], opp: null, home: 0, level: null, rank: null });
    return games.sort((a, b) => a.week - b.week).slice(0, most);
  } };
}

const place = (g: Later) => (g.opp === null ? "Bye" : `${g.home < 0 ? "at" : "vs"} ${g.opp}`);
export function Opponent({ game }: { game: Later | undefined }) {
  if (!game) return <span className="text-muted">None</span>;
  return <>{place(game)}{game.level && <> <span className={`pill ${game.level === "Easy" ? "up" : game.level === "Hard" ? "down" : ""}`}>{game.level}</span></>}</>;
}

export const AHEAD_HELP = "Easy opponents are among the 8 that have allowed the most points to the position this season, hard ones among the 8 that have allowed the least. In past seasons this said little about later weeks: the easiest quarter of schedules added 0.2 to 1.3 points a game, shared by a whole position. Use it to break ties.";

/** One player's remaining games. */
export default function Ahead({ team, position }: { team: string | null; position: string }) {
  const { week, ahead } = useAhead();
  if (!week || !ahead || !team) return null;
  const games = ahead(team, position, 6);
  return (
    <section className="grid gap-2">
      <h2>Weeks ahead</h2>
      {games.length === 0 ? <p>No scheduled games after week {week.week}.</p> : (
        <ul className="panel grid gap-x-10 p-5 py-2.5 sm:grid-cols-2">
          {games.map((g) => (
            <li key={g.week} className="flex flex-wrap items-baseline gap-x-3 py-2">
              <span className="w-16 text-muted">Week {g.week}</span><span className="font-semibold"><Opponent game={g} /></span>
              {g.rank !== null && <span className="text-sm text-muted">{ordinal(g.rank)} most points allowed to {position === "FB" ? "RB" : position}s</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="max-w-[80ch] text-sm text-muted">{AHEAD_HELP}</p>
    </section>
  );
}
