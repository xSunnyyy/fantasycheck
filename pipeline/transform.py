"""Turn nflverse frames into game logs keyed by GSIS player ID."""
import polars as pl

SKILL = ["QB", "RB", "FB", "WR", "TE", "K"]
PRACTICE = {"Did Not Participate In Practice": "Did not practice", "Limited Participation in Practice": "Limited practice"}
# Real fantasy players that nflverse lists at a non-fantasy position.
POSITION_FIXES = {"00-0040718": "WR", "00-0034420": "TE"}  # Travis Hunter, Jordan Thomas

# Integer stat columns copied from nflverse into every game log.
STATS = [
    "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions",
    "carries", "rushing_yards", "rushing_tds",
    "targets", "receptions", "receiving_yards", "receiving_tds", "receiving_air_yards",
]
KICKING = ["fg_made", "fg_att", "fg_made_40_49", "fg_made_50_59", "fg_made_60_", "pat_made", "pat_att"]
RED_ZONE = ["rz_attempts", "rz_carries", "rz_targets"]
GAME = ["week", "type", "date", "team", "opp", "site", "result", "roof", "temp", "wind", "weather_est", "snaps", "snap_pct"]
POINTS = ["std", "half", "ppr"]
SHARES = ["target_share", "air_yards_share"]
COLUMNS = {
    "K": [*GAME, *KICKING, *POINTS],
    "other": [*GAME, *STATS, *SHARES, *RED_ZONE, "fumbles_lost", *POINTS],
}


def with_position(frame: pl.DataFrame, id_column: str = "player_id") -> pl.DataFrame:
    fixed = pl.col(id_column).replace_strict(POSITION_FIXES, default=None, return_dtype=pl.String)
    return frame.with_columns(position=pl.coalesce(fixed, "position"))


def standard_points() -> pl.Expr:
    c = lambda name: pl.col(name).fill_null(0)
    return (
        c("passing_yards") * 0.04 + c("passing_tds") * 4 - c("passing_interceptions") * 2
        + (c("rushing_yards") + c("receiving_yards")) * 0.1
        + (c("rushing_tds") + c("receiving_tds") + c("special_teams_tds") + c("fumble_recovery_tds")) * 6
        + (c("passing_2pt_conversions") + c("rushing_2pt_conversions") + c("receiving_2pt_conversions")) * 2
        - c("fumbles_lost_total") * 2  # includes returns, which nflverse's own fantasy points leave out
    )


def kicker_points() -> pl.Expr:
    """3 points to 39 yards, 4 from 40-49, 5 from 50 or more, 1 per extra point."""
    c = lambda name: pl.col(name).fill_null(0)
    return c("fg_made") * 3 + c("fg_made_40_49") + (c("fg_made_50_59") + c("fg_made_60_")) * 2 + c("pat_made")


def map_snap_ids(snaps: pl.DataFrame, players: pl.DataFrame) -> tuple[pl.DataFrame, list[dict]]:
    """Add player_id (GSIS) to snap counts through PFR IDs. Never matches on name."""
    ids = (
        players.select("pfr_id", player_id="gsis_id").drop_nulls()
        .filter(pl.len().over("pfr_id") == 1)  # an ambiguous mapping is reported, not guessed
    )
    joined = snaps.join(ids, left_on="pfr_player_id", right_on="pfr_id", how="left")
    missing = joined.filter(pl.col("player_id").is_null() & pl.col("position").is_in(SKILL))
    report = (
        missing.group_by("pfr_player_id", "season").agg(pl.col("player").first(), pl.col("team").first())
        .sort("season", "pfr_player_id").to_dicts()
    )
    return joined.filter(pl.col("player_id").is_not_null()), report


def red_zone(plays: pl.DataFrame) -> pl.DataFrame:
    """Pass attempts, carries and targets that started inside the opponent's 20."""
    inside = plays.filter(pl.col("yardline_100") <= 20)
    parts = [
        inside.filter(condition).group_by("game_id", player_id=column).len(name)
        for column, condition, name in (
            ("passer_player_id", (pl.col("pass_attempt") == 1) & (pl.col("sack") == 0), "rz_attempts"),
            ("rusher_player_id", pl.col("rush_attempt") == 1, "rz_carries"),
            ("receiver_player_id", pl.col("pass_attempt") == 1, "rz_targets"),
        )
    ]
    out = parts[0]
    for part in parts[1:]:
        out = out.join(part, on=["player_id", "game_id"], how="full", coalesce=True)
    return out.filter(pl.col("player_id").is_not_null()).with_columns(pl.col(RED_ZONE).cast(pl.Int64))


