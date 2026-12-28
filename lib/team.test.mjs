import assert from "node:assert/strict";
import { test } from "node:test";
import { bestLineup, byeWeeks, EMPTY, extra, likelyTaken, MOST_TEAMS, moves, ordinal, parseLeague, parseTeam, pickups, reproject, strengths, swapIn, teamName, winChance } from "./team.ts";

const p = (id, position, points, bye = null) => ({ id, name: id, position, points, bye });
const slots = { QB: 1, RB: 1, WR: 1, TE: 0, FLEX: 1, SFLEX: 1, K: 0, DST: 0 };

test("the lineup matches the best found by trying every combination", () => {
  const takes = { QB: ["QB"], RB: ["RB"], WR: ["WR"], FLEX: ["RB", "WR", "TE"], SFLEX: ["QB", "RB", "WR", "TE"] };
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let run = 0; run < 60; run++) {
    const team = Array.from({ length: 8 }, (_, i) => p(`${i}`, ["QB", "RB", "WR", "TE"][Math.floor(random() * 4)], random() < 0.2 ? null : Math.round(random() * 250) / 10));
    const search = (left, open) => !open.length ? 0 : Math.max(search(left, open.slice(1)), ...left.filter((x) => x.points !== null && takes[open[0]].includes(x.position)).map((x) => x.points + search(left.filter((y) => y !== x), open.slice(1))));
    const total = bestLineup(team, slots).starters.reduce((n, s) => n + (s.player?.points ?? 0), 0);
    assert.ok(Math.abs(total - search(team, Object.keys(takes))) < 1e-9);
  }
});

test("players who cannot play stay on the bench, and close calls are named", () => {
  const { starters, bench } = bestLineup([p("out", "RB", null), p("a", "RB", 10), p("b", "RB", 9), p("w", "WR", 12)], { ...slots, FLEX: 0, SFLEX: 0 });
  assert.deepEqual(starters.map((s) => [s.slot, s.player?.id, s.close?.id]), [["QB", undefined, undefined], ["RB", "a", "b"], ["WR", "w", undefined]]);
  assert.deepEqual(bench.map((b) => b.id), ["b", "out"]);
});

test("a missing starter is replaced by the best player left, counting the backup's bigger role", () => {
  const two = { ...slots, FLEX: 0, SFLEX: 0 };
  const team = (starter, backup) => [p("starter", "RB", starter), p("backup", "RB", backup), p("other", "RB", 8), p("w", "WR", 12)];
  assert.deepEqual(swapIn(team(17, 4), team(null, 10), two).map((x) => x.id), ["backup"]);
  assert.deepEqual(swapIn(team(17, 4), team(null, 4), two).map((x) => x.id), ["other"]);
  assert.deepEqual(swapIn([p("starter", "RB", 17)], [p("starter", "RB", null)], two), []); // no one left
  assert.deepEqual(swapIn(team(3, 4), team(null, 4), two), []); // he was on the bench anyway
});

test("bye weeks count only the extra holes, and only from this week on", () => {
  const team = [p("q", "QB", 20, 9), p("r1", "RB", 9, 9), p("r2", "RB", 8, 5), p("w", "WR", 7, 12)];
  const weeks = byeWeeks(team, { ...slots, FLEX: 0, SFLEX: 0 }, 6);
  assert.deepEqual(weeks.map((w) => [w.week, w.off.length, w.short]), [[9, 2, 1], [12, 1, 1]]); // the spare back covers week 9
});

