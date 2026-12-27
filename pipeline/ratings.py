"""Weekly ratings: what is known before a game, and a small linear model per position.

`Panel.features` is the only place inputs are computed. The backtest and the live ratings both call it, and it looks
only at weeks before the one being projected, so future results cannot leak in.
"""
import json
from bisect import bisect_left
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

import numpy as np
import polars as pl

from . import inactives, matchups, weather

FORMATS = ["std", "half", "ppr"]
POSITIONS = ["QB", "RB", "WR", "TE"]
POOL = {"QB": 32, "RB": 60, "WR": 84, "TE": 36}  # players per week the model learns from
JUDGED = {"QB": 24, "RB": 40, "WR": 56, "TE": 20}  # players per week it is judged on: roughly who gets started
HALF_LIFE = 6  # games
OFFSEASON = 0.6  # last season's games count this much less
PRIOR_GAMES = 2.0  # how many typical games a player's average is blended with
RIDGE = 20.0
WINDOW = 30

# Each group is kept or dropped as a whole. The first is always in.
GROUPS = {
    "production": ["form", "season_avg", "long_avg"],
    "role": ["opportunity", "snap_share", "red_zone", "air_share"],
    "trend": ["snap_trend", "opportunity_trend"],
    "efficiency": ["yards_per_opportunity", "touchdown_rate"],
    "opponent": ["opponent_allowed"],
    "betting_lines": ["implied_points", "spread"],
    "home": ["home"],
    "weather": ["rain", "wind", "snow"],
    "freezing": ["freezing"],
    "own_injury": ["questionable", "missed_practice"],
    "teammates_out": ["teammates_out", "freed_work", "starting_qb_change"],
    "age": ["age_over"],
    "team_change": ["new_team"],
    "coaching_change": ["new_coach"],
    "scheme_fit": ["scheme_fit"],
    "draft_slot": ["draft_slot"],
}
WEATHER = ("weather", "freezing")  # judged on bad-weather games instead, by backtest.pick_weather
CLEAR = (None, None, 0.0, 0.0)  # temperature, wind, rain, snow
LEAVES_OUT = ("Out", "Doubtful")
AGE_LINE = {"QB": 36, "RB": 27, "WR": 30, "TE": 31}
CATCHING = (("receiving_yards", "rushing_yards"), ("receiving_tds", "rushing_tds"))
YARDS = {"QB": ("passing_yards", "rushing_yards"), "RB": ("rushing_yards", "receiving_yards")}
SCORES = {"QB": ("passing_tds", "rushing_tds"), "RB": ("rushing_tds", "receiving_tds")}


# Stats that custom league rules can score differently. A quarterback's catches are too rare to project.
RULE_STATS = {
    "pass_yds": ("passing_yards",), "pass_td": ("passing_tds",), "int": ("passing_interceptions",),
    "yds": ("rushing_yards", "receiving_yards"), "td": ("rushing_tds", "receiving_tds"), "lost": ("fumbles_lost",), "rec": ("receptions",),
}
PROJECTED = {"QB": ["pass_yds", "pass_td", "int", "yds", "td", "lost"], **dict.fromkeys(("RB", "WR", "TE"), ["yds", "td", "lost", "rec"])}

NO_LINE = {"opp": None, "home": 0.0, "implied": None, "spread": None, "roof": None, "type": "REG"}
GONE = ("CUT", "RET", "TRD", "TRC", "TRT")  # no longer on the team
CAN_PLAY = ("ACT", "INA")  # any other roster status means the player cannot play, except as in `unavailable`


def conditions(weather: tuple, roof: str | None) -> dict:
    """Weather inputs. A roof that might open counts as closed until the schedule says otherwise, since bad weather closes it."""
    temp, wind, rain, snow = weather if roof in ("outdoors", "open") else CLEAR
    return {"rain": rain, "snow": snow, "wind": max(0.0, (wind or 0) - 10.0), "freezing": max(0.0, 32.0 - temp) if temp is not None else 0.0}


def bad_weather(f: dict) -> bool:
    return f["rain"] > 0 or f["snow"] > 0 or f["wind"] >= 5 or f["freezing"] > 0


def weather_text(f: dict) -> str:
    likely = [f"{name} {'likely' if f[name] >= 0.5 else 'possible'}" for name in ("rain", "snow") if f[name] >= 0.2]
    parts = likely + [f"{f['wind'] + 10:.0f} mph wind"] * (f["wind"] >= 1) + ["below freezing"] * (f["freezing"] > 0)
    return f"Weather at kickoff: {', '.join(parts)}" if parts else "No bad weather expected"


def position_group(position: str) -> str:
    return "RB" if position == "FB" else position


def opportunities(game: dict, position: str) -> float:
    if position == "QB":
        return (game["attempts"] or 0) + (game["carries"] or 0)
    return (game["carries"] or 0) + (game["targets"] or 0)


def touchdowns(game: dict) -> int:
    return (game["rushing_tds"] or 0) + (game["receiving_tds"] or 0)


def stat(game: dict, name: str) -> float:
    return sum(game.get(c) or 0 for c in RULE_STATS[name])


def average(values, weights) -> float:
    return float(np.dot(values, weights) / np.sum(weights))


