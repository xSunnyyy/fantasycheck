"""Team tendencies and man/zone splits from play-by-play, FTN charting and participation."""
import re

import polars as pl

PBP = [
    "game_id", "play_id", "season", "week", "season_type", "posteam", "defteam", "home_team", "pass", "rush", "epa", "success", "wp",
    "down", "half_seconds_remaining", "game_seconds_remaining", "fixed_drive", "no_huddle", "shotgun", "yardline_100",
    "air_yards", "sack", "qb_hit", "pass_oe", "pass_attempt", "rush_attempt", "complete_pass", "yards_gained",
    "pass_touchdown", "interception", "qb_kneel", "qb_spike", "passer_player_id", "rusher_player_id", "receiver_player_id",
]
COVERAGES = {
    "cover0_rate": "COVER_0", "cover1_rate": "COVER_1", "cover2_rate": "COVER_2", "man2_rate": "2_MAN",
    "cover3_rate": "COVER_3", "cover4_rate": "COVER_4", "cover6_rate": "COVER_6",
}
GROUPS = ["QB", "RB", "WR", "TE", "K"]


def offense_personnel(text: str | None) -> str | None:
    """'1 RB, 2 TE, 2 WR' -> '12' (backs, then tight ends). Handles both providers' formats."""
    if not text:
        return None
    count = lambda *names: sum(int(n) for n, pos in re.findall(r"(\d+) (\w+)", text) if pos in names)
    return f"{count('RB', 'FB', 'HB')}{count('TE')}"


def defensive_backs(text: str | None) -> int | None:
    if not text:
        return None
    return sum(int(n) for n, pos in re.findall(r"(\d+) (\w+)", text) if pos in ("DB", "CB", "FS", "SS", "S", "NB"))


def _map(column: str, function, dtype) -> pl.Expr:
    return pl.col(column).map_elements(function, return_dtype=dtype, skip_nulls=True)


def prepare(pbp: pl.DataFrame, ftn: pl.DataFrame | None, participation: pl.DataFrame | None) -> pl.DataFrame:
    """Real scrimmage plays with charting attached. Missing sources become null columns."""
    key = pl.col("play_id").cast(pl.Int64)
    plays = pbp.select(PBP).with_columns(key).filter(
        ((pl.col("pass") == 1) | (pl.col("rush") == 1)) & pl.col("down").is_not_null() & pl.col("posteam").is_not_null()
        & (pl.col("qb_kneel") == 0) & (pl.col("qb_spike") == 0)
    )
    charting = {"is_motion": pl.Boolean, "is_play_action": pl.Boolean, "is_screen_pass": pl.Boolean, "n_blitzers": pl.Int32}
    if ftn is not None:
        plays = plays.join(
            ftn.select(*charting, game_id="nflverse_game_id", play_id=pl.col("nflverse_play_id").cast(pl.Int64)),
            on=["game_id", "play_id"], how="left",
        )
    else:
        plays = plays.with_columns(pl.lit(None, t).alias(c) for c, t in charting.items())
    if participation is not None:
        blank = lambda c: pl.when(pl.col(c) != "").then(pl.col(c)).alias(c)
        plays = plays.join(
            participation.select(
                blank("defense_man_zone_type"), blank("defense_coverage_type"), blank("offense_players"),
                "was_pressure", "defenders_in_box", key, game_id="nflverse_game_id",
                personnel=_map("offense_personnel", offense_personnel, pl.String),
                backs=_map("defense_personnel", defensive_backs, pl.Int64),
            ), on=["game_id", "play_id"], how="left",
        )
    else:
        plays = plays.with_columns(
            pl.lit(None, pl.String).alias(c)
            for c in ("defense_man_zone_type", "defense_coverage_type", "offense_players", "personnel")
        ).with_columns(
            was_pressure=pl.lit(None, pl.Boolean), defenders_in_box=pl.lit(None, pl.Int32), backs=pl.lit(None, pl.Int64)
        )
    return plays


def pace(plays: pl.DataFrame) -> pl.DataFrame:
    """Game-clock seconds between consecutive snaps of the same drive in neutral situations."""
    gap = pl.col("game_seconds_remaining").shift(1).over("game_id", "fixed_drive") - pl.col("game_seconds_remaining")
    return (
        plays.sort("game_id", "play_id").with_columns(gap=gap).filter(neutral() & pl.col("gap").is_between(1, 60))
        .group_by("posteam").agg(pace=pl.col("gap").mean().round(1)).rename({"posteam": "team"})
    )


