// The rules behind My Team. No imports that run, so `npm test` can load this file directly.
import type { Stats } from "./score";
export type Slot = "QB" | "RB" | "WR" | "TE" | "FLEX" | "SFLEX" | "K" | "DST";
/** Locks and the opponent belong to one week, named by `when` ("2026-16"), and are ignored after it. */
export type Locks = { when: string; in: string[]; out: string[] };
export type Scoring = "std" | "half" | "ppr";
/** One fantasy team. `teams` is how many teams its league has. */
export type Saved = { version: 1; name?: string; scoring?: Scoring; rules?: Rules; sleeper?: Link; teams: number; slots: Record<Slot, number>; players: string[]; taken?: string[]; locks?: Locks; opponent?: { when: string; players: string[]; name?: string } };
/** A Sleeper league and the team in it. Everything but the name is then read from Sleeper, last at `at`. */
export type Link = { league: string; roster: number; at?: string };
/** What a league pays, where it differs from the site's own scoring. Yards are yards per point. */
export type Rules = Partial<Record<Rule, number>>;
export type Rule = keyof Stats | "rec_rb" | "rec_wr";
/** Everything this browser stores: one team per league. */
export type League = { version: 2; active: number; list: Saved[] };
/** `points` is null when the player cannot or should not be started this week. `locked` is set once his game starts. */
export type Entry = { id: string; name: string; position: string; points: number | null; bye: number | null; locked?: "in" | "out" };

export const SLOTS: Record<Slot, { label: string; takes: string[]; most: number }> = {
  QB: { label: "QB", takes: ["QB"], most: 3 }, RB: { label: "RB", takes: ["RB"], most: 5 }, WR: { label: "WR", takes: ["WR"], most: 5 }, TE: { label: "TE", takes: ["TE"], most: 3 },
  FLEX: { label: "Flex (RB, WR, TE)", takes: ["RB", "WR", "TE"], most: 5 }, SFLEX: { label: "Superflex", takes: ["QB", "RB", "WR", "TE"], most: 2 },
  K: { label: "K", takes: ["K"], most: 2 }, DST: { label: "DST", takes: ["DST"], most: 2 },
};
/** Each rule, what the site's own scoring pays, and the usual choices. `only` limits one to a position. */
export const RULES: Record<Rule, { label: string; usual: number; choices: number[]; only?: string }> = {
  pass_td: { label: "Passing touchdown", usual: 4, choices: [3, 4, 5, 6] }, pass_yds: { label: "Passing yards per point", usual: 25, choices: [20, 25, 30, 40, 50] },
  int: { label: "Interception thrown", usual: -2, choices: [0, -1, -1.5, -2, -3, -4] }, td: { label: "Rushing or receiving touchdown", usual: 6, choices: [3, 4, 5, 6] },
  yds: { label: "Rushing or receiving yards per point", usual: 10, choices: [10, 15, 20, 25] }, lost: { label: "Fumble lost", usual: -2, choices: [0, -1, -2, -3, -4] },
  rec: { label: "Extra per catch, tight ends", usual: 0, choices: [0, 0.25, 0.5, 0.75, 1], only: "TE" }, rec_rb: { label: "Extra per catch, running backs", usual: 0, choices: [-0.5, -0.25, 0, 0.25, 0.5], only: "RB" },
  rec_wr: { label: "Extra per catch, wide receivers", usual: 0, choices: [-0.5, -0.25, 0, 0.25, 0.5], only: "WR" },
};
export const EMPTY: Saved = { version: 1, teams: 12, slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, SFLEX: 0, K: 1, DST: 1 }, players: [] };
const MOST_PLAYERS = 60;
const MOST_TAKEN = 1500;
export const MOST_TEAMS = 5;
export const NAME_LENGTH = 30;
/** Two players this close are a coin flip: a typical miss is four to six points. */
export const CLOSE = 1.5;