class Panel:
    """Everything known about past games, indexed so any week can be looked at as it was at the time."""

    def __init__(self, players: dict[str, dict], schedule: list[dict], coaches: list[dict], man_rates: dict):
        """players: id -> {position, birth_date, draft_pick, games (oldest first), injuries {(season, week): (status, practice)}, man_edge {season: float}}"""
        self.players = players
        self.priors: dict = {}
        self.keys = {p: [(g["season"], g["week"]) for g in d["games"]] for p, d in players.items()}
        self.lines, self.starters = {}, defaultdict(list)
        for g in schedule:
            for side, other, sign in (("home", "away", 1), ("away", "home", -1)):
                total, spread = g["total_line"], g["spread_line"]
                self.lines[g["season"], g["week"], g[f"{side}_team"]] = {
                    "opp": g[f"{other}_team"], "home": 0.0 if g["location"] == "Neutral" else float(sign),
                    "implied": None if total is None or spread is None else (total + sign * spread) / 2,
                    "spread": None if spread is None else sign * spread, "roof": g["roof"], "type": g["game_type"],
                }
                if g[f"{side}_score"] is not None and g[f"{side}_qb_id"]:
                    self.starters[g[f"{side}_team"]].append(((g["season"], g["week"]), g[f"{side}_qb_id"]))
        # Points and opportunities by position in every team game, for opponents and for shares.
        allowed = defaultdict(lambda: np.zeros(3))
        self.work = defaultdict(lambda: defaultdict(dict))  # (season, week, team) -> position -> player -> opportunities
        for p, d in players.items():
            position = position_group(d["position"])
            if position not in POSITIONS:
                continue
            for g in d["games"]:
                allowed[g["opp"], position, (g["season"], g["week"])] += [g[f] for f in FORMATS]
                self.work[g["season"], g["week"], g["team"]][position][p] = opportunities(g, position)
        self.allowed, league = defaultdict(list), defaultdict(list)
        for (team, position, key), points in sorted(allowed.items(), key=lambda i: i[0][2]):
            self.allowed[team, position].append((key, points))
            league[position].append((key, points))
        self.league = {q: ([k for k, _ in rows], np.cumsum([v for _, v in rows], axis=0)) for q, rows in league.items()}
        self.injured = defaultdict(set)  # (season, week) -> players ruled out or doubtful
        for p, d in players.items():
            for key, (status, _) in d["injuries"].items():
                if status in LEAVES_OUT:
                    self.injured[key].add(p)
        staff = defaultdict(dict)
        for c in coaches:
            if c["role"] in ("HC", "OC") and c["start"] in (None, 1):
                staff[c["season"], c["team"]].setdefault(c["role"], c["name"])
        self.new_staff = {
            (s, t): float(any(r in staff[s - 1, t] and staff[s - 1, t][r] != n for r, n in now.items()))
            for (s, t), now in list(staff.items()) if (s - 1, t) in staff
        }
        self.man_rates = man_rates  # (season, team) -> man coverage rate above the league average

    def prior(self, position: str, season: int) -> dict:
        """What a typical regular at the position did last season. Small samples are pulled toward this."""
        if (position, season) not in self.priors:
            games = [
                g for d in self.players.values() if position_group(d["position"]) == position
                for g in d["games"] if g["season"] == season - 1 and (g["snap_pct"] or 0) >= 0.2
            ]
            mean = lambda f: sum(f(g) for g in games) / len(games)
            red = "rz_attempts" if position == "QB" else "rz_targets"
            work = mean(lambda g: opportunities(g, position))
            self.priors[position, season] = {
                "points": [mean(lambda g: g[f]) for f in FORMATS], "work": work, "snaps": mean(lambda g: g["snap_pct"]),
                "red": mean(lambda g: (g["rz_carries"] or 0) + (g[red] or 0)), "air": mean(lambda g: g["air_yards_share"] or 0),
                "ypo": mean(lambda g: sum(g[c] or 0 for c in YARDS.get(position, CATCHING[0]))) / work,
                "scored": mean(lambda g: float(touchdowns(g) > 0)), "chances": mean(lambda g: (g["rz_carries"] or 0) + (g["rz_targets"] or 0)),
                "stats": {k: mean(lambda g: stat(g, k)) for k in PROJECTED[position]},
                "tpo": mean(lambda g: sum(g[c] or 0 for c in SCORES.get(position, CATCHING[1]))) / work,
            }
        return self.priors[position, season]

    def before(self, player: str, key: tuple) -> list[dict]:
        return self.players[player]["games"][:bisect_left(self.keys[player], key)]

    def opponent(self, team: str, position: str, key: tuple) -> np.ndarray:
        """Points this defense allows to the position, above the league average, blended toward zero."""
        rows = [r for r in self.allowed[team, position] if r[0] < key][-17:][::-1]
        keys, totals = self.league[position]
        n = bisect_left(keys, key)
        if not rows or n < 32:
            return np.zeros(3)
        recent = totals[n - 1] - (totals[n - 513] if n > 512 else 0)
        weights = np.array([0.5 ** (i / 10) * (OFFSEASON if k[0] < key[0] else 1) for i, (k, _) in enumerate(rows)])
        return (weights @ np.array([v for _, v in rows]) / weights.sum() - recent / min(n, 512)) * weights.sum() / (weights.sum() + 4)

    def recent_shares(self, team: str, position: str, key: tuple) -> dict[str, float]:
        """Each player's average share of the position's carries and targets over the team's last four weeks."""
        weeks = [work for week in range(key[1] - 1, max(0, key[1] - 5), -1) if (work := self.work.get((key[0], week, team), {}).get(position)) and sum(work.values())]
        shares: dict = defaultdict(float)
        for work in weeks:
            for p, v in work.items():
                shares[p] += v / sum(work.values()) / len(weeks)
        return dict(shares)

    def features(self, player: str, key: tuple, team: str, starter: str | None, out: set | None = None,
                 weather: tuple = CLEAR) -> dict:
        """Inputs for one player and week. `starter` is the team's starting QB, `out` the players not expected to play."""
        d = self.players[player]
        position = position_group(d["position"])
        prior = self.prior(position, key[0])
        out = self.injured[key] if out is None else out
        past = self.before(player, key)[-WINDOW:][::-1]
        line = self.lines.get((key[0], key[1], team), NO_LINE)
        age = np.arange(len(past))
        season_gap = np.array([OFFSEASON ** (key[0] - g["season"]) for g in past])
        w = 0.5 ** (age / HALF_LIFE) * season_gap
        slow = 0.5 ** (age / 16) * season_gap
        blend = lambda values, weights, base: float((np.dot(values, weights) + PRIOR_GAMES * base) / (np.sum(weights) + PRIOR_GAMES))
        f: dict = {}
        this_year = [g for g in past if g["season"] == key[0]]
        reference = this_year or [g for g in past if g["season"] == (past[0]["season"] if past else 0)]
        for i, name in enumerate(FORMATS):
            points = [g[name] for g in past]
            f[f"form_{name}"] = blend(points, w, prior["points"][i])
            f[f"long_avg_{name}"] = blend(points, slow, prior["points"][i])
            f[f"season_avg_{name}"] = float(np.mean([g[name] for g in reference])) if reference else prior["points"][i]
            f[f"recent_{name}"] = average(points[:8], 0.5 ** (age[:8] / 3)) if past else prior["points"][i]
        work = [opportunities(g, position) for g in past]
        snaps = [(g["snap_pct"] or 0) for g in past]
        red = [(g["rz_carries"] or 0) + (g["rz_attempts" if position == "QB" else "rz_targets"] or 0) for g in past]
        f["opportunity"] = blend(work, w, prior["work"])
        f["snap_share"] = blend(snaps, w, prior["snaps"])
        f["red_zone"] = blend(red, w, prior["red"])
        f["air_share"] = blend([g["air_yards_share"] or 0 for g in past], w, prior["air"])
        f["snap_trend"] = float(np.mean(snaps[:2]) - f["snap_share"]) if len(this_year) > 1 else 0.0
        f["opportunity_trend"] = float(np.mean(work[:2]) - f["opportunity"]) if len(this_year) > 1 else 0.0
        tries = float(np.dot(work, slow))
        scale = 150 if position == "QB" else 40
        yards = float(np.dot([sum(g[c] or 0 for c in YARDS.get(position, CATCHING[0])) for g in past], slow))
        scores = float(np.dot([sum(g[c] or 0 for c in SCORES.get(position, CATCHING[1])) for g in past], slow))
        f["yards_per_opportunity"] = (yards + scale * prior["ypo"]) / (tries + scale)
        f["touchdown_rate"] = (scores + scale * prior["tpo"]) / (tries + scale)
        # Touchdowns run or caught. A quarterback's red-zone passes are left out.
        scored = [float(touchdowns(g) > 0) for g in past]
        f["td_games"] = blend(scored, slow, prior["scored"])
        f["td_season"] = blend([float(touchdowns(g) > 0) for g in this_year], np.ones(len(this_year)), prior["scored"])
        f["td_chances"] = blend([(g["rz_carries"] or 0) + (g["rz_targets"] or 0) for g in past], w, prior["chances"])
        for k in PROJECTED[position]:
            f[f"stat_{k}"] = blend([stat(g, k) for g in past], slow, prior["stats"][k])
        for i, name in enumerate(FORMATS):
            f[f"opponent_allowed_{name}"] = float(self.opponent(line["opp"], position, key)[i])
        f["implied_points"] = (line["implied"] if line["implied"] is not None else 22.5) - 22.5
        f["spread"] = line["spread"] or 0.0
        f["home"] = line["home"]
        f |= conditions(weather, line["roof"])
        status, practice = d["injuries"].get(key, (None, None))
        f["questionable"] = float(status == "Questionable")
        f["missed_practice"] = float(practice == "Did not practice")
        shares = self.recent_shares(team, position, key)
        f["teammates_out"] = float(sum(v for p, v in shares.items() if p in out and p != player))
        # His part of that work, if everyone left keeps his usual slice. The next man up gets the most.
        left = sum(v for p, v in shares.items() if p not in out or p == player)
        f["freed_work"] = f["teammates_out"] * shares.get(player, 0.0) / left if left and position != "QB" else 0.0
        recent_starters = [q for k, q in self.starters[team] if k < key and k[0] == key[0]][-4:]
        f["starting_qb_change"] = float(position != "QB" and bool(recent_starters) and starter is not None and starter not in recent_starters)
        born = d["birth_date"]
        years = (date(key[0], 9, 1) - date.fromisoformat(born)).days / 365.25 if born else 0
        f["age_over"] = max(0.0, years - AGE_LINE[position])
        on_team = sum(g["team"] == team for g in past)
        f["new_team"] = 1 / (1 + on_team) if past and on_team < len(past) else 0.0
        f["new_coach"] = self.new_staff.get((key[0], team), 0.0) * max(0.0, 1 - (key[1] - 1) / 8)
        f["scheme_fit"] = d["man_edge"].get(key[0] - 1, 0.0) * self.man_rates.get((key[0] - 1, line["opp"]), 0.0)
        f["draft_slot"] = (np.log(260) - np.log(d["draft_pick"] or 260)) * 6 / (6 + len(past))
        f["games_before"] = len(past)
        return f