test("moves turn the lineup that is set into the best one, one legal step at a time", () => {
  const s = { ...slots, SFLEX: 0 }; // QB, RB, WR, flex
  const names = (list) => list.map((m) => [m.start?.id, m.sit?.id, Math.round(m.gain * 10) / 10]);
  const team = [p("q1", "QB", 20), p("q2", "QB", 15), p("r1", "RB", 14), p("r2", "RB", 6), p("w1", "WR", 12), p("w2", "WR", 9), p("hurt", "WR", null)];
  assert.deepEqual(names(moves(team, ["q1", "r1", "w1", "w2"], s)), []);
  assert.deepEqual(names(moves(team, ["q2", "r1", "w1", "r2"], s)), [["q1", "q2", 5], ["w2", "r2", 3]]);
  assert.deepEqual(names(moves(team, ["q1", "r1", "hurt", "w2"], s)), [["w1", "hurt", 12]]);
  assert.deepEqual(names(moves(team, ["q1", "r1", "w1"], s)), [["w2", undefined, 9]]); // an open spot
  assert.deepEqual(names(moves([team[0], team[6]], ["q1", "hurt"], s)), [[undefined, "hurt", 0]]); // no one to replace him
  const played = team.map((x) => (x.id === "q2" ? { ...x, locked: "in" } : x.id === "w2" ? { ...x, locked: "out" } : x));
  assert.deepEqual(names(moves(played, ["q2", "r1", "w1", "r2"], s)), []); // both are settled
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const total = (list) => list.reduce((n, x) => n + (x.points ?? 0), 0);
  for (let run = 0; run < 200; run++) {
    const all = Array.from({ length: 10 }, (_, i) => p(`${i}`, ["QB", "RB", "WR", "TE"][Math.floor(random() * 4)], random() < 0.15 ? null : Math.round(random() * 250) / 10));
    const set = bestLineup(all.map((x) => ({ ...x, points: random() * 9 })), slots).starters.flatMap((x) => (x.player ? [x.player.id] : []));
    const found = moves(all, set, slots), best = bestLineup(all, slots).starters.flatMap((x) => (x.player ? [x.player] : []));
    assert.ok(Math.abs(total(all.filter((x) => set.includes(x.id))) + found.reduce((n, m) => n + m.gain, 0) - total(best)) < 1e-6);
    let now = all.filter((x) => set.includes(x.id));
    for (const m of found.filter((m) => m.start)) {
      now = [...now.filter((x) => x.id !== m.sit?.id), m.start];
      assert.equal(bestLineup(now.map((x) => ({ ...x, points: 1 })), slots).bench.length, 0);
    }
  }
});

test("weak positions compare with a typical starter", () => {
  const league = [20, 18, 16, 14, 4].map((points) => ({ position: "RB", points }));
  const team = { teams: 4, slots: { ...EMPTY.slots, QB: 1, RB: 1, WR: 0, TE: 0, K: 0, DST: 0 } };
  assert.deepEqual(strengths([p("r", "RB", 12)], league, team).map((s) => [s.position, s.typical, s.verdict, s.missing]), [["QB", null, "Weak", 1], ["RB", 17, "Weak", 0]]);
  assert.equal(strengths([p("r", "RB", 19)], league, team)[1].verdict, "Strong");
});

test("import accepts an export and rejects anything else", () => {
  const good = { ...EMPTY, players: ["00-0039139", "DST-LA", "00-0039139"] };
  assert.deepEqual(parseTeam(JSON.stringify(good)).players, ["00-0039139", "DST-LA"]);
  for (const bad of ["nope", "null", "[]", "{}", JSON.stringify({ ...good, players: ["<b>"] }), JSON.stringify({ ...good, players: [5] }), JSON.stringify({ ...good, teams: 1000 }),
    JSON.stringify({ ...good, slots: { ...EMPTY.slots, RB: -1 } }), JSON.stringify({ ...good, players: Array(61).fill("00-0039139") })]) assert.throws(() => parseTeam(bad));
});

test("players whose games started stay where they were", () => {
  const two = { ...slots, FLEX: 0, SFLEX: 0 };
  const team = [{ ...p("low", "RB", 2), locked: "in" }, p("high", "RB", 20), { ...p("late", "WR", 30), locked: "out" }, p("w", "WR", 5)];
  const { starters, bench } = bestLineup(team, two);
  assert.deepEqual(starters.map((s) => s.player?.id), [undefined, "low", "w"]);
  assert.deepEqual(bench.map((b) => b.id), ["high", "late"]);
  assert.ok(starters.every((s) => !s.close)); // no one can be swapped for a locked player
  assert.equal(bestLineup([{ ...p("hurt", "RB", null), locked: "in" }, p("x", "RB", 9)], two).starters[1].player.id, "hurt");
});

test("pickups are ranked by what they add to the lineup, not by their own points", () => {
  const two = { ...slots, FLEX: 0, SFLEX: 0 };
  const mine = [p("q", "QB", 20), p("r", "RB", 6), p("w", "WR", 12)];
  const found = pickups(mine, [p("qb", "QB", 21), p("rb", "RB", 11), p("wr", "WR", 11), p("out", "RB", null)], two);
  assert.deepEqual(found.map((x) => [x.player.id, x.gain, x.over.id]), [["rb", 5, "r"], ["qb", 1, "q"]]);
  assert.equal(pickups(mine.slice(0, 2), [p("wr", "WR", 3)], two)[0].over, null); // fills an empty spot
  assert.deepEqual(pickups([{ ...mine[1], locked: "in" }], [p("rb", "RB", 11)], two), []);
});

test("the best averages count as taken, more of them in bigger leagues", () => {
  const players = Array.from({ length: 80 }, (_, i) => ({ id: `${i}`, position: "RB", average: 80 - i }));
  const small = likelyTaken(players, { teams: 8, slots: EMPTY.slots }), big = likelyTaken(players, { teams: 14, slots: EMPTY.slots });
  assert.ok(small.has("0") && !small.has("79") && small.size < big.size);
});

