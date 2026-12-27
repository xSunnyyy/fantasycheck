"""Test the ratings on past seasons and fit the model: python -m pipeline.backtest

Every test walks forward. For each season, the inputs are chosen and the weights fitted on earlier seasons only, then
scored on that season. Writes public/data/model.json and the draft board for the season in progress.
"""
import os

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # the pool below already uses every core

import multiprocessing
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from math import erf

import numpy as np
import polars as pl

from . import build, draft, ratings, sources, weather
from .ratings import FORMATS, GROUPS, JUDGED, POOL, POSITIONS

import nflreadpy

FIRST = 2017  # the first season with a season of history behind it
TESTED = 5  # completed seasons tested, plus the one in progress
BASELINES = {"season_avg": "Season average", "recent": "Recent weighted average", "form": "Long weighted average"}
DRAFT_BASELINES = {"last_total": "Last season's total", "season_avg": "Last season's average", "long_avg": "Weighted average of past seasons"}


def ranks(values) -> np.ndarray:
    return np.argsort(np.argsort(values, kind="stable"), kind="stable")


def order(a, b) -> float:
    """Rank correlation: 1 is a perfect order, 0 is no better than chance."""
    return float(np.corrcoef(ranks(a), ranks(b))[0, 1])


def score(rows: list[dict], points: np.ndarray, judged: int) -> tuple[float, float]:
    """Average miss, and rank correlation averaged over weeks. Half PPR."""
    keep, actual, week = np.array([(r["rank"] < judged, r["y_half"], r["week"]) for r in rows], float).T
    return grade(points, keep == 1, actual, week)


def grade(points: np.ndarray, keep: np.ndarray, actual: np.ndarray, week: np.ndarray) -> tuple[float, float]:
    weekly = [order(points[keep & (week == w)], actual[keep & (week == w)]) for w in np.unique(week)]
    return float(np.abs(points - actual)[keep].mean()), float(np.mean(weekly))


def choose(by: dict, options: list[str], columns, judged: int, before: int, start: int, least: float) -> list[str]:
    """Add one group at a time while it improves seasons it was not trained on, using only seasons earlier than `before`."""
    seasons = range(start, before)
    names = columns(["production", *options], "half")
    rows = [r for s in by if s < before for r in by[s]]
    x = ratings.matrix(rows, names)
    year, keep, actual, week = np.array([(r["season"], r["rank"] < judged, r["y_half"], r["week"]) for r in rows], float).T

    def evaluate(groups):
        use = columns(groups, "half")
        part, out = x[:, [names.index(n) for n in use]], []
        for season in seasons:
            old, new = year < season, year == season
            out.append(grade(ratings.apply(ratings.solve(part[old], actual[old], use), part[new]), keep[new] == 1, actual[new], week[new]))
        return np.array(out)

    chosen = ["production"]
    now = evaluate(chosen)
    while True:
        best = (least, None, None)
        for group in options:
            if group not in chosen:
                then = evaluate([*chosen, group])
                gain = (now[:, 0] - then[:, 0]).mean() / now[:, 0].mean() + (then[:, 1] - now[:, 1]).mean() / 2
                if gain > best[0] and (then[:, 0] < now[:, 0]).mean() >= 0.5:
                    best = (gain, group, then)
        if best[1] is None:
            return chosen
        chosen.append(best[1])
        now = best[2]


def verdict(tests: dict[str, list[tuple]], labels: dict[str, str]) -> tuple[str, list[dict]]:
    """Use the model only if it beats every baseline on both measures. Otherwise use the best baseline."""
    mean = {k: np.mean(v, axis=0) for k, v in tests.items()}
    table = [{"name": "Model" if k == "model" else labels[k], "miss": round(float(m[0]), 2), "order": round(float(m[1]), 3)} for k, m in mean.items()]
    wins = all(mean["model"][0] < m[0] and mean["model"][1] > m[1] for k, m in mean.items() if k != "model")
    typical = np.mean([m[0] for m in mean.values()])
    return "model" if wins else min((k for k in mean if k != "model"), key=lambda k: mean[k][0] / typical - mean[k][1] / 2), table


def inside(points, errors) -> float:
    """Share of results inside the low to high range, when the range comes from the other half of the results."""
    odd = np.arange(len(points)) % 2 == 1
    hits = []
    for half in (odd, ~odd):
        spread = ratings.ranges(points[~half], errors[~half])
        for p, e in zip(points[half], errors[half]):
            low, high = ratings.low_high(spread, p)
            hits.append(low <= p + e <= high)
    return round(float(np.mean(hits)), 2)


