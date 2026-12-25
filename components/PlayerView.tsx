"use client";
import { ROSTER_STATUS } from "@/lib/teams";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMAT_INDEX, FORMATS, getJson, loadPlayer, useFormat, useLoad, usePlayers, type PlayerData } from "@/lib/client";
import { callers, people, staff, useCoaches } from "@/lib/coaches";
import { change, percent, propLines, useRatings } from "@/lib/ratings";
import { useLive } from "@/lib/live";
import { regular, statColumns, summarize } from "@/lib/stats";
import { formatDay, type Index, type Row, type Trades } from "@/lib/types";
import { Names } from "./CoachesView";
import Ahead from "./Ahead";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import { RelatedNews } from "./News";
import { Clock, Delta, Field, LiveNote } from "./Projection";
import { Reasons } from "./RankingsView";
import SortableTable, { type Column } from "./SortableTable";
import Team from "./Team";

const SMALL_GAMES = 6;
const SMALL_PLAYS = 100;
const indoors = (g: Row) => g.roof === "dome" || g.roof === "closed";
const missing = "Not available";

const SPLITS: Record<string, { label: string; group: (g: Row) => string }> = {
  opp: { label: "Opponent", group: (g) => String(g.opp) },
  site: { label: "Home or away", group: (g) => ({ H: "Home", A: "Away", N: "Neutral site" })[String(g.site)] ?? missing },
  roof: { label: "Roof", group: (g) => ({ outdoors: "Outdoors", open: "Roof open", dome: "Dome", closed: "Roof closed" })[String(g.roof)] ?? missing },
  temp: {
    label: "Temperature",
    group: (g) => indoors(g) ? "Indoors" : g.temp === null ? missing : Number(g.temp) < 40 ? "Below 40°F" : Number(g.temp) < 70 ? "40 to 69°F" : "70°F and up",
  },
  wind: { label: "Wind", group: (g) => indoors(g) ? "Indoors" : g.wind === null ? missing : Number(g.wind) >= 15 ? "15 mph and up" : "Under 15 mph" },
};

const SNAPS: Column[] = [{ key: "snaps", label: "Snaps", title: "Offensive snaps" }, { key: "snap_pct", label: "Snap %", format: "percent" }];

const weather = (g: Row) => indoors(g) ? "Indoors" : g.temp === null ? missing : `${g.temp}°F${g.wind === null ? "" : `, ${g.wind} mph`}${g.weather_est ? " (Estimate)" : ""}`;
const height = (inches: number | null) => (inches ? `${Math.floor(inches / 12)}′${inches % 12}″` : missing);

function Splits({ data, stats }: { data: PlayerData; stats: Column[] }) {
  const [format] = useFormat();
  const [kind, setKind] = useState("opp");
  const [season, setSeason] = useState("All");
  const years = Object.keys(data.seasons).sort().reverse();
  const games = regular(season === "All" ? years.flatMap((y) => data.seasons[y]) : data.seasons[season]);
  const groups = new Map<string, Row[]>();
  for (const g of games) {
    const name = SPLITS[kind].group(g);
    groups.set(name, [...(groups.get(name) ?? []), g]);
  }
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h2>Splits</h2>
      <p className="text-sm text-muted">Regular-season per-game averages. Fewer than {SMALL_GAMES} games is marked as a small sample.{(kind === "temp" || kind === "wind") && " Some outdoor games use a weather-model estimate. They are marked in the game log."}</p>
      <div className="flex flex-wrap gap-4">
        <Select label="Split by" value={kind} onChange={setKind} options={Object.entries(SPLITS).map(([k, s]) => [k, s.label])} />
        <Select label="Seasons" value={season} onChange={setSeason} options={["All", ...years]} />
      </div>
      {games.length === 0 ? <p>No regular-season games to split.</p> : (
        <SortableTable
          key={kind} caption={`Splits by ${SPLITS[kind].label.toLowerCase()}`} sortBy="games" descending
          rows={[...groups].map(([split, g]) => ({ split, sample: g.length < SMALL_GAMES ? "Small sample" : "OK", ...summarize(g, stats, true) }))}
          columns={[
            { key: "split", label: SPLITS[kind].label, format: "text" }, { key: "games", label: "Games" }, { key: "sample", label: "Sample", format: "text" },
            { key: `${format}_avg`, label: "Points", title: `${FORMATS[format]} points per game`, format: "decimal" },
            ...(data.player.position === "K" ? [] : SNAPS.slice(1)), ...stats.map((c): Column => ({ ...c, format: c.format ?? "decimal" })),
          ]}
        />
      )}
    </section>
  );
}

