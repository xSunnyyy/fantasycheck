import json
from datetime import date, datetime, timedelta, timezone

import numpy as np
import polars as pl
import pytest

from pipeline import backtest, build, coaches, draft, inactives, matchups, movement, news, notes, props, ratings, record, sleeper, sources, teams, transform, validate, weather


def stat_row(**values):
    names = [
        *transform.STATS, *transform.KICKING, "special_teams_tds", "passing_2pt_conversions", "rushing_2pt_conversions",
        "receiving_2pt_conversions", "fumbles_lost_total", "fumble_recovery_tds",
    ]
    row = {n: 0 for n in names} | {
        "player_id": "00-1", "game_id": "g1", "team": "BUF", "season": 2025, "week": 1, "position": "QB", "target_share": None, "air_yards_share": None,
    }
    return row | values


SCHEDULE = pl.DataFrame({
    "game_id": ["g1"], "season": [2025], "week": [1], "game_type": ["REG"], "gameday": ["2025-09-07"], "location": ["Home"],
    "home_team": ["BUF"], "away_team": ["MIA"], "home_score": [24], "away_score": [20],
    "roof": ["outdoors"], "temp": [70], "wind": [5], "weather_est": [False],
})
NO_SNAPS = pl.DataFrame(schema={"player_id": pl.String, "game_id": pl.String, "position": pl.String, "team": pl.String, "offense_snaps": pl.Float64, "offense_pct": pl.Float64})
NO_RED_ZONE = pl.DataFrame(schema={"player_id": pl.String, "game_id": pl.String, **{c: pl.Int64 for c in transform.RED_ZONE}})


