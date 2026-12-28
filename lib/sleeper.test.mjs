import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "./sleeper.ts";
import { parseTeam } from "./team.ts";

const usual = { pass_yd: 0.03999999910593033, pass_td: 4, pass_int: -2, rush_yd: 0.10000000149011612, rec_yd: 0.10000000149011612, rush_td: 6, rec_td: 6, rec: 0.5, fum_lost: -2, pass_2pt: 2, rush_2pt: 2, rec_2pt: 2,
  fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50p: 5, xpm: 1, sack: 1, int: 2, fum_rec: 2, safe: 2, blk_kick: 2, def_td: 6, st_td: 6, pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4, pts_allow_14_20: 1, pts_allow_28_34: -1, pts_allow_35p: -4 };
const ids = Object.fromEntries(["1", "2", "3", "4", "5", "6"].map((n) => [n, `00-000000${n}`]));
const league = (scoring = {}, places = ["QB", "RB", "FLEX", "SUPER_FLEX", "K", "DEF", "BN", "BN"]) => ({ league_id: "9", name: "Friends", season: "2026", total_rosters: 3, roster_positions: places, scoring_settings: { ...usual, ...scoring } });
const rosters = [
  { roster_id: 1, owner_id: "u1", players: ["1", "2", "3", "LAR", "99"], taxi: ["3"] },
  { roster_id: 2, owner_id: "u2", players: ["4", "5", "BUF"] },
  { roster_id: 3, owner_id: null, players: ["6"] },
];
const users = [{ user_id: "u2", display_name: "sam", metadata: { team_name: "Sam’s Team" } }];
const matchups = [{ roster_id: 1, matchup_id: 1, starters: ["1", "0", "LAR"] }, { roster_id: 2, matchup_id: 1, starters: ["4", "BUF", "0"] }, { roster_id: 3, matchup_id: 2, starters: ["6"] }];
const read = (l, m = matchups) => { const r = convert({ league: "9", roster: 1 }, l, rosters, users, m, ids, "2026-16"); return { ...r, team: parseTeam(JSON.stringify(r.team)) }; };

test("a Sleeper league fills in the roster, settings, lineup, opponent and who is taken", () => {
  const { team, ignored, unknown } = read(league());
  assert.deepEqual([team.players, team.taken, unknown], [["00-0000001", "00-0000002", "DST-LA"], ["00-0000003", "00-0000004", "00-0000005", "DST-BUF", "00-0000006"], 1]);
  assert.deepEqual(team.slots, { QB: 1, RB: 1, WR: 0, TE: 0, FLEX: 1, SFLEX: 1, K: 1, DST: 1 });
  assert.deepEqual([team.teams, team.scoring, team.rules, ignored], [3, "half", undefined, []]);
  assert.deepEqual(team.locks, { when: "2026-16", in: ["00-0000001", "DST-LA"], out: ["00-0000002"] });
  assert.deepEqual(team.opponent, { when: "2026-16", players: ["00-0000004", "DST-BUF"], name: "Sam’s Team" });
});

test("a week without a matchup has no opponent and no lineup", () => {
  assert.deepEqual([read(league(), []).team.opponent, read(league(), []).team.locks], [{ when: "2026-16", players: [] }, undefined]);
  assert.deepEqual(read(league(), matchups.map((m) => ({ ...m, matchup_id: null }))).team.opponent.players, []);
});

test("scoring is followed where it can be and named where it can’t", () => {
  const { scoring, rules } = read(league({ pass_td: 6, pass_int: -1, rec: 1, bonus_rec_te: 0.5, pass_yd: 0.05 })).team;
  assert.deepEqual([scoring, rules], ["ppr", { pass_td: 6, int: -1, pass_yds: 20, rec: 0.5 }]);
  assert.deepEqual(read(league({ rec: 0.75 })).team.rules, { rec: 0.25, rec_rb: 0.25, rec_wr: 0.25 });
  assert.deepEqual(read(league({ bonus_rush_yd_100: 3, rush_fd: 0.5, sack: 2, xpm: 2 })).ignored.sort(), ["bonuses for big games", "first downs", "kicking", "team defense"]);
  assert.deepEqual(read(league({ sack: 2, xpm: 2 }, ["QB", "BN"])).ignored, []); // no kicker or defense spots
  assert.deepEqual(read(league({}, ["QB", "REC_FLEX", "LB"])).ignored.length, 2);
});