def props_test(position: str, rows: dict[int, list], points: dict[str, dict], expert: dict) -> dict:
    """Does nudging the model toward player prop lines help a season it was not fitted on? Only weeks with lines count."""
    judged, kept, lined = JUDGED[position], {}, []
    for s, listed in rows.items():
        weeks = {r["week"] for r in listed if r.get("lines")}
        if weeks:
            kept[s] = np.array([r["week"] in weeks for r in listed])
            lined.append(s)
    data = {f: {s: (points[f][s][kept[s]], np.array([ratings.line_points(r.get("lines"), position, f) for r in rows[s]])[kept[s]], np.array([r[f"y_{f}"] for r in rows[s]])[kept[s]]) for s in lined} for f in FORMATS}
    fitted = lambda f, seasons: ratings.fit_props(*(np.concatenate(c) for c in zip(*(data[f][s] for s in seasons))))
    tests, versus = defaultdict(list), []
    for s in lined[1:]:
        here = [r for r, k in zip(rows[s], kept[s]) if k]
        moved = {}
        for f in ("half", "ppr"):
            p, implied, _ = data[f][s]
            moved[f] = p + ratings.props_shift(fitted(f, [t for t in lined if t < s]), p, implied)
        tests["without"].append(score(here, data["half"][s][0], judged))
        tests["with"].append(score(here, moved["half"], judged))
        for w in sorted({r["week"] for r in here}):
            both = [(a, b, -expert[s, w, r["id"]], r["y_ppr"]) for a, b, r in zip(data["ppr"][s][0], moved["ppr"], here) if r["week"] == w and r["rank"] < judged and (s, w, r["id"]) in expert]
            if len(both) >= judged * 0.6:
                a, b, c, y = np.array(both).T
                versus.append((order(a, y), order(b, y), order(c, y)))
    if not tests:
        return {"use": False}
    miss, rank = {k: np.mean([t[0] for t in v]) for k, v in tests.items()}, {k: np.mean([t[1] for t in v]) for k, v in tests.items()}
    return {
        "use": bool(miss["with"] < miss["without"] and rank["with"] > rank["without"]), "seasons": [lined[1], lined[-1]], "fits": {f: fitted(f, lined) for f in FORMATS},
        "tests": [{"name": name, "miss": round(float(miss[k]), 2), "order": round(float(rank[k]), 3)} for k, name in (("with", "With player props"), ("without", "Without"))],
        "expert": dict(zip(("without", "with", "expert"), np.mean(versus, axis=0).round(3).tolist())) | {"weeks": len(versus)} if versus else None,
    }


def touchdown_test(rows: dict[int, list], tested: list[int], judged: int) -> dict:
    """Chance of a rushing or receiving touchdown against simple scoring rates. Miss is the Brier score, and order is how often a scorer was given a higher chance than a non-scorer."""
    labels = {"td_season": "Share of games with a TD, this season", "td_games": "Share of games with a TD, weighted"}
    tests, said, did = defaultdict(list), [], []
    for s in tested:
        fitted = ratings.fit_chance([r for y in rows if y < s for r in rows[y]])
        here = [r for r in rows[s] if r["rank"] < judged]
        scored = np.array([r["scored"] for r in here])
        for name in ("model", *labels):
            p = ratings.chance(fitted, here) if name == "model" else np.array([r[name] for r in here])
            above = np.sign(p[scored == 1][:, None] - p[scored == 0][None, :]).mean() / 2 + 0.5
            tests[name].append((((p - scored) ** 2).mean(), above))
            if name == "model":
                said.append(p)
                did.append(scored)
    use, table = verdict(tests, labels)
    for t, name in zip(table, tests):
        t["miss"] = round(float(np.mean([m for m, _ in tests[name]])), 3)
    said, did = np.concatenate(said), np.concatenate(did)
    return {
        "use": use, "used": labels.get(use, "Model"), "tests": table, "seasons": [tested[0], tested[-1]], "fit": ratings.fit_chance([r for s in rows for r in rows[s]]),
        "calibration": [[round(float(said[i].mean()), 2), round(float(did[i].mean()), 2)] for i in np.array_split(np.argsort(said), 5)],
    }


RULES = {"QB": ("6 points per passing touchdown", "pass_td", 2), **dict.fromkeys(("RB", "WR"), ("4 points per rushing or receiving touchdown", "td", -2)), "TE": ("1 extra point per catch", "rec", 1)}


