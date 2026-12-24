"""Who changed teams each season, how their use changed, and how much work the new team had to replace."""
from collections import defaultdict

from .matchups import mean
from .transform import POINTS

PAIRS = {"ypa": ("passing_yards", "attempts"), "ypc": ("rushing_yards", "carries"), "ypt": ("receiving_yards", "targets")}


def usage(games: list[dict]) -> dict | None:
    """Per-game use and efficiency. Efficiency is None without at least one attempt."""
    if not games:
        return None
    total = lambda k: sum(g.get(k) or 0 for g in games)
    return {
        "games": len(games), **{f: round(total(f) / len(games), 1) for f in POINTS},
        "snap_pct": mean(games, "snap_pct"), "target_share": mean(games, "target_share"),
        "targets": round(total("targets") / len(games), 1), "carries": round(total("carries") / len(games), 1),
        **{k: round(total(a) / total(b), 1) if total(b) else None for k, (a, b) in PAIRS.items()},
    }


def vacated(games: dict[str, list[dict]], season: int) -> dict[str, dict]:
    """Share of last season's targets and carries that belonged to players who have not played for the team this season."""
    here = {(g["team"], p) for p, rows in games.items() for g in rows if g["season"] == season}
    totals: dict[str, dict] = defaultdict(lambda: {"targets": [0, 0], "carries": [0, 0]})
    for player, rows in games.items():
        for g in rows:
            if g["season"] == season - 1 and g["type"] == "REG":
                for k, pair in totals[g["team"]].items():
                    pair[1] += g.get(k) or 0
                    pair[0] += 0 if (g["team"], player) in here else g.get(k) or 0
    return {t: {k: round(gone / all_, 3) if all_ else None for k, (gone, all_) in v.items()} for t, v in sorted(totals.items())}


def moves(games: dict[str, list[dict]], season: int, bios: dict, trades: dict, roster: dict | None = None) -> list[dict]:
    """`games` holds each player's games, oldest first. `roster` (player -> team) adds moves by players yet to play."""
    out = []
    for player, rows in games.items():
        now = [g for g in rows if g["season"] == season]
        before = [g for g in rows if g["season"] < season]
        bio = bios[player]
        teams = list(dict.fromkeys(g["team"] for g in now))
        if roster and roster.get(player) and roster[player] not in teams[-1:]:
            teams.append(roster[player])
        if not teams:
            continue
        base = {"id": player, "name": bio["display_name"], "position": bio["position"]}
        if bio["rookie_season"] == season and not before:
            drafted = bio["draft_year"] == season and bio["draft_round"]
            how = f"Drafted, round {bio['draft_round']}, pick {bio['draft_pick']}" if drafted else "Undrafted rookie"
            out.append({**base, "kind": "rookie", "how": how, "from": None, "to": teams[0], "week": None, "date": None,
                        "before": None, "after": usage([g for g in now if g["team"] == teams[0] and g["type"] == "REG"])})
            last = None
        else:
            last = before[-1] if before else None
        old = last["team"] if last else None
        for team in teams:
            if old and team != old:
                first = next((g for g in now if g["team"] == team), None)
                midseason = any(g["team"] == old for g in now)
                source = now if midseason else [g for g in before if last and g["season"] == last["season"]]
                deal = next((d for d in reversed(trades.get(player, [])) if d["season"] == season and d["to"] == team), None)
                out.append({
                    **base, "kind": "trade" if deal else "other", "how": "Trade" if deal else "Not a listed trade", "from": old, "to": team,
                    "week": first["week"] if midseason and first else None, "date": deal and deal["date"],
                    "before": usage([g for g in source if g["team"] == old and g["type"] == "REG"]),
                    "after": usage([g for g in now if g["team"] == team and g["type"] == "REG"]),
                })
            old = team
    return sorted((m for m in out if m["before"] or m["after"]), key=lambda m: (m["name"], m["id"], m["week"] or 0))


def trade_index(trades, players) -> dict[str, list[dict]]:
    """Player trades by GSIS ID, matched on PFR ID only, oldest first."""
    ids = dict(players.select("pfr_id", "gsis_id").drop_nulls().unique("pfr_id", keep="none").rows())
    out: dict[str, list[dict]] = {}
    for season, day, gave, received, pfr in trades.sort("trade_date").select("season", "trade_date", "gave", "received", "pfr_id").rows():
        if pfr in ids and gave and received:
            out.setdefault(ids[pfr], []).append({"season": season, "date": str(day), "from": gave, "to": received})
    return out
