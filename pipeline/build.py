"""Daily data build: python -m pipeline.build [--history]"""
import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path

import nflreadpy
import polars as pl
import requests

from . import coaches, draft, inactives, matchups, movement, news, props, ratings, record, sleeper, sources, teams, transform, validate, weather

DATA = Path(__file__).parent.parent / "public" / "data"
FIRST_SEASON = 2016


def read_json(path: Path, default):
    return json.loads(path.read_text()) if path.exists() else default


def write_if_changed(path: Path, content) -> bool:
    text = json.dumps(content, separators=(",", ":"), ensure_ascii=False, allow_nan=False) + "\n"
    if path.exists() and path.read_text() == text:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return True


def load_season(season: int, previous: dict, statuses: dict, live: bool) -> dict[str, pl.DataFrame | None] | None:
    """Fetch and validate one season. None means a source we need is down with no cached copy."""
    frames, fresh, blocked = {}, set(), False
    for source, (label, _, _) in sources.SOURCES.items():
        first = sources.OPTIONAL.get(source)
        if first and season < first:
            frames[source] = None
            continue
        frame, error = sources.fetch(source, season)
        old = previous.get(source, {})
        # Row counts are only comparable within the same season.
        old_rows = old.get("rows") if old.get("season") == season else None
        if frame is not None:
            validate.check_frame(source, frame, old_rows)
        # An optional source may be missing only while a live season has never had it.
        unpublished = frame is None and bool(first) and live and not old_rows
        blocked |= frame is None and not unpublished
        if error is None:
            fresh.add(source)
        updated = sources.source_updated(source) if live and error is None else None
        statuses[source] = {
            "id": source, "label": label, "season": season,
            "state": "ok" if error is None else "unpublished" if unpublished else "stale",
            "rows": frame.height if frame is not None else old_rows,
            # Never blank out a known time because the timestamp file was briefly unreadable.
            "updated": None if unpublished else updated or old.get("updated"),
            "error": error,
        }
        frames[source] = frame
    if blocked:
        return None
    validate.check_teams_reported(frames["stats"], frames["schedules"], date.today())
    if live:
        for source in fresh:
            sources.save_cache(source, season, frames[source])
    return frames


def process(season: int, frames: dict, known_weather: dict) -> dict:
    """Everything derived from one season's raw data."""
    schedule, weather_error = weather.fill_gaps(frames["schedules"], known_weather)
    plays = teams.prepare(frames["pbp"], frames["ftn"], frames["participation"])
    snaps, unmatched = transform.map_snap_ids(frames["snaps"], frames["players"])
    logs = transform.game_logs(frames["stats"], snaps, schedule, transform.red_zone(plays))
    fantasy = logs.filter(pl.col("position").is_in(transform.SKILL))
    games = {}
    for kind, columns in transform.COLUMNS.items():
        games |= transform.rows_by_player(fantasy.filter((pl.col("position") == "K") == (kind == "K")), columns)
    return {
        "season": season, "games": games, "unmatched": unmatched, "coverage": teams.coverage_splits(plays),
        "injuries": transform.injury_rows(frames["injuries"]), "teams": teams.team_season(plays, logs, schedule),
        "last_team": dict(fantasy.group_by("player_id", maintain_order=True).agg(pl.col("team").last()).rows()),
        "kickers": set(fantasy.filter(pl.col("position") == "K")["player_id"]),
        "through_week": logs["week"].max(), "weather_error": weather_error,
    }


def process_past(season: int, known_weather: dict) -> dict:
    frames = load_season(season, {}, {}, live=False)
    if frames is None:
        raise ConnectionError(f"could not download the {season} season")
    return process(season, frames, known_weather)


def player_file(player_id: str, seasons: list[dict]) -> dict:
    kind = "K" if any(player_id in s["kickers"] for s in seasons) else "other"
    return {
        "columns": transform.COLUMNS[kind],
        "games": {str(s["season"]): s["games"][player_id] for s in seasons if player_id in s["games"]},
        "coverage": [row for s in seasons for row in s["coverage"].get(player_id, [])],
        "injuries": [row for s in seasons for row in s["injuries"].get(player_id, [])],
    }