function ManZone({ data }: { data: PlayerData }) {
  const quarterback = data.player.position === "QB";
  const rows = data.coverage.filter((c) => (quarterback ? c.attempts : c.targets) !== undefined).map((c) => ({
    ...c, coverage: c.coverage === "man" ? "Man" : "Zone", sample: Number(c.plays) < SMALL_PLAYS ? "Small sample" : "OK",
    per_attempt: c.attempts ? Number(c.pass_yards) / Number(c.attempts) : null,
    target_rate: c.targets ? Number(c.targets) / Number(c.plays) : null, per_play: c.targets ? Number(c.rec_yards) / Number(c.plays) : null,
  } as Row));
  if (!rows.length) return null;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h2>Against man and zone</h2>
      <p className="max-w-[80ch] text-sm text-muted">
        Regular season, 2018 to the last completed season. The charting provider changed in 2023, so compare man with zone inside one season, not across years.
        Plays counts dropbacks the player was on the field for{quarterback ? "" : ", including any spent blocking"}. Fewer than {SMALL_PLAYS} is a small sample.
      </p>
      <SortableTable
        caption="Production against man and zone coverage" sortBy="season" descending rows={rows}
        columns={[
          { key: "season", label: "Season" }, { key: "coverage", label: "Coverage", format: "text" }, { key: "plays", label: "Plays" }, { key: "sample", label: "Sample", format: "text" },
          ...(quarterback ? [
            { key: "attempts", label: "Att" }, { key: "completions", label: "Cmp" }, { key: "pass_yards", label: "Yards" },
            { key: "per_attempt", label: "Yds/att", format: "decimal" }, { key: "pass_tds", label: "TD" }, { key: "interceptions", label: "INT" },
          ] as Column[] : [
            { key: "targets", label: "Targets" }, { key: "target_rate", label: "Targets/play", format: "percent" }, { key: "rec", label: "Rec" },
            { key: "rec_yards", label: "Yards" }, { key: "per_play", label: "Yds/play", format: "decimal" }, { key: "rec_tds", label: "TD" },
          ] as Column[]),
        ]}
      />
    </section>
  );
}

