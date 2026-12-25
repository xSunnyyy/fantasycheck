"""Players who are out, from ESPN's public injury list, which needs no key.

Teams name inactive players 90 minutes before kickoff. ESPN had Tank Dell and Will Shipley 85 minutes before a game on
December 24, 2026. Outside that window ESPN's list also holds its own guesses, so `apply` uses it only from 100 minutes
before a kickoff until the kickoff.

The league report gives no game status until about two days before kickoff, so until then `listed_out` marks everyone
ESPN lists as Out, as the owner asked. The league's status replaces it as soon as there is one.

`python pipeline/inactives.py` prints whether a game is that close, for the workflow. It must need only the standard library.
"""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries"
WINDOW = timedelta(minutes=100)
MAY_PLAY = ("Questionable", "Doubtful", None)


def started(game: dict, now: datetime) -> bool:
    return game["home_score"] is not None or (game["time_known"] and datetime.fromisoformat(game["kickoff"]) <= now)


def due(games: list[dict], now: datetime) -> list[dict]:
    return [g for g in games if g["time_known"] and not started(g, now) and datetime.fromisoformat(g["kickoff"]) - now <= WINDOW]


def download() -> list[dict]:
    """[{espn, name, position, status, date}]"""
    import requests

    r = requests.get(URL, timeout=30)
    r.raise_for_status()
    out = []
    for i in (i for team in r.json()["injuries"] for i in team["injuries"]):
        found = re.search(r"/id/(\d+)", " ".join(link.get("href", "") for link in i["athlete"].get("links", [])))
        out.append({
            "espn": found and found[1], "name": i["athlete"].get("displayName"), "position": (i["athlete"].get("position") or {}).get("abbreviation"),
            "status": i["status"], "date": datetime.fromisoformat(i["date"]),
        })
    return out


def unmatched(listed: list[dict], ids: dict[str, str]) -> list[str]:
    return sorted({f"{i['name']} ({i['position']})" for i in listed if i["status"] == "Out" and i["espn"] not in ids})


def listed_out(week: dict, listed: list[dict] | None, ids: dict[str, str], team_of: dict[str, str], previous: dict, now: datetime) -> None:
    """Mark everyone ESPN lists as Out, unless the league has given him a status. If ESPN can't be read (`listed` is None), its last list for this week stands."""
    if listed is None:
        same = (previous.get("season"), previous.get("week")) == (week["season"], week["week"])
        out = {r["id"]: r for rows in previous["injuries"].values() for r in rows if r.get("by") == "espn"} if same else {}
    else:
        out = {ids[i["espn"]]: i for i in listed if i["espn"] in ids and i["status"] == "Out"}
    for game in week["games"]:
        if started(game, now):
            continue
        for team in (game["home"], game["away"]):
            report = {r["id"]: r for r in week["injuries"].get(team, [])}
            for p, i in out.items():
                if team_of.get(p) == team and not report.get(p, {}).get("status"):
                    report[p] = report.get(p, {"id": p, "name": i["name"], "position": i["position"], "injury": None, "practice": None}) | {"status": "Out", "by": "espn"}
            if report:
                week["injuries"][team] = sorted(report.values(), key=lambda r: r["name"])


def apply(week: dict, listed: list[dict], ids: dict[str, str], team_of: dict[str, str], now: datetime) -> None:
    """Write the inactives of games about to start into this week's report."""
    known = [(ids[i["espn"]], i) for i in listed if i["espn"] in ids]
    for game in due(week["games"], now):
        opened = datetime.fromisoformat(game["kickoff"]) - WINDOW
        for team in (game["home"], game["away"]):
            mine = {p: i for p, i in known if team_of.get(p) == team}
            posted = [i["date"] for i in mine.values() if i["status"] == "Out" and i["date"] >= opened]
            if not posted:  # this team's list is not in yet, so everything here is older news
                continue
            game["inactives"] = max(game.get("inactives") or "", max(posted).astimezone(timezone.utc).isoformat())
            report = {r["id"]: r for r in week["injuries"].get(team, [])}
            for p, i in mine.items():
                if i["status"] == "Out":
                    report.setdefault(p, {"id": p, "name": i["name"], "position": i["position"], "injury": None, "practice": None})["status"] = "Out"
                elif i["status"] == "Active" and p in report and report[p]["status"] in MAY_PLAY:
                    report[p] = report[p] | {"status": "Active"}
            week["injuries"][team] = sorted(report.values(), key=lambda r: r["name"])


def keep_started(week: dict, previous: dict, now: datetime) -> None:
    """Once a game starts, its report stays as it was at kickoff."""
    if (previous.get("season"), previous.get("week")) != (week["season"], week["week"]):
        return
    old = {g["id"]: g for g in previous["games"]}
    for game in week["games"]:
        if started(game, now) and game["id"] in old:
            game["inactives"] = old[game["id"]].get("inactives")
            for team in (game["home"], game["away"]):
                week["injuries"].pop(team, None)
                if team in previous["injuries"]:
                    week["injuries"][team] = previous["injuries"][team]


if __name__ == "__main__":
    path = Path(__file__).parent.parent / "public" / "data" / "week.json"
    print(f"due={'true' if due(json.loads(path.read_text())['games'], datetime.now(timezone.utc)) else 'false'}")
