from datetime import date

import polars as pl
import pytest

from pipeline import build, sources, transform, validate


def stat_row(**values):
    names = [
        *transform.STATS, "special_teams_tds", "passing_2pt_conversions", "rushing_2pt_conversions",
        "receiving_2pt_conversions", "sack_fumbles_lost", "rushing_fumbles_lost", "receiving_fumbles_lost",
    ]
    row = {n: 0 for n in names} | {
        "player_id": "00-1", "game_id": "g1", "team": "BUF", "season": 2025, "week": 1, "position": "QB", "target_share": None,
    }
    return row | values


SCHEDULE = pl.DataFrame({
    "game_id": ["g1"], "season": [2025], "week": [1], "game_type": ["REG"], "gameday": ["2025-09-07"], "location": ["Home"],
    "home_team": ["BUF"], "away_team": ["MIA"], "home_score": [24], "away_score": [20],
})
NO_SNAPS = pl.DataFrame(schema={"player_id": pl.String, "game_id": pl.String, "team": pl.String, "offense_snaps": pl.Float64, "offense_pct": pl.Float64})


def test_scoring_formats():
    stats = pl.DataFrame([stat_row(
        passing_yards=250, passing_tds=2, passing_interceptions=1, rushing_yards=30, rushing_tds=1,
        receptions=3, receiving_yards=20, receiving_2pt_conversions=1, sack_fumbles_lost=1,
    )])
    row = transform.game_logs(stats, NO_SNAPS, SCHEDULE).to_dicts()[0]
    # 10 + 8 - 2 + 3 + 6 + 2 + 2 - 2
    assert (row["std"], row["half"], row["ppr"]) == (27.0, 28.5, 30.0)
    assert (row["opp"], row["site"], row["result"], row["snaps"]) == ("MIA", "H", "W 24-20", None)


def test_game_with_snaps_but_no_stats_is_kept():
    snaps = pl.DataFrame({"player_id": ["00-2"], "game_id": ["g1"], "team": ["MIA"], "offense_snaps": [12.0], "offense_pct": [0.2]})
    logs = transform.game_logs(pl.DataFrame([stat_row()]), snaps, SCHEDULE)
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
