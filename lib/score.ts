// Fantasy points from one of ESPN's public box scores. No imports that run, so `npm test` can load this file directly.
// The rules must match standard_points, kicker_points and defense_points in the pipeline.
type Category = { name: string; keys: string[]; athletes: { athlete: { id: string; displayName: string }; stats: string[] }[] };
type Play = { id: string; text?: string; type?: { text?: string }; start?: { team?: { id: string } } };
export type Box = {
  header: { competitions: { competitors: { homeAway: "home" | "away"; score?: string; team: { id: string } }[] }[] };
  boxscore: { players?: { team: { id: string }; statistics: Category[] }[]; teams?: { team: { id: string }; statistics: { name: string; displayValue: string }[] }[] };
  scoringPlays?: { id: string; text: string; type: { text: string }; team: { id: string } }[];
  drives?: { previous?: { plays?: Play[] }[]; current?: { plays?: Play[] } };
};
/** Stats a league can score its own way. `yds` and `td` are rushing plus receiving. The pipeline projects the same ones. */
export type Stats = Partial<Record<"pass_yds" | "pass_td" | "int" | "yds" | "td" | "lost" | "rec", number>>;
/** By ESPN player ID, plus "home" and "away" for the defenses. `points` is [standard, half PPR, PPR]. */
export type Scores = Record<string, { points: [number, number, number]; stats: Stats }>;

const TIERS = [[0, 10], [6, 7], [13, 4], [20, 1], [27, 0], [34, -1], [Infinity, -4]];
/** Scoring plays leave the suffix off some names. */
const plain = (text: string) => text.replace(/ (Jr\.|Sr\.|II|III|IV|V)(?= |$)/g, "");
const round = (n: number) => Math.round(n * 100) / 100;

export function score(box: Box): Scores {
  const out: Scores = {};
  const scoring = box.scoringPlays ?? [];
  for (const { team, statistics } of box.boxscore.players ?? []) {
    const stats = new Map<string, { name: string; [key: string]: string }>();
    for (const c of statistics) for (const a of c.athletes) stats.set(a.athlete.id, { ...stats.get(a.athlete.id), name: plain(a.athlete.displayName), ...Object.fromEntries(c.keys.map((k, i) => [`${c.name} ${k}`, a.stats[i] ?? "0"])) });
    const texts = scoring.filter((s) => s.team.id === team.id).map((s) => plain(s.text));
    for (const [id, s] of stats) {
      const n = (key: string) => parseFloat(s[key]) || 0; // "2/3" made of attempted reads as 2
      const has = (pattern: string) => texts.filter((t) => t.includes(pattern)).length;
      // Conversions and field-goal distances are only in the scoring plays, by name. Both the game and the team are known, so the name is enough.
      const twos = has(`(${s.name} Run for Two-Point`) + has(`(${s.name} Pass to `) + has(` Pass to ${s.name} for Two-Point`);
      const recovered = texts.filter((t) => t.startsWith(s.name) && /Fumble (Return|Recovery)/.test(t)).length;
      const long = texts.reduce((sum, t) => { const yards = t.startsWith(`${s.name} `) && /^ (\d+) Yd Field Goal/.exec(t.slice(s.name.length))?.[1]; return sum + (!yards || +yards < 40 ? 0 : +yards < 50 ? 1 : 2); }, 0);
      const stats = {
        pass_yds: n("passing passingYards"), pass_td: n("passing passingTouchdowns"), int: n("passing interceptions"), lost: n("fumbles fumblesLost"),
        yds: n("rushing rushingYards") + n("receiving receivingYards"), td: n("rushing rushingTouchdowns") + n("receiving receivingTouchdowns"), rec: n("receiving receptions"),
      };
      const standard = stats.pass_yds * 0.04 + stats.pass_td * 4 - stats.int * 2 + stats.yds * 0.1
        + (stats.td + n("kickReturns kickReturnTouchdowns") + n("puntReturns puntReturnTouchdowns") + recovered) * 6
        + twos * 2 - stats.lost * 2
        + n("kicking fieldGoalsMade/fieldGoalAttempts") * 3 + long + n("kicking extraPointsMade/extraPointAttempts");
      out[id] = { points: [round(standard), round(standard + stats.rec / 2), round(standard + stats.rec)], stats };
    }
  }
  const sides = box.header.competitions[0].competitors;
  const plays = [...(box.drives?.previous ?? []), box.drives?.current].flatMap((d) => d?.plays ?? []);
  for (const side of sides) {
    const other = sides.find((s) => s !== side)!;
    const theirs = box.boxscore.teams?.find((t) => t.team.id === other.team.id)?.statistics;
    if (!theirs?.length) continue;
    const tackles = box.boxscore.players?.find((t) => t.team.id === side.team.id)?.statistics.find((c) => c.name === "defensive");
    const sacks = tackles?.athletes.reduce((sum, a) => sum + (parseFloat(a.stats[tackles.keys.indexOf("sacks")]) || 0), 0) ?? 0; // team sacks lost count some that no defender made
    const n = (name: string) => parseInt(theirs.find((t) => t.name === name)?.displayValue ?? "") || 0;
    const mine = scoring.filter((s) => s.team.id === side.team.id);
    const touchdowns = mine.filter((s) => /\breturn\b|fumble recovery/i.test(s.text)).length;
    const safeties = mine.filter((s) => /safety/i.test(s.type.text + s.text)).length;
    const by = (p: Play) => (/(extra point is|PAT) blocked/i.test(p.text ?? "") && scoring.find((s) => s.id === p.id)?.team.id) || p.start?.team?.id;
    const count = (test: (p: Play) => boolean) => new Set(plays.filter((p) => by(p) === other.team.id && test(p)).map((p) => p.id)).size;
    const blocks = count((p) => (/(is|PAT) blocked/i.test(p.text ?? "") || /^blocked/i.test(p.type?.text ?? "")) && !/No Play/i.test(p.text ?? ""));
    const lost = n("fumblesLost") - count((p) => /FUMBLES.*out of bounds in End Zone, Touchback/.test(p.text ?? "")); // lost, but no one recovered it
    const allowed = Number(other.score ?? 0);
    const points = TIERS.find(([most]) => allowed <= most)![1] + sacks + 2 * (n("interceptions") + lost + safeties + blocks) + 6 * touchdowns;
    out[side.homeAway] = { points: [points, points, points], stats: {} };
  }
  return out;
}

export type Guess = { points: number; low: number; high: number };

/**
 * A projection updated during a game: points so far, plus the projection for the share of the game `left`, with a range that narrows.
 * Tested on 4,579 games from 2025 and 2026 after each quarter: closer than the kickoff projection or the player's pace, with misses that shrink like this range.
 */
export function update(so: number, left: number, g: Guess, defense: boolean): Guess {
  // A defense starts at 10 points and gives them back, so its projection fades out instead of adding on.
  const points = defense ? so * (1 - left) + g.points * left : so + g.points * left;
  const low = points - (g.points - g.low) * Math.sqrt(left);
  return { points, low: defense ? low : Math.max(low, Math.min(so, points)), high: points + (g.high - g.points) * Math.sqrt(left) };
}
