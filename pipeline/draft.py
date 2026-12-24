"""Draft board: full-season projections from what is known before a season starts."""
import math
from collections import defaultdict

import numpy as np
import polars as pl
import requests

from . import news, ratings
from .ratings import FORMATS, POSITIONS, position_group

UNDRAFTED = 220  # stands in for the ADP of someone nobody drafts
ADP = {"std": "standard", "half": "half-ppr", "ppr": "ppr", "superflex": "2qb"}  # Fantasy Football Calculator's names
TEAMS = {"LAR": "LA"}
ALIASES = {"Hollywood Brown": "Marquise Brown", "Joshua Palmer": "Josh Palmer"}  # checked by hand
REGULARS = {"QB": 32, "RB": 60, "WR": 75, "TE": 30}
FULL_SEASON = 15  # games a drafted player typically plays, used to turn an average into a total

GROUPS = {
    "production": ["long_avg", "season_avg", "last_total"],
    "late_form": ["form"],
    "games_played": ["games_last"],
    "role": ["opportunity", "snap_share", "red_zone", "air_share"],
    "efficiency": ["yards_per_opportunity", "touchdown_rate"],
    "age": ["age_over"],
    "team_change": ["new_team"],
    "coaching_change": ["new_coach"],
    "vacated_work": ["vacated"],
    "team_scoring": ["team_points"],
    "draft_slot": ["draft_slot"],
    "market": ["market"],
}


def columns(groups: list[str], scoring: str) -> list[str]:
    return [f"{c}_{scoring}" if c in ("long_avg", "season_avg", "last_total", "form") else c for g in groups for c in GROUPS[g]]


def download_adp(season: int, scoring: str) -> list[dict]:
    r = requests.get(f"https://fantasyfootballcalculator.com/api/v1/adp/{ADP[scoring]}", params={"teams": 12, "year": season}, timeout=30)
    r.raise_for_status()
    return r.json().get("players") or []


def match_adp(listed: list[dict], people: dict[str, dict], teams: dict[str, str]) -> tuple[dict[str, float], list[dict]]:
    """The source has no shared ID, so a name must also match on position, and on team when two players share both."""
    names = defaultdict(set)
    for p in teams:
        b = people.get(p)
        for first in {b["football_name"], b["common_first_name"]} if b else ():
            if first:
                names[news.name_key(f"{first} {b['last_name']}")].add(p)
        if b:
            names[news.name_key(b["display_name"])].add(p)
    out, missed = {}, []
    for r in listed:
        position = {"PK": "K", "DEF": "DST"}.get(r["position"], r["position"])
        team = TEAMS.get(r["team"], r["team"])
        if position == "DST":
            out[f"DST-{team}"] = r["adp"]
            continue
        found = [p for p in names[news.name_key(ALIASES.get(r["name"], r["name"]))] if position_group(people[p]["position"]) == position]
        if len(found) > 1:
            found = [p for p in found if teams[p] == team]
        if len(found) == 1:
            out[found[0]] = r["adp"]
        else:
            missed.append({"name": r["name"], "position": position, "team": team, "adp": r["adp"]})
    return out, missed


def total(games: list[dict], season: int) -> tuple[list[float], int]:
    rows = [g for g in games if g["season"] == season and g["type"] == "REG"]
    return [round(sum(g[f] for g in rows), 2) for f in FORMATS], len(rows)


def rows(panel: ratings.Panel, season: int, teams: dict[str, str], people: dict[str, dict], adp: dict[str, dict], schedule: list[dict]) -> list[dict]:
    """Inputs for everyone worth drafting. `teams` says who was where before week 1. Only earlier seasons are read."""
    lost = defaultdict(lambda: [0, 0])  # last season's targets and carries by players no longer on the team
    for p, d in panel.players.items():
        for g in d["games"]:
            if g["season"] == season - 1 and g["type"] == "REG":
                for kind in ("targets", "carries"):
                    if g.get(kind):
                        lost[g["team"], kind][1] += g[kind]
                        lost[g["team"], kind][0] += g[kind] if teams.get(p) != g["team"] else 0
    scored = defaultdict(list)
    for g in schedule:
        if g["season"] == season - 1 and g["game_type"] == "REG" and g["home_score"] is not None:
            scored[g["home_team"]].append(g["home_score"])
            scored[g["away_team"]].append(g["away_score"])
    wanted = {p for listed in adp.values() for p in listed if p in teams}
    for position, count in REGULARS.items():
        regulars = [p for p, d in panel.players.items() if position_group(d["position"]) == position and p in teams and total(d["games"], season - 1)[1]]
        wanted |= set(sorted(regulars, key=lambda p: -total(panel.players[p]["games"], season - 1)[0][2])[:count])
    wanted |= {p for p in teams if p in people and people[p]["draft_year"] == season and (people[p]["draft_round"] or 9) <= 4}
    out = []
    for p in sorted(wanted):
        b, team = people[p], teams[p]
        if p not in panel.players:
            panel.players[p] = {"name": b["display_name"], "position": b["position"], "birth_date": b["birth_date"] and str(b["birth_date"]),
                                "draft_pick": b["draft_pick"], "games": [], "injuries": {}, "man_edge": {}}
            panel.keys[p] = []
        d = panel.players[p]
        position = position_group(d["position"])
        if position not in POSITIONS:
            continue
        f = panel.features(p, (season, 1), team, None, set())
        last, games = total(panel.before(p, (season, 1)), season - 1)
        gone, all_ = lost[team, "carries" if position in ("QB", "RB") else "targets"]
        out.append(f | {f"last_total_{s}": v for s, v in zip(FORMATS, last)} | {
            "id": p, "name": d["name"], "position": position, "team": team, "season": season, "games_last": games,
            "rookie": not panel.before(p, (season, 1)) and b["rookie_season"] == season,
            "vacated": gone / all_ if all_ else 0.3, "team_points": float(np.mean(scored[team])) if scored[team] else 22.5,
            "pick": math.log(b["draft_pick"] or 260), "adp": {s: listed.get(p) for s, listed in adp.items()}, "market": math.log(adp.get("ppr", {}).get(p) or UNDRAFTED),
        })
    return out


