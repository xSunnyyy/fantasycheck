"""This week's games, with each team's main players, injuries and history against the opponent."""
from datetime import datetime
from zoneinfo import ZoneInfo

import polars as pl

from .transform import injury_report

STARTERS = {"QB": 1, "RB": 2, "WR": 4, "TE": 2, "K": 1}
EASTERN = ZoneInfo("America/New_York")


def current_week(schedule: pl.DataFrame) -> int:
    """The first week with an unplayed game, or the last week once the season is over."""
    waiting = schedule.filter(pl.col("home_score").is_null())
    return waiting["week"].min() if waiting.height else schedule["week"].max()


def bye_weeks(schedule: pl.DataFrame) -> dict[str, int]:
    """Team -> the regular-season week it does not play. A team with no single open week is left out."""
    games = schedule.filter(pl.col("game_type") == "REG")
    weeks = set(games["week"])
    played = {t: set(games.filter((pl.col("home_team") == t) | (pl.col("away_team") == t))["week"]) for t in sorted(set(games["home_team"]) | set(games["away_team"]))}
    return {t: min(weeks - w) for t, w in played.items() if len(weeks - w) == 1}


def ahead(schedule: pl.DataFrame, week: int) -> dict[str, list[list]]:
    """Team -> [week, opponent, home] for scheduled games after this week. home is 1, -1 on the road, 0 at a neutral site."""
    out: dict[str, list[list]] = {}
    for g in schedule.filter(pl.col("week") > week).sort("week", "game_id").to_dicts():
        for side, other, sign in (("home", "away", 1), ("away", "home", -1)):
            if g["home_team"] and g["away_team"]:
                out.setdefault(g[f"{side}_team"], []).append([g["week"], g[f"{other}_team"], 0 if g["location"] == "Neutral" else sign])
    return out


def implied_totals(spread: float | None, total: float | None) -> tuple[float | None, float | None]:
    """(home, away). nflverse spreads are positive when the home team is favored."""
    if spread is None or total is None:
        return None, None
    return round((total + spread) / 2, 2), round((total - spread) / 2, 2)


def depth_chart(depth: pl.DataFrame | None) -> dict[str, list[list]]:
    """Latest chart: team -> [position, rank, player_id, name]. Only the 2025+ snapshot format."""
    if depth is None or "dt" not in depth.columns:
        return {}
    latest = depth.filter(pl.col("dt") == pl.col("dt").max().over("team")).with_columns(
        position=pl.col("pos_abb").replace({"PK": "K"})
    ).filter(pl.col("position").is_in(["QB", "RB", "FB", "WR", "TE", "K"]) & pl.col("gsis_id").is_not_null())
    latest = latest.unique(["team", "gsis_id"], keep="first", maintain_order=True)
    order = {"QB": 0, "RB": 1, "FB": 2, "WR": 3, "TE": 4, "K": 5}
    out: dict[str, list[list]] = {}
    for team, *row in sorted(
        latest.select("team", "position", "pos_rank", "gsis_id", "player_name").rows(), key=lambda r: (r[0], order[r[1]], r[2])
    ):
        out.setdefault(team, []).append(row)
    return out


def averages(games: list[dict]) -> list[float] | None:
    if not games:
        return None
    return [round(sum(g[f] for g in games) / len(games), 2) for f in ("std", "half", "ppr")]


def mean(games: list[dict], key: str) -> float | None:
    values = [g[key] for g in games if g.get(key) is not None]
    return round(sum(values) / len(values), 3) if values else None


def build(schedule, depth, injuries, season: int, games_of, forecasts: dict) -> dict:
    """games_of(player_id) returns every logged game, oldest first, as dicts with a 'season'."""
    week = current_week(schedule)
    chart = depth_chart(depth)
    reports: dict[str, list[dict]] = {}
    if injuries is not None:
        for r in injury_report(injuries.filter((pl.col("week") == week) & (pl.col("season") == season))).sort("team", "full_name").to_dicts():
            reports.setdefault(r["team"], []).append({
                "id": r["gsis_id"], "name": r["full_name"], "position": r["position"], "injury": r["injury"], "status": r["status"], "practice": r["practice"],
            })

    def players(team: str, opponent: str) -> list[dict]:
        out = []
        for position, rank, player_id, name in chart.get(team, []):
            if rank > STARTERS.get(position, 0):
                continue
            games = games_of(player_id) or []
            now = [g for g in games if g["season"] == season and g["type"] == "REG"]
            # History excludes this week's game, so a finished game never counts as its own history.
            past = [g for g in games if g["opp"] == opponent and not (g["season"] == season and g["week"] == week)]
            out.append({
                "id": player_id, "name": name, "position": position, "games": len(now), "avg": averages(now),
                "last4": averages(now[-4:]), "snap_pct": mean(now, "snap_pct"), "target_share": mean(now, "target_share"),
                "vs_games": len(past), "vs_avg": averages(past),
            })
        return out

    games = []
    for g in schedule.filter(pl.col("week") == week).sort("gameday", "gametime", "game_id").to_dicts():
        kickoff = datetime.fromisoformat(f"{g['gameday']} {g['gametime'] or '00:00'}").replace(tzinfo=EASTERN)
        home_total, away_total = implied_totals(g["spread_line"], g["total_line"])
        games.append({
            "id": g["game_id"], "espn": g.get("espn"), "kickoff": kickoff.isoformat(), "time_known": bool(g["gametime"]), "stage": g["game_type"],
            "home": g["home_team"], "away": g["away_team"], "home_score": g["home_score"], "away_score": g["away_score"],
            "neutral": g["location"] == "Neutral", "spread": g["spread_line"], "total": g["total_line"],
            "home_implied": home_total, "away_implied": away_total, "roof": g["roof"], "weather": forecasts.get(g["game_id"]), "stadium": g["stadium"],
            "home_players": players(g["home_team"], g["away_team"]), "away_players": players(g["away_team"], g["home_team"]),
        })
    return {"season": season, "week": week, "games": games, "injuries": reports, "byes": bye_weeks(schedule), "ahead": ahead(schedule, week)}
