import assert from "node:assert/strict";
import { test } from "node:test";
import { score, update } from "./score.ts";

const line = (id, displayName, ...stats) => ({ athlete: { id, displayName }, stats });
const box = {
  header: { competitions: [{ competitors: [{ homeAway: "home", score: "6", team: { id: "1" } }, { homeAway: "away", score: "24", team: { id: "2" } }] }] },
  boxscore: {
    players: [
      { team: { id: "2" }, statistics: [
        { name: "passing", keys: ["passingYards", "passingTouchdowns", "interceptions"], athletes: [line("q", "Joe Milton III", "250", "2", "1")] },
        { name: "rushing", keys: ["rushingYards", "rushingTouchdowns"], athletes: [line("q", "Joe Milton III", "-3", "0")] },
        { name: "receiving", keys: ["receptions", "receivingYards", "receivingTouchdowns"], athletes: [line("w", "A Receiver", "5", "61", "1")] },
        { name: "fumbles", keys: ["fumbles", "fumblesLost"], athletes: [line("w", "A Receiver", "1", "1")] },
        { name: "kicking", keys: ["fieldGoalsMade/fieldGoalAttempts", "extraPointsMade/extraPointAttempts"], athletes: [line("k", "A Kicker", "2/3", "1/1")] },
        { name: "defensive", keys: ["sacks"], athletes: [line("d", "A Tackle", "1.5"), line("e", "An End", "0.5")] },
      ] },
      { team: { id: "1" }, statistics: [] },
    ],
    teams: [
      { team: { id: "1" }, statistics: [{ name: "interceptions", displayValue: "1" }, { name: "fumblesLost", displayValue: "2" }] },
      { team: { id: "2" }, statistics: [{ name: "interceptions", displayValue: "1" }, { name: "fumblesLost", displayValue: "1" }] },
    ],
  },
  scoringPlays: [
    { id: "a", team: { id: "2" }, type: { text: "Passing Touchdown" }, text: "A Receiver 9 Yd pass from Joe Milton (Joe Milton Run for Two-Point Conversion)" },
    { id: "b", team: { id: "2" }, type: { text: "Field Goal Good" }, text: "A Kicker 52 Yd Field Goal" },
    { id: "c", team: { id: "2" }, type: { text: "Field Goal Good" }, text: "A Kicker 39 Yd Field Goal" },
    { id: "d", team: { id: "2" }, type: { text: "Interception Return Touchdown" }, text: "Some Corner 30 Yd Interception Return (A Kicker Kick)" },
  ],
  drives: { previous: [{ plays: [
    { id: "e", start: { team: { id: "1" } }, text: "B.Back runs. FUMBLES, ball out of bounds in End Zone, Touchback." },
    { id: "f", start: { team: { id: "1" } }, type: { text: "Blocked Punt" }, text: "P.Punter punt is BLOCKED" },
    { id: "g", start: { team: { id: "1" } }, text: "field goal is BLOCKED. PENALTY - No Play." },
  ] }] },
};

test("an ESPN box score turns into the site's fantasy points", () => {
  const s = score(box);
  assert.deepEqual(s.q.points, [17.7, 17.7, 17.7]); // 10 + 8 - 2 - 0.3 + 2 for the conversion, though the play leaves out "III"
  assert.deepEqual(s.w.points, [10.1, 12.6, 15.1]); // 6.1 + 6 - 2
  assert.deepEqual(s.k.points, [9, 9, 9]); // 5 + 3 + 1
  assert.equal(s.away.points[0], 7 + 2 + 2 + 2 + 2 + 6); // 6 allowed, 2 sacks, interception, the recovered fumble, one block, the return touchdown
  assert.equal(s.home.points[0], 0 + 2 + 2);
  assert.deepEqual(s.w.stats, { pass_yds: 0, pass_td: 0, int: 0, lost: 1, yds: 61, td: 1, rec: 5 });
});

test("a projection moves with the game and ends on the real points", () => {
  const kickoff = { points: 12, low: 6, high: 18 };
  assert.deepEqual(update(0, 1, kickoff, false), kickoff);
  assert.deepEqual(update(9, 0.25, kickoff, false), { points: 12, low: 9, high: 15 });
  assert.deepEqual(update(20, 0, kickoff, false), { points: 20, low: 20, high: 20 });
  assert.equal(update(10, 1, { points: 7, low: 2, high: 12 }, true).points, 7); // a defense's opening 10 points don't count yet
});