def stats_test(position: str, rows: dict[int, list], tested: list[int], groups: dict[int, list[str]], final: list[str], points: list[np.ndarray]) -> dict:
    """Custom league rules: the half PPR projection plus each projected stat times the change in its rule. Each stat uses the
    model or the player's own average, whichever had the smaller squared error, and one common rule per position checks the sum."""
    judged, missed, saved = JUDGED[position], defaultdict(list), {}
    train = lambda seasons, use, k: ratings.fit([r for s in seasons for r in rows[s]], [*ratings.columns(use, "half"), f"stat_{k}"], f"y_{k}")
    for s in tested:
        for k in ratings.PROJECTED[position]:
            fitted = train([y for y in rows if y < s], groups[s], k)
            for use, m in (("model", fitted), ("average", None)):
                saved[s, k, use] = ratings.project_stats({k: m}, rows[s])[k]
                missed[k, use] += [(p - r[f"y_{k}"]) ** 2 for p, r in zip(saved[s, k, use], rows[s]) if r["rank"] < judged]
    use = {k: min(("model", "average"), key=lambda u: np.mean(missed[k, u])) for k in ratings.PROJECTED[position]}
    name, k, change = RULES[position]
    listed = [r for s in tested for r in rows[s]]
    keep = np.array([r["rank"] < judged for r in listed])
    actual = np.array([r["y_half"] + change * r[f"y_{k}"] for r in listed])
    plain = np.concatenate(points)
    moved = np.round(np.maximum(0, plain + change * np.concatenate([saved[s, k, use[k]] for s in tested])), 1)
    spread = ratings.ranges(plain, np.array([r["y_half"] for r in listed]) - plain)
    within = [low * m / p <= a <= high * m / p for p, m, a in zip(plain, moved, actual) if p > 0 for low, high in [ratings.low_high(spread, p)]]
    return {
        "used": use, "fits": {k: train(rows, final, k) if u == "model" else None for k, u in use.items()},
        "example": name, "miss": [round(float(np.abs(p - actual)[keep].mean()), 2) for p in (plain, moved)], "inside": round(float(np.mean(within)), 2),
    }


LINEUP = {"QB": 1, "RB": 2, "WR": 3, "TE": 1, "K": 1, "DST": 1}  # the third WR stands in for a flex


def results_for(rows: list[dict], points, spread: dict) -> list[tuple]:
    """(season, week, projection, half the range's width, result) for each likely starter."""
    return [(r["season"], r["week"], float(p), (high - low) / 2, r["y_half"]) for r, p in zip(rows, points) for low, high in [ratings.low_high(spread, p)]]


def win_chance(gap, width, swing: float) -> np.ndarray:
    """Chance that a team projected `gap` points ahead wins. `width` is the root of the summed squares of every player's half range."""
    return np.vectorize(lambda z: 0.5 * (1 + erf(z / 2 ** 0.5)))(np.asarray(gap) / (np.asarray(width) * swing))


def matchup_test(samples: dict[str, list[tuple]], per_week: int = 250) -> dict:
    """Is the chance of winning honest? Random pairs of lineups from past weeks, with the swing fitted on earlier seasons only."""
    rng, by = np.random.default_rng(1), defaultdict(lambda: defaultdict(list))
    for position, rows in samples.items():
        for s, w, *rest in rows:
            by[s, w][position].append(rest)
    games = defaultdict(list)
    for (s, _), pool in sorted(by.items()):
        if any(len(pool[q]) < 2 * n for q, n in LINEUP.items()):
            continue
        for _ in range(per_week):
            sides = np.zeros((2, 3))  # projection, squared half range, result
            for q, n in LINEUP.items():
                drawn = np.array(pool[q])[rng.choice(len(pool[q]), 2 * n, replace=False)]
                for i in (0, 1):
                    side = drawn[i * n:(i + 1) * n]
                    sides[i] += [side[:, 0].sum(), (side[:, 1] ** 2).sum(), side[:, 2].sum()]
            games[s].append((sides[0, 0] - sides[1, 0], (sides[0, 1] + sides[1, 1]) ** 0.5, float(sides[0, 2] > sides[1, 2])))
    data = {s: np.array(g).T for s, g in games.items()}

    def fit(seasons):
        gap, width, won = np.concatenate([data[s] for s in seasons], axis=1)
        return min(np.arange(0.8, 2.51, 0.05), key=lambda k: float(((win_chance(gap, width, k) - won) ** 2).mean()))

    tested = sorted(data)[1:]
    said = np.concatenate([win_chance(*data[s][:2], fit([t for t in data if t < s])) for s in tested])
    won = np.concatenate([data[s][2] for s in tested])
    favorite = np.abs(said - 0.5) + 0.5
    right = np.where(said >= 0.5, won, 1 - won)
    bins = [(favorite >= a) & (favorite < b) for a, b in ((0.5, 0.6), (0.6, 0.7), (0.7, 0.8), (0.8, 0.9), (0.9, 1.01))]
    table = [[round(float(favorite[b].mean()), 2), round(float(right[b].mean()), 2), int(b.sum())] for b in bins if b.sum() >= 100]
    error = float(((said - won) ** 2).mean())
    return {
        "use": bool(error < 0.25 and max(abs(a - b) for a, b, _ in table) <= 0.05), "swing": round(float(fit(list(data))), 2), "error": round(error, 3),
        "games": len(won), "seasons": [int(tested[0]), int(tested[-1])], "calibration": table,
    }