def columns(groups: list[str], scoring: str) -> list[str]:
    split = {"form", "season_avg", "long_avg", "opponent_allowed"}
    return [f"{c}_{scoring}" if c in split else c for g in groups for c in GROUPS[g]]


def matrix(rows: list[dict], names: list[str]) -> np.ndarray:
    return np.array([[r[n] for n in names] for r in rows], float).reshape(len(rows), len(names))


def fit(rows: list[dict], names: list[str], target: str) -> dict:
    return solve(matrix(rows, names), np.array([r[target] for r in rows], float), names)


def solve(x: np.ndarray, y: np.ndarray, names: list[str]) -> dict:
    """Ridge regression on standardized inputs."""
    center, scale = x.mean(0), x.std(0)
    scale[scale < 1e-9] = 1.0
    z = (x - center) / scale
    weights = np.linalg.solve(z.T @ z + RIDGE * np.eye(len(names)), z.T @ (y - y.mean()))
    return {"names": names, "center": center.tolist(), "slope": (weights / scale).tolist(), "base": float(y.mean())}


def predict(model: dict, rows: list[dict]) -> np.ndarray:
    return apply(model, matrix(rows, model["names"]))


def apply(model: dict, x: np.ndarray) -> np.ndarray:
    return np.maximum(0.0, model["base"] + (x - np.array(model["center"])) @ np.array(model["slope"]))


