"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FORMAT_INDEX, getJson, useFormat, useLoad } from "@/lib/client";
import { DEFENSE, formatMetric, OFFENSE, type Metric } from "@/lib/metrics";
import { changeNote, useCoaches } from "@/lib/coaches";
import { useLive, type Live } from "@/lib/live";
import { useRatings, type Rating } from "@/lib/ratings";
import { rankAllowed, rankMetric } from "@/lib/ranks";
import { formatForecast, formatKickoff, formatSpread, formatTime, type Game, type Index, type Injury, type MatchupPlayer, type TeamSeason, type Week } from "@/lib/types";
import { Head, Loading, ScoringToggle } from "./Controls";
import Sides from "./Game";
import { LiveNote, Score } from "./Projection";
import Team from "./Team";

const SMALL = 5;
const cell = "border-t border-line px-2.5 py-2.5 whitespace-nowrap";
const pick = (groups: { metrics: Metric[] }[], ...keys: string[]) => keys.map((k) => groups.flatMap((g) => g.metrics).find((m) => m.key === k)!);
const ON_OFFENSE = pick(OFFENSE, "off_pace", "off_plays", "off_neutral_pass_rate", "off_epa_play", "off_play_action_rate", "off_motion_rate", "off_personnel_11_rate", "off_personnel_12_rate", "off_pressure_rate");
const ON_DEFENSE = pick(DEFENSE, "def_epa_pass", "def_epa_rush", "def_blitz_rate", "def_hit_rate", "def_pressure_rate", "def_man_rate", "def_cover1_rate", "def_cover2_rate", "def_cover3_rate", "def_cover4_rate", "def_nickel_rate", "def_light_box_rate");
const roofs: Record<string, string> = { outdoors: "Outdoors", open: "Roof open", dome: "Dome", closed: "Roof closed" };

const Heads = ({ labels }: { labels: string[] }) => (
  <thead><tr>{labels.map((l, i) => <th key={l} scope="col" className={`px-2.5 py-2 ${i ? "text-right" : "text-left"}`}>{l}</th>)}</tr></thead>
);