def pick_weather(run, by: dict, tested: list[int], judged: int) -> dict:
    """Which weather inputs to keep. The owner wants all four. Bad weather is rare, so they are judged on those games: the
    average miss there must fall, without adding more than 0.1% to the miss over every game. `run(extra, season)` projects a season."""
    listed = [r for s in tested for r in by[s]]
    keep = np.array([r["rank"] < judged for r in listed])
    bad = np.array([ratings.bad_weather(r) for r in listed])[keep]
    actual = np.array([r["y_half"] for r in listed])[keep]
    errors = lambda extra: actual - np.concatenate([run(extra, s) for s in tested])[keep]
    plain, tried = errors([]), []
    for extra in (["weather", "freezing"], ["weather"]):
        then = errors(extra)
        tried.append({"inputs": extra, "miss": [round(float(np.abs(e[bad]).mean()), 2) for e in (plain, then)], "lean": [round(float(e[bad].mean()), 2) for e in (plain, then)], "results": int(bad.sum())})
        if np.abs(then[bad]).mean() < np.abs(plain[bad]).mean() and np.abs(then).mean() <= np.abs(plain).mean() * 1.001:
            return {"kept": extra} | tried[-1]
    return {"kept": []} | tried[-1]


def weekly_job(position: str, rows: list[dict], season: int, expert: dict) -> dict:
    by = defaultdict(list)
    for r in rows:
        by[r["season"]].append(r)
    judged, tested = JUDGED[position], [s for s in range(season - TESTED, season + 1) if s in by]
    options = [g for g in GROUPS if g not in ("production", *ratings.WEATHER)]
    pick = lambda before: choose(by, options, ratings.columns, judged, before, FIRST + 2, 0.001)
    tests, versus = defaultdict(list), []
    points, errors = defaultdict(list), defaultdict(list)
    chosen, before = {s: pick(s) for s in tested}, {s: [r for y in by if y < s for r in by[y]] for s in tested}
    run = lambda extra, s: ratings.predict(ratings.fit(before[s], ratings.columns([*chosen[s], *extra], "half"), "y_half"), by[s])
    sky = pick_weather(run, by, tested, judged)
    for s in tested:
        groups, train = [*chosen[s], *sky["kept"]], before[s]
        for scoring in FORMATS:
            p = ratings.predict(ratings.fit(train, ratings.columns(groups, scoring), f"y_{scoring}"), by[s])
            points[scoring].append(p)
            errors[scoring].append(np.array([r[f"y_{scoring}"] for r in by[s]]) - p)
        tests["model"].append(score(by[s], points["half"][-1], judged))
        for b in BASELINES:
            tests[b].append(score(by[s], np.array([r[f"{b}_half"] for r in by[s]]), judged))
        for w in sorted({r["week"] for r in by[s]}):
            both = [(p, -expert[s, w, r["id"]], r["season_avg_ppr"], r["y_ppr"]) for p, r in zip(points["ppr"][-1], by[s])
                    if r["week"] == w and r["rank"] < judged and (s, w, r["id"]) in expert]
            if len(both) >= judged * 0.6:
                a, b, c, y = np.array(both).T
                versus.append((order(a, y), order(b, y), order(c, y)))
    use, table = verdict(tests, BASELINES)
    groups = [*pick(season + 1), *sky["kept"]]
    props = props_test(position, {s: by[s] for s in tested}, {f: dict(zip(tested, points[f])) for f in FORMATS}, expert)
    flat = {s: (np.concatenate(points[s]), np.concatenate(errors[s])) for s in FORMATS}
    if use != "model":  # the range has to describe the numbers actually shown
        pool = [r for s in tested for r in by[s]]
        flat = {s: ((b := np.array([r[f"{use}_{s}"] for r in pool])), np.array([r[f"y_{s}"] for r in pool]) - b) for s in FORMATS}
    spread = ratings.ranges(*flat["half"])
    shown = flat["half"][0]
    starters = [(r, p) for r, p in zip([r for s in tested for r in by[s]], shown) if r["rank"] < judged]
    return {
        "samples": results_for(*zip(*starters), spread),
        "use": use, "used": BASELINES.get(use, "Model"), "groups": groups, "dropped": [g for g in GROUPS if g not in groups], "weather": sky, "tests": table, "judged": judged, "props": props, "touchdowns": touchdown_test(by, tested, judged),
        "stats": stats_test(position, by, tested, {s: [*chosen[s], *sky["kept"]] for s in tested}, groups, points["half"]),
        "seasons": [tested[0], tested[-1]], "inside": inside(*flat["half"]),
        "expert": dict(zip(("model", "expert", "season_avg"), np.mean(versus, axis=0).round(3).tolist())) | {"weeks": len(versus)} if versus else None,
        "fits": {s: ratings.fit(rows, ratings.columns(groups, s), f"y_{s}") for s in FORMATS},
        "ranges": {s: ratings.ranges(*flat[s]) for s in FORMATS},
    }


