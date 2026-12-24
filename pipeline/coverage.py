"""Measure what each source really covers: python -m pipeline.coverage

Slow (about 1 GB of downloads), so it runs by hand rather than daily.
"""
import re
import time
from concurrent.futures import ThreadPoolExecutor

from . import build, sources  # sources sets the nflreadpy options, so import it first

import nflreadpy as nfl
import polars as pl
import requests

FIRST = 2016
FEEDS = {
    "ESPN": "https://www.espn.com/espn/rss/nfl/news",
    "CBS Sports": "https://www.cbssports.com/rss/headlines/nfl/",
    "Yahoo Sports": "https://sports.yahoo.com/nfl/rss/",
    "ProFootballTalk": "https://profootballtalk.nbcsports.com/feed/",
    "RotoWire": "https://www.rotowire.com/rss/news.php?sport=NFL",
    "Pro Football Rumors": "https://www.profootballrumors.com/feed",
    "NFL Trade Rumors": "https://nfltraderumors.co/feed/",
    "RotoBaller": "https://www.rotoballer.com/feed",
    "The Athletic": "https://www.nytimes.com/athletic/rss/nfl/",
    "SB Nation": "https://www.sbnation.com/rss/nfl/index.xml",
}
BY_SEASON = {
    "Play-by-play": nfl.load_pbp, "Weekly player stats": nfl.load_player_stats, "Weekly rosters": nfl.load_rosters_weekly,
    "Snap counts": nfl.load_snap_counts, "Depth charts": nfl.load_depth_charts, "Injury reports": nfl.load_injuries,
    "Participation": nfl.load_participation, "FTN charting": nfl.load_ftn_charting,
}
ALL_SEASONS = {
    "Next Gen Stats, passing": lambda: nfl.load_nextgen_stats(True, "passing"),
    "Next Gen Stats, rushing": lambda: nfl.load_nextgen_stats(True, "rushing"),
    "Next Gen Stats, receiving": lambda: nfl.load_nextgen_stats(True, "receiving"),
    "Schedule and results": lambda: nfl.load_schedules(True), "Draft picks": lambda: nfl.load_draft_picks(True),
    "Combine": lambda: nfl.load_combine(True), "Trades": nfl.load_trades,
}
FIELDS = {
    "Offensive personnel": "offense_personnel", "Formation": "offense_formation", "Defenders in box": "defenders_in_box",
    "Pressure": "was_pressure", "Man or zone": "defense_man_zone_type", "Coverage type": "defense_coverage_type",
}


def attempt(function, *args):
    for wait in (2, 0):
        try:
            return function(*args)
        except Exception as exc:  # a missing season is a finding, not a crash
            print(f"  missing: {args} {str(exc)[:100]}")
            time.sleep(wait)
    return None


def filled(frame: pl.DataFrame, column: str) -> int:
    text = pl.col(column).cast(pl.String)
    return frame.filter(text.is_not_null() & (text != "")).height


def adp_count(season: int) -> int:
    r = requests.get(f"https://fantasyfootballcalculator.com/api/v1/adp/ppr?teams=12&year={season}", timeout=30)
    time.sleep(1)
    return len(r.json().get("players", []))


def feed_items(url: str) -> int:
    r = requests.get(url, timeout=30, headers={"User-Agent": "Mozilla/5.0 (compatible; rss-reader)"})
    r.raise_for_status()
    return len(re.findall(r"<(?:item|entry)[ >]", r.text))


def main() -> None:
    season = nfl.get_current_season()
    seasons = list(range(FIRST, season + 1))
    rows: dict[str, dict] = {}
    fields: dict[str, dict] = {label: {} for label in FIELDS}

    def measure(job):
        label, year = job
        frame = attempt(BY_SEASON[label], year)
        if frame is None:
            return label, year, None, {}
        found = {f: round(100 * filled(frame, c) / frame.height) for f, c in FIELDS.items()} if label == "Participation" else {}
        return label, year, frame.height, found

    # Four at once keeps play-by-play (about 100 MB a season) well inside memory.
    with ThreadPoolExecutor(4) as pool:
        for label, year, count, found in pool.map(measure, [(s, y) for s in BY_SEASON for y in seasons]):
            rows.setdefault(label, {})[str(year)] = count
            for field, percent in found.items():
                fields[field][str(year)] = percent

    for label, loader in ALL_SEASONS.items():
        frame = attempt(loader)
        counts = dict(frame.group_by("season").len().rows()) if frame is not None else {}
        rows[label] = {str(y): counts.get(y) for y in seasons}
        if label == "Schedule and results" and frame is not None:
            played = frame.filter(pl.col("roof").is_in(["outdoors", "open"]) & pl.col("home_score").is_not_null())
            fields["Outdoor game temperature"] = {
                str(y): round(100 * filled(g, "temp") / g.height)
                for y in seasons if (g := played.filter(pl.col("season") == y)).height
            }
    rows["Average draft position (PPR)"] = {str(y): attempt(adp_count, y) or None for y in seasons}

    output = {
        "measured": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "seasons": seasons,
        "rows": rows, "fields": fields, "feeds": {name: attempt(feed_items, url) for name, url in FEEDS.items()},
    }
    build.write_if_changed(build.DATA / "coverage.json", output)
    print(f"Measured {len(rows)} sources, {len(fields)} fields, {len(FEEDS)} feeds")


if __name__ == "__main__":
    main()
