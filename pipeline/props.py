"""Player prop lines from ESPN's public odds data, which needs no key. ESPN lists DraftKings, and ESPN BET before December 2025.

`python -m pipeline.props 2024 2025` downloads past seasons once. Daily runs only read this week's games that have not kicked off.
Files hold {week: {gsis_id: {stat: [opening line, latest line]}}}. The backtest uses opening lines, which cannot reflect the game.
"""
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import requests

URL = "https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/{0}/competitions/{0}/odds/{1}/propBets"
DRAFTKINGS, ESPN_BET = 100, 58
TYPES = {"Total Passing Yards": "pass_yds", "Total Passing Touchdowns": "pass_td", "Total Rushing Yards": "rush_yds", "Total Receiving Yards": "rec_yds", "Total Receptions": "rec"}
HIGHEST = {"pass_yds": 500, "pass_td": 6, "rush_yds": 250, "rec_yds": 250, "rec": 20}


def main_line(offers: list[dict], stat: str) -> float | None:
    """The standard line. ESPN BET also listed alternates, so take the one priced closest to even on both sides."""
    seen: dict = defaultdict(lambda: {"count": 0})
    for o in offers:
        try:
            line = float(str(o["target"].get("value", o["target"].get("displayValue"))).strip("+"))
        except (KeyError, TypeError, ValueError):
            continue
        seen[line]["count"] += 1
        seen[line] |= {k: o[k]["decimal"] for k in ("over", "under") if (o.get(k) or {}).get("decimal")}
    priced = {n: s for n, s in seen.items() if "over" in s and "under" in s}
    if priced:
        line = min(priced, key=lambda n: abs(1 / priced[n]["over"] - 1 / priced[n]["under"]))
    elif len(seen) == 1 and next(iter(seen.values()))["count"] >= 2:  # DraftKings: one over and one under, no prices
        line = next(iter(seen))
    else:
        return None
    return line if 0 < line <= HIGHEST[stat] and line % 1 == 0.5 else None


def parse(items: list[dict]) -> dict[str, dict[str, list]]:
    """ESPN player ID -> stat -> [opening, latest]."""
    offers = defaultdict(list)
    for i in items:
        stat = TYPES.get(i["type"]["name"].removesuffix(" (incl. overtime)"))
        if stat and "athlete" in i:
            offers[i["athlete"]["$ref"].split("athletes/")[1].split("?")[0], stat].append(i)
    out: dict = defaultdict(dict)
    for (player, stat), listed in offers.items():
        opening, latest = (main_line([i.get(k) or {} for i in listed], stat) for k in ("open", "current"))
        if opening or latest:
            out[player][stat] = [opening or latest, latest or opening]
    return dict(out)


def download(event: str, day: str) -> list[dict]:
    items, page, pages = [], 1, 1
    while page <= pages:
        r = requests.get(URL.format(event, DRAFTKINGS if day >= "2025-12-01" else ESPN_BET), params={"limit": 1000, "page": page}, timeout=30)
        if r.status_code == 404:  # nothing listed yet
            return []
        r.raise_for_status()
        items += r.json()["items"]
        page, pages = page + 1, r.json()["pageCount"]
    return items


def update(stored: dict, games: list[dict], ids: dict[str, str]) -> tuple[dict, list[str], str | None]:
    """Read these games and merge them in. Returns (weeks, ESPN IDs without a match, error). A failed game keeps its stored lines."""
    def one(game):
        try:
            return parse(download(game["espn"], str(game["gameday"]))), None
        except (requests.RequestException, KeyError, TypeError, ValueError) as exc:
            return {}, type(exc).__name__

    with ThreadPoolExecutor(4) as pool:
        found = list(pool.map(one, games))
    weeks, unmatched = {w: {p: dict(s) for p, s in players.items()} for w, players in stored.items()}, set()
    for game, (lines, _) in zip(games, found):
        week = weeks.setdefault(str(game["week"]), {}) if lines else {}
        for player, stats in lines.items():
            if player not in ids:
                unmatched.add(player)
                continue
            old = week.get(ids[player], {})  # the first line seen stays the opening line
            week[ids[player]] = {k: [old[k][0] if k in old else v[0], v[1]] for k, v in stats.items()}
    errors = [e for _, e in found if e]
    order = sorted(weeks, key=int)
    return {w: dict(sorted(weeks[w].items())) for w in order}, sorted(unmatched), f"{len(errors)} of {len(games)} games failed: {errors[0]}" if errors else None


def upcoming(schedule: list[dict], week_games: list[dict], now: datetime) -> list[dict]:
    waiting = {g["id"] for g in week_games if g["home_score"] is None and datetime.fromisoformat(g["kickoff"]) > now}
    return [g for g in schedule if g["game_id"] in waiting and g["game_type"] == "REG"]


def espn_ids(players) -> dict[str, str]:
    return {str(e): g for e, g in players.select("espn_id", "gsis_id").rows() if e and g}


if __name__ == "__main__":
    import nflreadpy

    from . import build

    ids = espn_ids(nflreadpy.load_players())
    for season in map(int, sys.argv[1:]):
        path = build.DATA / "props" / f"{season}.json"
        games = [g for g in nflreadpy.load_schedules([season]).to_dicts() if g["game_type"] == "REG" and g["home_score"] is not None]
        weeks, unmatched, error = update(build.read_json(path, {}), games, ids)
        build.write_if_changed(path, weeks)
        print(season, sum(map(len, weeks.values())), "player weeks,", len(unmatched), "unmatched,", error or "no errors")
