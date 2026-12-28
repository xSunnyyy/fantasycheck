"""Sleeper player ID -> GSIS ID, so My Team can read a Sleeper league in the visitor's browser.

nflverse rosters carry most Sleeper IDs. The rest, mostly rookies and kickers, are joined on the RotoWire ID both sides hold,
from Sleeper's public player list, which its documentation asks to be read at most once a day.
"""
import requests

URL = "https://api.sleeper.app/v1/players/nfl"


def download() -> dict:
    r = requests.get(URL, timeout=60)
    r.raise_for_status()
    return r.json()


def update(stored: dict, roster: list[dict], wanted: set[str], today: str, fetch=download) -> dict:
    """stored: {read, ids}. Older IDs are kept, because players come and go from rosters. A failed read is tried again on the next run."""
    ids = stored.get("ids", {}) | {str(r["sleeper_id"]): r["gsis_id"] for r in roster if r.get("sleeper_id") and r["gsis_id"]}
    read = stored.get("read")
    missing = {str(r["rotowire_id"]): r["gsis_id"] for r in roster if r["gsis_id"] in wanted - set(ids.values()) and r.get("rotowire_id")}
    if missing and read != today:
        try:
            ids |= {s: missing[str(p["rotowire_id"])] for s, p in fetch().items() if str(p.get("rotowire_id")) in missing}
            read = today
        except (requests.RequestException, ValueError, AttributeError, TypeError) as exc:
            print(f"Sleeper player list skipped: {type(exc).__name__}")
    return {"read": read, "ids": dict(sorted(ids.items()))}
