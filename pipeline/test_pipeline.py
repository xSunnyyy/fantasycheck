from datetime import date

import polars as pl
import pytest

from pipeline import build, matchups, sources, teams, transform, validate


def stat_row(**values):
    names = [
        *transform.STATS, *transform.KICKING, "special_teams_tds", "passing_2pt_conversions", "rushing_2pt_conversions",
        "receiving_2pt_conversions", "sack_fumbles_lost", "rushing_fumbles_lost", "receiving_fumbles_lost",
    ]
    row = {n: 0 for n in names} | {
        "player_id": "00-1", "game_id": "g1", "team": "BUF", "season": 2025, "week": 1, "position": "QB", "target_share": None, "air_yards_share": None,
    }
    return row | values


SCHEDULE = pl.DataFrame({
    "game_id": ["g1"], "season": [2025], "week": [1], "game_type": ["REG"], "gameday": ["2025-09-07"], "location": ["Home"],
    "home_team": ["BUF"], "away_team": ["MIA"], "home_score": [24], "away_score": [20],
    "roof": ["outdoors"], "temp": [70], "wind": [5],
})
NO_SNAPS = pl.DataFrame(schema={"player_id": pl.String, "game_id": pl.String, "position": pl.String, "team": pl.String, "offense_snaps": pl.Float64, "offense_pct": pl.Float64})
NO_RED_ZONE = pl.DataFrame(schema={"player_id": pl.String, "game_id": pl.String, **{c: pl.Int64 for c in transform.RED_ZONE}})


def test_scoring_formats():
    stats = pl.DataFrame([stat_row(
        passing_yards=250, passing_tds=2, passing_interceptions=1, rushing_yards=30, rushing_tds=1,
        receptions=3, receiving_yards=20, receiving_2pt_conversions=1, sack_fumbles_lost=1,
    )])
    row = transform.game_logs(stats, NO_SNAPS, SCHEDULE, NO_RED_ZONE).to_dicts()[0]
    # 10 + 8 - 2 + 3 + 6 + 2 + 2 - 2
    assert (row["std"], row["half"], row["ppr"]) == (27.0, 28.5, 30.0)
    assert (row["opp"], row["site"], row["result"], row["snaps"]) == ("MIA", "H", "W 24-20", None)


def test_game_with_snaps_but_no_stats_is_kept():
    snaps = pl.DataFrame({"player_id": ["00-2"], "game_id": ["g1"], "position": ["WR"], "team": ["MIA"], "offense_snaps": [12.0], "offense_pct": [0.2]})
    logs = transform.game_logs(pl.DataFrame([stat_row()]), snaps, SCHEDULE, NO_RED_ZONE)
    row = logs.filter(pl.col("player_id") == "00-2").to_dicts()[0]
    assert (row["snaps"], row["targets"], row["ppr"], row["site"], row["result"]) == (12, 0, 0, "A", "L 20-24")


def test_ids_match_by_id_only_and_misses_are_reported():
    players = pl.DataFrame({"pfr_id": ["AlleJo02", "DupeAa00", "DupeAa00"], "gsis_id": ["00-1", "00-8", "00-9"]})
    snaps = pl.DataFrame({
        "pfr_player_id": ["AlleJo02", "AlleJo99", "DupeAa00", "LineMa00"], "player": ["Josh Allen", "Josh Allen", "A Dupe", "L Man"],
        "season": [2025] * 4, "team": ["BUF"] * 4, "position": ["QB", "QB", "WR", "T"],
    })
    matched, report = transform.map_snap_ids(snaps, players)
    assert matched["player_id"].to_list() == ["00-1"]
    assert [r["pfr_player_id"] for r in report] == ["AlleJo99", "DupeAa00"]


@pytest.mark.parametrize("rows, previous, message", [
    ([stat_row(), stat_row()], None, "duplicate"),
    ([stat_row(passing_yards=900)], None, "passing_yards outside"),
    ([stat_row()], 100, "rows fell"),
    ([stat_row(player_id=None)], None, "missing key"),
])
def test_bad_stats_are_rejected(rows, previous, message):
    with pytest.raises(validate.ValidationError, match=message):
        validate.check_frame("stats", pl.DataFrame(rows), previous)


