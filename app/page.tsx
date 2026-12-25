import Link from "next/link";
import { Head } from "@/components/Controls";
import { GameCards, Movers } from "@/components/Live";
import { NewsList } from "@/components/News";
import { PlayerLine } from "@/components/Projection";
import Updated from "@/components/Updated";
import { getNews, getPlayers, getRatings, getWeek } from "@/lib/data";
import { change } from "@/lib/ratings";
import { eastern, type Game } from "@/lib/types";

const FANTASY = ["QB", "RB", "FB", "WR", "TE", "K"];
const weekday = eastern({ weekday: "long" }), date = eastern({ month: "short", day: "numeric" }), short = eastern({ weekday: "short" }), time = eastern({ hour: "numeric", minute: "2-digit" });

/** Games before Sunday, on Sunday, and after it. */
function byDay(games: Game[]) {
  const groups: Game[][] = [[], [], []];
  for (const g of [...games].sort((a, b) => a.kickoff.localeCompare(b.kickoff))) {
    const day = weekday(g.kickoff);
    groups[day === "Sunday" ? 1 : day === "Monday" || day === "Tuesday" ? 2 : 0].push(g);
  }
  return groups.filter((g) => g.length).map((list) => {
    const span = (f: (iso: string) => string) => [...new Set([f(list[0].kickoff), f(list[list.length - 1].kickoff)])].join(" to ");
    return { list, title: span(weekday), dates: span(date), mixed: weekday(list[0].kickoff) !== weekday(list[list.length - 1].kickoff) };
  });
}

export default function Home() {
  const { season, week, games, injuries } = getWeek();
  const major = Object.entries(injuries)
    .flatMap(([team, list]) => list.map((i) => ({ ...i, team })))
    .filter((i) => FANTASY.includes(i.position) && (i.status === "Out" || i.status === "Doubtful"));
  // Only headlines tied to a player, so the list is about availability and roles rather than betting or features.
  const latest = getNews().items.filter((i) => i.players.length && ["Injury", "Roster move", "Coaching"].includes(i.type)).slice(0, 8);
  const ratings = getRatings();
  const movers = ratings.rows.map((r) => ({ ...r, move: change(r, ratings.before, 1) ?? 0 }))
    .filter((r) => r.status !== "Out" && Math.abs(r.move) >= 1).sort((a, b) => Math.abs(b.move) - Math.abs(a.move)).slice(0, 8);
  return (
    <>
      <Head title={`Week ${week}`} note={`${season} season`} updated={<Updated ids={["schedules", "injuries", "inactives", "stats", "news"]} />} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-7 min-[960px]:grid-cols-[minmax(0,1fr)_356px]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          {byDay(games).map(({ list, title, dates, mixed }) => (
            <section key={title} className="grid gap-3">
              <h2>{title} <span className="ml-1 text-sm font-normal tracking-normal text-muted">{dates}</span></h2>
              <GameCards games={list.map((g) => ({ ...g, home_players: [], away_players: [], when: `${mixed ? `${short(g.kickoff)} ` : ""}${g.time_known ? time(g.kickoff) : "time not set"}` }))} />
            </section>
          ))}
          <p className="text-sm text-muted">Bars show the points betting lines expect from each team. Once a game starts, they show the score, with a mark at the expected points. Live scores come from ESPN. Times are Eastern.</p>
          <section className="grid gap-2">
            <h2>Player news</h2>
            <NewsList items={latest} players={getPlayers(new Set(latest.flatMap((i) => i.players)))} limit={8} />
            <Link className="link justify-self-start text-sm" href="/news">All news</Link>
          </section>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <section className="panel p-5">
            <h2>Biggest changes</h2>
            <p className="mt-1 text-[13px] text-muted">Projected half-PPR points (Estimate) and the change since week {ratings.before.week ?? "before"}. Once a game starts, real points come first.</p>
            {movers.length === 0 ? <p className="mt-2">No rating has moved by a point or more.</p> : (
              <Movers rows={movers.map(({ id, name, position, team, opp, home, points, move }) => ({ id, name, position, team, opp, home, points, move }))} />
            )}
            <Link className="link text-sm" href="/rankings">All rankings</Link>
          </section>
          <section className="panel p-5">
            <h2>Out or doubtful</h2>
            <p className="mt-1 text-[13px] text-muted">From this week’s official reports. Teams that haven’t filed a final report yet aren’t listed.</p>
            {major.length === 0 ? <p className="mt-2">No one is listed as out or doubtful yet.</p> : (
              <ul className="mt-1">
                {major.map((i) => (
                  <PlayerLine key={i.id} team={i.team} id={i.id} name={i.name} detail={[i.position, i.injury?.toLowerCase()].filter(Boolean).join(", ")}><span className="pill down">{i.status}</span></PlayerLine>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