def neutral() -> pl.Expr:
    return pl.col("wp").is_between(0.2, 0.8) & (pl.col("half_seconds_remaining") > 120)


def tendencies(plays: pl.DataFrame, side: str) -> pl.DataFrame:
    """Regular-season rates for 'posteam' (offense) or 'defteam' (defense)."""
    passing = pl.col("pass") == 1
    rate = lambda e, where=None: (e if where is None else e.filter(where)).cast(pl.Float64).mean().round(4)
    early = neutral() & (pl.col("down") <= 2)
    metrics = {
        "plays": (pl.len() / pl.col("game_id").n_unique()).round(1),
        "neutral_pass_rate": rate(pl.col("pass"), early),
        "epa_play": pl.col("epa").mean().round(3),
        "epa_pass": pl.col("epa").filter(passing).mean().round(3),
        "epa_rush": pl.col("epa").filter(~passing).mean().round(3),
        "success_rate": rate(pl.col("success")),
        "sack_rate": rate(pl.col("sack"), passing),
        "hit_rate": rate((pl.col("qb_hit") == 1) | (pl.col("sack") == 1), passing),
        "pressure_rate": rate(pl.col("was_pressure"), passing),
        "blitz_rate": rate(pl.col("n_blitzers") > 0, passing),
    }
    if side == "posteam":
        metrics |= {
            "pass_over_expected": (pl.col("pass_oe").mean() / 100).round(4),
            "shotgun_rate": rate(pl.col("shotgun")), "no_huddle_rate": rate(pl.col("no_huddle")),
            "air_yards": pl.col("air_yards").filter(passing).mean().round(1),
            "motion_rate": rate(pl.col("is_motion")),
            "play_action_rate": rate(pl.col("is_play_action"), passing),
            "screen_rate": rate(pl.col("is_screen_pass"), passing),
            "personnel_11_rate": rate(pl.col("personnel") == "11"),
            "personnel_12_rate": rate(pl.col("personnel") == "12"),
            "personnel_21_rate": rate(pl.col("personnel") == "21"),
        }
    else:
        coverage = pl.col("defense_coverage_type")
        metrics |= {
            "man_rate": rate(pl.col("defense_man_zone_type") == "MAN_COVERAGE", passing),
            **{name: rate(coverage == code, passing) for name, code in COVERAGES.items()},
            "light_box_rate": rate(pl.col("defenders_in_box") <= 6, ~passing),
            "heavy_box_rate": rate(pl.col("defenders_in_box") >= 8, ~passing),
            "nickel_rate": rate(pl.col("backs") == 5), "dime_rate": rate(pl.col("backs") >= 6),
        }
    return plays.filter(pl.col("season_type") == "REG").group_by(team=side).agg(**metrics)


def points_by_position(logs: pl.DataFrame, side: str) -> dict[str, dict]:
    """Regular-season fantasy points per game by position: scored (side "team") or allowed (side "opp")."""
    regular = logs.filter(pl.col("type") == "REG").with_columns(group=pl.col("position").replace({"FB": "RB"}))
    games = dict(regular.group_by(side).agg(pl.col("game_id").n_unique()).rows())
    out: dict[str, dict] = {t: {} for t in games}
    for team, group, *points in regular.filter(pl.col("group").is_in(GROUPS)).group_by(side, "group").agg(
        pl.col("std").sum(), pl.col("half").sum(), pl.col("ppr").sum()
    ).sort(side, "group").rows():
        out[team][group] = [round(p / games[team], 2) for p in points]
    return out


def target_split(logs: pl.DataFrame) -> dict[str, dict]:
    """Share of team targets by position group."""
    regular = logs.filter(pl.col("type") == "REG").with_columns(group=pl.col("position").replace({"FB": "RB"}))
    totals = dict(regular.group_by("team").agg(pl.col("targets").sum()).rows())
    out: dict[str, dict] = {t: {} for t in totals}
    for team, group, targets in regular.filter(pl.col("group").is_in(["RB", "WR", "TE"])).group_by("team", "group").agg(
        pl.col("targets").sum()
    ).sort("team", "group").rows():
        out[team][group] = round(targets / totals[team], 4)
    return out