/** Reads a saved or imported team. Throws with a readable message rather than guessing. */
export function parseTeam(text: string): Saved {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error("That file isn’t a FantasyCheck team. Pick one made with Export."); }
  const t = raw as Partial<Saved> | null;
  if (!t || typeof t !== "object" || t.version !== 1 || !Array.isArray(t.players) || !t.slots || typeof t.slots !== "object") {
    throw new Error("That file isn’t a FantasyCheck team. Pick one made with Export.");
  }
  const ids = (list: unknown, most: number): list is string[] => Array.isArray(list) && list.length <= most && list.every((p) => typeof p === "string" && /^(\d{2}-\d{7}|DST-[A-Z]{2,3})$/.test(p));
  const whole = (n: unknown, low: number, high: number) => Number.isInteger(n) && (n as number) >= low && (n as number) <= high;
  if (!ids(t.players, Infinity)) throw new Error("The file has a player ID this site doesn’t recognize, so nothing was changed.");
  if (t.players.length > MOST_PLAYERS) throw new Error(`The file has more than ${MOST_PLAYERS} players, so nothing was changed.`);
  const slots = t.slots;
  if (!whole(t.teams, 2, 32) || !(Object.keys(SLOTS) as Slot[]).every((s) => whole(slots[s], 0, SLOTS[s].most))) throw new Error("The file’s league settings are out of range, so nothing was changed.");
  // These are extras, so a damaged one is dropped rather than losing the team.
  const { taken, locks, opponent, scoring, sleeper } = t;
  const rules = Object.fromEntries((Object.keys(RULES) as Rule[]).flatMap((r) => { const v = t.rules?.[r]; return typeof v === "number" && v !== RULES[r].usual && (r === "yds" || r === "pass_yds" ? v > 0 && v <= 10_000 : Math.abs(v) <= 20) ? [[r, v]] : []; }));
  const name = (n: unknown) => (typeof n === "string" && n ? { name: n.slice(0, NAME_LENGTH) } : {});
  const week = (when: unknown) => typeof when === "string" && /^\d{4}-\d{1,2}$/.test(when);
  return {
    version: 1, ...name(t.name), ...(scoring === "std" || scoring === "half" || scoring === "ppr" ? { scoring } : {}), ...(Object.keys(rules).length ? { rules } : {}), ...(sleeper && typeof sleeper.league === "string" && /^\d{1,25}$/.test(sleeper.league) && whole(sleeper.roster, 1, 64) ? { sleeper: { league: sleeper.league, roster: sleeper.roster, ...(typeof sleeper.at === "string" && !Number.isNaN(Date.parse(sleeper.at)) ? { at: sleeper.at } : {}) } } : {}), teams: t.teams!, players: [...new Set(t.players)],
    ...(ids(taken, MOST_TAKEN) && taken.length ? { taken: [...new Set(taken)] } : {}),
    ...(locks && week(locks.when) && ids(locks.in, MOST_PLAYERS) && ids(locks.out, MOST_PLAYERS) ? { locks: { when: locks.when, in: locks.in, out: locks.out } } : {}),
    ...(opponent && week(opponent.when) && ids(opponent.players, MOST_PLAYERS) ? { opponent: { when: opponent.when, players: [...new Set(opponent.players)], ...name(opponent.name) } } : {}),
    slots: Object.fromEntries((Object.keys(SLOTS) as Slot[]).map((s) => [s, slots[s]])) as Saved["slots"],
  };
}

/** Reads everything stored. A single team saved before there could be several becomes the first. `lost` counts teams that couldn't be read. */
export function parseLeague(text: string): League & { lost: number } {
  const raw = JSON.parse(text) as Partial<League> | null;
  if (raw?.version !== 2) return { version: 2, active: 0, list: [parseTeam(text)], lost: 0 };
  if (!Array.isArray(raw.list)) throw new Error("No teams found.");
  const list = raw.list.slice(0, MOST_TEAMS).flatMap((t) => { try { return [parseTeam(JSON.stringify(t))]; } catch { return []; } });
  if (!list.length) throw new Error("No teams found.");
  return { version: 2, active: Number.isInteger(raw.active) && raw.active! >= 0 && raw.active! < list.length ? raw.active! : 0, list, lost: Math.min(raw.list.length, MOST_TEAMS) - list.length };
}