def simple_job(kind: str, rows: list[dict], season: int) -> dict:
    by = defaultdict(list)
    for r in rows:
        by[r["season"]].append(r | {"rank": 0})
    tests, points, errors = defaultdict(list), [], []
    tested = [s for s in range(season - TESTED, season + 1) if s in by]
    names = lambda extra: [*ratings.SIMPLE[kind], *(c for g in extra for c in GROUPS[g])]
    run = lambda extra, s: ratings.predict(ratings.fit([r for y in by if y < s for r in by[y]], names(extra), "y_half"), by[s])
    sky = pick_weather(run, by, tested, 1)
    for s in tested:
        p = run(sky["kept"], s)
        points.append(p)
        errors.append(np.array([r["y_half"] for r in by[s]]) - p)
        tests["model"].append(score(by[s], p, 1))
        for b in BASELINES:
            tests[b].append(score(by[s], np.array([r[b] for r in by[s]]), 1))
    use, table = verdict(tests, BASELINES)
    p, e = np.concatenate(points), np.concatenate(errors)
    if use != "model":
        pool = [r for s in tested for r in by[s]]
        p = np.array([r[use] for r in pool])
        e = np.array([r["y_half"] for r in pool]) - p
    return {
        "samples": results_for([r for s in tested for r in by[s]], p, ratings.ranges(p, e)),
        "use": use, "used": BASELINES.get(use, "Model"), "groups": names(sky["kept"]), "dropped": [], "weather": sky, "tests": table, "judged": 32, "seasons": [tested[0], tested[-1]], "inside": inside(p, e), "expert": None,
        "league": float(np.mean([r["y_half"] for r in rows if r["season"] >= season - 1])),
        "fits": {"half": ratings.fit(rows, names(sky["kept"]), "y_half")}, "ranges": {"half": ratings.ranges(p, e)},
    }


def draft_job(rows: list[dict], season: int, expert: dict, market: bool) -> dict:
    """`market` allows ADP as an input. ADP alone is then a baseline too. Judged on veterans with an ADP, so every method faces the same players. The season in progress is not scored."""
    veterans = defaultdict(list)
    rookies = [r for r in rows if r["rookie"] and r["season"] < season]
    for r in rows:
        if not r["rookie"] and r["season"] < season:
            veterans[r["season"]].append(r | {"week": 1, "rank": 0 if r["adp"]["ppr"] else 1})
    options = [g for g in draft.GROUPS if g != "production" and (market or g != "market")]
    new_names = ["market"] if market else ["pick"]
    pick = lambda before: choose(veterans, options, draft.columns, 1, before, FIRST + 1, 0.002)
    tests, orders, rookie_tests = defaultdict(list), defaultdict(list), []
    points, errors = defaultdict(list), defaultdict(list)
    tested = range(season - TESTED - 1, season)
    for s in tested:
        groups, train = pick(s), [r for y in veterans if y < s for r in veterans[y]]
        listed = [r for r in veterans[s] if r["rank"] == 0]
        for scoring in FORMATS:
            p = ratings.predict(ratings.fit(train, draft.columns(groups, scoring), f"y_{scoring}"), listed)
            points[scoring].append(p)
            errors[scoring].append(np.array([r[f"y_{scoring}"] for r in listed]) - p)
        tests["model"].append(score(listed, points["half"][-1], 1))
        for b in DRAFT_BASELINES:
            tests[b].append(score(listed, np.array([draft.baseline(r, b, "half") for r in listed]), 1))
        if market:
            tests["market"].append(score(listed, ratings.predict(ratings.fit(train, ["market"], "y_half"), listed), 1))
        actual = [r["y_ppr"] for r in listed]
        orders["adp"].append(order([-r["adp"]["ppr"] for r in listed], actual))
        ranked = [(points["ppr"][-1][i], -expert[s, r["id"]], -r["adp"]["ppr"], r["y_ppr"]) for i, r in enumerate(listed) if (s, r["id"]) in expert]
        if len(ranked) >= len(listed) * 0.6:
            a, b, c, y = np.array(ranked).T
            orders["same"].append((order(a, y), order(b, y), order(c, y)))
        new = [r for r in rookies if r["season"] == s and r["adp"]["ppr"]]
        p = ratings.predict(ratings.fit([r for r in rookies if r["season"] < s], new_names, "y_half"), new)
        rookie_tests += [abs(r["y_half"] - v) for r, v in zip(new, p)]
    use, table = verdict(tests, DRAFT_BASELINES | {"market": "ADP alone"})
    flat = {s: (np.concatenate(points[s]), np.concatenate(errors[s])) for s in FORMATS}
    groups, used = pick(season), {"model": "Model", "market": "ADP alone", **DRAFT_BASELINES}[use]
    if use == "market":  # the same machinery with one input
        use, groups = "model", ["market"]
        for i, s in enumerate(tested):
            listed = [r for r in veterans[s] if r["rank"] == 0]
            for scoring in FORMATS:
                train = [r for y in veterans if y < s for r in veterans[y]]
                points[scoring][i] = ratings.predict(ratings.fit(train, ["market"], f"y_{scoring}"), listed)
                errors[scoring][i] = np.array([r[f"y_{scoring}"] for r in listed]) - points[scoring][i]
        flat = {s: (np.concatenate(points[s]), np.concatenate(errors[s])) for s in FORMATS}
    if use != "model":
        pool = [r for s in tested for r in veterans[s] if r["rank"] == 0]
        flat = {s: ((b := np.array([draft.baseline(r, use, s) for r in pool])), np.array([r[f"y_{s}"] for r in pool]) - b) for s in FORMATS}
    everyone = [r for s in veterans for r in veterans[s]]
    first = {s: ratings.fit(rookies, new_names, f"y_{s}") for s in FORMATS}
    miss = {s: np.array([r[f"y_{s}"] for r in rookies]) - ratings.predict(first[s], rookies) for s in FORMATS}
    return {
        "use": use, "used": used, "groups": groups, "dropped": [g for g in options if g not in groups], "tests": table, "seasons": [tested[0], tested[-1]],
        "players": sum(map(len, points["half"])), "inside": inside(*flat["half"]), "adp_order": round(float(np.mean(orders["adp"])), 3),
        "expert": dict(zip(("model", "expert", "adp"), np.mean(orders["same"], axis=0).round(3).tolist())) | {"seasons": len(orders["same"])} if orders["same"] else None,
        "rookie_miss": round(float(np.mean(rookie_tests)), 1) if rookie_tests else None, "rookies_tested": len(rookie_tests),
        "fits": {s: ratings.fit(everyone, draft.columns(groups, s), f"y_{s}") for s in FORMATS}, "ranges": {s: ratings.ranges(*flat[s]) for s in FORMATS},
        "rookies": first, "rookie_range": {s: ratings.ranges(ratings.predict(first[s], rookies), miss[s]) for s in FORMATS},
    }


