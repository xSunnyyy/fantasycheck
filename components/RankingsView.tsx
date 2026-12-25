"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMAT_INDEX, FORMATS, useFormat, usePlayers } from "@/lib/client";
import { useNotes } from "@/lib/news";
import { expected, outlook, useLive } from "@/lib/live";
import { change, percent, rankBoard, signed, SMALL_SAMPLE, useDraft, useRatings, type Rating } from "@/lib/ratings";
import type { Row } from "@/lib/types";
import { Head, Loading, ScoringToggle, Segments, Select } from "./Controls";
import { NOTE_HELP, NoteList } from "./News";
import { Clock, Delta, LiveNote, Scale, Score, Strip, Who } from "./Projection";
import SortableTable from "./SortableTable";
import Team from "./Team";

const FLEX = ["RB", "WR", "TE"];
const POSITIONS: [string, string][] = [["Flex", "Flex"], ["QB", "QB"], ["RB", "RB"], ["WR", "WR"], ["TE", "TE"], ["K", "K"], ["DST", "DST"]];

export function Reasons({ rating }: { rating: Rating }) {
  return (
    <ul className="grid gap-x-7 gap-y-2 md:grid-cols-2">
      {rating.reasons.map(([points, text]) => (
        <li key={text} className="grid grid-cols-[44px_minmax(0,1fr)] gap-3">
          <strong className={points > 0 ? "text-up" : points < 0 ? "text-down" : ""}>{points !== 0 && signed(points)}</strong><span>{text}</span>
        </li>
      ))}
      {rating.games < SMALL_SAMPLE && <li className="font-semibold text-warn">Small sample: {rating.games} NFL {rating.games === 1 ? "game" : "games"}</li>}
    </ul>
  );
}

const SORTS = { points: "Points", change: "Change", td: "TD chance" };
type Sort = keyof typeof SORTS;
const LIMIT = 60;