def project_stats(fits: dict, rows: list[dict]) -> dict[str, np.ndarray]:
    """Expected stats. A stat without a fit uses the player's own average, because the model did not beat it."""
    return {k: predict(m, rows) if m else np.array([r[f"stat_{k}"] for r in rows]) for k, m in fits.items()}


def ranges(points: np.ndarray, errors: np.ndarray) -> dict:
    """How far the middle 60% of results fell from the projection, for low to high projections."""
    order = np.array_split(np.argsort(points), 5)
    return {
        "at": [float(points[i].mean()) for i in order],
        "low": [float(np.quantile(errors[i], 0.2)) for i in order], "high": [float(np.quantile(errors[i], 0.8)) for i in order],
    }


# Chance of a rushing or receiving touchdown.
TD_INPUTS = ["td_games", "td_chances", "implied_points", "opportunity", "snap_share", "touchdown_rate", "freed_work"]


def fit_chance(rows: list[dict]) -> dict:
    """Logistic regression on standardized inputs, with the same penalty as the points model."""
    x, y = matrix(rows, TD_INPUTS), np.array([r["scored"] for r in rows], float)
    center, scale = x.mean(0), x.std(0)
    scale[scale < 1e-9] = 1.0
    z = np.column_stack([np.ones(len(x)), (x - center) / scale])
    penalty = np.diag([0.0] + [RIDGE] * len(TD_INPUTS))
    weights = np.zeros(z.shape[1])
    for _ in range(12):
        p = 1 / (1 + np.exp(-z @ weights))
        weights += np.linalg.solve((z * (p * (1 - p))[:, None]).T @ z + penalty, z.T @ (y - p) - penalty @ weights)
    return {"center": center.tolist(), "slope": (weights[1:] / scale).tolist(), "base": float(weights[0])}


def chance(model: dict, rows: list[dict]) -> np.ndarray:
    return 1 / (1 + np.exp(-(model["base"] + (matrix(rows, TD_INPUTS) - np.array(model["center"])) @ np.array(model["slope"]))))


# Player props. Fantasy points for the lines a book posts; touchdowns are not covered for RB, WR and TE.
LINE_POINTS = {"pass_yds": 0.04, "pass_td": 4, "rush_yds": 0.1, "rec_yds": 0.1}
CATCH_POINTS = {"std": 0.0, "half": 0.5, "ppr": 1.0}
MAIN_LINE = {"QB": "pass_yds", "RB": "rush_yds", "WR": "rec_yds", "TE": "rec_yds"}
LINE_NAMES = {"pass_yds": "passing yards", "pass_td": "passing touchdowns", "rush_yds": "rushing yards", "rec_yds": "receiving yards", "rec": "catches"}


def line_points(lines: dict | None, position: str, scoring: str) -> float:
    """Points implied by a player's lines, or NaN without the main one."""
    if not lines or MAIN_LINE[position] not in lines:
        return float("nan")
    return sum(v * LINE_POINTS.get(k, CATCH_POINTS[scoring]) for k, v in lines.items())


