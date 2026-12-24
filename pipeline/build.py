"""Daily data build: python -m pipeline.build [--history]"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

import nflreadpy
import polars as pl
import requests

from . import sources, transform, validate

DATA = Path(__file__).parent.parent / "public" / "data"
FIRST_SEASON = 2025  # Phase 2 moves this to 2016.
# Phase 1 sample. Phase 2 replaces this with every fantasy-relevant player.
SAMPLE = {
    "00-0034857": "Josh Allen",
    "00-0033280": "Christian McCaffrey",
    "00-0038542": "Bijan Robinson",
    "00-0040122": "Ashton Jeanty",
    "00-0039075": "Puka Nacua",
    "00-0034960": "Jakobi Meyers",
    "00-0037744": "Trey McBride",
    "00-0040128": "Tyler Warren",
}


def read_json(path: Path, default):
    return json.loads(path.read_text()) if path.exists() else default


def write_if_changed(path: Path, content) -> bool:
    text = json.dumps(content, separators=(",", ":"), ensure_ascii=False, allow_nan=False) + "\n"
    if path.exists() and path.read_text() == text:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return True


def load_season(season: int, previous: dict, statuses: dict) -> dict[str, pl.DataFrame] | None:
    """Fetch and validate one season. None means a source is down with no cached copy."""
    frames, fresh = {}, set()
    for source, (label, _, _) in sources.SOURCES.items():
        frame, error = sources.fetch(source, season)
        old = previous.get(source, {})
        # Row counts are only comparable within the same season.
        old_rows = old.get("rows") if old.get("season") == season else None
        if frame is not None:
            validate.check_frame(source, frame, old_rows)
            frames[source] = frame
        if error is None:
            fresh.add(source)
        updated = sources.source_updated(source) if error is None else None
        statuses[source] = {
            "id": source, "label": label, "season": season,
            "state": "ok" if error is None else "stale",
            "rows": frame.height if frame is not None else old_rows,
            # Never blank out a known time because the timestamp file was briefly unreadable.
            "updated": updated or old.get("updated"),
            "error": error,
        }
    if len(frames) < len(sources.SOURCES):
        return None
    validate.check_teams_reported(frames["stats"], frames["schedules"], date.today())
    for source in fresh:
        sources.save_cache(source, season, frames[source])
    return frames


def season_logs(frames: dict[str, pl.DataFrame]) -> tuple[pl.DataFrame, list[dict]]:
    snaps, unmatched = transform.map_snap_ids(frames["snaps"], frames["players"])
    return transform.game_logs(frames["stats"], snaps, frames["schedules"]), unmatched


def roster_entry(rosters: pl.DataFrame, player_id: str, old: dict) -> dict:
    row = rosters.filter(pl.col("gsis_id") == player_id).sort("week").tail(1).to_dicts()
    if not row:
        return {**old, "id": player_id, "name": old.get("name", SAMPLE[player_id]), "team": None}
    r = row[0]
    return {
        "id": player_id, "name": r["full_name"], "position": r["position"], "team": r["team"],
        "birth_date": str(r["birth_date"]) if r["birth_date"] else None,
        "rookie_season": r["rookie_year"], "roster_status": r["status"],
    }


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
    old_players = {p["id"]: p for p in index.get("players", [])}
    season = nflreadpy.get_current_season()
    completed = list(range(FIRST_SEASON, season))
    output: dict[Path, object] = {}  # nothing is written until every check has passed

    statuses: dict[str, dict] = {}
    frames = load_season(season, {s["id"]: s for s in previous_status["sources"]}, statuses)
    if frames:
        logs, unmatched = season_logs(frames)
        players = [roster_entry(frames["rosters"], p, old_players.get(p, {})) for p in SAMPLE]
        for p in SAMPLE:
            output[DATA / "players" / p / "current.json"] = {"season": season, **transform.player_games(logs, p)}
        output[DATA / "unmatched" / f"{season}.json"] = unmatched

        history_seasons = index.get("history_seasons", [])
        if args.history or history_seasons != completed or set(SAMPLE) != set(old_players):
            history: dict[str, dict] = {p: {} for p in SAMPLE}
            for past in completed:
                past_frames = load_season(past, {}, {})
                if past_frames is None:
                    sys.exit(f"Could not download the {past} season; keeping the last good data")
                past_logs, past_unmatched = season_logs(past_frames)
                output[DATA / "unmatched" / f"{past}.json"] = past_unmatched
                for p in SAMPLE:
                    history[p][str(past)] = transform.player_games(past_logs, p)
            for p, seasons in history.items():
                output[DATA / "players" / p / "history.json"] = seasons
            history_seasons = completed
        output[DATA / "index.json"] = {
            "season": season, "through_week": logs["week"].max(), "history_seasons": history_seasons, "players": players,
        }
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