function Weekly({ position }: { position: string }) {
  const { data, failed } = useRatings();
  const [format] = useFormat();
  const notes = useNotes();
  const live = useLive();
  const [sort, setSort] = useState<{ key: Sort; up: boolean }>({ key: "points", up: false });
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState(false);
  if (!data) return <Loading failed={failed} what="ratings" />;
  const f = FORMAT_INDEX[format];
  const list = data.rows.filter((r) => (position === "Flex" ? FLEX.includes(r.position) : r.position === position));
  const simple = position === "K" || position === "DST"; // no change or touchdown chance is worked out for these
  const ranked = list.filter((r) => r.status !== "Out").map((r) => { const now = live.of(r.id, r.team); return { r, now, points: expected(now, f, r.id, r.points[f]) }; }).sort((a, b) => b.points - a.points)
    .map(({ r, ...row }, i) => ({ r, ...row, rank: i + 1, change: change(r, data.before, f), td: r.td ?? null }));
  const key = simple ? "points" : sort.key;
  const rows = [...ranked].sort((a, b) => {
    if (a[key] === null || b[key] === null) return Number(a[key] === null) - Number(b[key] === null); // missing values always last
    return (sort.up ? 1 : -1) * (a[key] - b[key]) || a.rank - b.rank;
  });
  const out = list.filter((r) => r.status === "Out");
  const byId = new Map(list.map((r) => [r.id, r]));
  const shown = notes.filter((n) => byId.has(n.player_id));
  return (
    <>
      {rows.length === 0 ? <p>No games left to rate this season.</p> : (
        <section aria-label={`Week ${data.week} rankings`} className="panel px-4 pt-2 pb-3 min-[900px]:px-6">
          <div className="rank head text-[13px] font-semibold text-muted">
            <span className="hidden min-[900px]:block" /><span className="hidden min-[900px]:block" />
            <span className="mr-auto min-[900px]:mr-0">Player</span><span className="hidden min-[900px]:block"><Scale /></span>
            {(Object.keys(SORTS) as Sort[]).filter((k) => !simple || k === "points").map((k) => (
              <button key={k} type="button" aria-pressed={key === k} onClick={() => setSort({ key: k, up: key === k && !sort.up })} className={`min-h-11 cursor-pointer text-right whitespace-nowrap hover:text-ink ${key === k ? "font-bold text-ink" : ""}`}>
                {SORTS[k]}{key === k && <><span aria-hidden> {sort.up ? "▴" : "▾"}</span><span className="sr-only">, {sort.up ? "lowest" : "highest"} first</span></>}
              </button>
            ))}
          </div>
          <ol>
            {(all ? rows : rows.slice(0, LIMIT)).map(({ r, rank, now, ...row }) => {
              const open = opened[r.id] ?? rank === 1;
              return (
                <li key={r.id} className="border-t border-line">
                  <div className="rank">
                    <span className="font-semibold text-muted">{rank}</span>
                    <Team team={r.team} large />
                    <Who id={r.id} name={r.name}>{r.position} {r.home < 0 ? "at" : "vs"} {r.opp}<Clock now={now} />{r.status && <strong className="font-semibold text-warn">, {r.status}</strong>}</Who>
                    <Strip {...outlook(now, f, r.id, { points: r.points[f], low: r.low[f], high: r.high[f] })} real={now?.points?.[f]} />
                    <span className="text-right">{!now?.points && <span className="sr-only">Projected </span>}<Score now={now} id={r.id} points={r.points[f]} f={f} /></span>
                    {simple ? <><span className="moved" /><span className="td" /></> : (
                      <>
                        <span className="moved text-right"><span className="sr-only">Change </span><Delta value={row.change} /></span>
                        <span className="td text-right font-semibold"><span className="sr-only">TD chance </span>{row.td === null ? "Not available" : percent(row.td)}</span>
                      </>
                    )}
                    <button type="button" aria-expanded={open} aria-label={`Why ${r.name}`} onClick={() => setOpened({ ...opened, [r.id]: !open })} className="grid size-11 cursor-pointer place-items-center rounded-xl text-muted hover:bg-band hover:text-ink">
                      <svg aria-hidden width="14" height="9" viewBox="0 0 14 9" className={open ? "rotate-180" : ""}><path d="M1.5 1.5L7 7l5.5-5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                  </div>
                  {open && (
                    <div className="mb-3 grid gap-2 rounded-[18px] bg-band px-4 py-3.5 text-sm">
                      {row.td !== null && <p className="min-[900px]:hidden"><strong>{percent(row.td)}</strong> chance of a touchdown</p>}
                      <Reasons rating={r} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {!all && rows.length > LIMIT && <button className="control my-2" onClick={() => setAll(true)}>Show all {rows.length}</button>}
        </section>
      )}
      <LiveNote live={live} />
      {out.length > 0 && <p className="text-sm"><strong>Out, so not rated:</strong> {out.map((r) => `${r.name} (${r.team})`).join(", ")}.</p>}
      <p className="max-w-[80ch] text-sm text-muted">
        {Object.keys(live.games).length > 0 && "Ranked by final points for players who are done and by projected final points for everyone else. "}Every projection is an Estimate from past games, betting lines, player props and official reports. The bar covers the middle 6 in 10 results from past seasons.
        Change compares with week {data.before.week ?? "not available"}. The + and − figures are points in half PPR against a typical regular at the position.
        {!simple && ` TD chance is for a ${position === "QB" ? "rushing" : "rushing or receiving"} touchdown and is not a sportsbook’s number.`} <Link className="link" href="/status#tests">How it tested</Link>
      </p>
      {shown.length > 0 && (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2>Claude analysis</h2>
          <p className="text-sm text-muted">{NOTE_HELP}</p>
          <NoteList notes={shown} players={shown.map((n) => byId.get(n.player_id)!)} />
        </section>
      )}
    </>
  );
}

function Board({ season }: { season: number }) {
  const { data, failed } = useDraft(true);
  const { data: players } = usePlayers();
  const [format] = useFormat();
  const [superflex, setSuperflex] = useState(false);
  const [position, setPosition] = useState("All");
  if (!data) return <Loading failed={failed} what="draft board" />;
  const f = FORMAT_INDEX[format];
  const actual = new Map((players ?? []).map((p) => [p.id, p[format]]));
  const live = data.season === season; // the board's season has started, so results can sit beside it
  const all = rankBoard(data.rows, f, format, superflex);
  const rows: Row[] = all.filter((r) => (position === "All" ? r.rank !== null : r.position === position)).map((r) => ({
    id: r.id, name: r.name, rank: r.rank, position: r.position + (r.rookie ? ", rookie" : ""), team: r.team, tier: r.tier, points: r.points[f], range: `${Math.round(r.low[f])} to ${Math.round(r.high[f])}`,
    over: r.over, adp: r.pick, value: r.value, actual: actual.get(r.id) ?? null, why: r.why,
  }));
  const market = Object.keys(data.uses).filter((q) => data.uses[q] === "ADP alone");
  const own = Object.keys(data.uses).filter((q) => data.uses[q] !== "ADP alone");
  const simple = position === "K" || position === "DST";
  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <Select label="Position" value={position} onChange={setPosition} options={[["All", "All but K and DST"], ...POSITIONS.slice(1)]} />
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5" checked={superflex} onChange={(e) => setSuperflex(e.target.checked)} /> Superflex
        </label>
      </div>
      <div className="grid max-w-[80ch] gap-2 text-sm text-muted">
        <p>
          {live ? `The ${data.season} board, built from what was known before week 1${data.season === 2026 ? ", except that its ADP includes mock drafts through September 15" : ""}. The points so far show how it has held up.` : `The ${data.season} board. Teams follow the latest rosters.`} Projections are Estimates for the full season.
        </p>
        {data.model === "draft"
          ? <p><strong className="text-ink">Trust ADP first.</strong> {market.length > 0 && `In tests on past seasons, nothing beat average draft position at ${market.join(", ")}, so those projections simply turn ADP into points. `}{own.length > 0 && `${own.join(", ")} also uses past production, for a small gain.`} <Link className="link" href="/status#tests">Test results</Link></p>
          : <p><strong className="text-ink">No ADP yet.</strong> Until drafts begin, this uses past production only, which has tested worse than ADP. It will switch by itself. <Link className="link" href="/status#tests">Test results</Link></p>}
        <p>
          Overall rank is by points over a replacement starter in a 12-team league{superflex ? ", with 24 quarterbacks starting" : ""}. That order depends on the replacement level chosen and has not been tested. A tier ends where the drop reaches 15 points. Value is how many spots earlier (+) or later (−) this board has a player than drafters did, within the position.
          {superflex && " Superflex ADP comes in one scoring format only."}
        </p>
      </div>
      <SortableTable
        key={`${position}${format}${superflex}`} caption={`${data.season} draft board`} sortBy={simple ? "points" : "rank"} descending={simple} rows={rows} limit={100}
        columns={[
          { key: "name", label: "Player", format: position === "DST" ? "text" : "player" }, ...(simple ? [] : [{ key: "rank", label: "Rank" }]), { key: "position", label: "Pos", format: "text" }, { key: "team", label: "Team", format: "team" },
          { key: "tier", label: "Tier", title: "Tier within the position" }, { key: "points", label: "Projected", format: "decimal" }, { key: "range", label: "Low to high", format: "text" },
          { key: "over", label: "Over repl.", title: "Projected points over a replacement starter", format: "decimal" }, { key: "adp", label: "ADP", title: "Average draft position", format: "decimal" },
          ...(simple ? [] : [{ key: "value", label: "Value", title: "Spots earlier (+) or later (−) than ADP, within the position", format: "spots" as const }]),
          ...(live && position !== "DST" ? [{ key: "actual", label: "So far", title: `${data.season} points so far`, format: "decimal" as const }] : []),
          { key: "why", label: "Background", format: "text" },
        ]}
      />
      <p className="text-sm text-muted">
        ADP from <a className="link" href="https://fantasyfootballcalculator.com">Fantasy Football Calculator</a>, 12-team mock drafts.
        {data.unmatched.length > 0 && ` No player match for: ${data.unmatched.map((u) => u.name).join(", ")}.`}
      </p>
    </>
  );
}

export default function RankingsView({ season, week, updated }: { season: number; week: number; updated: React.ReactNode }) {
  const draft = useSearchParams().get("view") === "draft";
  const [position, setPosition] = useState("Flex");
  return (
    <>
      <Head title={draft ? "Draft board" : "Rankings"} updated={updated}>
        <nav aria-label="Rankings" className="segments">
          {([["/rankings", `Week ${week}`, !draft], ["/rankings?view=draft", "Draft board", draft]] as const).map(([href, label, on]) => (
            <Link key={href} href={href} aria-current={on ? "page" : undefined} className={on ? "on" : ""}>{label}</Link>
          ))}
        </nav>
        {!draft && <Segments label="Position" value={position} onChange={setPosition} options={POSITIONS} />}
        {(draft || FLEX.includes(position) || position === "Flex") && <ScoringToggle />}
      </Head>
      {draft ? <Board season={season} /> : <Weekly key={position} position={position} />}
    </>
  );
}