def fit_props(points: np.ndarray, implied: np.ndarray, actual: np.ndarray) -> dict:
    """How far lines usually sit from the model, and how much of any extra gap to believe."""
    known = ~np.isnan(implied)
    points, implied, actual = points[known], implied[known], actual[known]
    slope, usual = np.polyfit(points, implied, 1)
    gap = implied - (slope * points + usual)
    return {"slope": float(slope), "usual": float(usual), "weight": float(((actual - points) * gap).sum() / (gap ** 2).sum())}


def props_shift(fitted: dict, points, implied):
    """Points to add to the model. Zero for a player without lines."""
    return np.nan_to_num(fitted["weight"] * (implied - (fitted["slope"] * points + fitted["usual"])))


def low_high(spread: dict, points: float) -> tuple[float, float]:
    low, high = (points + float(np.interp(points, spread["at"], spread[k])) for k in ("low", "high"))
    return max(0.0, min(low, points)), max(high, points)


# Kickers and defenses: three inputs each, the same fit.
SIMPLE = {"K": ["form", "implied_points", "indoors"], "DST": ["form", "opponent_implied", "opponent_gives"]}


def simple_features(kind: str, past: list[tuple], given: list[tuple], line: dict, league: float, key: tuple, weather: tuple = CLEAR) -> dict:
    """`past` holds (key, points) for the kicker or defense, `given` what the opponent has allowed. Both oldest first."""
    past = [r for r in past if r[0] < key][-WINDOW:][::-1]
    given = [r for r in given if r[0] < key][-17:]
    weights = np.array([0.5 ** (i / 10) * OFFSEASON ** (key[0] - k[0]) for i, (k, _) in enumerate(past)])
    points = [v for _, v in past]
    this_year = [v for k, v in past if k[0] == key[0]] or points[:17]
    implied = line["implied"] if line["implied"] is not None else 22.5
    f = {
        "form": float((np.dot(points, weights) + 6 * league) / (weights.sum() + 6)),
        "season_avg": float(np.mean(this_year)) if this_year else league,
        "recent": average(points[:8], 0.5 ** (np.arange(len(points[:8])) / 3)) if points else league,
        "games_before": len(past), **conditions(weather, line["roof"]),
    }
    if kind == "K":
        return f | {"implied_points": implied - 22.5, "indoors": float(line["roof"] in ("dome", "closed"))}
    gives = (sum(v for _, v in given) + 6 * league) / (len(given) + 6)
    return f | {"opponent_implied": implied - (line["spread"] or 0) - 22.5, "opponent_gives": gives - league}


def team_score(r: dict) -> int:
    """Final score rebuilt from team stats. It matched every game from 2016 to 2026 when checked."""
    n = lambda *names: sum(r[x] or 0 for x in names)
    return (
        6 * n("passing_tds", "rushing_tds", "special_teams_tds", "def_tds", "fumble_recovery_tds") + 3 * n("fg_made") + n("pat_made")
        + 2 * n("passing_2pt_conversions", "rushing_2pt_conversions", "def_safeties", "def_2pt_made")
    )


def defense_points(stats: pl.DataFrame) -> list[dict]:
    """Sack 1, interception 2, fumble recovery 2, touchdown 6, safety 2, blocked kick 2, and 10 down to -4 for points allowed."""
    games = stats.sort("season", "week", "team").to_dicts()
    scored = {(r["season"], r["week"], r["team"]): team_score(r) for r in games}
    out = []
    for r in games:
        allowed = scored.get((r["season"], r["week"], r["opponent_team"]))
        if allowed is None:
            continue
        n = lambda *names: sum(r[x] or 0 for x in names)
        tier = next(p for limit, p in ((0, 10), (6, 7), (13, 4), (20, 1), (27, 0), (34, -1), (999, -4)) if allowed <= limit)
        out.append({"season": r["season"], "week": r["week"], "team": r["team"], "opp": r["opponent_team"], "type": r["season_type"], "points": float(
            tier + n("def_sacks") + 2 * n("def_interceptions", "fumble_recovery_opp", "def_safeties", "def_punt_blocks", "def_pat_blocks", "def_fg_blocks")
            + 6 * n("def_tds", "special_teams_tds", "fumble_recovery_tds"))})
    return out


def table(name: str, data: Path) -> list[dict]:
    t = json.loads((data / f"{name}.json").read_text())
    return [dict(zip(t["columns"], r)) for r in t["rows"]]


def load_panel(data: Path, schedule: list[dict]) -> Panel:
    """Read everything published about past games."""
    players = {}
    for bio in table("players", data):
        d = {"name": bio["name"], "position": bio["position"], "birth_date": bio["birth_date"], "draft_pick": bio["draft_pick"], "games": [], "injuries": {}, "man_edge": {}}
        rates: dict = defaultdict(dict)
        for name in ("history", "current"):
            path = data / "players" / bio["id"] / f"{name}.json"
            if path.exists():
                file = json.loads(path.read_text())
                d["games"] += [{"season": int(y), **dict(zip(file["columns"], row))} for y, rows in file["games"].items() for row in rows]
                d["injuries"] |= {(s, w): (status, practice) for s, w, _, status, practice in file["injuries"]}
                for c in file["coverage"]:
                    rates[c["season"]][c["coverage"]] = (c.get("rec_yards", 0) / c["plays"], c["plays"]) if c.get("plays") else (0, 0)
        for season, r in rates.items():
            if len(r) == 2:  # yards per play against man minus zone, pulled toward zero
                d["man_edge"][season] = (r["man"][0] - r["zone"][0]) * r["man"][1] / (r["man"][1] + 150)
        players[bio["id"]] = d
    man = {}
    for path in (data / "teams").glob("*.json"):
        rates = {t["team"]: t["def_man_rate"] for t in json.loads(path.read_text()) if t.get("def_man_rate") is not None}
        if rates:
            usual = sum(rates.values()) / len(rates)
            man |= {(int(path.stem), t): r - usual for t, r in rates.items()}
    return Panel(players, schedule, table("coaches", data), man)


