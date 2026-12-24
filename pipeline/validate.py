"""Checks that run before anything is published. A failure keeps the last good data."""
from datetime import date, timedelta

import polars as pl


class ValidationError(Exception):
    pass


# Columns the pipeline reads, and the key that must be unique.
RULES = {
    "stats": (["player_id", "game_id", "season", "week", "team", "position", "passing_yards", "targets", "fumbles_lost_total", "fumble_recovery_tds"], ["player_id", "game_id"]),
    "team_stats": (["team", "opponent_team", "season", "week", "def_sacks", "def_tds", "fg_made"], ["team", "season", "week"]),
    "snaps": (["pfr_player_id", "game_id", "season", "week", "team", "offense_snaps", "offense_pct"], ["pfr_player_id", "game_id"]),
    "rosters": (["gsis_id", "full_name", "team", "position", "season"], None),
    "schedules": (["game_id", "season", "week", "home_team", "away_team", "gameday"], ["game_id"]),
    "pbp": (["game_id", "play_id", "week", "posteam", "defteam", "epa", "wp", "pass", "rush"], ["game_id", "play_id"]),
    "injuries": (["gsis_id", "season", "week", "team", "report_status", "practice_status"], None),
    "depth": (["gsis_id"], None),
    "ftn": (["nflverse_game_id", "nflverse_play_id", "is_motion", "is_play_action", "n_blitzers"], ["nflverse_game_id", "nflverse_play_id"]),
    "participation": (["nflverse_game_id", "play_id", "offense_personnel", "defense_man_zone_type"], ["nflverse_game_id", "play_id"]),
    "trades": (["season", "trade_date", "gave", "received", "pfr_id"], None),
    "players": (["gsis_id", "pfr_id", "display_name"], None),
}
# Widest believable single-game values. The all-time records sit inside these.
LIMITS = {
    "week": (1, 22), "passing_yards": (-50, 650), "rushing_yards": (-60, 350), "receiving_yards": (-50, 400),
    "attempts": (0, 80), "carries": (0, 50), "targets": (0, 30), "receptions": (0, 25),
    "passing_tds": (0, 8), "offense_pct": (0, 1), "offense_snaps": (0, 130),
}
MAX_DROP = 0.05


def check_frame(source: str, frame: pl.DataFrame, previous_rows: int | None = None) -> None:
    required, key = RULES[source]
    problems = []
    missing = [c for c in required if c not in frame.columns]
    if missing:
        raise ValidationError(f"{source}: missing columns {missing}")
    if previous_rows and frame.height < previous_rows * (1 - MAX_DROP):
        problems.append(f"rows fell from {previous_rows} to {frame.height}")
    if key:
        nulls = frame.filter(pl.any_horizontal(pl.col(k).is_null() for k in key)).height
        duplicates = frame.height - frame.unique(key).height
        if nulls:
            problems.append(f"{nulls} rows with a missing key")
        if duplicates:
            problems.append(f"{duplicates} duplicate rows on {key}")
    for column, (low, high) in LIMITS.items():
        if column in frame.columns and (source != "team_stats" or column == "week"):  # these are player limits
            bad = frame.filter((pl.col(column) < low) | (pl.col(column) > high)).height
            if bad:
                problems.append(f"{bad} rows with {column} outside {low} to {high}")
    if source in ("rosters", "schedules"):
        teams = set(frame["team" if source == "rosters" else "home_team"].drop_nulls())
        if len(teams) != 32:
            problems.append(f"expected 32 teams, found {len(teams)}")
    if problems:
        raise ValidationError(f"{source}: " + "; ".join(problems))


def check_teams_reported(stats: pl.DataFrame, schedule: pl.DataFrame, today: date) -> None:
    """Every team whose game finished at least two days ago must have player stats for it."""
    done = schedule.filter(
        pl.col("home_score").is_not_null()
        & (pl.col("gameday").cast(pl.String) <= (today - timedelta(days=2)).isoformat())
    )
    expected = {(g, t) for g, h, a in done.select("game_id", "home_team", "away_team").rows() for t in (h, a)}
    missing = expected - set(stats.select("game_id", "team").unique().rows())
    if missing:
        raise ValidationError(f"stats: no player stats for {len(missing)} finished team-games, such as {sorted(missing)[:3]}")


def check_output(players: list[dict], teams: list[dict], previous_players: int) -> None:
    """Final look at what is about to be published."""
    ids = [p["id"] for p in players]
    problems = []
    if len(ids) != len(set(ids)):
        problems.append("duplicate players")
    if len(ids) < previous_players * (1 - MAX_DROP):
        problems.append(f"players fell from {previous_players} to {len(ids)}")
    if len({t["team"] for t in teams}) != 32:
        problems.append(f"expected 32 teams, found {len({t['team'] for t in teams})}")
    shares = [k for t in teams for k, v in t.items() if k.endswith("_rate") and v is not None and not 0 <= v <= 1]
    if shares:
        problems.append(f"rates outside 0 to 1: {sorted(set(shares))}")
    if problems:
        raise ValidationError("output: " + "; ".join(problems))