def simple_draft(past: dict[str, list[tuple]], season: int) -> dict:
    """How much of last season's gap from the league average carries over, learned from completed seasons."""
    average = lambda p, s: float(np.mean(v)) if len(v := [x for k, x in past[p] if k[0] == s]) >= 8 else None
    pairs = [(s, average(p, s - 1), average(p, s)) for p in past for s in range(FIRST, season)]
    pairs = [(s, a, b) for s, a, b in pairs if a is not None and b is not None]
    league = float(np.mean([b for _, _, b in pairs]))
    keep = lambda rows: float(np.dot([a - league for _, a, _ in rows], [b - league for _, _, b in rows]) / np.sum([(a - league) ** 2 for _, a, _ in rows]))
    misses, plain = [], []
    for s in range(season - TESTED - 1, season):
        k = keep([r for r in pairs if r[0] < s])
        misses += [(b - league - k * (a - league)) * 17 for y, a, b in pairs if y == s]
        plain += [abs(b - a) * 17 for y, a, b in pairs if y == s]
    return {
        "use": "model", "used": "Shrunken average", "keep": max(0.0, keep(pairs)), "league": league, "low": float(np.quantile(misses, 0.2)), "high": float(np.quantile(misses, 0.8)),
        "tests": [{"name": "Shrunken average", "miss": round(float(np.mean(np.abs(misses))), 1), "order": None}, {"name": "Last season's average", "miss": round(float(np.mean(plain)), 1), "order": None}],
        "seasons": [season - TESTED - 1, season - 1],
    }


def need(name: str, loader):
    frame, error = sources.fetch(name, 0, loader)
    if frame is None:
        raise ConnectionError(f"{name}: {error}")
    if error is None:
        sources.save_cache(name, 0, frame)
    return frame


