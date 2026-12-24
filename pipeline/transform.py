"""Turn nflverse frames into game logs keyed by GSIS player ID."""
import polars as pl

SKILL = ["QB", "RB", "FB", "WR", "TE", "K"]

# Integer stat columns copied from nflverse into every game log.
STATS = [
    "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions",
    "carries", "rushing_yards", "rushing_tds",
    "targets", "receptions", "receiving_yards", "receiving_tds", "receiving_air_yards",
]
COLUMNS = [
    "week", "type", "date", "team", "opp", "site", "result", "snaps", "snap_pct",
    *STATS, "target_share", "fumbles_lost", "std", "half", "ppr",
]


def standard_points() -> pl.Expr:
    c = lambda name: pl.col(name).fill_null(0)
    return (
        c("passing_yards") * 0.04 + c("passing_tds") * 4 - c("passing_interceptions") * 2
        + (c("rushing_yards") + c("receiving_yards")) * 0.1
        + (c("rushing_tds") + c("receiving_tds") + c("special_teams_tds")) * 6
        + (c("passing_2pt_conversions") + c("rushing_2pt_conversions") + c("receiving_2pt_conversions")) * 2
        - fumbles_lost() * 2
    )


def fumbles_lost() -> pl.Expr:
    return pl.sum_horizontal(
        pl.col(n).fill_null(0) for n in ("sack_fumbles_lost", "rushing_fumbles_lost", "receiving_fumbles_lost")
    )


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


def game_logs(stats: pl.DataFrame, snaps: pl.DataFrame, schedule: pl.DataFrame) -> pl.DataFrame:
    """One row per player-game. Keeps games with offensive snaps but no recorded stats."""
    stats = stats.select(
        "player_id", "game_id", "team", *STATS, "target_share",
        fumbles_lost=fumbles_lost(), std=standard_points(),
        half=standard_points() + pl.col("receptions").fill_null(0) * 0.5,
        ppr=standard_points() + pl.col("receptions").fill_null(0),
    )
    snaps = snaps.filter(pl.col("offense_snaps") > 0).select(
        "player_id", "game_id", pl.col("team").alias("snap_team"),
        snaps=pl.col("offense_snaps").cast(pl.Int64), snap_pct="offense_pct",
    )
    zero = [*STATS, "target_share", "fumbles_lost", "std", "half", "ppr"]
    logs = stats.join(snaps, on=["player_id", "game_id"], how="full", coalesce=True).with_columns(
        pl.coalesce("team", "snap_team").alias("team"),
        # A snap-only row really does mean zero stats; a stats row keeps its nulls.
        *(pl.when(pl.col("std").is_null()).then(0).otherwise(pl.col(c)).alias(c) for c in zero),
    )
    games = schedule.select(
        "game_id", "week", "game_type", "gameday", "location", "home_team", "away_team", "home_score", "away_score"
    )
    home = pl.col("team") == pl.col("home_team")
    own = pl.when(home).then(pl.col("home_score")).otherwise(pl.col("away_score"))
    other = pl.when(home).then(pl.col("away_score")).otherwise(pl.col("home_score"))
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
        snap_pct=pl.col("snap_pct").round(3),
        target_share=pl.col("target_share").round(3),
        std=pl.col("std").round(2), half=pl.col("half").round(2), ppr=pl.col("ppr").round(2),
    ).select("player_id", *COLUMNS).sort("player_id", "week")


def player_games(logs: pl.DataFrame, player_id: str) -> dict:
    return {"columns": COLUMNS, "rows": [list(r) for r in logs.filter(pl.col("player_id") == player_id).select(COLUMNS).rows()]}
