"""Download nflverse data, falling back to the last cached copy when a source is down."""
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ.setdefault("NFLREADPY_CACHE", "off")
os.environ.setdefault("NFLREADPY_VERBOSE", "false")

import nflreadpy
import polars as pl
import requests

CACHE = Path(__file__).parent.parent / ".cache"
RELEASES = "https://github.com/nflverse/nflverse-data/releases/download"

# Relocated teams appear under both codes depending on the source. Everything uses the current one.
TEAM_CODES = {"OAK": "LV", "SD": "LAC", "STL": "LA"}
TEAM_COLUMNS = ["team", "opponent", "opponent_team", "club_code", "home_team", "away_team", "posteam", "defteam", "gave", "received"]

# id -> (label, nflverse release tag, loader taking a season)
SOURCES = {
    "stats": ("Weekly player stats", "stats_player", nflreadpy.load_player_stats),
    "team_stats": ("Weekly team stats", "stats_team", lambda s: nflreadpy.load_team_stats([s - 1, s])),  # last season too, for defense averages
    "snaps": ("Snap counts", "snap_counts", nflreadpy.load_snap_counts),
    "rosters": ("Rosters", "rosters", nflreadpy.load_rosters),
    "schedules": ("Schedule and results", "schedules", nflreadpy.load_schedules),
    "players": ("Player IDs", "players", lambda _: nflreadpy.load_players()),
    "pbp": ("Play-by-play", "pbp", nflreadpy.load_pbp),
    "injuries": ("Injury reports", "injuries", nflreadpy.load_injuries),
    "depth": ("Depth charts", "depth_charts", nflreadpy.load_depth_charts),
    "ftn": ("FTN charting", "ftn_charting", nflreadpy.load_ftn_charting),
    "trades": ("Trades", "trades", lambda _: nflreadpy.load_trades()),
    "participation": ("Participation", "pbp_participation", nflreadpy.load_participation),
}
# These may legitimately not exist yet. The value is the first season they cover.
OPTIONAL = {"injuries": 2016, "depth": 2016, "ftn": 2022, "participation": 2016}


def parse_timestamp(text: str) -> str:
    """'2026-12-24 05:03:03 EST' -> UTC ISO time."""
    stamp, zone = text.rsplit(" ", 1)
    offset = {"EST": -5, "EDT": -4, "UTC": 0}[zone]
    local = datetime.fromisoformat(stamp).replace(tzinfo=timezone(timedelta(hours=offset)))
    return local.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def source_updated(source: str) -> str | None:
    """When nflverse last published this source, or None if it cannot be read."""
    try:
        r = requests.get(f"{RELEASES}/{SOURCES[source][1]}/timestamp.json", timeout=30)
        r.raise_for_status()
        return parse_timestamp(r.json()["last_updated"])
    except (requests.RequestException, KeyError, ValueError):
        return None


def fetch(source: str, season: int, loader=None, cache: Path = CACHE):
    """Return (frame or None, error or None). An error with a frame means a cached copy was used."""
    path = cache / f"{source}_{season}.parquet"
    try:
        frame = (loader or SOURCES[source][2])(season)
        if frame.is_empty():
            raise ValueError("source returned no rows")
        frame = frame.with_columns(pl.col(c).replace(TEAM_CODES) for c in TEAM_COLUMNS if c in frame.columns)
    except Exception as exc:  # any download or parse failure means "stale", never a crash
        error = f"{type(exc).__name__}: {exc}"[:200]
        return (pl.read_parquet(path) if path.exists() else None), error
    return frame, None


def save_cache(source: str, season: int, frame: pl.DataFrame, cache: Path = CACHE) -> None:
    """Call only after validation, so the cache always holds good data."""
    cache.mkdir(exist_ok=True)
    frame.write_parquet(cache / f"{source}_{season}.parquet")