def expert_ranks(schedule: list[dict]) -> tuple[dict, dict]:
    """(weekly, preseason) expert rank by player. Used for testing only and never published."""
    try:
        ids = need("ff_ids", lambda _: nflreadpy.load_ff_playerids().select(pl.col("fantasypros_id", "gsis_id").cast(pl.String)))
        ecr = need("expert_ranks", lambda _: nflreadpy.load_ff_rankings("all").select("page_type", "ecr_type", "id", "ecr", "scrape_date"))
    except ConnectionError as exc:
        print(f"expert rankings skipped: {exc}")
        return {}, {}
    known = {f: g for f, g in ids.rows() if f and g and f != "NA" and g != "NA"}
    first, last = {}, {}
    for g in schedule:
        if g["game_type"] == "REG":
            key, day = (g["season"], g["week"]), str(g["gameday"])
            last[key] = max(last.get(key, ""), day)
            first[g["season"]] = min(first.get(g["season"], "9"), day)
    ends = sorted((day, key) for key, day in last.items())
    weekly, preseason = defaultdict(dict), {}
    ecr = ecr.with_columns(pl.col("scrape_date").cast(pl.String), pl.col("id").cast(pl.String)).filter(pl.col("ecr").is_not_null()).sort("scrape_date")
    for page, kind, player, rank, day in ecr.select("page_type", "ecr_type", "id", "ecr", "scrape_date").rows():
        position = page.rsplit("-", 1)[-1].upper()
        if player not in known or position not in POSITIONS:
            continue
        if kind == "wp" and page.startswith("weekly"):
            key = next((k for d, k in ends if d >= day), None)
            if key and (date.fromisoformat(last[key]) - date.fromisoformat(day)).days <= 5:
                weekly[position][*key, known[player]] = rank
        elif kind == "rp" and page.startswith("redraft"):
            season = int(day[:4])
            if season in first and f"{season}-08-01" <= day < first[season]:
                preseason.setdefault(position, {})[season, known[player]] = rank
    return weekly, preseason


