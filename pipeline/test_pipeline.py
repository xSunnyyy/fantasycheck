import json
from datetime import date, datetime, timedelta, timezone

import polars as pl
import pytest

from pipeline import build, coaches, matchups, movement, news, notes, sources, teams, transform, validate, weather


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
    "roof": ["outdoors"], "temp": [70], "wind": [5], "weather_est": [False],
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
