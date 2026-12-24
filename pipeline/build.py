"""Daily data build: python -m pipeline.build [--history]"""
import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import nflreadpy
import polars as pl
import requests

from . import matchups, sources, teams, transform, validate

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


def process(season: int, frames: dict) -> dict:
    """Everything derived from one season's raw data."""
    plays = teams.prepare(frames["pbp"], frames["ftn"], frames["participation"])
    snaps, unmatched = transform.map_snap_ids(frames["snaps"], frames["players"])
    logs = transform.game_logs(frames["stats"], snaps, frames["schedules"], transform.red_zone(plays))
    fantasy = logs.filter(pl.col("position").is_in(transform.SKILL))
    games = {}
    for kind, columns in transform.COLUMNS.items():
        games |= transform.rows_by_player(fantasy.filter((pl.col("position") == "K") == (kind == "K")), columns)
    return {
        "season": season, "games": games, "unmatched": unmatched, "coverage": teams.coverage_splits(plays),
        "injuries": transform.injury_rows(frames["injuries"]), "teams": teams.team_season(plays, logs, frames["schedules"]),
        "last_team": dict(fantasy.group_by("player_id", maintain_order=True).agg(pl.col("team").last()).rows()),
        "kickers": set(fantasy.filter(pl.col("position") == "K")["player_id"]),
        "through_week": logs["week"].max(),
    }


def process_past(season: int) -> dict:
    frames = load_season(season, {}, {}, live=False)
    if frames is None:
        raise ConnectionError(f"could not download the {season} season")
    return process(season, frames)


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


def player_index(ids: list[str], facts: dict, current: dict, frames: dict) -> list[dict]:
    """One searchable record per player, with current-season regular-season totals."""
    bios = {r["gsis_id"]: r for r in transform.with_position(frames["players"], "gsis_id").to_dicts()}
    roster = {r["gsis_id"]: r for r in frames["rosters"].filter(pl.col("gsis_id").is_not_null()).sort("week").to_dicts()}
    out = []
    for player_id in ids:
        bio, spot, fact = bios.get(player_id, {}), roster.get(player_id), facts.get(player_id, {})
        games = [g for g in game_dicts(player_file(player_id, [current])) if g["type"] == "REG"]
        points = {f: round(sum(g[f] for g in games), 2) for f in transform.POINTS}
        out.append({
            "id": player_id, "name": bio["display_name"], "position": bio["position"], "team": spot and spot["team"],
            "status": spot and spot["status"], "prev_team": fact.get("prev_team"),
            "first": fact.get("first", current["season"]), "last": current["season"] if player_id in current["games"] else fact["last"],
            "rookie_season": bio["rookie_season"], "birth_date": bio["birth_date"] and str(bio["birth_date"]),
            "height": bio["height"], "weight": bio["weight"], "college": bio["college_name"],
            "draft_year": bio["draft_year"], "draft_round": bio["draft_round"], "draft_pick": bio["draft_pick"],
            "games": len(games), **points,
            "snap_pct": matchups.mean(games, "snap_pct"), "target_share": matchups.mean(games, "target_share"),
        })
    return sorted(out, key=lambda p: (p["name"], p["id"]))


def as_table(records: list[dict]) -> dict:
    return {"columns": list(records[0]), "rows": [list(r.values()) for r in records]}


def probe_open_meteo() -> dict:
    """Phase 1 check that the weather API answers from GitHub's machines."""
    probe = {"id": "open_meteo", "label": "Open-Meteo forecast (connection test)"}
    try:
        r = requests.get(
            "https://api.open-meteo.com/v1/forecast", timeout=30,
            params={"latitude": 44.5, "longitude": -88.06, "hourly": "temperature_2m,wind_speed_10m", "forecast_days": 1},
        )
        r.raise_for_status()
        assert r.json()["hourly"]["temperature_2m"]
        return {**probe, "state": "ok", "error": None}
    except (requests.RequestException, AssertionError, KeyError, ValueError) as exc:
        code = getattr(getattr(exc, "response", None), "status_code", None)
        return {**probe, "state": "unavailable", "error": f"HTTP {code}" if code else type(exc).__name__}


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
    if frames:
        current = process(season, frames)
        history: dict[str, dict] = {}
        facts = read_json(DATA / "facts.json", {})  # what daily runs need to know about past seasons
        if args.history or index.get("history_seasons") != completed:
            try:
                with ThreadPoolExecutor(3) as pool:  # three seasons of play-by-play fit comfortably in memory
                    past = list(pool.map(process_past, completed))
            except ConnectionError as exc:
                sys.exit(f"{exc}; keeping the last good data")
            for player_id in sorted({p for s in past for p in s["games"]}):
                history[player_id] = player_file(player_id, past)
                played = [s for s in past if player_id in s["games"]]
                facts[player_id] = {
                    "first": played[0]["season"], "last": played[-1]["season"], "prev_team": played[-1]["last_team"][player_id],
                }
                output[DATA / "players" / player_id / "history.json"] = history[player_id]
            for s in past:
                output[DATA / "teams" / f"{s['season']}.json"] = s["teams"]
                output[DATA / "unmatched" / f"{s['season']}.json"] = s["unmatched"]

        def games_of(player_id: str) -> list[dict]:
            old = history.get(player_id) or read_json(DATA / "players" / player_id / "history.json", None)
            now = player_file(player_id, [current])
            return (game_dicts(old) if old else []) + game_dicts(now)

        players = player_index(sorted(set(facts) | set(current["games"])), facts, current, frames)
        for player_id in current["games"]:
            output[DATA / "players" / player_id / "current.json"] = player_file(player_id, [current])
        output[DATA / "players.json"] = as_table(players)
        output[DATA / "teams" / f"{season}.json"] = current["teams"]
        output[DATA / "unmatched" / f"{season}.json"] = current["unmatched"]
        output[DATA / "depth.json"] = matchups.depth_chart(frames["depth"])
        output[DATA / "week.json"] = matchups.build(frames["schedules"], frames["depth"], frames["injuries"], season, games_of)
        output[DATA / "index.json"] = {
            "season": season, "through_week": current["through_week"], "history_seasons": completed,
            "players": len(players),
        }
        output[DATA / "facts.json"] = facts
        validate.check_output(players, current["teams"], index.get("players", 0))
    output[DATA / "status.json"] = {
        "season": season, "sources": list(statuses.values()), "probes": [probe_open_meteo()],
    }

    changed = [str(p.relative_to(DATA)) for p, content in output.items() if write_if_changed(p, content)]
    for s in [*statuses.values(), *output[DATA / "status.json"]["probes"]]:
        print(f"{s['state']:<12}{s['label']}" + (f" ({s['error']})" if s["error"] else ""))
    print(f"{len(changed)} files changed: {', '.join(changed[:10])}")


if __name__ == "__main__":
    try:
        main()
    except validate.ValidationError as exc:
        sys.exit(f"VALIDATION FAILED, nothing written. {exc}")