/** Points a league's own rules add to the site's scoring for these stats. */
export const extra = (rules: Rules, stats: Stats, position: string) => (Object.keys(rules) as Rule[]).reduce((sum, r) => {
  const each = r === "pass_yds" || r === "yds" ? 1 / rules[r]! - 1 / RULES[r].usual : RULES[r].only && position !== RULES[r].only ? 0 : rules[r]! - RULES[r].usual;
  return sum + each * (stats[r.startsWith("rec") ? "rec" : (r as keyof Stats)] ?? 0);
}, 0);
type Three = [number, number, number];
/** A projection under a league's own rules. Its range grows or shrinks with it. */
export function reproject<T extends { position: string; points: Three; low?: Three; high?: Three; stats?: Stats }>(row: T, rules: Rules): T {
  const more = row.stats ? extra(rules, row.stats, row.position) : 0;
  if (!more) return row;
  const tenth = (n: number) => Math.round(n * 10) / 10;
  const points = row.points.map((p) => tenth(Math.max(0, p + more))) as Three;
  const stretch = (ends?: Three) => ends?.map((v, i) => (row.points[i] > 0 ? tenth((v * points[i]) / row.points[i]) : v)) as Three | undefined;
  return { ...row, points, ...(row.low && { low: stretch(row.low), high: stretch(row.high) }) };
}

export const teamName = (t: Saved, at: number) => t.name?.trim() || `Team ${at + 1}`;

export type Start<T> = { slot: Slot; player: T | null; close: T | null };

/** A player whose game started stays where he was: ahead of everyone in the lineup, or out of it. */
const worth = (p: Entry) => (p.locked === "out" ? null : p.locked === "in" ? 1000 + (p.points ?? 0) : p.points);

/** The highest-scoring legal lineup. Filling narrow slots before wide ones is enough, because each wide slot takes everything the narrower ones do. */
export function bestLineup<T extends Entry>(players: T[], slots: Saved["slots"]): { starters: Start<T>[]; bench: T[] } {
  const left = [...players].sort((a, b) => (worth(b) ?? -1) - (worth(a) ?? -1));
  const starters: Start<T>[] = (Object.keys(SLOTS) as Slot[]).flatMap((slot) => Array.from({ length: slots[slot] }, () => {
    const at = left.findIndex((p) => worth(p) !== null && SLOTS[slot].takes.includes(p.position));
    return { slot, player: at < 0 ? null : left.splice(at, 1)[0], close: null };
  }));
  for (const s of starters) {
    const next = left.find((p) => worth(p) !== null && SLOTS[s.slot].takes.includes(p.position));
    if (s.player && next && !s.player.locked && !next.locked && s.player.points! - next.points! < CLOSE) s.close = next;
  }
  return { starters, bench: left };
}

/** Who enters the lineup when it changes from one set of projections to another. */
export function swapIn<T extends Entry>(from: T[], to: T[], slots: Saved["slots"]): T[] {
  const ids = (players: T[]) => bestLineup(players, slots).starters.flatMap((s) => (s.player ? [s.player] : []));
  const had = new Set(ids(from).map((p) => p.id));
  return ids(to).filter((p) => !had.has(p.id));
}

export type Move<T> = { start: T | null; sit: T | null; gain: number };

/** Lineup changes that turn the lineup someone has set into the best one. Each is legal on its own, made in this order. `start` is null when no one can replace a player who is out, and `sit` is null when a spot is open. */
export function moves<T extends Entry>(players: T[], set: string[], slots: Saved["slots"]): Move<T>[] {
  const best = bestLineup(players, slots).starters.flatMap((s) => (s.player ? [s.player] : []));
  let now = players.filter((p) => set.includes(p.id));
  const most = (a: T, b: T) => (b.points ?? -1) - (a.points ?? -1);
  const sits = now.filter((p) => !best.includes(p)).sort(most).reverse();
  const legal = (list: T[]) => bestLineup(list.map((p) => ({ ...p, points: 1, locked: undefined })), slots).bench.length === 0;
  const out: Move<T>[] = [];
  for (const start of best.filter((p) => !set.includes(p.id)).sort(most)) {
    const swap = (p: T) => [...now.filter((q) => q !== p), start];
    const fits = sits.filter((p) => legal(swap(p)));
    const sit = (legal([...now, start]) ? undefined : fits.find((p) => p.position === start.position) ?? fits[0]) ?? null;
    if (sit) { now = swap(sit); sits.splice(sits.indexOf(sit), 1); } else now = [...now, start];
    out.push({ start, sit, gain: (start.points ?? 0) - (sit?.points ?? 0) });
  }
  // Anyone left was replaced by a player listed above, unless he can't play.
  return [...out, ...sits.filter((p) => p.points === null).map((sit) => ({ start: null, sit, gain: 0 }))];
}

const empty = (players: Entry[], slots: Saved["slots"]) => bestLineup(players, slots).starters.filter((s) => !s.player).length;