def main() -> None:
    season = build.read_json(build.DATA / "index.json", {})["season"]
    seasons = list(range(build.FIRST_SEASON, season + 1))
    schedule = need("all_schedules", lambda _: nflreadpy.load_schedules(seasons)).to_dicts()
    weekly_rosters = need("all_rosters", lambda _: nflreadpy.load_rosters_weekly(seasons).select("season", "week", "gsis_id", "team", "status")).filter(pl.col("gsis_id").is_not_null())
    team_stats = need("all_team_stats", lambda _: nflreadpy.load_team_stats(seasons))
    bios = need("all_players", lambda _: nflreadpy.load_players())
    people = {r["gsis_id"]: r for r in bios.filter(pl.col("gsis_id").is_not_null()).to_dicts()}
    panel = ratings.load_panel(build.DATA, schedule)
    for s, w, p in weekly_rosters.filter(~pl.col("status").is_in(ratings.CAN_PLAY)).select("season", "week", "gsis_id").rows():
        panel.injured[s, w].add(p)

    # Weekly inputs for everyone who played, at the time.
    known = build.read_json(build.DATA / "weather.json", {"games": {}})["games"]
    fell = {g: weather.fell(t) for g, t in need("all_conditions", lambda _: pl.concat([
        nflreadpy.load_pbp(s).select("game_id", "weather").unique("game_id", keep="any") for s in range(FIRST, season + 1)
    ])).rows()}
    sky, starter = {}, {}
    for g in schedule:
        for side in ("home", "away"):
            key = (g["season"], g["week"], g[f"{side}_team"])
            sky[key] = (*((g["temp"], g["wind"]) if g["temp"] is not None else known.get(g["game_id"]) or (None, None)), *fell.get(g["game_id"], (0.0, 0.0)))
            starter[key] = g[f"{side}_qb_id"]
    lines = {(int(path.stem), int(w), p): {k: v[0] for k, v in stats.items()} for path in (build.DATA / "props").glob("*.json") for w, players in build.read_json(path, {}).items() for p, stats in players.items()}
    pools = defaultdict(list)
    for p, d in panel.players.items():
        position = ratings.position_group(d["position"])
        for i, g in enumerate(d["games"] if position in POSITIONS else []):
            key = (g["season"], g["week"])
            if g["season"] < FIRST or g["type"] != "REG" or (position == "QB" and starter[*key, g["team"]] != p):
                continue
            past = d["games"][max(0, i - 10):i]
            usual = panel.prior(position, g["season"])["points"][1]
            pools[position, key].append(((sum(x["half"] for x in past) + 2 * usual) / (len(past) + 2), p, g))
    rows = defaultdict(list)
    for (position, key), pool in sorted(pools.items()):
        for rank, (_, p, g) in enumerate(sorted(pool, key=lambda r: (-r[0], r[1]))[:POOL[position]]):
            f = panel.features(p, key, g["team"], starter[*key, g["team"]], None, sky[*key, g["team"]])
            rows[position].append(f | {"id": p, "season": key[0], "week": key[1], "rank": rank, "lines": lines.get((*key, p)), "scored": float(ratings.touchdowns(g) > 0)} | {f"y_{s}": g[s] for s in FORMATS} | {f"y_{k}": ratings.stat(g, k) for k in ratings.PROJECTED[position]})

    # Kickers and defenses.
    results: dict[str, dict] = {"K": defaultdict(list), "DST": defaultdict(list)}
    against, meta = defaultdict(list), []
    for g in ratings.defense_points(team_stats):
        key = (g["season"], g["week"])
        results["DST"][f"DST-{g['team']}"].append((key, g["points"]))
        against[g["opp"]].append((key, g["points"]))
        meta.append(("DST", f"DST-{g['team']}", g))
    for p, d in panel.players.items():
        for g in d["games"] if d["position"] == "K" else []:
            results["K"][p].append(((g["season"], g["week"]), g["std"]))
            meta.append(("K", p, g | {"points": g["std"]}))
    league = {(kind, s): float(np.mean([v for games in results[kind].values() for k, v in games if k[0] == s - 1])) for kind in results for s in range(FIRST, season + 1)}
    for kind, p, g in meta:
        key = (g["season"], g["week"])
        if g["type"] == "REG" and key[0] >= FIRST:
            f = ratings.simple_features(kind, results[kind][p], against[g["opp"]] if kind == "DST" else [], panel.lines[*key, g["team"]], league[kind, key[0]], key, sky[*key, g["team"]])
            rows[kind].append(f | {"season": key[0], "week": key[1], "y_half": g["points"]})

    # Drafts: rosters as of week 1, or week 2 for the two teams whose 2017 opener was postponed.
    opening = {(s, p): t for s, _, p, t in weekly_rosters.filter(pl.col("week") <= 2).sort("week", descending=True).select("season", "week", "gsis_id", "team").rows()}
    drafts, missed = defaultdict(list), {}
    for s in range(FIRST, season + 1):
        teams = {p: t for (y, p), t in opening.items() if y == s}
        adp = {}
        for scoring in draft.ADP:
            frame = need(f"adp_{scoring}_{s}", lambda _: pl.DataFrame([{k: r[k] for k in ("name", "position", "team", "adp")} for r in draft.download_adp(s, scoring)] or [{"name": "", "position": "", "team": "", "adp": 0.0}]))
            adp[scoring], unmatched = draft.match_adp(frame.filter(pl.col("name") != "").to_dicts(), people, teams)
            if scoring == "ppr":
                missed[s] = unmatched
        for r in draft.rows(panel, s, teams, people, adp, schedule):
            points, _ = draft.total(panel.players[r["id"]]["games"], s)
            drafts[r["position"]].append(r | {f"y_{f}": v for f, v in zip(FORMATS, points)})
    print("ADP names without a match:", {s: [m["name"] for m in v] for s, v in missed.items() if v})

    weekly_expert, preseason = expert_ranks(schedule)
    with ProcessPoolExecutor(os.cpu_count(), multiprocessing.get_context("spawn")) as pool:
        jobs = {("weekly", q): pool.submit(weekly_job, q, rows[q], season, weekly_expert.get(q, {})) for q in ("WR", "RB", "TE", "QB")}
        jobs |= {("weekly", k): pool.submit(simple_job, k, rows[k], season) for k in results}
        jobs |= {(kind, q): pool.submit(draft_job, drafts[q], season, preseason.get(q, {}), kind == "draft") for q in POSITIONS for kind in ("draft", "draft_early")}
        model: dict = {"trained_through": list(max((r["season"], r["week"]) for r in rows["WR"])), "weekly": {}, "draft": {}, "draft_early": {}}
        for (kind, q), job in jobs.items():
            model[kind][q] = job.result()
    model["matchup"] = matchup_test({q: m.pop("samples") for q, m in model["weekly"].items()})
    print("matchup", model["matchup"])
    old = build.read_json(build.DATA / "model.json", {})
    for kind in ("weekly", "draft", "draft_early"):  # keep the last expert comparison if that source was down
        for q, m in model[kind].items():
            if q in POSITIONS and not m["expert"]:
                m["expert"] = old.get(kind, {}).get(q, {}).get("expert")
    model["draft"] |= {k: simple_draft(results[k], season) for k in results}
    build.write_if_changed(build.DATA / "model.json", model)

    names = {"DST": {f"DST-{t}": (f"{t} defense", t) for y, w, t in panel.lines if (y, w) == (season, 1)}}
    names["K"] = {p: (d["name"], opening[season, p]) for p, d in panel.players.items() if d["position"] == "K" and (season, p) in opening}
    now = [r for q in POSITIONS for r in drafts[q] if r["season"] == season]
    extra = [r for k in results for r in draft.simple(k, results[k], names[k], season, model["draft"][k], adp)]
    build.write_if_changed(build.DATA / "draft.json", draft.board(model, now, extra, season, missed[season]))
    for kind in ("weekly", "draft", "draft_early"):
        for q, m in model[kind].items():
            print(kind, q, "uses", m["use"], m.get("groups"), m["tests"], m.get("expert"), m.get("adp_order"), m.get("inside"), m.get("props"), Counter(m.get("dropped", [])).total(), "dropped")


if __name__ == "__main__":
    main()
