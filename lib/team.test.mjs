import assert from "node:assert/strict";
import { test } from "node:test";
import { bestLineup, byeWeeks, EMPTY, parseTeam, strengths, swapIn } from "./team.ts";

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