def head_coaches(schedule: pl.DataFrame) -> dict[str, list[list]]:
    """Each team's head coaches that season, in order, as [name, first week, last week]."""
    played = schedule.filter(pl.col("home_score").is_not_null() | (pl.col("week") == 1))  # week 1 names a coach before a team has played
    out: dict[str, list[list]] = {}
    for home, away, hc, ac, week in played.sort("gameday").select("home_team", "away_team", "home_coach", "away_coach", "week").rows():
        for team, coach in ((home, hc), (away, ac)):
            stints = out.setdefault(team, [])
            if stints and stints[-1][0] == coach:
                stints[-1][2] = week
            elif coach:
                stints.append([coach, week, week])
    return out


def team_season(plays: pl.DataFrame, logs: pl.DataFrame, schedule: pl.DataFrame) -> list[dict]:
    """One record per team. A team that has not played yet has no rates, which the site shows as "Not available"."""
    everyone = sorted(set(schedule["home_team"]) | set(schedule["away_team"]))
    offense = {r.pop("team"): r for r in tendencies(plays, "posteam").join(pace(plays), on="team", how="left").to_dicts()}
    defense = {r.pop("team"): r for r in tendencies(plays, "defteam").to_dicts()}
    allowed, scored = points_by_position(logs, "opp"), points_by_position(logs, "team")
    split, coaches = target_split(logs), head_coaches(schedule)
    regular = schedule.filter((pl.col("game_type") == "REG") & pl.col("home_score").is_not_null())
    record: dict[str, list[int]] = {t: [0, 0, 0] for t in everyone}
    for home, away, hs, as_ in regular.select("home_team", "away_team", "home_score", "away_score").rows():
        for team, own, other in ((home, hs, as_), (away, as_, hs)):
            record[team][0 if own > other else 1 if own < other else 2] += 1
    return [
        {
            "team": t, "record": record[t], "head_coaches": coaches.get(t, []),
            **{f"off_{k}": v for k, v in offense.get(t, {}).items()}, **{f"def_{k}": v for k, v in defense.get(t, {}).items()},
            "target_split": split.get(t, {}), "allowed": allowed.get(t, {}), "scored": scored.get(t, {}),
        }
        for t in everyone
    ]


def coverage_splits(plays: pl.DataFrame) -> dict[str, list[dict]]:
    """Regular-season production against man and zone. 'plays' counts dropbacks the player was on the field for."""
    passing = plays.filter(
        (pl.col("season_type") == "REG") & (pl.col("pass") == 1) & pl.col("defense_man_zone_type").is_not_null()
    ).with_columns(coverage=pl.col("defense_man_zone_type").str.head(3).str.to_lowercase().replace({"zon": "zone"}))
    if passing.is_empty():
        return {}
    keys = ["season", "player_id", "coverage"]
    count = lambda name: pl.col(name).fill_null(0).sum().cast(pl.Int64)
    yards = pl.col("yards_gained").filter(pl.col("complete_pass") == 1).sum().cast(pl.Int64)
    on_field = (
        passing.select("season", "coverage", player_id=pl.col("offense_players").str.split(";")).explode("player_id")
        .group_by(keys).agg(plays=pl.len().cast(pl.Int64))
    )
    receiving = passing.filter((pl.col("pass_attempt") == 1) & pl.col("receiver_player_id").is_not_null()).group_by(
        "season", "coverage", player_id="receiver_player_id"
    ).agg(targets=pl.len().cast(pl.Int64), rec=count("complete_pass"), rec_yards=yards, rec_tds=count("pass_touchdown"))
    throwing = passing.filter((pl.col("pass_attempt") == 1) & (pl.col("sack") == 0)).group_by(
        "season", "coverage", player_id="passer_player_id"
    ).agg(
        attempts=pl.len().cast(pl.Int64), completions=count("complete_pass"), pass_yards=yards,
        pass_tds=count("pass_touchdown"), interceptions=count("interception"),
    )
    joined = on_field.join(receiving, on=keys, how="left").join(throwing, on=keys, how="left").sort(keys)
    out: dict[str, list[dict]] = {}
    for row in joined.filter(pl.col("targets").is_not_null() | pl.col("attempts").is_not_null()).to_dicts():
        out.setdefault(row.pop("player_id"), []).append({k: v for k, v in row.items() if v is not None})
    return out