def project(model: dict, row: dict) -> list[float]:
    if row["rookie"]:
        return [float(ratings.predict(model["rookies"][s], [row])[0]) for s in FORMATS]
    if model["use"] != "model":
        return [baseline(row, model["use"], s) for s in FORMATS]
    return [float(ratings.predict(model["fits"][s], [row])[0]) for s in FORMATS]


def baseline(row: dict, name: str, scoring: str) -> float:
    return row[f"{name}_{scoring}"] * (1 if name == "last_total" else FULL_SEASON)


def why(model: dict, row: dict) -> str:
    if row["rookie"]:
        return "Rookie: from " + ("ADP" if "market" in model["rookies"]["half"]["names"] else "NFL draft position") + " only"
    text = [f"{row['last_total_half']:.0f} points in {row['games_last']} games last season"] if row["games_last"] else ["Did not play last season"]
    if row["new_team"]:
        text.append("new team")
    if row["age_over"]:
        text.append("past the usual age of decline")
    return ", ".join(text)


def simple(kind: str, past: dict[str, list[tuple]], names: dict[str, tuple], season: int, model: dict, adp: dict) -> list[dict]:
    """Kickers and defenses: last season's average, pulled toward the league's by as much as past seasons justify."""
    out = []
    for p, (name, team) in names.items():
        last = [v for k, v in past.get(p, []) if k[0] == season - 1]
        if not last and not any(p in listed for listed in adp.values()):
            continue
        average = sum(last) / len(last) if last else model["league"]
        points = (model["league"] + model["keep"] * (average - model["league"])) * 17
        out.append({
            "id": p, "name": name, "position": kind, "team": team, "rookie": False, "points": [round(points, 1)] * 3,
            "low": [round(points + model["low"], 1)] * 3, "high": [round(points + model["high"], 1)] * 3,
            "adp": {s: listed.get(p) for s, listed in adp.items()}, "why": f"{average:.1f} points a game last season" if last else "No games last season",
        })
    return sorted(out, key=lambda r: -r["points"][0])[:32]


def board(model: dict, inputs: list[dict], extra: list[dict], season: int, missed: list[dict]) -> dict:
    """Before drafts open there is no ADP, so the version fitted without it is used."""
    kind = "draft" if any(r["adp"].get("ppr") for r in inputs) else "draft_early"
    out = []
    for row in inputs:
        if kind == "draft" and not row["adp"]["ppr"]:
            continue  # nobody drafts them, and without an ADP there is nothing to go on
        m = model[kind][row["position"]]
        points = project(m, row)
        spread = m["rookie_range"] if row["rookie"] else None
        bounds = [ratings.low_high((spread or m["ranges"])[s], v) for s, v in zip(FORMATS, points)]
        out.append({
            "id": row["id"], "name": row["name"], "position": row["position"], "team": row["team"], "rookie": row["rookie"],
            "points": [round(v, 1) for v in points], "low": [round(a, 1) for a, _ in bounds], "high": [round(b, 1) for _, b in bounds],
            "adp": row["adp"], "why": why(m, row),
        })
    return {"season": season, "model": kind, "uses": {q: model[kind][q]["used"] for q in POSITIONS}, "rows": sorted(out + extra, key=lambda r: (-r["points"][1], r["id"])), "unmatched": missed}


def next_board(data, model: dict, frames: dict, season: int) -> dict:
    """The board for the season after this one, built once every game has been played."""
    schedule = frames["schedules"].to_dicts()
    panel = ratings.load_panel(data, schedule)
    people = {r["gsis_id"]: r for r in frames["players"].filter(pl.col("gsis_id").is_not_null()).to_dicts()}
    teams = {p: r["latest_team"] for p, r in people.items() if r["latest_team"] and (r["last_season"] == season or r["draft_year"] == season + 1)}
    adp, missed = {}, []
    for scoring in ADP:
        try:
            listed = download_adp(season + 1, scoring)
        except (requests.RequestException, ValueError):  # not published yet, or down
            listed = []
        adp[scoring], unmatched = match_adp(listed, people, teams)
        missed = unmatched if scoring == "ppr" else missed
    past: dict = {"K": {p: [((g["season"], g["week"]), g["std"]) for g in d["games"]] for p, d in panel.players.items() if d["position"] == "K"}, "DST": defaultdict(list)}
    for g in ratings.defense_points(frames["team_stats"]):
        past["DST"][f"DST-{g['team']}"].append(((g["season"], g["week"]), g["points"]))
    names = {"K": {p: (d["name"], teams[p]) for p, d in panel.players.items() if p in past["K"] and p in teams}, "DST": {p: (f"{p[4:]} defense", p[4:]) for p in past["DST"]}}
    extra = [r for k in past for r in simple(k, past[k], names[k], season + 1, model["draft"][k], adp)]
    return board(model, rows(panel, season + 1, teams, people, adp, schedule), extra, season + 1, missed)