def test_missing_columns_and_teams_are_rejected():
    with pytest.raises(validate.ValidationError, match="missing columns"):
        validate.check_frame("stats", pl.DataFrame({"player_id": ["x"]}))
    with pytest.raises(validate.ValidationError, match="expected 32 teams"):
        validate.check_frame("schedules", SCHEDULE)
    stats = pl.DataFrame([stat_row()])  # BUF only
    with pytest.raises(validate.ValidationError, match="MIA"):
        validate.check_teams_reported(stats, SCHEDULE, date(2025, 9, 10))
    validate.check_teams_reported(stats, SCHEDULE, date(2025, 9, 8))  # too soon to expect stats


def test_failed_source_uses_cache_and_reports_error(tmp_path):
    def down(_):
        raise ConnectionError("offline")

    assert sources.fetch("stats", 2025, down, tmp_path)[0] is None
    sources.save_cache("stats", 2025, pl.DataFrame({"a": [1]}), tmp_path)
    frame, error = sources.fetch("stats", 2025, down, tmp_path)
    assert frame.height == 1 and "offline" in error


def test_unchanged_files_are_not_rewritten(tmp_path):
    path = tmp_path / "x.json"
    assert build.write_if_changed(path, {"a": 1})
    assert not build.write_if_changed(path, {"a": 1})


def test_timestamps_convert_to_utc():
    assert sources.parse_timestamp("2026-12-24 05:03:03 EST") == "2026-12-24T10:03:03Z"
    assert sources.parse_timestamp("2026-07-01 05:00:00 EDT") == "2026-07-01T09:00:00Z"


def test_kicker_scoring():
    stats = pl.DataFrame([stat_row(position="K", fg_made=4, fg_att=5, fg_made_40_49=1, fg_made_50_59=1, pat_made=2, pat_att=2)])
    row = transform.game_logs(stats, NO_SNAPS, SCHEDULE, NO_RED_ZONE).to_dicts()[0]
    assert (row["std"], row["ppr"]) == (17, 17)  # 3 + 3 + 4 + 5 + 2


def test_relocated_teams_use_current_code(tmp_path):
    frame, _ = sources.fetch("snaps", 2016, lambda _: pl.DataFrame({"team": ["OAK", "BUF"], "opponent": ["SD", "MIA"]}), tmp_path)
    assert frame.rows() == [("LV", "LAC"), ("BUF", "MIA")]


def test_indoor_games_have_no_weather():
    indoor = SCHEDULE.with_columns(roof=pl.lit("closed"))
    row = transform.game_logs(pl.DataFrame([stat_row()]), NO_SNAPS, indoor, NO_RED_ZONE).to_dicts()[0]
    assert (row["temp"], row["wind"]) == (None, None)


def test_personnel_parses_both_providers():
    assert teams.offense_personnel("1 RB, 2 TE, 2 WR") == "12"
    assert teams.offense_personnel("1 C, 1 FB, 2 G, 1 QB, 1 RB, 2 T, 1 TE, 2 WR") == "21"
    assert teams.defensive_backs("4 DL, 2 LB, 5 DB") == 5
    assert teams.defensive_backs("3 CB, 2 DE, 2 DT, 1 FS, 1 MLB, 1 OLB, 1 SS") == 5


def test_implied_totals_favor_the_home_team_when_spread_is_positive():
    assert matchups.implied_totals(3.0, 47.0) == (25.0, 22.0)
    assert matchups.implied_totals(None, 47.0) == (None, None)


def test_current_week_moves_on_only_when_every_game_is_final():
    schedule = pl.DataFrame({"week": [1, 1, 2], "home_score": [20, None, None]})
    assert matchups.current_week(schedule) == 1
    assert matchups.current_week(schedule.with_columns(home_score=pl.lit(3))) == 2


def test_output_checks():
    good = [{"team": f"T{i}", "off_success_rate": 0.4} for i in range(32)]
    validate.check_output([{"id": "a"}], good, 1)
    with pytest.raises(validate.ValidationError, match="players fell"):
        validate.check_output([{"id": "a"}], good, 100)
    with pytest.raises(validate.ValidationError, match="rates outside"):
        validate.check_output([{"id": "a"}], [{**g, "off_success_rate": 40} for g in good], 1)