test("win chance is even for equal teams and settles once every game is final", () => {
  const side = (points) => [{ points, low: points - 5, high: points + 5 }];
  assert.equal(winChance(side(10), side(10), 1.2), 0.5);
  assert.ok(Math.abs(winChance(side(10), side(4), 1.2) + winChance(side(4), side(10), 1.2) - 1) < 1e-9);
  assert.ok(Math.abs(winChance(side(18.4853), side(10), 1.2) - 0.8413) < 0.01); // one standard deviation ahead
  assert.equal(winChance([{ points: 11 }], [{ points: 10 }], 1.2), 1);
});

test("a saved team keeps its extras, and a damaged extra never loses the team", () => {
  const extras = { taken: ["00-0039139"], locks: { when: "2026-16", in: ["00-0039139"], out: [] }, opponent: { when: "2026-16", players: ["DST-LA"] } };
  assert.deepEqual(parseTeam(JSON.stringify({ ...EMPTY, ...extras })), { ...EMPTY, ...extras });
  assert.deepEqual(parseTeam(JSON.stringify({ ...EMPTY, taken: [5], locks: { when: "x" }, opponent: { when: "2026-16", players: "all" } })), EMPTY);
});

test("league rules change real points and projections, and only the usual choices are kept", () => {
  const rules = { pass_td: 6, int: -1, pass_yds: 20 };
  assert.ok(Math.abs(extra(rules, { pass_yds: 300, pass_td: 3, int: 2 }, "QB") - (3 + 6 + 2)) < 1e-9);
  assert.deepEqual([extra({ rec: 0.5 }, { rec: 6 }, "TE"), extra({ rec: 0.5 }, { rec: 6 }, "WR"), extra({}, { rec: 6 }, "TE")], [3, 0, 0]);
  const row = { position: "QB", points: [16, 16, 16], low: [8, 8, 8], high: [24, 24, 24], stats: { pass_td: 2 } };
  assert.deepEqual(reproject(row, { pass_td: 6 }), { ...row, points: [20, 20, 20], low: [10, 10, 10], high: [30, 30, 30] });
  assert.equal(reproject({ ...row, stats: undefined }, { pass_td: 6 }).points[0], 16);
  assert.deepEqual(parseTeam(JSON.stringify({ ...EMPTY, rules: { pass_td: 6, int: -2, yds: 0, td: "9", lost: 99, nope: 1 } })).rules, { pass_td: 6 });
  assert.equal(parseTeam(JSON.stringify({ ...EMPTY, rules: null })).rules, undefined);
});

test("a Sleeper link is kept only when it is well formed", () => {
  const sleeper = { league: "289646328504385536", roster: 3, at: "2026-12-28T12:00:00.000Z" };
  assert.deepEqual(parseTeam(JSON.stringify({ ...EMPTY, sleeper })).sleeper, sleeper);
  for (const bad of [{ ...sleeper, league: "../x" }, { ...sleeper, roster: "3" }, 5]) assert.equal(parseTeam(JSON.stringify({ ...EMPTY, sleeper: bad })).sleeper, undefined);
});

test("ordinals", () => assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 32].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "32nd"]));

test("a team saved before there could be several becomes the first, and one damaged team never loses the rest", () => {
  const old = { ...EMPTY, players: ["00-0039139"] };
  assert.deepEqual(parseLeague(JSON.stringify(old)), { version: 2, active: 0, list: [old], lost: 0 });
  const second = { ...EMPTY, name: "Work league", scoring: "ppr", opponent: { when: "2026-16", players: ["DST-LA"], name: "Sam" } };
  const both = parseLeague(JSON.stringify({ version: 2, active: 2, list: [old, { nope: 1 }, second] }));
  assert.deepEqual([both.list, both.lost, both.active], [[old, second], 1, 0]);
  assert.equal(parseLeague(JSON.stringify({ version: 2, active: 1, list: Array(9).fill(old) })).list.length, MOST_TEAMS);
  for (const bad of ["{", "null", JSON.stringify({ version: 2, list: [] }), JSON.stringify({ version: 2, list: [5] })]) assert.throws(() => parseLeague(bad));
  assert.deepEqual([teamName(old, 0), teamName({ ...old, name: "  " }, 2), teamName(second, 1)], ["Team 1", "Team 3", "Work league"]);
  assert.equal(parseTeam(JSON.stringify({ ...old, name: "x".repeat(99), scoring: "best" })).name.length, 30);
});