REGULARS = {"QB": 1, "RB": 1, "WR": 3, "TE": 1}  # jobs a team fills at each position


def in_order(points) -> list[float]:
    """Standard, half and full PPR are fitted apart, but a catch can only add points. Half PPR is the tested one, so it stays."""
    std, half, ppr = (float(p) for p in points)
    return [min(std, half), half, max(ppr, half)]


def unavailable(roster: dict[str, dict], chart: dict[str, list], injuries: dict[str, list], week: int) -> set[str]:
    """Everyone who cannot play. A practice-squad quarterback listed first on his team's depth chart is about to be called up, so he can."""
    called_up = {next((r[2] for r in rows if r[0] == "QB"), None) for rows in chart.values()}
    out = {p for p, r in roster.items() if (r["status"] not in CAN_PLAY and not (r["status"] == "DEV" and p in called_up)) or (r["status"] == "INA" and r["week"] == week)}
    return out | {i["id"] for rows in injuries.values() for i in rows if i["status"] in LEAVES_OUT}


def step_ins(shares: dict[str, float], chart: list[str], out: set, jobs: int) -> dict[str, str]:
    """Regular who is out -> teammate who takes his job. The most-used healthy player is next, then the depth chart. `chart` is in order."""
    ranked = sorted({*shares, *chart}, key=lambda p: (-shares.get(p, 0.0), chart.index(p) if p in chart else 99))
    regulars = ranked[:jobs]
    healthy = [p for p in ranked if p not in out and p in chart]
    return dict(zip([p for p in regulars if p in out], [p for p in healthy[:jobs] if p not in regulars]))


def reasons(model: dict, f: dict, line: dict, team: str, position: str, groups: list[str], gone: list[str] = [], passer: str | None = None) -> list[list]:
    """[points added or removed, plain-English reason] against a typical player, largest first. Half PPR."""
    effect = {n: s * (f[n] - c) for n, s, c in zip(model["names"], model["slope"], model["center"])}
    touch = {"QB": "passes and runs", "RB": "carries and targets"}.get(position, "targets")
    lift = lambda v, d: f"{'up' if v > 0 else 'down'} {abs(v):.{d}f}"
    moves = [f"snap share {lift(f['snap_trend'] * 100, 0)} points"] if abs(f["snap_trend"]) >= 0.03 else []
    moves += [f"{touch} {lift(f['opportunity_trend'], 1)} a game"] if abs(f["opportunity_trend"]) >= 0.5 else []
    text = {
        "production": f"Averages {f['season_avg_half']:.1f} points this season and {f['recent_half']:.1f} lately, on about {f['opportunity']:.0f} {touch} a game"
        if f["games_before"] else "No NFL games yet, so a typical player's average is used",
        "trend": "Last two games: " + (" and ".join(moves) or "little change in use"),
        "opponent": f"{line['opp']} allows {abs(f['opponent_allowed_half']):.1f} {'more' if f['opponent_allowed_half'] > 0 else 'fewer'} points a game to {position}s than average",
        "betting_lines": f"Betting lines imply {f['implied_points'] + 22.5:g} points for {team}",
        "home": {1.0: "At home", -1.0: "On the road"}.get(f["home"], "Neutral site"),
        "weather": weather_text(f),
        "own_injury": "Listed as questionable" if f["questionable"] else "Missed practice" if f["missed_practice"] else "Not questionable or missing practice",
        "teammates_out": f"{f['teammates_out']:.0%} of the team's recent {position} work is out{' (' + ', '.join(gone) + ')' if gone else ''}" if f["teammates_out"] >= 0.01 else f"No regular {position} teammates are out",
        "passer": f"{passer or 'A new quarterback'} starts at quarterback, a change from the last few games" if f["starting_qb_change"] else "Same quarterback as the last few games",
        "team_change": "New to this team" if f["new_team"] else "Settled with this team",
        "coaching_change": "New head coach or coordinator" if f["new_coach"] else "Same coaches, or long enough to settle",
        "scheme_fit": "Record against man coverage, and how often this defense plays it",
    }
    # Production, role, efficiency, age and draft slot describe the same thing and their weights offset, so they are shown as one.
    split = {c: g if g in text else "production" for g in groups for c in GROUPS[g]} | {"starting_qb_change": "passer", "freezing": "weather"}
    totals: dict = defaultdict(float)
    for name, value in effect.items():
        totals[split[name.removesuffix("_half")]] += value
    out = [[round(v, 1), text[g]] for g, v in sorted(totals.items(), key=lambda i: -abs(i[1])) if abs(v) >= 0.2]
    out = [[v, t[0].upper() + t[1:]] for v, t in out]
    return out[:5]