def game_dicts(file: dict) -> list[dict]:
    return [{"season": int(y), **dict(zip(file["columns"], row))} for y, rows in file["games"].items() for row in rows]


def player_index(ids: list[str], facts: dict, current: dict, bios: dict, roster: dict) -> list[dict]:
    """One searchable record per player, with current-season regular-season totals."""
    out = []
    for player_id in ids:
        bio, spot, fact = bios.get(player_id, {}), roster.get(player_id), facts.get(player_id, {})
        games = [g for g in game_dicts(player_file(player_id, [current])) if g["type"] == "REG"]
        playing = player_id in current["games"]
        points = {f: round(sum(g[f] for g in games), 2) for f in transform.POINTS}
        out.append({
            "id": player_id, "name": bio["display_name"], "position": bio["position"], "team": spot and spot["team"],
            "status": spot and spot["status"], "prev_team": fact.get("prev_team"),
            "first": fact.get("first", current["season"] if playing else None), "last": current["season"] if playing else fact.get("last"),
            "rookie_season": bio["rookie_season"], "birth_date": bio["birth_date"] and str(bio["birth_date"]),
            "height": bio["height"], "weight": bio["weight"], "college": bio["college_name"],
            "draft_year": bio["draft_year"], "draft_round": bio["draft_round"], "draft_pick": bio["draft_pick"],
            "games": len(games), **points,
            "snap_pct": matchups.mean(games, "snap_pct"), "target_share": matchups.mean(games, "target_share"),
        })
    return sorted(out, key=lambda p: (p["name"], p["id"]))


