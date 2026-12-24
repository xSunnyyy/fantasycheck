// The rules behind My Team. No imports that run, so `npm test` can load this file directly.
export type Slot = "QB" | "RB" | "WR" | "TE" | "FLEX" | "SFLEX" | "K" | "DST";
export type Saved = { version: 1; teams: number; slots: Record<Slot, number>; players: string[] };
/** `points` is null when the player cannot or should not be started this week. */
export type Entry = { id: string; name: string; position: string; points: number | null; bye: number | null };

export const SLOTS: Record<Slot, { label: string; takes: string[]; most: number }> = {
  QB: { label: "QB", takes: ["QB"], most: 3 }, RB: { label: "RB", takes: ["RB"], most: 5 }, WR: { label: "WR", takes: ["WR"], most: 5 }, TE: { label: "TE", takes: ["TE"], most: 3 },
  FLEX: { label: "Flex (RB, WR, TE)", takes: ["RB", "WR", "TE"], most: 5 }, SFLEX: { label: "Superflex", takes: ["QB", "RB", "WR", "TE"], most: 2 },
  K: { label: "K", takes: ["K"], most: 2 }, DST: { label: "DST", takes: ["DST"], most: 2 },
};
export const EMPTY: Saved = { version: 1, teams: 12, slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, SFLEX: 0, K: 1, DST: 1 }, players: [] };
const MOST_PLAYERS = 60;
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
  const whole = (n: unknown, low: number, high: number) => Number.isInteger(n) && (n as number) >= low && (n as number) <= high;
  if (!t.players.every((p) => typeof p === "string" && /^(\d{2}-\d{7}|DST-[A-Z]{2,3})$/.test(p))) throw new Error("The file has a player ID this site doesn’t recognize, so nothing was changed.");
  if (t.players.length > MOST_PLAYERS) throw new Error(`The file has more than ${MOST_PLAYERS} players, so nothing was changed.`);
  const slots = t.slots;
  if (!whole(t.teams, 4, 20) || !(Object.keys(SLOTS) as Slot[]).every((s) => whole(slots[s], 0, SLOTS[s].most))) throw new Error("The file’s league settings are out of range, so nothing was changed.");
  return {
    version: 1, teams: t.teams!, players: [...new Set(t.players)],
    slots: Object.fromEntries((Object.keys(SLOTS) as Slot[]).map((s) => [s, slots[s]])) as Saved["slots"],
  };
}

export type Start<T> = { slot: Slot; player: T | null; close: T | null };

/** The highest-scoring legal lineup. Filling narrow slots before wide ones is enough, because each wide slot takes everything the narrower ones do. */
export function bestLineup<T extends Entry>(players: T[], slots: Saved["slots"]): { starters: Start<T>[]; bench: T[] } {
  const left = [...players].sort((a, b) => (b.points ?? -1) - (a.points ?? -1));
  const starters: Start<T>[] = (Object.keys(SLOTS) as Slot[]).flatMap((slot) => Array.from({ length: slots[slot] }, () => {
    const at = left.findIndex((p) => p.points !== null && SLOTS[slot].takes.includes(p.position));
    return { slot, player: at < 0 ? null : left.splice(at, 1)[0], close: null };
  }));
  for (const s of starters) {
    const next = left.find((p) => p.points !== null && SLOTS[s.slot].takes.includes(p.position));
    if (s.player && next && s.player.points! - next.points! < CLOSE) s.close = next;
  }
  return { starters, bench: left };
}

/** Who enters the lineup when it changes from one set of projections to another. */
export function swapIn<T extends Entry>(from: T[], to: T[], slots: Saved["slots"]): T[] {
  const ids = (players: T[]) => bestLineup(players, slots).starters.flatMap((s) => (s.player ? [s.player] : []));
  const had = new Set(ids(from).map((p) => p.id));
  return ids(to).filter((p) => !had.has(p.id));
}

const empty = (players: Entry[], slots: Saved["slots"]) => bestLineup(players, slots).starters.filter((s) => !s.player).length;

/** Weeks still to come with someone on bye, and how many more slots than usual that leaves empty. */
export function byeWeeks<T extends Entry>(players: T[], slots: Saved["slots"], from: number): { week: number; off: T[]; short: number }[] {
  const healthy = players.map((p) => ({ ...p, points: 1 })); // nobody knows who will be hurt by then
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
