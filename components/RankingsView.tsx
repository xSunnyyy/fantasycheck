"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { FORMAT_INDEX, FORMATS, useFormat, usePlayers } from "@/lib/client";
import { useNotes } from "@/lib/news";
import { change, rankBoard, signed, SMALL_SAMPLE, useDraft, useRatings, type Rating } from "@/lib/ratings";
import type { Row } from "@/lib/types";
import { Loading, ScoringToggle, Select } from "./Controls";
import { NOTE_HELP, NoteList } from "./News";
import SortableTable from "./SortableTable";

const FLEX = ["RB", "WR", "TE"];
const POSITIONS: [string, string][] = [["Flex", "RB, WR and TE"], ["QB", "QB"], ["RB", "RB"], ["WR", "WR"], ["TE", "TE"], ["K", "K"], ["DST", "DST"]];

export function Reasons({ rating }: { rating: Rating }) {
  return (
    <ul className="grid gap-0.5">
      {rating.reasons.map(([points, text]) => <li key={text}>{points !== 0 && <strong className="inline-block w-12">{signed(points)}</strong>}{text}</li>)}
      {rating.games < SMALL_SAMPLE && <li className="text-warn">Small sample: {rating.games} NFL {rating.games === 1 ? "game" : "games"}</li>}
    </ul>
  );
}

function Weekly() {
  const { data, failed } = useRatings();
  const [format] = useFormat();
  const [position, setPosition] = useState("Flex");
  const notes = useNotes();
  if (!data) return <Loading failed={failed} what="ratings" />;
  const f = FORMAT_INDEX[format];
  const list = data.rows.filter((r) => (position === "Flex" ? FLEX.includes(r.position) : r.position === position));
  const playing = list.filter((r) => r.status !== "Out").sort((a, b) => b.points[f] - a.points[f]);
  const out = list.filter((r) => r.status === "Out");
  const byId = new Map(list.map((r) => [r.id, r]));
  const shown = notes.filter((n) => byId.has(n.player_id));
  const rows: Row[] = playing.map((r, i) => ({
    id: r.id, name: r.name, rank: i + 1, position: r.position, team: r.team, game: `${r.home < 0 ? "at" : "vs"} ${r.opp}`, status: r.status ?? "No report",
    points: r.points[f], range: `${r.low[f].toFixed(1)} to ${r.high[f].toFixed(1)}`, change: change(r, data.before, f), td: r.td ?? null,
  }));
  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <Select label="Position" value={position} onChange={setPosition} options={POSITIONS} />
        {position !== "QB" && position !== "K" && position !== "DST" && <ScoringToggle />}
      </div>
      <p className="max-w-[80ch] text-sm text-muted">
        Every number is an Estimate from past games, betting lines, player props and official reports. The range covers the middle 6 in 10 results from past seasons.
        Change compares with week {data.before.week ?? "not available"}. The + and − figures are points in half PPR against a typical regular at the position.
        {position !== "K" && position !== "DST" && ` TD chance is for a ${position === "QB" ? "rushing" : "rushing or receiving"} touchdown and is not a sportsbook’s number.`} <Link className="link" href="/status#tests">How it tested</Link>
      </p>
      {rows.length === 0 ? <p>No games left to rate this season.</p> : (
        <SortableTable
          key={position + format} caption={`Week ${data.week} ratings`} sortBy="rank" rows={rows} limit={60}
          columns={[
            { key: "name", label: "Player", format: position === "DST" ? "text" : "player" }, { key: "rank", label: "Rank" }, { key: "points", label: "Projected", title: `Projected points${position === "QB" || position === "K" || position === "DST" ? "" : `, ${FORMATS[format]}`}`, format: "decimal" },
            { key: "range", label: "Low to high", format: "text" }, ...(position === "K" || position === "DST" ? [] : [
              { key: "td", label: "TD chance", title: position === "QB" ? "Chance of a rushing touchdown" : "Chance of a rushing or receiving touchdown", format: "percent" as const },
              { key: "change", label: "Change", format: "change" as const },
            ]),
            { key: "position", label: "Pos", format: "text" }, { key: "team", label: "Team", format: "team" }, { key: "game", label: "Game", format: "text" },
            { key: "status", label: "Injury report", format: "text" },
            { key: "why", label: "Why", format: "text", render: (row) => <Reasons rating={byId.get(String(row.id))!} /> },
          ]}
        />
      )}
      {out.length > 0 && <p className="text-sm"><strong>Out, so not rated:</strong> {out.map((r) => `${r.name} (${r.team})`).join(", ")}.</p>}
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
        <ScoringToggle />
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

export default function RankingsView({ season, week }: { season: number; week: number }) {
  const draft = useSearchParams().get("view") === "draft";
  return (
    <>
      <h1>{draft ? "Draft board" : `Week ${week} start ratings`}</h1>
      <nav aria-label="Rankings" className="flex">
        {[["/rankings", "This week", !draft], ["/rankings?view=draft", "Draft board", draft]].map(([href, label, on]) => (
          <Link key={String(href)} href={String(href)} aria-current={on ? "page" : undefined} className={`-ml-px flex min-h-11 items-center border border-line px-4 first:ml-0 ${on ? "on" : "bg-sheet"}`}>{label}</Link>
        ))}
      </nav>
      {draft ? <Board season={season} /> : <Weekly />}
    </>
  );
}