function Players({ team, opponent, players, season, injuries, ratings, live }: {
  team: string; opponent: string; players: MatchupPlayer[]; season: TeamSeason[]; injuries: Injury[]; ratings: Rating[] | null; live: Live;
}) {
  const [format] = useFormat();
  const f = FORMAT_INDEX[format];
  const points = (p: MatchupPlayer["avg"]) => (p ? p[f].toFixed(1) : "Not available");
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h2><Team team={team} /> players against <Team team={opponent} /></h2>
      <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label={`${team} players`}>
        <table className="w-full text-sm">
          <Heads labels={["Player", live.of("", team) ? "Points" : "Projected", "Status", "Per game", "Last 4", "Snap %", "Tgt share", `${opponent} allows to position`, `History vs ${opponent}`]} />
          <tbody>
            {players.map((p) => {
              const allowed = rankAllowed(p.position === "FB" ? "RB" : p.position, f, opponent, season);
              const rating = ratings?.find((r) => r.id === p.id);
              const injury = injuries.find((i) => i.id === p.id);
              const out = (rating ?? injury)?.status === "Out", now = live.of(p.id, team);
              return (
                <tr key={p.id}>
                  <th scope="row" className={`${cell} text-left`}><Link className="link" href={`/player?id=${p.id}`}>{p.name}</Link> <span className="font-normal">{p.position}</span></th>
                  <td className={`${cell} text-right`}>{now?.points && (now.listed || !out) ? <Score now={now} id={p.id} points={out ? null : rating?.points[f] ?? null} f={f} /> : !ratings ? "Loading…" : out ? "Out" : !rating ? "Not rated" : <strong>{rating.points[f].toFixed(1)}</strong>}</td>
                  <td className={`${cell} text-right`}>{injury?.status === "Active" ? "Active" : injury ? <strong className="text-warn">{injury.status ?? injury.practice}</strong> : "No report"}</td>
                  <td className={`${cell} text-right`}>{points(p.avg)}{p.games > 0 && p.games < SMALL && ` (${p.games} games)`}</td>
                  <td className={`${cell} text-right`}>{points(p.last4)}</td>
                  <td className={`${cell} text-right`}>{p.position === "K" ? "" : p.snap_pct === null ? "Not available" : `${Math.round(p.snap_pct * 100)}%`}</td>
                  <td className={`${cell} text-right`}>{p.position === "K" ? "" : p.target_share === null ? "Not available" : `${Math.round(p.target_share * 100)}%`}</td>
                  <td className={`${cell} text-right`}>{allowed.value === null ? "Not available" : `${allowed.value.toFixed(1)}, rank ${allowed.rank}`}</td>
                  <td className={`${cell} text-right`}>
                    {p.vs_games === 0 ? "Never faced" : `${points(p.vs_avg)} in ${p.vs_games} ${p.vs_games === 1 ? "game" : "games"}`}
                    {p.vs_games > 0 && p.vs_games < SMALL && <strong className="text-warn">, small sample</strong>}
                  </td>
                </tr>
              );
            })}
            {players.length === 0 && <tr><td className={cell} colSpan={9}>Depth chart not available.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Tendencies({ title, metrics, game, now, before }: { title: string; metrics: Metric[]; game: Game; now: TeamSeason[]; before?: TeamSeason[] }) {
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h2>{title}</h2>
      <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label={title}>
        <table className="w-full text-sm">
          <Heads labels={["Tendency", game.away, game.home, "League average"]} />
          <tbody>
            {metrics.map((m) => {
              const values = [game.away, game.home].map((t) => rankMetric(m, t, now, before));
              return (
                <tr key={m.key}>
                  <th scope="row" className={`${cell} text-left font-semibold`} title={m.help}>{m.label}{values[0].estimate && <span className="ml-2 pill">Estimate</span>}</th>
                  {values.map((v, i) => <td key={i} className={`${cell} text-right`}>{formatMetric(m, v.value)}{v.rank && <span className="text-muted">, rank {v.rank}</span>}</td>)}
                  <td className={`${cell} text-right`}>{formatMetric(m, values[0].average)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function MatchupsView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const wanted = useSearchParams().get("game");
  const { data, failed } = useLoad("matchups", () => Promise.all([
    getJson<Week>("week.json"), getJson<TeamSeason[]>(`teams/${index.season}.json`),
    getJson<TeamSeason[]>(`teams/${index.season - 1}.json`).catch(() => undefined),
  ]));
  const coaches = useCoaches().data;
  const rated = useRatings();
  const game = data && (data[0].games.find((g) => g.id === wanted) ?? data[0].games[0]);
  const live = useLive(game ? [game.home, game.away] : []);
  if (!data) return <><Head title="Matchups" updated={updated} /><Loading failed={failed} what="matchups" /></>;
  const [week, now, before] = data;
  if (!game) return <><Head title="Matchups" updated={updated} /><p>No games are scheduled yet.</p></>;
  const current = rated.data?.week === week.week && rated.data.season === week.season;
  const ratings = rated.data ? (current ? rated.data.rows : []) : rated.failed ? [] : null;
  const on = live.games[game.id];
  const reports = [game.away, game.home].map((team) => ({ team, list: week.injuries[team] ?? [] }));
  const facts: [string, string][] = [
    [on?.state === "live" ? "Live" : "Kickoff", on ? `${on.state === "live" ? on.clock : "Final"}: ${game.away} ${on.away}, ${game.home} ${on.home}` : formatKickoff(game)],
    ["Spread", formatSpread(game)], ["Total", game.total === null ? "Not available" : String(game.total)],
    ["Implied points", game.home_implied === null ? "Not available" : `${game.away} ${game.away_implied}, ${game.home} ${game.home_implied}`],
    ["Stadium", `${game.stadium ?? "Not available"}${game.neutral ? " (neutral site)" : ""}`],
    ["Roof", game.roof ? roofs[game.roof] : "Not announced"],
    ["Kickoff forecast", formatForecast(game)],
    ["Official inactives", game.inactives ? `In, ${formatTime(game.inactives)}` : game.home_score !== null || Date.parse(game.kickoff) < Date.now() ? "Not read before kickoff" : "Due 90 minutes before kickoff"],
  ];
  return (
    <>
      <Head title={`Week ${week.week} matchups`} updated={updated}><ScoringToggle /></Head>
      <nav aria-label="Games" className="flex flex-wrap gap-1.5">
        {week.games.map((g) => (
          <Link
            key={g.id} href={`/matchups?game=${g.id}`} scroll={false} aria-current={g.id === game.id ? "true" : undefined}
            className={`control flex items-center !px-3 !text-sm ${g.id === game.id ? "!bg-[var(--on)] !text-[var(--on-ink)]" : ""}`}
          >
            {g.away} {g.neutral ? "vs" : "at"} {g.home}
          </Link>
        ))}
      </nav>
      <div className="panel grid grid-cols-[minmax(0,1fr)] items-center gap-x-10 gap-y-5 p-5 md:grid-cols-[340px_minmax(0,1fr)]">
      <div className="grid gap-2.5"><Sides game={game} now={on} />{game.home_implied !== null && <p className="text-[13px] text-muted">{!on ? "Points betting lines expect." : `${on.state === "live" ? "Score so far" : "Final score"}. The mark is what betting lines expected.`}</p>}</div>
      <dl className="flex flex-wrap gap-x-7 gap-y-2 [&_dt]:text-sm [&_dt]:text-muted [&_dd]:font-semibold">
        {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      </div>
      {game.weather && <p className="text-sm text-muted">Forecast from Open-Meteo, made {formatTime(game.weather.made)}. Forecasts more than a few days out are rough.</p>}
      <p className="max-w-[80ch] text-sm text-muted">
        Main players come from the latest depth chart. Projected points are this site’s Estimate for this week, the same as in <Link className="link" href="/rankings">Rankings</Link>. Only expected regulars are rated. For points allowed, rank 1 gives up the most and is the easiest matchup. History against an opponent
        covers 2016 onward and includes playoffs. Fewer than {SMALL} games says very little.
      </p>
      <LiveNote live={live} />
      <Players live={live} team={game.away} opponent={game.home} players={game.away_players} season={now} injuries={week.injuries[game.away] ?? []} ratings={ratings} />
      <Players live={live} team={game.home} opponent={game.away} players={game.home_players} season={now} injuries={week.injuries[game.home] ?? []} ratings={ratings} />
      <p className="max-w-[80ch] text-sm text-muted">
        For tendencies, rank 1 is the highest value. Rows marked Estimate use {index.season - 1} numbers, because personnel, coverage and pressure data is
        published after a season ends. {coaches && `${changeNote(coaches.list, index.season, game.away)} ${changeNote(coaches.list, index.season, game.home)}`}
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-2">
        <Tendencies title="Offense" metrics={ON_OFFENSE} game={game} now={now} before={before} />
        <Tendencies title="Defense" metrics={ON_DEFENSE} game={game} now={now} before={before} />
      </div>
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <h2>Injury reports</h2>
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-2">
          {reports.map(({ team, list }) => (
            <div key={team} className="grid gap-1">
              <h3><Team team={team} /></h3>
              {list.length === 0 ? <p className="text-sm">No players listed.</p> : (
                <ul className="panel text-sm">
                  {list.map((i) => (
                    <li key={i.id} className="flex flex-wrap justify-between gap-x-3 border-t border-line px-5 py-2.5 first:border-t-0">
                      <span><strong>{i.name}</strong> {i.position}</span>
                      <span>{[i.injury, i.status ?? "No game status yet", i.practice?.toLowerCase()].filter(Boolean).join(", ")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