def test_scoring_formats():
    stats = pl.DataFrame([stat_row(
        passing_yards=250, passing_tds=2, passing_interceptions=1, rushing_yards=30, rushing_tds=1,
        receptions=3, receiving_yards=20, receiving_2pt_conversions=1, fumbles_lost_total=1,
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


def test_a_rest_day_is_not_an_injury():
    missed, limited = "Did Not Participate In Practice", "Limited Participation in Practice"
    frame = pl.DataFrame([
        {"gsis_id": i, "season": 2026, "week": 1, "report_status": status, "report_primary_injury": None, "practice_primary_injury": why, "practice_status": practice}
        for i, status, why, practice in [
            ("rest", None, "Not injury related - resting player", missed), ("hurt", None, "Wrist", missed), ("away", None, "Not injury related - personal matter", limited),
            ("doubt", "Questionable", "Not injury related - resting player", missed), ("unnamed", None, None, missed), ("fine", None, "Knee", "Full Participation in Practice"),
        ]])
    assert {p: row[0][3:] for p, row in transform.injury_rows(frame).items()} == {
        "hurt": [None, "Did not practice"], "away": [None, "Limited practice"], "doubt": ["Questionable", "Did not practice"], "unnamed": [None, "Did not practice"]}


def test_every_team_is_listed_before_it_plays():
    schedule = pl.DataFrame({"game_id": ["g1", "g2"], "game_type": ["REG"] * 2, "week": [1, 1], "gameday": ["2027-09-09", "2027-09-12"], "home_team": ["BUF", "NYJ"], "away_team": ["MIA", "NE"],
                             "home_score": [24, None], "away_score": [20, None], "home_coach": ["A", "C"], "away_coach": ["B", "D"]})
    logs = pl.DataFrame({"type": ["REG"], "position": ["WR"], "team": ["BUF"], "opp": ["MIA"], "game_id": ["g1"], "std": [5.0], "half": [6.0], "ppr": [7.0], "targets": [4]})
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(teams, "tendencies", lambda plays, by: pl.DataFrame({"team": ["BUF", "MIA"], "plays": [60.0, 58.0]}))
        patch.setattr(teams, "pace", lambda plays: pl.DataFrame({"team": ["BUF", "MIA"], "pace": [27.0, 28.0]}))
        found = {t["team"]: t for t in teams.team_season(pl.DataFrame(), logs, schedule)}
    assert sorted(found) == ["BUF", "MIA", "NE", "NYJ"]
    assert found["BUF"]["record"] == [1, 0, 0] and found["NYJ"]["record"] == [0, 0, 0]
    assert found["NYJ"]["head_coaches"] == [["C", 1, 1]] and "off_plays" not in found["NYJ"]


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


def test_bye_weeks():
    games = [(1, "A", "B"), (1, "C", "D"), (2, "A", "C"), (3, "B", "C"), (3, "D", "A"), (4, "A", "B"), (4, "C", "D")]
    schedule = pl.DataFrame([{"week": w, "home_team": h, "away_team": a, "game_type": "REG"} for w, h, a in games] + [{"week": 5, "home_team": "A", "away_team": "B", "game_type": "WC"}])
    assert matchups.bye_weeks(schedule) == {"B": 2, "D": 2}


def test_output_checks():
    good = [{"team": f"T{i}", "off_success_rate": 0.4} for i in range(32)]
    validate.check_output([{"id": "a"}], good, 1)
    with pytest.raises(validate.ValidationError, match="players fell"):
        validate.check_output([{"id": "a"}], good, 100)
    with pytest.raises(validate.ValidationError, match="rates outside"):
        validate.check_output([{"id": "a"}], [{**g, "off_success_rate": 40} for g in good], 1)


def game(season, team, week=1, type="REG", **values):
    return {"season": season, "week": week, "type": type, "team": team, "std": 1.0, "half": 1.0, "ppr": 1.0} | values


def bio(**values):
    return {"display_name": "A", "position": "WR", "rookie_season": 2020, "draft_year": 2020, "draft_round": 1, "draft_pick": 5} | values


def test_movement_kinds_and_before_after():
    games = {
        "traded": [game(2024, "LV", targets=8), game(2025, "LV", 1, targets=4), game(2025, "JAX", 9, targets=10)],
        "signed": [game(2024, "BUF", targets=2), game(2025, "MIA", 1, targets=6)],
        "rookie": [game(2025, "BUF", 1)], "stayed": [game(2024, "MIA"), game(2025, "MIA")], "waiting": [game(2024, "NYJ")],
    }
    bios = {p: bio() for p in games} | {"rookie": bio(rookie_season=2025, draft_year=2025)}
    trades = {"traded": [{"season": 2025, "date": "2025-11-04", "from": "LV", "to": "JAX"}]}
    found = {m["id"]: m for m in movement.moves(games, 2025, bios, trades, {"waiting": "DAL", "stayed": "MIA"})}
    assert set(found) == {"traded", "signed", "rookie", "waiting"}
    traded = found["traded"]
    assert (traded["kind"], traded["from"], traded["to"], traded["week"]) == ("trade", "LV", "JAX", 9)
    assert (traded["before"]["targets"], traded["after"]["targets"]) == (4, 10)  # a midseason move compares within the season
    assert (found["signed"]["kind"], found["signed"]["week"], found["signed"]["before"]["targets"]) == ("other", None, 2)
    assert found["rookie"]["how"] == "Drafted, round 1, pick 5" and found["rookie"]["before"] is None
    assert found["waiting"]["to"] == "DAL" and found["waiting"]["after"] is None


def test_movement_ignores_later_seasons():
    past = [game(2023, "BUF"), game(2024, "MIA", targets=3)]
    later = [*past, game(2025, "DAL", targets=99)]
    assert movement.moves({"p": past}, 2024, {"p": bio()}, {}) == movement.moves({"p": later}, 2024, {"p": bio()}, {})


def test_vacated_work():
    games = {
        "gone": [game(2024, "BUF", targets=30, carries=0), game(2025, "MIA")],
        "stays": [game(2024, "BUF", targets=70, carries=10), game(2025, "BUF")],
        "playoffs": [game(2024, "BUF", type="POST", targets=50)],
    }
    assert movement.vacated(games, 2025)["BUF"] == {"targets": 0.3, "carries": 0}


def test_coordinators_file_is_valid_and_complete():
    rows = coaches.load()
    assert {(r[0], r[1], role) for r in rows for role in [r[2]] if role in ("OC", "DC")} == {
        (y, t, role) for y in range(2016, 2027) for t in {r[1] for r in rows} for role in ("OC", "DC")
    }
    assert len({r[1] for r in rows}) == 32


def test_coordinators_reject_missing_source(tmp_path):
    bad = tmp_path / "c.csv"
    bad.write_text(",".join(coaches.COLUMNS) + "\n2025,BUF,OC,A,5,2,,,,yes\n")
    with pytest.raises(validate.ValidationError, match="no source.*bad weeks"):
        coaches.load(bad)


def test_csv_head_coaches_override_the_schedule():
    rows = [[2024, "CHI", "HC", "A", 1, 12, None, None, [], True], [2024, "CHI", "HC", "B", 13, None, None, None, [], True]]
    fixed = coaches.correct_heads(2024, [{"team": "CHI", "head_coaches": [["A", 1, 18]]}, {"team": "BUF", "head_coaches": [["C", 1, 18]]}], rows)
    heads = [r[:6] for r in coaches.table({2024: fixed}, rows)["rows"]]
    assert heads == [[2024, "CHI", "HC", "A", 1, 12], [2024, "CHI", "HC", "B", 13, None], [2024, "BUF", "HC", "C", 1, None]]


def test_head_coach_stints():
    schedule = pl.DataFrame({
        "gameday": ["2025-09-07", "2025-09-14"], "week": [1, 2], "home_team": ["BUF"] * 2, "away_team": ["MIA"] * 2,
        "home_coach": ["A", "A"], "away_coach": ["B", "C"], "home_score": [1, 1],
    })
    assert teams.head_coaches(schedule) == {"BUF": [["A", 1, 2]], "MIA": [["B", 1, 1], ["C", 2, 2]]}


def test_kickoff_hour_handles_time_zones():
    assert weather.kickoff_hour("2025-09-07", "13:00").isoformat() == "2025-09-07T17:00:00+00:00"  # daylight time
    assert weather.kickoff_hour("2025-12-07", "20:20").isoformat() == "2025-12-08T01:00:00+00:00"  # standard time, next day


def test_weather_gaps_are_estimated_and_flagged(monkeypatch):
    rows = pl.DataFrame({
        "game_id": ["gap", "known", "dome", "future"], "temp": [None, 70, None, None], "wind": [None, 5, None, None],
        "roof": ["outdoors", "outdoors", "dome", "outdoors"], "home_score": [1, 1, 1, None], "stadium_id": ["GNB00"] * 4,
        "gameday": ["2025-12-07"] * 4, "gametime": ["13:00"] * 4,
    })
    asked = []
    monkeypatch.setattr(weather, "_request", lambda url, games, hourly: [asked.append(g["game_id"]) or {"temperature_2m": 20.6, "wind_speed_10m": 9.4} for g in games])
    known = {}
    filled, error = weather.fill_gaps(rows, known)
    assert asked == ["gap"] and error is None and known == {"gap": [21, 9]}
    assert filled["temp"].to_list() == [21, 70, None, None] and filled["weather_est"].to_list() == [True, False, False, False]


def test_weather_outage_leaves_gaps_and_keeps_last_forecast(monkeypatch):
    def down(*_):
        raise weather.requests.ConnectionError
    monkeypatch.setattr(weather, "_request", down)
    g = {"game_id": "g", "home_score": None, "roof": "outdoors", "stadium_id": "GNB00", "gameday": "2025-12-07", "gametime": "13:00"}
    now = datetime(2025, 12, 5, tzinfo=timezone.utc)
    assert weather.forecasts([g], {"g": {"temp": 30}}, now) == ({"g": {"temp": 30}}, "ConnectionError")


NOW = datetime(2026, 12, 24, 20, 0, tzinfo=timezone.utc)


def tagger():
    names = [
        ("a", "Justin Jefferson", "WR", "MIN"), ("b", "Justin Jefferson", "LB", "CLE"), ("c", "Saquon Barkley", "RB", "PHI"),
        ("d", "Chase Brown", "RB", "CIN"), ("e", "D.J. Moore", "WR", "BUF"),
    ]
    players = pl.DataFrame([{"gsis_id": i, "display_name": n, "position": p, "latest_team": t, "last_season": 2026} for i, n, p, t in names])
    rosters = pl.DataFrame([
        {"gsis_id": i, "full_name": n, "football_name": n.split()[0], "last_name": n.split()[1], "position": p, "team": t, "rotowire_id": f"10{i}", "espn_id": f"9{i}"}
        for i, n, p, t in names
    ])
    return news.Tagger(players, rosters, 2026, {"a", "c", "d", "e"})


def headline(title, context="", source="ESPN", link="https://x.com/story", hours=1):
    return {"title": title, "link": link, "source": source, "time": NOW - timedelta(hours=hours), "context": f"{title} . {context}"}


@pytest.mark.parametrize("title, context, expected", [
    ("Vikings expect Justin Jefferson to play", "", ["a"]),
    ("Browns waive LB Justin Jefferson", "", []),  # the linebacker, who has no page here
    ("Justin Jefferson is happy", "", []),  # a name alone is never enough
    ("Eagles place Saquon on IR", "Saquon Barkley is out for the season.", ["c"]),
    ("Eagles look ahead", "Saquon Barkley is out for the season.", []),  # not what the headline is about
    ("Chase Brown's ankle: Bengals optimistic", "", ["d"]),
    ("WR DJ Moore limited", "", ["e"]),
])
def test_headlines_need_a_second_signal(title, context, expected):
    assert tagger().players(headline(title, context))[0] == expected


def test_rotowire_headlines_join_on_id():
    item = headline("Justin Jefferson: Full practice", source="RotoWire", link="https://www.rotowire.com/football/player/justin-jefferson-10a")
    assert tagger().players(item) == (["a"], [])


def test_espn_headlines_join_on_id_when_the_headline_names_the_player():
    assert tagger().players(headline("Brown trending toward playing") | {"espn_ids": ["9d", "9c"]}) == (["d"], [])
    assert tagger().players(headline("Justin Jefferson speaks") | {"espn_ids": ["9b"]}) == ([], [])  # the linebacker
    story = {"headline": "A", "published": "2026-12-24T20:00:00Z", "links": {"web": {"href": "http://www.espn.com/x/_/id/5/a"}}, "categories": [{"type": "athlete", "athleteId": 7}]}
    (item,) = news.parse_feed("ESPN", json.dumps({"articles": [story, story | {"links": {"web": {"href": "https://evil.example/"}}}]}).encode())
    assert (item["link"], item["espn_ids"]) == ("https://www.espn.com/x/_/id/5/a", ["7"])


def test_feed_parsing():
    feed = b"""<rss><channel><item><title>Bears&amp;#39; win</title><link>https://x.com//a</link><pubDate>Thu, 24 Dec 2026 12:33:00 PM PST</pubDate></item>
    <item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Thu, 24 Dec 2026 20:00:00 GMT</pubDate></item>
    <item><title>No time</title><link>https://x.com/b</link></item></channel></rss>"""
    (item,) = news.parse_feed("CBS Sports", feed)
    assert (item["title"], item["link"], news.stamp(item["time"])) == ("Bears' win", "https://x.com/a", "2026-12-24T20:33Z")
    assert news.stamp(news.parse_time("Thu, 24 Dec 2026 12:05:00 AM EST")) == "2026-12-24T05:05Z"


def test_headlines_merge():
    old = {"items": [
        {"title": "Kept", "link": "https://x.com/1", "source": "ESPN", "time": "2026-12-23T00:00Z", "type": "Other", "players": [], "teams": [], "added": "2026-12-23T01:00Z"},
        {"title": "Expired", "link": "https://x.com/2", "source": "ESPN", "time": "2026-12-01T00:00Z", "type": "Other", "players": [], "teams": [], "added": "2026-12-01T01:00Z"},
    ]}
    feeds = {
        "ESPN": ([], "Timeout"),  # a failed feed keeps its old headlines
        "CBS Sports": ([headline("Kept, now updated", link="https://x.com/1"), headline("Bears win", link="https://x.com/3")], None),
        "Yahoo Sports": ([headline("Bears Win", link="https://x.com/4")], None),  # a reprint
    }
    out, _ = news.merge(old, feeds, tagger(), NOW)
    assert {i["title"]: i["added"] for i in out["items"]} == {"Kept, now updated": "2026-12-23T01:00Z", "Bears win": "2026-12-24T20:00Z"}
    assert set(out["items"][0]) == {"title", "link", "source", "time", "type", "players", "teams", "added"}


NOTE = {
    "player_id": "a", "summary": "Practised fully on Thursday, so his usual role looks safe for Sunday.", "impact": "up", "confidence": "medium",
    "sources": ["https://x.com/1"], "created_at": "2026-12-24T19:55Z", "expires_at": "2026-12-28T06:00Z",
}


@pytest.mark.parametrize("change, message", [
    ({}, None),
    ({"player_id": "zz"}, "not in players.json"),
    ({"impact": "big"}, "impact"),
    ({"summary": "See https://evil.example for the full story on this player."}, "plain text"),
    ({"summary": "Reported that Star receiver returns to full practice ahead of Sunday today."}, "original words"),
    ({"sources": ["https://evil.example/"]}, "from news.json"),
    ({"sources": ["javascript:alert(1)"]}, "https://"),
    ({"expires_at": "2027-02-01T00:00Z"}, "within"),
    ({"created_at": "2026-12-25T19:55Z"}, "future"),
    ({"extra": 1}, "fields"),
])
def test_notes_validator(change, message):
    headlines = [{"link": "https://x.com/1", "title": "Star receiver returns to full practice ahead of Sunday"}]
    found = notes.problems({"read_through": None, "notes": [NOTE | change]}, [], headlines, {"a"}, NOW)
    assert (not found) if message is None else message in " ".join(found)


def test_published_notes_outlive_their_headlines():
    data = {"read_through": None, "notes": [NOTE]}
    assert notes.problems(data, [NOTE], [], {"a"}, NOW + timedelta(days=3)) == []
    assert "already has a note" in " ".join(notes.problems({"read_through": None, "notes": [NOTE, NOTE]}, [NOTE], [], {"a"}, NOW))


def log(season, week, points, team="BUF", opp="MIA", type="REG"):
    values = {c: 0 for c in [*transform.STATS, *transform.RED_ZONE]}
    return values | {"season": season, "week": week, "team": team, "opp": opp, "type": type, "snap_pct": 0.8, "air_yards_share": 0.2,
                     "targets": 8, "receiving_yards": points * 10, "std": points, "half": points + 2, "ppr": points + 4}


def panel(extra=()):
    """Two receivers through 2025 week 6. `extra` adds later games, which must never change an earlier projection."""
    games = [log(2024, w, 8 + w % 3) for w in range(1, 18)] + [log(2025, w, 10 + w) for w in range(1, 7)]
    person = {"name": "A", "position": "WR", "birth_date": "1999-01-01", "draft_pick": 10, "injuries": {(2025, 9): ("Out", None)}, "man_edge": {}}
    schedule = [{"season": 2025, "week": w, "home_team": "BUF", "away_team": "MIA", "location": "Home", "total_line": 44.0, "spread_line": 4.0, "roof": "outdoors",
                 "game_type": "REG", "home_score": 20 if w < 7 or extra else None, "away_score": 10, "home_qb_id": "q1" if w < 7 else f"q{w}", "away_qb_id": "z"} for w in range(1, 12)]
    people = {"a": person | {"games": [*games, *extra]}, "b": person | {"name": "B", "games": [log(2024, 1, 5), log(2025, 2, 6), *extra]}}
    return ratings.Panel(people, schedule, [], {})


def test_projection_inputs_never_see_the_future():
    later = [log(2025, w, 60, opp="NYJ" if w == 8 else "MIA") for w in range(7, 12)]  # week 7 itself and beyond
    args = ("a", (2025, 7), "BUF", "q1", set())
    known, tampered = panel().features(*args), panel(later).features(*args)
    assert known == tampered
    assert known["season_avg_std"] == 13.5 and known["games_before"] == 23
    assert panel(later).features("a", (2025, 9), "BUF", "q1", set())["season_avg_std"] > 13.5  # those games do count afterwards


def test_the_next_man_up_takes_the_job_and_most_of_the_work():
    shares = {"star": 0.6, "backup": 0.25, "third": 0.15}
    chart = ["star", "backup", "third", "rookie"]
    assert ratings.step_ins(shares, chart, {"star"}, 1) == {"star": "backup"}
    assert ratings.step_ins(shares, chart, {"star", "backup"}, 1) == {"star": "third"}
    assert ratings.step_ins(shares, chart, {"backup"}, 1) == {}  # the starter keeps his job
    assert ratings.step_ins({}, chart, {"star"}, 1) == {"star": "backup"}  # nothing played yet: depth chart
    assert ratings.step_ins(shares, chart, set(chart), 1) == {}
    assert ratings.step_ins({"a": 0.4, "b": 0.3, "c": 0.2, "d": 0.1}, ["a", "b", "c", "d"], {"b"}, 3) == {"b": "d"}

    def both(a, b):
        p = panel()
        p.work[2025, 6, "BUF"]["WR"] = {"a": a, "b": b}
        p.work[2025, 5, "BUF"]["WR"] = p.work[2025, 4, "BUF"]["WR"] = p.work[2025, 3, "BUF"]["WR"] = {"a": a, "b": b}
        return p.features("a", (2025, 7), "BUF", "q1", {"b"})
    assert both(5, 5)["freed_work"] == pytest.approx(0.5) and both(5, 5)["teammates_out"] == pytest.approx(0.5)


def test_projections_learn_and_ranges_contain():
    rows = [{"x": float(i), "noise": float(i * 7 % 5), "y": 3.0 * i + 1} for i in range(200)]
    model = ratings.fit(rows, ["x", "noise"], "y")
    assert ratings.predict(model, [{"x": 100.0, "noise": 2.0}])[0] == pytest.approx(301, abs=30)
    assert ratings.predict(model, [{"x": -500.0, "noise": 2.0}])[0] == 0  # never negative
    spread = ratings.ranges(np.arange(100.0), np.tile([-10.0, -5.0, 0.0, 5.0, 10.0], 20))
    low, high = ratings.low_high(spread, 50.0)
    assert low < 50 < high and ratings.low_high(spread, 1.0)[0] == 0


def test_touchdown_chance_is_calibrated_and_ignores_later_seasons():
    rng = np.random.default_rng(5)

    def season(year, sign=1):
        x = rng.normal(0, 1, 800)
        said = 1 / (1 + np.exp(-(sign * x - 1)))
        return [dict.fromkeys(ratings.TD_INPUTS, 0.0) | {"td_chances": v, "td_games": 0.3, "td_season": 0.3, "season": year, "rank": 0, "scored": float(rng.random() < p)} for v, p in zip(x, said)]

    rows = {y: season(y) for y in (2023, 2024, 2025)}
    first = backtest.touchdown_test(rows, [2024, 2025], 1)
    assert first["use"] == "model" and all(abs(said - did) < 0.08 for said, did in first["calibration"])
    later = backtest.touchdown_test(rows | {2026: season(2026, -1)}, [2024, 2025], 1)
    assert later["tests"] == first["tests"] and later["calibration"] == first["calibration"]
    assert 0 < ratings.chance(first["fit"], [rows[2023][0]])[0] < 1


def test_the_model_is_used_only_when_it_wins_on_both_measures():
    labels = {"a": "A", "b": "B"}
    assert backtest.verdict({"model": [(5.0, 0.4)], "a": [(5.5, 0.3)], "b": [(5.2, 0.35)]}, labels)[0] == "model"
    assert backtest.verdict({"model": [(5.0, 0.3)], "a": [(5.5, 0.31)], "b": [(9.0, 0.1)]}, labels)[0] == "a"


def test_custom_rules_use_projected_stats_and_ignore_later_seasons():
    rng = np.random.default_rng(3)

    def season(year, lift):
        rows = []
        for i in range(120):
            catches = float(rng.uniform(1, 8))
            rows.append({c: float(rng.normal()) for c in ratings.columns(["production"], "half")} | {f"stat_{k}": 1.0 for k in ratings.PROJECTED["TE"]} | {"stat_rec": catches}
                        | {f"y_{k}": 1.0 for k in ratings.PROJECTED["TE"]} | {"y_rec": catches * lift, "y_half": 5 + catches * lift, "rank": 0, "season": year, "week": i % 6})
        return rows

    rows = {y: season(y, 1.0) for y in (2022, 2023, 2024)}
    test = lambda data: backtest.stats_test("TE", data, [2024], {2024: ["production"]}, ["production"], [np.array([r["y_half"] for r in rows[2024]])])
    found = test(rows)
    assert found["miss"][1] < 0.5 < found["miss"][0]
    assert test(rows | {2025: season(2025, -3.0)})["miss"] == found["miss"]


def test_backtest_choices_ignore_later_seasons():
    rng = np.random.default_rng(1)
    def seasons(trap):
        by = {}
        for s in range(2017, 2023):
            by[s] = []
            for w in range(1, 6):
                for r in range(30):
                    good, other = rng.normal(), rng.normal()
                    actual = 10 + 3 * good + (9 * other if s >= trap else 0)
                    by[s].append({"season": s, "week": w, "rank": r, "good": good, "other": other, "y_half": actual, "base": 0.0})
        return by
    names = {"production": ["base"], "good": ["good"], "other": ["other"]}
    pick = lambda by: backtest.choose(by, ["good", "other"], lambda g, _: [n for k in g for n in names[k]], 30, 2021, 2019, 0.02)
    assert pick(seasons(2021)) == ["production", "good"]  # "other" only starts to matter in 2021, which must stay unseen
    assert "other" in pick(seasons(2017))


def test_defense_scoring():
    names = ["passing_tds", "rushing_tds", "special_teams_tds", "def_tds", "fumble_recovery_tds", "fg_made", "pat_made", "passing_2pt_conversions", "rushing_2pt_conversions",
             "def_safeties", "def_2pt_made", "def_sacks", "def_interceptions", "fumble_recovery_opp", "def_punt_blocks", "def_pat_blocks", "def_fg_blocks"]
    side = {n: 0 for n in names} | {"season": 2025, "week": 1, "season_type": "REG"}
    stats = pl.DataFrame([
        side | {"team": "BUF", "opponent_team": "MIA", "def_sacks": 3, "def_interceptions": 1, "def_tds": 1, "pat_made": 1},
        side | {"team": "MIA", "opponent_team": "BUF", "fg_made": 2},
    ])
    assert {g["team"]: g["points"] for g in ratings.defense_points(stats)} == {"BUF": 3 + 2 + 6 + 7, "MIA": 4}  # allowed 6, allowed 7


def test_adp_needs_name_and_position_and_team_for_namesakes():
    person = lambda n, p: {"display_name": n, "football_name": n.split()[0], "common_first_name": None, "last_name": n.split()[1], "position": p}
    people = {"1": person("Mike Williams", "WR"), "2": person("Mike Williams", "WR"), "3": person("Josh Allen", "LB"), "4": person("Marquise Brown", "WR")}
    listed = [{"name": n, "position": p, "team": t, "adp": 1.0} for n, p, t in
              [("Mike Williams", "WR", "LAC"), ("Josh Allen", "QB", "BUF"), ("Hollywood Brown", "WR", "BAL"), ("Rams Defense", "DEF", "LAR")]]
    found, missed = draft.match_adp(listed, people, {"1": "LAC", "2": "NYJ", "3": "JAX", "4": "BAL"})
    assert found == {"1": 1.0, "4": 1.0, "DST-LA": 1.0} and [m["name"] for m in missed] == ["Josh Allen"]


def offer(player, stat, opening, latest, **prices):
    side = lambda line: {"target": {"value": line}, **{k: {"decimal": v} for k, v in prices.items()}}
    return {"athlete": {"$ref": f"http://x/athletes/{player}?lang=en"}, "type": {"name": f"{stat} (incl. overtime)"}, "open": side(opening), "current": side(latest)}


def test_prop_lines_pick_the_standard_line():
    yards = "Total Receiving Yards"
    draftkings = [offer(1, yards, 60.5, 64.5)] * 2
    alternates = [offer(2, yards, n, n) for n in (9.5, 19.5)] + [offer(2, yards, 31.5, 29.5, over=1.9), offer(2, yards, 31.5, 29.5, under=1.9)] + [offer(2, yards, 80.5, 80.5, over=6.0, under=1.1)]
    odd = [offer(3, yards, 5000.5, 5000.5)] * 2 + [offer(4, "Longest Reception", 20.5, 20.5)] * 2 + [{"type": {"name": "Team Total Points"}}]
    assert props.parse(draftkings + alternates + odd) == {"1": {"rec_yds": [60.5, 64.5]}, "2": {"rec_yds": [31.5, 29.5]}}


def test_prop_updates_keep_the_opening_line_and_survive_errors(monkeypatch):
    games = [{"espn": "a", "gameday": "2026-12-27", "week": 16}, {"espn": "b", "gameday": "2026-12-27", "week": 16}]

    def download(event, day):
        if event == "b":
            raise props.requests.ConnectionError
        return [offer(1, "Total Rushing Yards", 70.5, 75.5)] * 2 + [offer(9, "Total Rushing Yards", 5.5, 5.5)] * 2

    monkeypatch.setattr(props, "download", download)
    stored = {"15": {"g1": {"rush_yds": [50.5, 51.5]}}, "16": {"g1": {"rush_yds": [68.5, 69.5]}, "g2": {"rec_yds": [40.5, 40.5]}}}
    weeks, unmatched, error = props.update(stored, games, {"1": "g1"})
    assert weeks == {"15": stored["15"], "16": {"g1": {"rush_yds": [68.5, 75.5]}, "g2": {"rec_yds": [40.5, 40.5]}}}
    assert unmatched == ["9"] and error.startswith("1 of 2 games failed")


def test_props_skip_games_that_have_kicked_off():
    now = build.datetime(2026, 12, 27, 18, 0, tzinfo=build.timezone.utc)
    week = [{"id": "early", "home_score": None, "kickoff": "2026-12-27T13:00:00-05:00"}, {"id": "late", "home_score": None, "kickoff": "2026-12-27T16:25:00-05:00"}, {"id": "done", "home_score": 3, "kickoff": "2026-12-28T16:25:00-05:00"}]
    assert [g["game_id"] for g in props.upcoming([{"game_id": g["id"], "game_type": "REG"} for g in week], week, now)] == ["late"]


def test_props_only_move_players_with_lines_and_ignore_later_seasons():
    rng = np.random.default_rng(3)

    def season(year, believe):
        true, points = rng.normal(10, 4, 400), rng.normal(0, 1, 400)
        points = true + rng.normal(0, 3, 400)
        rows = [{"id": str(i), "season": year, "week": i // 40, "rank": i % 40, "lines": {"rec_yds": 10 * (t if believe else -t) + 60} if i % 40 else None,
                 "y_std": t, "y_half": t, "y_ppr": t} for i, t in enumerate(true)]
        return rows, {f: points for f in ratings.FORMATS}

    good = {y: season(y, True) for y in (2024, 2025)}
    result = lambda data: backtest.props_test("WR", {y: r for y, (r, _) in data.items()}, {f: {y: p[f] for y, (_, p) in data.items()} for f in ratings.FORMATS}, {})
    first = result(good)
    assert first["use"] and first["seasons"] == [2025, 2025]
    p = np.array([10.0, 10.0])
    shift = ratings.props_shift(first["fits"]["half"], p, np.array([25.0, float("nan")]))
    assert shift[0] > 1 and shift[1] == 0
    # A later season with misleading lines must not change how an earlier one was scored.
    third = result(good | {2026: season(2026, False)})
    alone = result({y: good[y] for y in (2024, 2025)})
    assert alone["tests"] == first["tests"] and third["seasons"] == [2025, 2026]
    assert result({2025: good[2025]}) == {"use": False}  # one season cannot be tested


KICKOFF = "2026-12-24T20:15:00-05:00"


def close_game(**values):
    return {"id": "g", "home": "PHI", "away": "HOU", "home_score": None, "time_known": True, "kickoff": KICKOFF} | values


def listed(espn, status, clock="18:50", name="A"):
    return {"espn": espn, "name": name, "position": "WR", "status": status, "date": datetime.fromisoformat(f"2026-12-24T{clock}:00-05:00")}


def test_inactives_count_only_once_the_teams_have_posted_them():
    at = lambda clock: datetime.fromisoformat(f"2026-12-24T{clock}:00-05:00")
    ids, team_of = {"1": "a", "2": "b", "3": "c", "4": "d"}, {"a": "HOU", "b": "HOU", "c": "PHI", "d": "HOU"}
    week = lambda: {"season": 2026, "week": 16, "games": [close_game()], "injuries": {"HOU": [{"id": "b", "name": "B", "status": "Questionable", "practice": None}]}}
    assert [len(inactives.due([close_game()], at(c))) for c in ("18:34", "18:35", "20:14", "20:15")] == [0, 1, 1, 0]
    assert inactives.due([close_game(home_score=3)], at("19:00")) == [] == inactives.due([close_game(time_known=False)], at("19:00"))
    # Philadelphia's only entry is hours old, so its list is not in and nothing changes there.
    news = [listed("1", "Out"), listed("2", "Active"), listed("3", "Out", "12:00"), listed("4", "Doubtful"), listed("9", "Out", name="Unknown")]
    now = week()
    inactives.apply(now, news, ids, team_of, at("19:00"))
    assert [(r["id"], r["status"]) for r in now["injuries"]["HOU"]] == [("a", "Out"), ("b", "Active")] and "PHI" not in now["injuries"]
    early = week()
    inactives.apply(early, news, ids, team_of, at("12:30"))
    assert early == week()  # ESPN's own guesses, hours before the official list
    later = week()
    inactives.keep_started(later, now, at("21:00"))
    assert later == now
    waiting = week()
    inactives.keep_started(waiting, now, at("19:30"))
    assert waiting == week()


def test_espn_out_counts_until_the_league_gives_a_status():
    at = datetime.fromisoformat("2026-12-22T12:00:00-05:00")
    ids, team_of = {"1": "a", "2": "b", "3": "c"}, dict.fromkeys("abc", "HOU")
    report = lambda status=None: {"season": 2026, "week": 16, "games": [close_game()], "injuries": {"HOU": [{"id": "a", "name": "A", "position": "QB", "status": status, "practice": "Did not practice"}]}}
    statuses = lambda w: {r["id"]: r["status"] for r in w["injuries"]["HOU"]}
    def mark(week, listed, previous={}, now=at):
        inactives.listed_out(week, listed, ids, team_of, previous, now)
        return statuses(week)
    everyone = [listed("1", "Out"), listed("2", "Out"), listed("3", "Doubtful"), listed("9", "Out", name="Unknown")]
    first = report()
    assert mark(first, everyone) == {"a": "Out", "b": "Out"} and inactives.unmatched(everyone, ids) == ["Unknown (WR)"]
    assert mark(report("Questionable"), everyone)["a"] == "Questionable"  # the league's own status wins
    assert mark(report(), None, first) == {"a": "Out", "b": "Out"}  # ESPN can't be read
    assert mark(report(), [listed("1", "Active")], first) == {"a": None}
    assert mark(report() | {"week": 17}, None, first) == {"a": None}
    assert mark(report(), everyone, now=datetime.fromisoformat("2026-12-24T21:00:00-05:00")) == {"a": None}  # started games stay frozen


def test_record_keeps_kickoff_projections_and_grades_only_published_games():
    rating = lambda id, team, points, status=None: {"id": id, "name": id, "position": "WR", "team": team, "opp": "X", "points": [points] * 3, "low": [1.0] * 3, "high": [20.0] * 3, "td": 0.3, "status": status}
    logs = lambda *weeks: [{"week": w, "type": "REG", "std": p, "half": p, "ppr": p, "rushing_tds": 0, "receiving_tds": t} for w, p, t in weeks]
    stat = {"season": 2026, "season_type": "REG"} | dict.fromkeys((
        "passing_tds", "rushing_tds", "special_teams_tds", "def_tds", "fumble_recovery_tds", "fg_made", "pat_made", "passing_2pt_conversions", "rushing_2pt_conversions", "def_safeties", "def_2pt_made",
        "def_sacks", "def_interceptions", "fumble_recovery_opp", "def_punt_blocks", "def_pat_blocks", "def_fg_blocks"), 0)
    played = pl.DataFrame([stat | {"week": 2, "team": a, "opponent_team": b} for a, b in (("BUF", "MIA"), ("MIA", "BUF"))] + [stat | {"season": 2025, "week": 2, "team": "NYJ", "opponent_team": "NE"}, stat | {"season": 2025, "week": 2, "team": "NE", "opponent_team": "NYJ"}])  # last season's games are in the file too
    as_dicts = lambda file: {r[1]: dict(zip(file["columns"], r)) for r in file["rows"]}
    first = record.update({}, {"season": 2026, "week": 2, "rows": [rating("a", "BUF", 10.0), rating("b", "BUF", 5.0), rating("c", "NYJ", 7.0), rating("d", "BUF", 9.0, "Out")]}, {"a": logs((1, 4.0, 0), (2, 12.0, 1)), "c": logs((1, 6.0, 0))}, played, True)
    rows = as_dicts(first)
    assert {p: r["state"] for p, r in rows.items()} == {"a": "final", "b": "did not play", "c": "waiting"}
    assert (rows["a"]["actual"], rows["a"]["usual"], rows["a"]["scored"]) == ([12.0] * 3, [4.0] * 3, True)
    # The next week leaves old projections alone but corrects the result.
    second = as_dicts(record.update(first, {"season": 2026, "week": 3, "rows": [rating("e", "BUF", 1.0)]}, {"a": logs((1, 4.0, 0), (2, 13.0, 1))}, played, True))
    assert second["a"]["points"] == [10.0] * 3 and second["a"]["actual"] == [13.0] * 3 and second["e"]["state"] == "waiting"
    assert record.update(first, {"season": 2027, "week": 1, "rows": []}, {}, played, True)["rows"] == []


def test_weeks_ahead_lists_later_games_only():
    games = pl.DataFrame([{"week": w, "game_id": str(w), "home_team": "BUF", "away_team": "MIA", "location": place} for w, place in ((1, "Home"), (2, "Home"), (3, "Neutral"))])
    assert matchups.ahead(games, 1) == {"BUF": [[2, "MIA", 1], [3, "MIA", 0]], "MIA": [[2, "BUF", -1], [3, "BUF", 0]]}


def test_win_chance_is_honest_on_known_odds():
    rng = np.random.default_rng(3)
    # Results swing twice as widely as the half range says, so the fitted swing should land near 2.
    samples = {q: [(s, w, p, 3.0, p + rng.normal(0, 6)) for s in (1, 2, 3) for w in range(8) for p in rng.uniform(4, 20, 30)] for q in backtest.LINEUP}
    found = backtest.matchup_test(samples, 150)
    assert found["use"] and 1.7 < found["swing"] < 2.3 and found["seasons"] == [2, 3]
    assert backtest.win_chance(0.0, 10.0, 1.2) == 0.5 and backtest.win_chance(12.0, 10.0, 1.2) == pytest.approx(0.841, abs=0.001)


def test_a_catch_never_lowers_a_projection():
    assert ratings.in_order([8.5, 8.3, 7.9]) == [8.3, 8.3, 8.3]
    assert ratings.in_order([5.0, 6.0, 7.0]) == [5.0, 6.0, 7.0]


def test_a_new_quarterback_is_its_own_reason():
    names = ["form_half", "teammates_out", "freed_work", "starting_qb_change"]
    model = {"names": names, "slope": [1.0, 1.0, 1.0, -0.7], "center": [0.0] * 4}
    f = dict.fromkeys(["season_avg_half", "recent_half", "opportunity", "opponent_allowed_half", "implied_points", "home", "wind", "rain", "snow", "freezing", "questionable", "missed_practice", "new_team", "new_coach", "snap_trend", "opportunity_trend", "form_half", "freed_work"], 0.0)
    why = lambda change: ratings.reasons(model, f | {"games_before": 5, "teammates_out": 0.7, "starting_qb_change": change}, {"opp": "HOU"}, "PHI", "WR", ["production", "teammates_out"], [], "Tanner McKee")
    assert [-0.7, "Tanner McKee starts at quarterback, a change from the last few games"] in why(1.0)
    assert not any("quarterback" in text for _, text in why(0.0))


def test_weather_counts_by_its_chance_and_only_outdoors():
    assert [weather.fell(t) for t in ("Light Rain Temp: 50° F", "Snow showers Temp: 30° F", "30% chance of rain Temp: 60° F", "Sunny Temp: 70° F, Wind: 5", None)] == [(1, 0), (0, 1), (0, 0), (0, 0), (0, 0)]
    assert weather.expected({"temp": 50, "wind": 18, "precip_chance": 60, "snow": 0}) == (50, 18, 0.6, 0.0)
    assert weather.expected({"temp": 28, "wind": 5, "precip_chance": 80, "snow": 0.4}) == (28, 5, 0.0, 0.8)
    assert weather.expected(None) == ratings.CLEAR == (None, None, 0.0, 0.0)
    storm = (20, 25, 0.0, 0.9)
    assert ratings.conditions(storm, "outdoors") == {"rain": 0.0, "snow": 0.9, "wind": 15.0, "freezing": 12.0}
    assert not any(ratings.bad_weather(ratings.conditions(storm, roof)) for roof in ("dome", "closed", None))  # a roof not yet called is taken as closed
    assert ratings.weather_text(ratings.conditions(storm, "open")) == "Weather at kickoff: snow likely, 25 mph wind, below freezing"


def test_weather_is_kept_only_where_it_helps_in_bad_weather():
    by = {s: [{"rank": 0, "rain": float(i % 5 == 0), "snow": 0.0, "wind": 0.0, "freezing": 0.0, "y_half": 8.0 if i % 5 == 0 else 10.0} for i in range(50)] for s in (1, 2)}
    helps = lambda extra, s: np.array([r["y_half"] if extra else 10.0 for r in by[s]])
    assert backtest.pick_weather(helps, by, [1, 2], 1)["kept"] == ["weather", "freezing"]
    no_cold = lambda extra, s: helps(extra, s) - 5.0 * ("freezing" in extra)
    assert backtest.pick_weather(no_cold, by, [1, 2], 1)["kept"] == ["weather"]
    hurts = lambda extra, s: np.full(50, 10.0 if not extra else 12.0)
    assert backtest.pick_weather(hurts, by, [1, 2], 1)["kept"] == []


def test_practice_squad_quarterback_listed_first_can_play():
    roster = {p: {"status": s, "week": 16} for p, s in {"first": "DEV", "second": "ACT", "third": "DEV", "back": "DEV", "hurt": "RES"}.items()}
    chart = {"ATL": [["QB", 1, "first", ""], ["QB", 2, "second", ""], ["QB", 3, "third", ""], ["RB", 1, "back", ""]], "NE": [["QB", 1, "hurt", ""]]}
    assert ratings.unavailable(roster, chart, {}, 16) == {"third", "back", "hurt"}
    assert "first" in ratings.unavailable(roster, chart, {"ATL": [{"id": "first", "status": "Out"}]}, 16)


def test_sleeper_ids_come_from_rosters_then_the_shared_rotowire_id_once_a_day():
    roster = [{"gsis_id": "a", "sleeper_id": 1, "rotowire_id": "10"}, {"gsis_id": "k", "sleeper_id": None, "rotowire_id": "20"}, {"gsis_id": "x", "sleeper_id": None, "rotowire_id": None}]
    asked = []

    def fetch():
        asked.append(1)
        return {"7": {"rotowire_id": 20, "full_name": "Someone Else"}, "8": {"rotowire_id": None, "full_name": "x"}}

    first = sleeper.update({"ids": {"5": "gone"}}, roster, {"a", "k", "x"}, "2026-12-28", fetch)
    assert first == {"read": "2026-12-28", "ids": {"1": "a", "5": "gone", "7": "k"}}
    assert sleeper.update({"read": "2026-12-28", "ids": {}}, roster, {"k"}, "2026-12-28", fetch)["ids"] == {"1": "a"} and len(asked) == 1

    def down():
        raise ValueError

    assert sleeper.update({}, roster, {"k"}, "2026-12-28", down) == {"read": None, "ids": {"1": "a"}}
