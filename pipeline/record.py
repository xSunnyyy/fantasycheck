"""How this site's published projections turned out.

Each run stores the current week's ratings. Ratings stop changing when a game starts, so what is stored is what the site
showed at kickoff. Results are filled in, and corrected, from the published stats. Weeks before this file existed are
not filled in, because nothing was published then.
"""
from collections import defaultdict

from .ratings import FORMATS, defense_points, touchdowns

COLUMNS = ["week", "id", "name", "position", "team", "opp", "points", "low", "high", "td", "state", "actual", "usual", "scored"]


def results(logs: dict[str, list[dict]], team_stats, season: int) -> tuple[dict, set]:
    """({player: {week: (points, touchdowns)}}, {(team, week) with published stats}) for one regular season. `team_stats` also holds last season."""
    out: dict = defaultdict(dict)
    done = set()
    for player, games in logs.items():
        for g in games:
            if g["type"] == "REG":
                out[player][g["week"]] = ([g[f] for f in FORMATS], touchdowns(g) if "rushing_tds" in g else 0)
    for g in defense_points(team_stats):
        if g["type"] == "REG" and g["season"] == season:
            out[f"DST-{g['team']}"][g["week"]] = ([g["points"]] * 3, 0)
            done.add((g["team"], g["week"]))
    return out, done


def update(stored: dict, ratings: dict, logs: dict[str, list[dict]], team_stats, regular: bool) -> dict:
    """stored: {season, columns, rows}. Rows are lists that match COLUMNS. `regular` is false in the playoffs, which are not graded."""
    season, week = ratings["season"], ratings["week"]
    rows = [dict(zip(COLUMNS, r)) for r in stored["rows"]] if stored.get("season") == season else []
    if regular:
        rows = [r for r in rows if r["week"] != week] + [
            {"week": week, **{k: r.get(k) for k in COLUMNS[1:10]}} for r in ratings["rows"] if r["status"] != "Out" and not (r["status"] or "").startswith("Plays if")
        ]
    happened, done = results(logs, team_stats, season)
    for r in rows:
        mine = happened.get(r["id"], {})
        before = [p for w, (p, _) in mine.items() if w < r["week"]]
        r["usual"] = [round(sum(v) / len(before), 1) for v in zip(*before)] if before else None  # the simple method to beat
        played = mine.get(r["week"])
        r["state"] = "waiting" if (r["team"], r["week"]) not in done else "final" if played else "did not play"
        r["actual"], r["scored"] = ([round(v, 2) for v in played[0]], played[1] > 0) if r["state"] == "final" else (None, None)
    return {"season": season, "columns": COLUMNS, "rows": [[r[c] for c in COLUMNS] for r in rows]}
