import { useEffect, useState } from "react";
import { getJson } from "./client";
import { score, update, type Box, type Guess, type Scores, type Stats } from "./score";
import { toRows, type Game, type Points, type Recorded, type Week } from "./types";

/** A game that has kicked off. `left` is the share of regulation still to play. */
export type GameNow = { state: "live" | "final"; home: number; away: number; clock: string; left: number };
/** A player's real points. `stats` is missing when only his published points are known. `listed` is false when no box score or result names him, so far. `points` is null when they can't be read. */
export type Now = { state: "live" | "final"; points: Points | null; stats?: Stats; clock: string; left: number; listed: boolean; missed: boolean };
/** `read` is when ESPN was last read, and null if these numbers didn't need it. */
export type Live = { games: Record<string, GameNow>; of: (id: string, team: string | null | undefined) => Now | undefined; read: string | null; failed: boolean };

const NOTHING: Live = { games: {}, of: () => undefined, read: null, failed: false };
const EVERY = 45_000;
type Event = { id: string; competitions: { competitors: { homeAway: string; score?: string }[] }[]; status: { clock?: number; period: number; type: { state: string; shortDetail: string } } };
type Kept = { mark: string; scores: Scores };
const boxes = new Map<string, Kept>(); // the last box score read for each game
const ended = new Map<string, GameNow>();

const asked = new Map<string, { at: number; answer: Promise<unknown> }>();
/** Several parts of a page can ask at once, so an answer is shared for 10 seconds. */
function espn<T>(path: string): Promise<T> {
  const last = asked.get(path);
  if (last && Date.now() - last.at < 10_000) return last.answer as Promise<T>;
  const answer = ask(path);
  asked.set(path, { at: Date.now(), answer });
  return answer as Promise<T>;
}
const ask = async (path: string): Promise<unknown> => {
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`ESPN: ${r.status}`);
  return r.json();
};

/** Reads what has happened in this week's games, and how long to wait before reading again. */
async function look(teams: string[] | null, unrated: boolean): Promise<[Live, number]> {
  const [week, record, ids] = await Promise.all([
    getJson<Week>("week.json"), getJson<{ season: number; columns: string[]; rows: never[][] }>("record.json").catch(() => null),
    getJson<Record<string, string>>("espn.json").catch((): Record<string, string> => ({})),
  ]);
  const known = new Set(Object.values(ids));
  const rows = record?.season === week.season ? toRows<Recorded>(record.columns, record.rows).filter((r) => r.week === week.week && r.state !== "waiting") : [];
  const results = new Map(rows.map((r) => [r.id, r]));
  const settled = new Set(rows.map((r) => r.team));
  const games: Live["games"] = {};
  let read: string | null = null, failed = false;

  const started = week.games.filter((g) => g.home_score !== null || Date.parse(g.kickoff) <= Date.now());
  for (const g of started) {
    if (g.home_score !== null) games[g.id] = { state: "final", home: g.home_score, away: g.away_score!, clock: "Final", left: 0 };
    else if (ended.has(g.id)) games[g.id] = ended.get(g.id)!;
  }
  if (started.some((g) => !(g.id in games))) {
    try {
      const { events } = await espn<{ events: Event[] }>("scoreboard");
      read = new Date().toISOString();
      for (const g of started) {
        const e = !(g.id in games) && events.find((e) => e.id === g.espn);
        if (!e || !["in", "post"].includes(e.status.type.state)) continue; // not started after all, or postponed
        const points = (side: string) => Number(e.competitions[0].competitors.find((c) => c.homeAway === side)?.score ?? 0);
        const over = e.status.type.state === "post";
        games[g.id] = {
          state: over ? "final" : "live", home: points("home"), away: points("away"), clock: e.status.type.shortDetail,
          left: over || e.status.period > 4 ? 0 : ((4 - e.status.period) * 900 + (e.status.clock ?? 0)) / 3600,
        };
        if (over) ended.set(g.id, games[g.id]);
      }
    } catch { failed = true; }
  }
  // Box scores only for games this page needs, and only when something has changed since the last look.
  const wanted = (g: Game) => g.id in games && g.espn && (!teams || teams.includes(g.home) || teams.includes(g.away)) && (unrated || !settled.has(g.home));
  await Promise.all(started.filter(wanted).map(async (g) => {
    const mark = JSON.stringify(games[g.id]);
    if (boxes.get(g.id)?.mark === mark) return;
    try {
      boxes.set(g.id, { mark, scores: score(await espn<Box>(`summary?event=${g.espn}`)) });
      read = new Date().toISOString();
    } catch { failed = true; }
  }));

  const byPlayer = new Map<string, Scores[string]>();
  for (const { scores } of boxes.values()) for (const [id, line] of Object.entries(scores)) if (ids[id]) byPlayer.set(ids[id], line);
  const of: Live["of"] = (id, team) => {
    const done = results.get(id);
    if (done) return { state: "final", points: done.actual ?? [0, 0, 0], stats: done.actual ? byPlayer.get(id)?.stats : {}, clock: "Final", left: 0, listed: done.actual !== null, missed: done.actual === null };
    const game = week.games.find((g) => g.home === team || g.away === team);
    const now = game && games[game.id];
    if (!now) return undefined;
    const box = boxes.get(game.id)?.scores;
    const line = id.startsWith("DST-") ? box?.[game.home === team ? "home" : "away"] : byPlayer.get(id);
    // Someone whose ESPN ID is known but who isn't in the box score has done nothing that scores.
    return { state: now.state, clock: now.clock, left: now.left, points: line?.points ?? (box && known.has(id) ? [0, 0, 0] : null), stats: line?.stats ?? {}, listed: !!line, missed: false };
  };
  const next = Math.min(...week.games.filter((g) => g.home_score === null && !(g.id in games)).map((g) => Math.max(EVERY, Date.parse(g.kickoff) - Date.now())));
  const wait = failed || Object.values(games).some((g) => g.state === "live") ? EVERY : next;
  return [{ games, of, read, failed }, wait];
}

/**
 * This week's real scores and points, read from ESPN's public box scores by the visitor's browser and replaced by the published stats once those are in.
 * `teams` limits which box scores are read. `unrated` also reads finished games whose results are published, for players this site didn't rate.
 */
export function useLive(teams: string[] | null = null, unrated = false): Live {
  const [live, setLive] = useState(NOTHING);
  const key = teams?.join() ?? null;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, current = true, busy = false;
    const run = async () => {
      if (busy || document.hidden) return; // a hidden tab waits until it is looked at again
      busy = true;
      clearTimeout(timer);
      try {
        const [now, wait] = await look(key === null ? null : key.split(","), unrated);
        if (!current) return;
        setLive((old) => ({ ...now, read: now.read ?? old.read }));
        if (Number.isFinite(wait)) timer = setTimeout(run, Math.min(wait, 3_600_000));
      } catch { if (current) timer = setTimeout(run, EVERY); } // this site's own files didn't load
      finally { busy = false; }
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => { current = false; clearTimeout(timer); document.removeEventListener("visibilitychange", run); };
  }, [key, unrated]);
  return live;
}

/** The projection as it stands: updated while his game is on, and the one from kickoff before and after it. */
export const outlook = (now: Now | undefined, f: number, id: string, g: Guess): Guess => (now?.points && now.state === "live" ? update(now.points[f], now.left, g, id.startsWith("DST-")) : g);
/** The best single number for his week: real points once final, the outlook until then. */
export const expected = (now: Now | undefined, f: number, id: string, points: number) => (now?.points && now.state === "final" ? now.points[f] : outlook(now, f, id, { points, low: 0, high: 0 }).points);