/** Weeks still to come with someone on bye, and how many more slots than usual that leaves empty. */
export function byeWeeks<T extends Entry>(players: T[], slots: Saved["slots"], from: number): { week: number; off: T[]; short: number }[] {
  const healthy = players.map((p) => ({ ...p, points: 1, locked: undefined })); // nobody knows who will be hurt by then
  return [...new Set(players.flatMap((p) => (p.bye !== null && p.bye >= from ? [p.bye] : [])))].sort((a, b) => a - b).map((week) => ({
    week, off: players.filter((p) => p.bye === week), short: empty(healthy.filter((p) => p.bye !== week), slots) - empty(healthy, slots),
  }));
}

export type Strength = { position: string; yours: number | null; typical: number | null; missing: number; verdict: "Strong" | "Average" | "Weak" | "Not available" };

/** Your best starters at each position against the average starter in a league this size, using this week's projections. */
export function strengths(players: Entry[], league: { position: string; points: number }[], team: Pick<Saved, "slots" | "teams">): Strength[] {
  const mean = (n: number[]) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : null);
  return ["QB", "RB", "WR", "TE", "K", "DST"].filter((p) => team.slots[p as Slot] > 0).map((position) => {
    const count = team.slots[position as Slot];
    const top = (rows: { position: string; points: number | null }[], n: number) =>
      rows.flatMap((r) => (r.position === position && r.points !== null ? [r.points] : [])).sort((a, b) => b - a).slice(0, n);
    const mine = top(players, count);
    const [yours, typical] = [mean(mine), mean(top(league, count * team.teams))];
    const missing = count - mine.length;
    const verdict = missing ? "Weak" : typical === null || yours === null ? "Not available" : yours >= typical * 1.1 ? "Strong" : yours <= typical * 0.9 ? "Weak" : "Average";
    return { position, yours, typical, missing, verdict };
  });
}

const total = (players: Entry[], slots: Saved["slots"]) => bestLineup(players, slots).starters.reduce((n, s) => n + (s.player?.points ?? 0), 0);

export type Pickup<T> = { player: T; gain: number; over: T | null };

/** Players who would raise this week's lineup, best first, and who each would replace. */
export function pickups<T extends Entry>(mine: T[], free: T[], slots: Saved["slots"]): Pickup<T>[] {
  const now = total(mine, slots);
  const starting = bestLineup(mine, slots).starters.flatMap((s) => (s.player ? [s.player] : []));
  return free.filter((p) => p.points !== null).map((player) => {
    const { starters } = bestLineup([...mine, player], slots);
    return { player, gain: total([...mine, player], slots) - now, over: starting.find((p) => !starters.some((s) => s.player?.id === p.id)) ?? null };
  }).filter((p) => p.gain >= 0.1).sort((a, b) => b.gain - a.gain);
}

/** Players a league this size has probably rostered: the best season averages at each position, enough to fill every lineup and a typical bench. A guess, because this site can't see any league. */
export function likelyTaken(players: { id: string; position: string; average: number }[], team: Pick<Saved, "slots" | "teams">): Set<string> {
  const { slots, teams } = team;
  const share: Record<string, number> = { // starters per team, then room for a bench
    QB: (slots.QB + slots.SFLEX) * 1.3, RB: (slots.RB + slots.FLEX * 0.45) * 1.6, WR: (slots.WR + slots.FLEX * 0.45) * 1.6, TE: (slots.TE + slots.FLEX * 0.1) * 1.3, K: slots.K,
  };
  return new Set(Object.entries(share).flatMap(([position, n]) => players.filter((p) => p.position === position).sort((a, b) => b.average - a.average).slice(0, Math.round(n * teams)).map((p) => p.id)));
}

type Side = { points: number; low?: number; high?: number }[];

/** Chance that one lineup outscores another. Each player's swing is half his likely range times `swing`, which the backtest fitted. Finished players have no range left. */
export function winChance(mine: Side, theirs: Side, swing: number): number {
  const sum = (side: Side) => side.reduce((n, p) => n + p.points, 0);
  const width = Math.sqrt([...mine, ...theirs].reduce((n, p) => n + (((p.high ?? 0) - (p.low ?? 0)) / 2) ** 2, 0)) * swing;
  const gap = sum(mine) - sum(theirs);
  if (!width) return gap > 0 ? 1 : gap < 0 ? 0 : 0.5;
  return 1 / (1 + Math.exp((-1.702 * gap) / width)); // within a point of the normal curve
}

/** 1st, 2nd, 3rd. */
export const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