def as_table(records: list[dict]) -> dict:
    return {"columns": list(records[0]), "rows": [list(r.values()) for r in records]}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--history", action="store_true", help="rebuild completed seasons too")
    args = parser.parse_args()

    previous_status = read_json(DATA / "status.json", {"sources": []})
    index = read_json(DATA / "index.json", {})
    season = nflreadpy.get_current_season()
    completed = list(range(FIRST_SEASON, season))
    output: dict[Path, object] = {}  # nothing is written until every check has passed

    statuses: dict[str, dict] = {}
    frames = load_season(season, {s["id"]: s for s in previous_status["sources"]}, statuses, live=True)
    weather_state = {"id": "open_meteo", "label": "Open-Meteo weather", "state": "ok", "error": None}
    if frames:
        # Estimated weather for past games is fetched once and kept.
        stored = read_json(DATA / "weather.json", {"games": {}, "seasons": []})
        known = stored["games"]
        coordinators = coaches.load()
        current = process(season, frames, known)
        history: dict[str, dict] = {}
        facts = read_json(DATA / "facts.json", {})  # what daily runs need to know about past seasons
        if args.history or index.get("history_seasons") != completed or stored["seasons"] != completed:
            try:
                with ThreadPoolExecutor(3) as pool:  # three seasons of play-by-play fit comfortably in memory
                    past = list(pool.map(lambda s: process_past(s, known), completed))
            except ConnectionError as exc:
                sys.exit(f"{exc}; keeping the last good data")
            for player_id in sorted({p for s in past for p in s["games"]}):
                history[player_id] = player_file(player_id, past)
                played = [s for s in past if player_id in s["games"]]
                facts[player_id] = {
                    "first": played[0]["season"], "last": played[-1]["season"], "prev_team": played[-1]["last_team"][player_id],
                }
                output[DATA / "players" / player_id / "history.json"] = history[player_id]
            if not any(s["weather_error"] for s in past):
                stored["seasons"] = completed
            for s in past:
                output[DATA / "teams" / f"{s['season']}.json"] = s["teams"]
                output[DATA / "unmatched" / f"{s['season']}.json"] = s["unmatched"]

        ids = sorted(set(facts) | set(current["games"]))
        games = {}
        for player_id in ids:
            old = history.get(player_id) or (read_json(DATA / "players" / player_id / "history.json", None) if player_id in facts else None)
            games[player_id] = (game_dicts(old) if old else []) + game_dicts(player_file(player_id, [current]))
        bios = {r["gsis_id"]: r for r in transform.with_position(frames["players"], "gsis_id").to_dicts()}
        roster = {r["gsis_id"]: r for r in frames["rosters"].filter(pl.col("gsis_id").is_not_null()).sort("week").to_dicts()}
        # Players on a depth chart get a page before their first game.
        chart = matchups.depth_chart(frames["depth"])
        waiting = sorted({row[2] for rows in chart.values() for row in rows if row[2] in bios} - set(ids))
        players = player_index(ids + waiting, facts, current, bios, roster)
        trades = movement.trade_index(frames["trades"], frames["players"])
        for s in [*([s["season"] for s in past[1:]] if history else []), season]:  # 2016 has no season before it to compare with
            on_team = {p: r["team"] for p, r in roster.items() if r["status"] not in ("CUT", "RET", "TRD", "TRC", "TRT")} if s == season else None
            output[DATA / "movement" / f"{s}.json"] = {"moves": movement.moves(games, s, bios, trades, on_team), "vacated": movement.vacated(games, s)}
        output[DATA / "trades.json"] = {p: [d for d in trades[p] if d["season"] >= FIRST_SEASON] for p in ids if p in trades}
        for player_id in current["games"]:
            output[DATA / "players" / player_id / "current.json"] = player_file(player_id, [current])
        output[DATA / "players.json"] = as_table(players)
        output[DATA / "teams" / f"{season}.json"] = current["teams"]
        output[DATA / "unmatched" / f"{season}.json"] = current["unmatched"]
        output[DATA / "depth.json"] = chart
        week = matchups.current_week(frames["schedules"])
        now = datetime.now(timezone.utc)
        last = read_json(DATA / "week.json", {"games": []})
        previous = {g["id"]: g.get("weather") for g in last["games"]}
        forecast, forecast_error = weather.forecasts(
            frames["schedules"].filter(pl.col("week") == week).to_dicts(), previous, now
        )
        this_week = output[DATA / "week.json"] = matchups.build(frames["schedules"], frames["depth"], frames["injuries"], season, games.get, forecast)
        inactives.keep_started(this_week, last, now)
        inactive_error, listed = None, None
        espn_ids, team_of = props.espn_ids(frames["players"]), {p: r["team"] for p, r in roster.items()}
        # The site reads live box scores in the browser and needs these to know who is who.
        rostered = {p["id"] for p in players if p["team"]}
        output[DATA / "espn.json"] = {e: g for e, g in sorted(espn_ids.items()) if g in rostered}
        output[DATA / "sleeper.json"] = sleeper.update(read_json(DATA / "sleeper.json", {}), frames["rosters"].to_dicts(), rostered, now.date().isoformat())
        if any(not inactives.started(g, now) for g in this_week["games"]):
            try:
                listed = inactives.download()
            except (requests.RequestException, KeyError, TypeError, ValueError) as exc:  # the official report still stands
                inactive_error = type(exc).__name__
            inactives.listed_out(this_week, listed, espn_ids, team_of, last, now)
        if listed and inactives.due(this_week["games"], now):
            inactives.apply(this_week, listed, espn_ids, team_of, now)
        if listed:
            output[DATA / "unmatched" / "inactives.json"] = inactives.unmatched(listed, espn_ids)
        posted = max([*(g["inactives"] for g in this_week["games"] if g.get("inactives")), *(i["date"].astimezone(timezone.utc).isoformat() for i in listed or [] if i["status"] == "Out")], default=None) or next((s["updated"] for s in previous_status["sources"] if s["id"] == "inactives"), None)
        statuses["inactives"] = {
            "id": "inactives", "label": "Players listed as out by ESPN", "season": season, "state": "stale" if inactive_error else "ok" if posted else "unpublished",
            "rows": None, "updated": posted, "error": inactive_error,
        }
        lines, unknown, props_error = props.update(
            read_json(DATA / "props" / f"{season}.json", {}),
            props.upcoming(frames["schedules"].to_dicts(), this_week["games"], now), props.espn_ids(frames["players"]),
        )
        output[DATA / "props" / f"{season}.json"], output[DATA / "unmatched" / "props.json"] = lines, unknown
        props_state = {"id": "props", "label": "Player props from DraftKings, through ESPN", "state": "unavailable" if props_error else "ok", "error": props_error}
        tagger = news.Tagger(frames["players"], frames["rosters"], season, {p["id"] for p in players})
        headlines, unmatched_names = news.build(read_json(DATA / "news.json", {}), tagger, now)
        output[DATA / "news.json"], output[DATA / "unmatched" / "news.json"] = headlines, unmatched_names
        errors = headlines["feeds"]
        statuses["news"] = {
            "id": "news", "label": "News headlines", "season": season, "state": "stale" if all(errors.values()) else "ok",
            "rows": len(headlines["items"]), "updated": max((i["added"] for i in headlines["items"]), default=None),
            "error": "every feed failed" if all(errors.values()) else None,
        }
        by_season = {}
        for s in [*completed, season]:
            path = DATA / "teams" / f"{s}.json"
            by_season[s] = output[path] = coaches.correct_heads(s, output.get(path) or read_json(path, []), coordinators)
        output[DATA / "coaches.json"] = coaches.table(by_season, coordinators)
        output[DATA / "weather.json"] = stored | {"games": dict(sorted(known.items()))}
        error = forecast_error or current["weather_error"]
        if error or stored["seasons"] != completed:
            weather_state |= {"state": "unavailable" if error else "partial", "error": error}
        output[DATA / "index.json"] = {
            "season": season, "through_week": current["through_week"], "history_seasons": completed,
            "players": len(players),
        }
        output[DATA / "facts.json"] = facts
        validate.check_output(players, current["teams"], index.get("players", 0))
    else:  # headlines are tagged from the rosters, so they wait too
        old = [s for s in previous_status["sources"] if s["id"] in ("news", "inactives")]
        statuses |= {s["id"]: s | {"state": "stale", "error": "waiting for the other sources"} for s in old}
    output[DATA / "status.json"] = {
        "season": season, "sources": list(statuses.values()), "probes": [weather_state, *([props_state] if frames else [])],
    }

    changed = [str(p.relative_to(DATA)) for p, content in output.items() if write_if_changed(p, content)]
    if frames:  # ratings read the files just written
        # Last season's live files would count twice once those games are in history.
        for path in (DATA / "players").glob("*/current.json"):
            if path.parent.name not in current["games"]:
                path.unlink()
        if history or not (DATA / "model.json").exists():
            from . import backtest  # refit once a season, and whenever history is rebuilt
            backtest.main()
        model = read_json(DATA / "model.json", {})
        rated = {"ratings.json": ratings.build(DATA, model, frames, this_week, read_json(DATA / "ratings.json", {}), lines.get(str(week)), now)}
        logs = {p: [g for g in games[p] if g["season"] == season] for p in current["games"]}
        rated["record.json"] = record.update(read_json(DATA / "record.json", {}), rated["ratings.json"], logs, frames["team_stats"], any(g["stage"] == "REG" for g in this_week["games"]))
        if frames["schedules"]["home_score"].null_count() == 0:
            rated["draft.json"] = draft.next_board(DATA, model, frames, season)
        changed += [name for name, content in rated.items() if write_if_changed(DATA / name, content)]
    for s in [*statuses.values(), *output[DATA / "status.json"]["probes"]]:
        print(f"{s['state']:<12}{s['label']}" + (f" ({s['error']})" if s["error"] else ""))
    print(f"{len(changed)} files changed: {', '.join(changed[:10])}")


if __name__ == "__main__":
    try:
        main()
    except validate.ValidationError as exc:
        sys.exit(f"VALIDATION FAILED, nothing written. {exc}")