def build(data: Path, model: dict, frames: dict, week_file: dict, previous: dict, props: dict | None = None, now: datetime | None = None) -> dict:
    """This week's ratings, from published files plus today's roster, depth chart and injury report. A game that has started keeps the ratings it had."""
    season, week = week_file["season"], week_file["week"]
    key = (season, week)
    schedule = frames["schedules"].to_dicts()
    panel = load_panel(data, schedule)
    roster = {r["gsis_id"]: r for r in frames["rosters"].filter(pl.col("gsis_id").is_not_null()).sort("week").to_dicts()}
    chart = matchups.depth_chart(frames["depth"])
    out = unavailable(roster, chart, week_file["injuries"], week)
    sky = {t: weather.expected(g["weather"]) for g in week_file["games"] for t in (g["home"], g["away"])}
    report = {i["id"]: None if i["status"] == "Active" else i["status"] or i["practice"] for rows in week_file["injuries"].values() for i in rows}
    # The depth chart's first healthy quarterback started 96% of games in 2025 and 2026. If he is missing practice, his backup is rated too.
    passers = {t: [r[2] for r in rows if r[0] == "QB" and r[2] not in out] for t, rows in chart.items()}
    starters = {t: ids[0] if ids else None for t, ids in passers.items()}
    backups = {ids[1]: ids[0] for ids in passers.values() if len(ids) > 1 and report.get(ids[0]) in ("Questionable", "Did not practice")}
    first = {(p, t) for t, rows in chart.items() for q, rank, p, _ in rows if rank <= matchups.STARTERS.get(q, 0)}
    rows = []

    # Who takes over for each regular who is out, or might be.
    absent: list[dict] = []
    unsure = {p for p, state in report.items() if state in ("Questionable", "Did not practice")} - out
    for t in sky:
        for q in POSITIONS:
            shares = panel.recent_shares(t, q, key)
            here = {p: v for p, v in shares.items() if roster.get(p, {}).get("team") == t and roster[p]["status"] not in GONE}
            listed = [r[2] for r in chart.get(t, []) if position_group(r[0]) == q and r[2] in panel.players]
            if q == "QB":
                here = {}  # the depth chart is the better guide to the next quarterback
            for missing in [None, *(p for p in unsure if p in here or p in listed)]:
                gone = out if missing is None else out | {missing}
                for p, backup in step_ins(here, listed, gone, REGULARS[q]).items():
                    if missing in (None, p):
                        absent.append({"id": p, "name": panel.players[p]["name"], "position": q, "team": t, "status": "Out" if p in out else report[p], "backup": backup, "backup_name": panel.players[backup]["name"]})
    backing = {a["backup"] for a in absent}
    replaced = {a["id"] for a in absent}  # listed as Out, quarterbacks too, so the site can say so

    lines = {p: {k: v[1] for k, v in stats.items()} for p, stats in (props or {}).items()}

    def add(position, player_id, name, team, f, points, spreads, why, td=None, stats=None):
        lows, highs = zip(*(low_high(s, v) for s, v in zip(spreads, points)))
        r1 = lambda values: [round(v, 1) for v in in_order(values)]
        rows.append({
            "id": player_id, "name": name, "position": position, "team": team, "opp": panel.lines[*key, team]["opp"],
            "home": panel.lines[*key, team]["home"], "status": "Out" if player_id in out else f"Plays if {panel.players[backups[player_id]]['name']} sits" if player_id in backups else report.get(player_id),
            "points": r1(points), "low": r1(lows), "high": r1(highs), "games": f["games_before"], "reasons": why,
            **({"lines": lines[player_id]} if player_id in lines else {}), **({} if td is None else {"td": round(td, 2)}), **({"stats": stats} if stats else {}),
        })

    def project(player_id, position, team, out, use_lines=True):
        """Inputs, model points and the points added by prop lines, if exactly these players are out."""
        f = panel.features(player_id, key, team, starters.get(team), out, sky[team])
        m = model["weekly"][position]
        points = [f[f"{m['use']}_{s}"] if m["use"] != "model" else float(predict(m["fits"][s], [f])[0]) for s in FORMATS]
        nudged = use_lines and m["use"] == "model" and m.get("props", {}).get("use") and player_id in lines
        return f, points, [float(props_shift(m["props"]["fits"][s], p, line_points(lines[player_id], position, s))) if nudged else 0.0 for s, p in zip(FORMATS, points)]

    def expected_stats(f, position):
        return {k: round(float(v[0]), 2) for k, v in project_stats(model["weekly"][position].get("stats", {}).get("fits", {}), [f]).items()}

    for player_id, spot in roster.items():
        d, team = panel.players.get(player_id), spot["team"]
        position = d and position_group(d["position"])
        if position not in POSITIONS or team not in sky or spot["status"] in GONE:
            continue
        past = panel.before(player_id, key)
        lately = bool(past) and past[-1]["season"] == season and past[-1]["week"] >= week - 4
        if not (lately or (player_id, team) in first or player_id in backups or player_id in backing or player_id in replaced) or (position == "QB" and player_id != starters.get(team) and player_id not in backups and player_id not in replaced):
            continue
        f, points, shift = project(player_id, position, team, out)
        m = model["weekly"][position]
        gone = [panel.players[p]["name"] for p, v in sorted(panel.recent_shares(team, position, key).items(), key=lambda i: -i[1]) if v >= 0.05 and p in out and p != player_id]
        why = reasons(m["fits"]["half"], f, panel.lines[*key, team], team, position, m["groups"], gone, starters.get(team) and panel.players[starters[team]]["name"] if starters.get(team) in panel.players else None) if m["use"] == "model" else [[0, "An average is used because the model did not beat it"]]
        points = [p + v for p, v in zip(points, shift)]
        if abs(shift[1]) >= 0.2:
            listed = ", ".join(f"{lines[player_id][k]:g} {name}" for k, name in LINE_NAMES.items() if k in lines[player_id])
            why = sorted([*why, [round(shift[1], 1), f"DraftKings lines: {listed}"]], key=lambda r: -abs(r[0]))
        t = m["touchdowns"]
        add(position, player_id, d["name"], team, f, points, [m["ranges"][s] for s in FORMATS], why, float(chance(t["fit"], [f])[0]) if t["use"] == "model" else f[t["use"]], expected_stats(f, position))

    defenses = defense_points(frames["team_stats"])
    kicks = {p: [((g["season"], g["week"]), g["std"]) for g in d["games"]] for p, d in panel.players.items() if d["position"] == "K"}
    against = defaultdict(list)
    own = defaultdict(list)
    for g in defenses:
        own[g["team"]].append(((g["season"], g["week"]), g["points"]))
        against[g["opp"]].append(((g["season"], g["week"]), g["points"]))
    for team in sky:
        line = panel.lines[*key, team]
        kicker = next((r[2] for r in chart.get(team, []) if r[0] == "K" and r[2] not in out and r[2] in panel.players), None)
        for kind, player_id, name, past in (("K", kicker, kicker and panel.players[kicker]["name"], kicks.get(kicker, [])), ("DST", f"DST-{team}", f"{team} defense", own[team])):
            if player_id is None:
                continue
            m = model["weekly"][kind]
            f = simple_features(kind, past, against[line["opp"]] if kind == "DST" else [], line, m["league"], key, sky[team])
            value = f[m["use"]] if m["use"] != "model" else float(predict(m["fits"]["half"], [f])[0])
            implied = line["implied"] if line["implied"] is not None else 22.5
            why = [[0, f"Averages {f['season_avg']:.1f} this season"], [0, (
                f"Betting lines imply {implied:g} points for {team}" if kind == "K" else f"Betting lines imply {implied - (line['spread'] or 0):g} points for {line['opp']}")]]
            blown = sum(s * f[n] for n, s in zip(m["fits"]["half"]["names"], m["fits"]["half"]["slope"]) if n in ("rain", "snow", "wind", "freezing")) if m["use"] == "model" else 0.0
            why += [[round(blown, 1), weather_text(f)]] * (abs(blown) >= 0.2)
            add(kind, player_id, name, team, f, [value] * 3, [m["ranges"]["half"]] * 3, why)

    same = (previous.get("season"), previous.get("week")) == key
    locked = {t for g in week_file["games"] if same and now and inactives.started(g, now) for t in (g["home"], g["away"])} & {r["team"] for r in previous.get("rows", [])}
    frozen = [r for r in previous.get("rows", []) if r["team"] in locked]
    rows = [r for r in rows if r["team"] not in locked]
    absent = [a for a in absent if a["team"] not in locked]
    kept = []
    for position in [*POSITIONS, "K", "DST"]:
        group = sorted((r for r in rows if r["position"] == position), key=lambda r: (-r["points"][1], r["id"]))
        most = POOL.get(position, 32) - sum(r["position"] == position for r in frozen)
        kept += sorted([r for i, r in enumerate(group) if position == "QB" or i < most or r["id"] in backing] + [r for r in frozen if r["position"] == position], key=lambda r: (-r["points"][1], r["id"]))
    # The backup's points with the regular out, and without him out. His prop lines already expect the bigger role, so the second leaves them out.
    for a in absent:
        for name, gone, use_lines in (("points", out | {a["id"]}, True), ("before", out - {a["id"]}, False)):
            f, points, shift = project(a["backup"], a["position"], a["team"], gone, use_lines)
            a[name] = None if name == "before" and a["position"] == "QB" else [round(v, 1) for v in in_order([p + v for p, v in zip(points, shift)])]
            a["stats" if name == "points" else "stats_before"] = expected_stats(f, a["position"])
    # A better player taking the job back is not a backup stepping in.
    absent = [a for a in absent if a["before"] is None or a["before"][1] < project(a["id"], a["position"], a["team"], out - {a["id"]}, False)[1][1]]
    absent += [a for a in previous.get("absent", []) if a["team"] in locked]
    before = previous.get("before", {}) if same else {
        "season": previous["season"], "week": previous["week"], "points": {r["id"]: r["points"] for r in previous["rows"] if r["status"] != "Out"},
    } if previous.get("rows") else {}
    return {"season": season, "week": week, "rows": kept, "unrated_out": sorted({i["id"] for reports in week_file["injuries"].values() for i in reports if i["status"] == "Out"} - {r["id"] for r in kept}), "absent": absent, "before": before, "swing": model["matchup"]["swing"] if model.get("matchup", {}).get("use") else None}
