"""Players ruled out by their teams, from ESPN's public injury list, which needs no key.

Teams name inactive players 90 minutes before kickoff. ESPN had Tank Dell and Will Shipley 85 minutes before a game on
December 24, 2026. Outside that window ESPN's list also holds its own guesses, so `apply` uses it only from 100 minutes
before a kickoff until the kickoff.

Coaches often rule a player out days before the league report gives game statuses. `ruled_out` accepts that early only
when ESPN lists him Out and its entry says so plainly for this week's game.

`python pipeline/inactives.py` prints whether a game is that close, for the workflow. It must need only the standard library.
"""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries"
WINDOW = timedelta(minutes=100)
MAY_PLAY = ("Questionable", "Doubtful", None)
RULED_OUT = re.compile(r"\b(?:(?:has|have|had|was|is) (?:already |officially )?(?:been )?(?:ruled|declared) out|(?:has|have) (?:already |officially )?ruled out|won['’]t play|will not play|officially listed as out)\b", re.I)
HEDGED = re.compile(r"\b(?:if|unless|could|may|might|likely|unlikely|expect\w*|probabl[ey]|believe\w*|hasn['’]t|not (?:yet )?(?:been )?ruled|remainder|rest of)\b", re.I)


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
            "status": i["status"], "comment": i.get("shortComment") or "", "date": datetime.fromisoformat(i["date"]),
        })
    return out


def ruled_out(week: dict, listed: list[dict] | None, ids: dict[str, str], team_of: dict[str, str], names: dict, previous: dict, now: datetime) -> list[str]:
    """Mark players Out once their team has ruled them out of this week's game. The league's own status always wins.

    `names` gives each team's (nicknames, city). A ruling stands while ESPN still lists him Out, or can't be read (`listed` is None).
    Returns when each new ruling was reported.
    """
    same = (previous.get("season"), previous.get("week")) == (week["season"], week["week"])
    stood = {r["id"]: r for rows in previous.get("injuries", {}).values() for r in rows if r.get("by") == "team"} if same else {}
    espn = {ids[i["espn"]]: i for i in listed or [] if i["espn"] in ids and i["status"] == "Out"}
    dates = []
    for game in week["games"]:
        if started(game, now):
            continue
        kickoff = datetime.fromisoformat(game["kickoff"])
        for team, other in ((game["home"], game["away"]), (game["away"], game["home"])):
            this_game = re.compile(rf"\b(?:{names[other][0]}|{re.escape(names[other][1])}|Week {week['week']})\b")
            report = {r["id"]: r for r in week["injuries"].get(team, [])}
            for p in {*espn, *(stood if listed is None else stood.keys() & espn.keys())}:
                i = espn.get(p)
                said = i and i["date"] >= kickoff - timedelta(days=7) and RULED_OUT.search(i["comment"]) and this_game.search(i["comment"]) and not HEDGED.search(i["comment"])
                if team_of.get(p) != team or not (said or p in stood) or report.get(p, {}).get("status"):
                    continue
                known = i or stood[p]
                report[p] = report.get(p, {"id": p, "name": known["name"], "position": known["position"], "injury": None, "practice": None}) | {"status": "Out", "by": "team"}
                if said:
                    dates.append(i["date"].astimezone(timezone.utc).isoformat())
            if report:
                week["injuries"][team] = sorted(report.values(), key=lambda r: r["name"])
    return dates


def apply(week: dict, listed: list[dict], ids: dict[str, str], team_of: dict[str, str], now: datetime) -> list[str]:
    """Write the inactives of games about to start into this week's report. Returns players without an ID match."""
    unmatched = sorted({f"{i['name']} ({i['position']})" for i in listed if i["status"] == "Out" and i["espn"] not in ids})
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
    return unmatched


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
