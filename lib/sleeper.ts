// Reads a league from Sleeper's public API in the visitor's browser: read-only, no key and no login. No imports that run, so `npm test` can load this file.
import type { Link, Rule, Saved, Scoring, Slot } from "./team";

type League = { league_id: string; name: string; season: string; total_rosters: number; roster_positions: string[]; scoring_settings: Record<string, number> };
type Roster = { roster_id: number; owner_id: string | null; co_owners?: string[] | null; players: string[] | null; taxi?: string[] | null };
type User = { user_id: string; display_name: string; metadata?: { team_name?: string } | null };
type Matchup = { roster_id: number; matchup_id: number | null; starters: string[] | null };
/** A team someone can connect. `label` tells it apart from the others in the list. */
export type Choice = Link & { name: string; label: string };
/** What a league sets, ready to lay over a saved team. `ignored` is scoring this site can't follow, `unknown` counts players it can't match. */
export type Read = { league: string; ignored: string[]; unknown: number; team: Omit<Saved, "name"> };

async function api<T>(path: string): Promise<T | null> {
  const r = await fetch(`https://api.sleeper.app/v1/${path}`, { signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Sleeper: ${r.status}`);
  return r.json();
}
const nameOf = (users: User[], r: Roster | undefined) => { const u = users.find((u) => u.user_id === r?.owner_id); return u?.metadata?.team_name || u?.display_name || (r ? `Team ${r.roster_id}` : ""); };

/** Teams behind a username or user ID, or every team in a league when given its ID or web address. */
export async function findTeams(text: string, season: number): Promise<Choice[]> {
  const id = /leagues?\/(\d+)/.exec(text)?.[1] ?? text.trim().replace(/^@/, "");
  const user = /leagues?\//.test(text) ? null : await api<User>(`user/${encodeURIComponent(id)}`);
  if (user?.user_id) {
    const leagues = (await api<League[]>(`user/${user.user_id}/leagues/nfl/${season}`)) ?? [];
    return (await Promise.all(leagues.map(async (l) => {
      const mine = ((await api<Roster[]>(`league/${l.league_id}/rosters`)) ?? []).find((r) => r.owner_id === user.user_id || r.co_owners?.includes(user.user_id));
      return mine ? [{ league: l.league_id, roster: mine.roster_id, name: l.name, label: l.name }] : [];
    }))).flat();
  }
  const league = /^\d+$/.test(id) ? await api<League>(`league/${id}`) : null;
  if (!league) return [];
  if (league.season !== String(season)) throw new Error(`That league is from ${league.season}. Use this season’s league.`);
  const [rosters, users] = await Promise.all([api<Roster[]>(`league/${id}/rosters`), api<User[]>(`league/${id}/users`)]);
  return (rosters ?? []).map((r) => ({ league: id, roster: r.roster_id, name: league.name, label: nameOf(users ?? [], r) }));
}

export async function readTeam(link: Link, season: number, week: number, ids: Record<string, string>): Promise<Read> {
  const [league, rosters, users, matchups] = await Promise.all([
    api<League>(`league/${link.league}`), api<Roster[]>(`league/${link.league}/rosters`), api<User[]>(`league/${link.league}/users`), api<Matchup[]>(`league/${link.league}/matchups/${week}`),
  ]);
  if (!league || !rosters?.some((r) => r.roster_id === link.roster)) throw new Error("Sleeper no longer has this team.");
  if (league.season !== String(season)) throw new Error(`This Sleeper league is from ${league.season}. Disconnect it and connect this season’s.`);
  return convert(link, league, rosters, users ?? [], matchups ?? [], ids, `${season}-${week}`);
}

const PLACES: Record<string, Slot> = { QB: "QB", RB: "RB", WR: "WR", TE: "TE", K: "K", DEF: "DST", FLEX: "FLEX", WRRB_FLEX: "FLEX", REC_FLEX: "FLEX", SUPER_FLEX: "SFLEX" };
const MOST: Record<Slot, number> = { QB: 3, RB: 5, WR: 5, TE: 3, FLEX: 5, SFLEX: 2, K: 2, DST: 2 };
const FOLLOWED = ["pass_yd", "pass_td", "pass_int", "rush_yd", "rec_yd", "rush_td", "rec_td", "rec", "bonus_rec_rb", "bonus_rec_wr", "bonus_rec_te", "fum_lost"];
/** What this site pays for the rest, in Sleeper's names. */
const USUAL: Record<string, Record<string, number>> = {
  "kicking": { fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50p: 5, xpm: 1 },
  "team defense": { sack: 1, int: 2, fum_rec: 2, safe: 2, blk_kick: 2, def_td: 6, pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4, pts_allow_14_20: 1, pts_allow_21_27: 0, pts_allow_28_34: -1, pts_allow_35p: -4 },
  "two-point conversions": { pass_2pt: 2, rush_2pt: 2, rec_2pt: 2 },
};
const kind = (key: string) => (/^(fg|xp)/.test(key) ? "kicking" : /^idp|^tkl/.test(key) ? "individual defenders" : /^bonus/.test(key) ? "bonuses for big games" : /_fd/.test(key) ? "first downs"
  : /2pt$/.test(key) && !/^def/.test(key) ? "two-point conversions" : /^(pts_allow|yds_allow|def|st_|sack|int|ff|blk|safe|fum_rec|qb_hit)/.test(key) ? "team defense" : "other small rules");
const near = (n: number) => Math.round(n * 1000) / 1000;

export function convert(link: Link, league: League, rosters: Roster[], users: User[], matchups: Matchup[], ids: Record<string, string>, when: string): Read {
  const known = (id: string) => (/^[A-Z]{2,3}$/.test(id) ? `DST-${id === "LAR" ? "LA" : id}` : ids[id]);
  const here = (list: string[] | null | undefined) => (list ?? []).flatMap((id) => known(id) ?? []);
  const mine = rosters.find((r) => r.roster_id === link.roster)!;
  // A taxi squad can't be started, so those players only count as taken.
  const active = (mine.players ?? []).filter((id) => !mine.taxi?.includes(id));

  const pays = (key: string) => near(league.scoring_settings[key] ?? 0);
  const perCatch = pays("rec");
  const [scoring, paid] = ([["std", 0], ["half", 0.5], ["ppr", 1]] as [Scoring, number][]).reduce((a, b) => (Math.abs(b[1] - perCatch) < Math.abs(a[1] - perCatch) ? b : a));
  const yards = (key: string) => (pays(key) > 0 ? near(1 / league.scoring_settings[key]) : 10_000); // no points for yards
  const rules: Partial<Record<Rule, number>> = {
    pass_yds: yards("pass_yd"), pass_td: pays("pass_td"), int: pays("pass_int"), yds: yards("rush_yd"), td: pays("rush_td"), lost: pays("fum_lost"),
    rec: near(perCatch - paid + pays("bonus_rec_te")), rec_rb: near(perCatch - paid + pays("bonus_rec_rb")), rec_wr: near(perCatch - paid + pays("bonus_rec_wr")),
  };

  const slots: Saved["slots"] = { QB: 0, RB: 0, WR: 0, TE: 0, FLEX: 0, SFLEX: 0, K: 0, DST: 0 };
  const odd = new Set<string>();
  for (const place of league.roster_positions) {
    const slot = PLACES[place];
    if (slot && slots[slot] < MOST[slot]) slots[slot]++;
    else if (!["BN", "IR", "TAXI"].includes(place)) odd.add("some lineup spots");
    if (place === "WRRB_FLEX" || place === "REC_FLEX") odd.add("two-position flex spots, treated as RB, WR or TE");
  }
  for (const [name, usual] of Object.entries(USUAL)) if ((name !== "kicking" || slots.K) && (name !== "team defense" || slots.DST) && Object.entries(usual).some(([k, v]) => pays(k) !== v)) odd.add(name);
  const covered = new Set([...FOLLOWED, ...Object.values(USUAL).flatMap(Object.keys)]);
  const same: Record<string, number> = { fgm_50_59: 5, fgm_60p: 5, st_td: 6, def_st_td: 6, fum_rec_td: 6 };
  for (const [key] of Object.entries(league.scoring_settings)) {
    const name = kind(key);
    if (pays(key) && !covered.has(key) && pays(key) !== same[key] && (name !== "kicking" || slots.K) && (name !== "team defense" || slots.DST)) odd.add(name);
  }
  if (pays("rush_yd") !== pays("rec_yd") || pays("rush_td") !== pays("rec_td")) odd.add("receiving yards and touchdowns paid differently from rushing, which use the rushing value");

  const week = matchups.find((m) => m.roster_id === link.roster);
  const rival = week?.matchup_id ? matchups.find((m) => m.matchup_id === week.matchup_id && m.roster_id !== link.roster) : undefined;
  const players = here(active), starting = here(week?.starters);
  return {
    league: league.name, ignored: [...odd], unknown: active.filter((id) => !known(id)).length,
    team: {
      version: 1, sleeper: { ...link, at: new Date().toISOString() }, scoring, rules, teams: league.total_rosters, slots, players,
      taken: here(rosters.flatMap((r) => (r === mine ? r.taxi ?? [] : r.players ?? []))),
      locks: week?.starters ? { when, in: players.filter((p) => starting.includes(p)), out: players.filter((p) => !starting.includes(p)) } : undefined,
      opponent: { when, players: here(rival?.starters), name: rival && nameOf(users, rosters.find((r) => r.roster_id === rival.roster_id)) },
    },
  };
}
