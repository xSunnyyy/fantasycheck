import Link from "next/link";
import { Head } from "@/components/Controls";
import Sides from "@/components/Game";
import { NewsList } from "@/components/News";
import { Delta, PlayerLine } from "@/components/Projection";
import Updated from "@/components/Updated";
import { getNews, getPlayers, getRatings, getWeek } from "@/lib/data";
import { change } from "@/lib/ratings";
import { eastern, formatSpread, type Game } from "@/lib/types";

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
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3">
                {list.map((g) => (
                  <li key={g.id}>
                    <Link href={`/matchups?game=${g.id}`} className="card grid gap-2 px-4 pt-4 pb-3 hover:outline-2 hover:outline-[var(--range)]">
                      <Sides game={g} />
                      <span className="mt-1 flex flex-wrap justify-between gap-x-2 text-[13px] text-muted">
                        <span>{g.home_score !== null ? "Final" : `${mixed ? `${short(g.kickoff)} ` : ""}${g.time_known ? time(g.kickoff) : "time not set"}`}</span>
                        <span>{g.spread === null ? "Spread not available" : formatSpread(g)}</span><span>{g.total === null ? "Total not available" : `Total ${g.total}`}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="text-sm text-muted">Bars show the points betting lines expect from each team. After a game, they show the final score, with a mark at the expected points. Times are Eastern.</p>
          <section className="grid gap-2">
            <h2>Player news</h2>
            <NewsList items={latest} players={getPlayers(new Set(latest.flatMap((i) => i.players)))} limit={8} />
            <Link className="link justify-self-start text-sm" href="/news">All news</Link>
          </section>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <section className="panel p-5">
            <h2>Biggest changes</h2>
            <p className="mt-1 text-[13px] text-muted">Projected half-PPR points (Estimate) and the change since week {ratings.before.week ?? "before"}.</p>
            {movers.length === 0 ? <p className="mt-2">No rating has moved by a point or more.</p> : (
              <ul className="mt-1">
                {movers.map((r) => (
                  <PlayerLine key={r.id} team={r.team} id={r.id} name={r.name} detail={`${r.position} ${r.home < 0 ? "at" : "vs"} ${r.opp}`}>
                    <span className="number">{r.points[1].toFixed(1)}</span><Delta value={r.move} />
                  </PlayerLine>
                ))}
              </ul>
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