function Timeline({ data, season }: { data: PlayerData; season: number }) {
  const coaches = useCoaches().data;
  const trades = useLoad("trades", () => getJson<Trades>("trades.json")).data?.[data.player.id] ?? [];
  const { player } = data;
  const stints = Object.keys(data.seasons).sort().reverse().flatMap((y) => {
    const teams = [...new Set(data.seasons[y].map((g) => String(g.team)))];
    if (Number(y) === season && player.team && !teams.includes(player.team)) teams.push(player.team);
    return teams.reverse().map((team) => {
      const at = data.seasons[y].filter((g) => g.team === team).map((g) => Number(g.week));
      return { season: Number(y), team, span: teams.length === 1 ? "" : at.length ? `weeks ${at[0]} to ${at.at(-1)}` : "hasn’t played yet" };
    });
  });
  const cell = "border-t border-line px-2.5 py-2.5 align-top";
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h2>Teams and coaches</h2>
      {!coaches ? <p>Loading coaches…</p> : (
        <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label="Teams and coaches by season">
          <table className="w-full text-sm">
            <thead className="text-left"><tr>{["Season", "Team", "Trades", "Head coach", "Offensive coordinator", "Called the offense"].map((h) => <th key={h} scope="col" className="px-2.5 py-2">{h}</th>)}</tr></thead>
            <tbody>
              {stints.map((s) => (
                <tr key={`${s.season}${s.team}`} className="whitespace-nowrap">
                  <th scope="row" className={`${cell} text-left`}>{s.season}</th>
                  <td className={cell}><Team team={s.team} link />{s.span && <span className="text-muted">, {s.span}</span>}</td>
                  <td className={cell}>{trades.filter((t) => t.season === s.season && t.to === s.team).map((t) => <span key={t.date} className="block">From {t.from}, {formatDay(t.date)}</span>)}</td>
                  <td className={cell}><Names list={staff(coaches.list, s.season, s.team, "HC")} /></td>
                  <td className={cell}><Names list={people(staff(coaches.list, s.season, s.team, "OC"))} /></td>
                  <td className={cell}><Names list={callers(coaches.list, s.season, s.team, "O")} empty="Not available" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-muted">The trades list stops in April 2026.{coaches && ` Coordinators last checked ${coaches.checked}.`}</p>
    </section>
  );
}

function WeekRating({ id }: { id: string }) {
  const { data, failed } = useRatings();
  const [format] = useFormat();
  const rating = data?.rows.find((r) => r.id === id);
  const live = useLive(rating ? [rating.team] : []);
  if (!data) return failed ? <p role="alert">This week’s rating didn’t load.</p> : null;
  const f = FORMAT_INDEX[format];
  if (!rating && data.unrated_out?.includes(id)) return <p>Week {data.week}: <strong className="text-warn">Out</strong>, so not rated.</p>;
  if (!rating) return <p className="text-sm text-muted">No week {data.week} rating: only expected regulars on teams that play this week are rated.</p>;
  const better = data.rows.filter((r) => r.position === rating.position && r.status !== "Out" && r.points[f] > rating.points[f]).length;
  const moved = change(rating, data.before, f), now = live.of(id, rating.team);
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h2>Week {data.week} rating, {rating.home < 0 ? "at" : "vs"} {rating.opp}</h2>
      {rating.status === "Out" && !now?.listed ? <p><strong className="text-warn">Out</strong>, so not rated.</p> : (
        <>
        <Field f={f} title={!now?.points ? `${rating.points[f].toFixed(1)} projected` : now.missed ? "Didn’t play" : `${now.points[f].toFixed(1)} points ${now.state === "live" ? "so far" : "scored"}`} note={`${FORMATS[format]} points, Estimate. The bar shows the likely range and the pylon marks the projection.`} rows={[{
          key: id, id, name: rating.name, team: rating.team, points: rating.points[f], low: rating.low[f], high: rating.high[f], now, detail: <>{rating.status ?? `${rating.position} ${rating.home < 0 ? "at" : "vs"} ${rating.opp}`}<Clock now={now} /></>,
        }]} />
        <div className="panel grid gap-5 p-5">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 [&_dt]:text-sm [&_dt]:text-muted [&_dd]:font-semibold">
            {now && <div><dt>Projected before kickoff</dt><dd>{rating.points[f].toFixed(1)}</dd></div>}
            <div><dt>{now ? "Rank before kickoff" : "Rank"}</dt><dd>{rating.position}{better + 1}</dd></div>
            <div><dt>Since week {data.before.week ?? "before"}</dt><dd>{moved === null ? missing : <Delta value={moved} />}</dd></div>
            {rating.td !== undefined && <div><dt>Chance of a TD{rating.position === "QB" && ", rushing"}</dt><dd>{percent(rating.td)} <span className="pill">Estimate</span></dd></div>}
            {rating.position !== "K" && <div><dt>DraftKings lines</dt><dd>{propLines(rating) ?? missing}</dd></div>}
            {rating.status && <div><dt>Injury report</dt><dd className="text-warn">{rating.status}</dd></div>}
          </dl>
          <Reasons rating={rating} />
        </div>
        <LiveNote live={live} />
        </>
      )}
      <p className="text-sm text-muted">The range covers the middle 6 in 10 past results. The + and − figures are half-PPR points against a typical regular. <Link className="link" href="/status#tests">How it tested</Link></p>
    </section>
  );
}

export default function PlayerView({ index, updated }: { index: Index; updated: React.ReactNode }) {
  const id = useSearchParams().get("id");
  const list = usePlayers();
  const player = list.data?.find((p) => p.id === id);
  const { data, failed } = useLoad(player ? player.id : null, () => loadPlayer(player!, index.season));
  const [chosen, setChosen] = useState<string | null>(null);
  const [format] = useFormat();

  if (!list.data) return <Loading failed={list.failed} what="player" />;
  if (!player) return <p>That player isn’t in the data. <Link className="link" href="/players">See all players</Link></p>;

  const stats = statColumns(player.position);
  const snaps = player.position === "K" ? [] : SNAPS; // kickers have no offensive snaps
  const years = Object.keys(data?.seasons ?? {}).sort().reverse();
  const season = chosen && years.includes(chosen) ? chosen : years[0];
  const points: Column = { key: format, label: "Points", title: `${FORMATS[format]} fantasy points`, format: "decimal" };
  const facts: [string, React.ReactNode][] = [
    ["Position", player.position], ["Team", <Team key="t" team={player.team} link />], ["Roster status", player.team ? ROSTER_STATUS[player.status ?? ""] ?? "Not available" : "Not on a roster"], ["Born", player.birth_date ?? missing],
    ["Height", height(player.height)], ["Weight", player.weight ? `${player.weight} lb` : missing], ["College", player.college ?? missing],
    ["First season", player.rookie_season ?? missing],
    ["Drafted", player.draft_year ? `${player.draft_year}, round ${player.draft_round}, pick ${player.draft_pick}` : "No draft record"],
  ];

  return (
    <>
      <Head title={player.name} updated={updated}>
        <Link className="control flex items-center" href={`/compare?ids=${player.id}`}>Compare with other players</Link>
        <ScoringToggle />
      </Head>
        <dl className="panel p-5 flex flex-wrap gap-x-6 gap-y-1 [&_dt]:text-sm [&_dt]:text-muted [&_dd]:font-semibold">
          {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      <WeekRating id={player.id} />
      <Ahead team={player.team} position={player.position} />
      <RelatedNews player={player.id} />
      {!data ? <Loading failed={failed} what="stats" /> : years.length === 0 ? <p>No NFL games with an offensive snap or a recorded stat yet.</p> : (
        <>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>Season totals</h2>
            <p className="text-sm text-muted">Regular season only. Snap, target and air-yard shares are per-game averages.</p>
            <SortableTable
              caption="Season totals" sortBy="season" descending
              rows={years.map((y) => ({ season: y, ...summarize(regular(data.seasons[y]), stats) }))}
              columns={[
                { key: "season", label: "Season", format: "text" }, { key: "games", label: "Games", title: "Games with an offensive snap or a recorded stat" },
                points, { key: `${format}_avg`, label: "Per game", format: "decimal" }, ...snaps.slice(1), ...stats,
              ]}
            />
          </section>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <div className="flex flex-wrap items-end gap-3">
              <h2>Game log</h2>
              <Select label="Season" value={season} onChange={setChosen} options={years} />
            </div>
            <SortableTable
              key={season} caption={`${season} game log`} sortBy="week"
              rows={data.seasons[season].map((g) => ({
                ...g, stage: g.type === "REG" ? "Regular" : "Playoffs", weather: weather(g),
                matchup: `${g.site === "A" ? "at" : "vs"} ${g.opp}${g.site === "N" ? " (neutral)" : ""}`,
              }))}
              columns={[
                { key: "week", label: "Week" }, { key: "stage", label: "Stage", format: "text" }, { key: "team", label: "Team", format: "team" },
                { key: "matchup", label: "Opponent", format: "text" }, { key: "result", label: "Result", format: "text" }, points,
                ...snaps, ...stats,
                { key: "weather", label: "Weather", format: "text" },
              ]}
            />
          </section>
          <Timeline data={data} season={index.season} />
          <Splits data={data} stats={stats} />
          <ManZone data={data} />
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>Injury history</h2>
            <p className="text-sm text-muted">Official weekly reports since 2016. Injuries on injured reserve and in the off-season may not appear.</p>
            {data.injuries.length === 0 ? <p>No injury reports found.</p> : (
              <SortableTable
                caption="Injury history" sortBy="when" descending limit={15}
                rows={data.injuries.map(([year, week, injury, status, practice]) => ({
                  when: year * 100 + week, label: `${year}, week ${week}`, injury, status: status ?? "None", practice: practice ?? "Full or not listed",
                }))}
                columns={[
                  { key: "label", label: "Week", format: "text" }, { key: "injury", label: "Injury", format: "text" },
                  { key: "status", label: "Game status", format: "text" }, { key: "practice", label: "Practice", format: "text" },
                ]}
              />
            )}
          </section>
        </>
      )}
    </>
  );
}
