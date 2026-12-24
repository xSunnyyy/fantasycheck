import Link from "next/link";
import { NewsList } from "@/components/News";
import Team from "@/components/Team";
import Updated from "@/components/Updated";
import { getNews, getPlayers, getRatings, getWeek } from "@/lib/data";
import { change, signed } from "@/lib/ratings";
import { formatKickoff, formatSpread } from "@/lib/types";

const FANTASY = ["QB", "RB", "FB", "WR", "TE", "K"];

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
  const cell = "border-t border-line px-2.5 py-2 whitespace-nowrap";
  return (
    <>
      <div className="grid gap-2">
        <h1>{season} season, week {week}</h1>
        <Updated ids={["schedules", "injuries", "stats", "news"]} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2>Games</h2>
          <div className="overflow-x-auto border border-line bg-sheet" tabIndex={0} role="region" aria-label="Games this week">
            <table className="w-full text-sm">
              <thead className="bg-band text-left">
                <tr>{["Game", "Kickoff", "Spread", "Total", "Implied points"].map((h) => <th key={h} scope="col" className="px-2.5 py-2">{h}</th>)}</tr>
              </thead>
              <tbody>
                {games.map((g) => (
                  <tr key={g.id}>
                    <th scope="row" className={`${cell} text-left`}>
                      <Link className="link" href={`/matchups?game=${g.id}`}>{g.away} {g.neutral ? "vs" : "at"} {g.home}</Link>
                    </th>
                    <td className={cell}>{g.home_score !== null ? `Final: ${g.away} ${g.away_score}, ${g.home} ${g.home_score}` : formatKickoff(g)}</td>
                    <td className={cell}>{formatSpread(g)}</td>
                    <td className={cell}>{g.total ?? "Not available"}</td>
                    <td className={cell}>{g.home_implied === null ? "Not available" : `${g.away} ${g.away_implied}, ${g.home} ${g.home_implied}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <section className="grid gap-2">
          <h2>Biggest rating changes</h2>
          <p className="text-sm text-muted">Projected half-PPR points (Estimate) and the change since week {ratings.before.week ?? "before"}.</p>
          {movers.length === 0 ? <p>No rating has moved by a point or more.</p> : (
            <ul className="border border-line bg-sheet text-sm">
              {movers.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-line px-2.5 py-2 first:border-t-0">
                  <span><Link className="link font-semibold" href={`/player?id=${r.id}`}>{r.name}</Link> {r.position}, <Team team={r.team} /></span>
                  <span>{r.points[1].toFixed(1)}, {r.move > 0 ? "▲" : "▼"} {signed(r.move)}</span>
                </li>
              ))}
            </ul>
          )}
          <Link className="link justify-self-start" href="/rankings">All ratings</Link>
        </section>
        <section className="grid gap-2">
          <h2>Fantasy players out or doubtful</h2>
          <p className="text-sm text-muted">From this week’s official reports. Teams that haven’t filed a final report yet aren’t listed.</p>
          {major.length === 0 ? <p>No one is listed as out or doubtful yet.</p> : (
            <ul className="border border-line bg-sheet text-sm">
              {major.map((i) => (
                <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-line px-2.5 py-2 first:border-t-0">
                  <span><Link className="link font-semibold" href={`/player?id=${i.id}`}>{i.name}</Link> {i.position}, <Team team={i.team} /></span>
                  <span>{i.status}{i.injury && `, ${i.injury.toLowerCase()}`}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="grid gap-2">
          <h2>Latest player news</h2>
          <NewsList items={latest} players={getPlayers(new Set(latest.flatMap((i) => i.players)))} limit={8} />
          <Link className="link justify-self-start" href="/news">All news</Link>
        </section>
        </div>
      </div>
    </>
  );
}