def game_logs(stats: pl.DataFrame, snaps: pl.DataFrame, schedule: pl.DataFrame, rz: pl.DataFrame) -> pl.DataFrame:
    """One row per player-game. Keeps games with offensive snaps but no recorded stats."""
    stats = with_position(stats)
    kick = pl.when(pl.col("position") == "K").then(kicker_points()).otherwise(0)
    base = standard_points() + kick
    catches = pl.col("receptions").fill_null(0)
    stats = stats.select(
        "player_id", "game_id", "position", "team", *STATS, *KICKING, *SHARES,
        fumbles_lost=pl.col("fumbles_lost_total").fill_null(0), std=base, half=base + catches * 0.5, ppr=base + catches,
    )
    snaps = with_position(snaps.filter(pl.col("offense_snaps") > 0)).select(
        "player_id", "game_id", snap_team="team", snap_position="position",
        snaps=pl.col("offense_snaps").cast(pl.Int64), snap_pct="offense_pct",
    )
    zero = [*STATS, *KICKING, *SHARES, "fumbles_lost", *POINTS]
    logs = stats.join(snaps, on=["player_id", "game_id"], how="full", coalesce=True).with_columns(
        pl.coalesce("team", "snap_team").alias("team"),
        pl.coalesce("position", "snap_position").alias("position"),
        # A snap-only row really does mean zero stats; a stats row keeps its nulls.
        *(pl.when(pl.col("std").is_null()).then(0).otherwise(pl.col(c)).alias(c) for c in zero),
    ).join(rz, on=["player_id", "game_id"], how="left").with_columns(pl.col(RED_ZONE).fill_null(0))
    games = schedule.select(
        "game_id", "week", "game_type", "gameday", "location", "home_team", "away_team", "home_score", "away_score",
        "roof", "temp", "wind", "weather_est",
    )
    home = pl.col("team") == pl.col("home_team")
    own = pl.when(home).then(pl.col("home_score")).otherwise(pl.col("away_score"))
    other = pl.when(home).then(pl.col("away_score")).otherwise(pl.col("home_score"))
    indoors = pl.col("roof").is_in(["dome", "closed"])
    return logs.join(games, on="game_id", how="inner").with_columns(
        type=pl.when(pl.col("game_type") == "REG").then(pl.lit("REG")).otherwise(pl.lit("POST")),
        date=pl.col("gameday").cast(pl.String),
        opp=pl.when(home).then(pl.col("away_team")).otherwise(pl.col("home_team")),
        site=pl.when(pl.col("location") == "Neutral").then(pl.lit("N"))
        .when(home).then(pl.lit("H")).otherwise(pl.lit("A")),
        result=pl.when(own.is_null() | other.is_null()).then(None).otherwise(
            pl.format(
                "{} {}-{}",
                pl.when(own > other).then(pl.lit("W")).when(own < other).then(pl.lit("L")).otherwise(pl.lit("T")),
                own.cast(pl.Int64), other.cast(pl.Int64),
            )
        ),
        # Domes and closed roofs are no-weather games.
        temp=pl.when(indoors).then(None).otherwise(pl.col("temp")).cast(pl.Int64),
        wind=pl.when(indoors).then(None).otherwise(pl.col("wind")).cast(pl.Int64),
        snap_pct=pl.col("snap_pct").round(3),
        **{c: pl.col(c).round(3) for c in SHARES}, **{c: pl.col(c).round(2) for c in POINTS},
    ).sort("player_id", "week")


def rows_by_player(frame: pl.DataFrame, columns: list[str]) -> dict[str, list[list]]:
    out: dict[str, list[list]] = {}
    for player_id, *row in frame.select("player_id", *columns).iter_rows():
        out.setdefault(player_id, []).append(row)
    return out


def injury_report(injuries: pl.DataFrame) -> pl.DataFrame:
    """Players with a game status or missed practice. A veteran's rest day is not an injury: 90% of them play."""
    injury = pl.coalesce("report_primary_injury", "practice_primary_injury")
    status = pl.when(pl.col("report_status").is_in(["Out", "Doubtful", "Questionable"])).then("report_status")
    resting = status.is_null() & injury.str.contains(r"(?i)\brest").fill_null(False)
    practice = pl.when(~resting).then(pl.col("practice_status").replace_strict(PRACTICE, default=None, return_dtype=pl.String))
    return injuries.with_columns(injury=injury, status=status, practice=practice).filter(pl.col("status").is_not_null() | pl.col("practice").is_not_null())


def injury_rows(injuries: pl.DataFrame | None) -> dict[str, list[list]]:
    """[season, week, injury, game status, practice status], skipping full participants with no status."""
    if injuries is None:
        return {}
    frame = injury_report(injuries).select(
        "season", "injury", "status", "practice", player_id="gsis_id", week=pl.col("week").cast(pl.Int64),
    ).unique(["player_id", "week"], keep="last")
    return rows_by_player(frame.sort("player_id", "week"), ["season", "week", "injury", "status", "practice"])
