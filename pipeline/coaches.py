"""Coordinators and play-callers from the hand-checked CSV, plus head coaches from the schedule.

HC rows in the CSV correct seasons where the schedule file misses a midseason change.
"""
import csv
from pathlib import Path

from .validate import ValidationError

FILE = Path(__file__).parent / "reference" / "coordinators.csv"
CHECKED = "2026-12-24"  # when the CSV was last brought up to date; change it with the file
COLUMNS = ["season", "team", "role", "name", "start_week", "end_week", "is_play_caller", "scheme_label", "source_url", "verified"]
# OPC and DPC are people who called plays without holding the coordinator title.
ROLES = ("HC", "OC", "DC", "OPC", "DPC")
OUTPUT = ["season", "team", "role", "name", "start", "end", "calls_plays", "scheme", "source", "verified"]


def load(path: Path = FILE) -> list[list]:
    """Rows matching OUTPUT. Unknown values stay None. Raises on anything malformed."""
    with open(path, newline="") as f:
        reader = csv.DictReader(f)
        rows, problems = list(reader), []
        if reader.fieldnames != COLUMNS:
            raise ValidationError(f"coordinators: expected columns {COLUMNS}")
    out = []
    for line, r in enumerate(rows, 2):
        weeks = [int(r[k]) if r[k].isdigit() else None for k in ("start_week", "end_week")]
        if r["role"] not in ROLES or r["verified"] not in ("yes", "no") or r["is_play_caller"] not in ("true", "false", ""):
            problems.append(f"line {line}: bad role, verified or is_play_caller")
        if not r["source_url"].startswith("https://"):
            problems.append(f"line {line}: no source")
        if any(r[k] and not r[k].isdigit() for k in ("start_week", "end_week")) or (None not in weeks and weeks[0] > weeks[1]):
            problems.append(f"line {line}: bad weeks")
        out.append([
            int(r["season"]), r["team"], r["role"], r["name"] or None, *weeks,
            {"true": True, "false": False, "": None}[r["is_play_caller"]], r["scheme_label"] or None,
            r["source_url"].split(), r["verified"] == "yes",
        ])
    if problems:
        raise ValidationError("coordinators: " + "; ".join(problems[:5]))
    return out


def correct_heads(season: int, teams: list[dict], rows: list[list]) -> list[dict]:
    """Team records with the CSV's head coaches in place of the schedule's where it has them."""
    fixes: dict[str, list[list]] = {}
    for year, team, role, name, start, end, *_ in rows:
        if year == season and role == "HC":
            fixes.setdefault(team, []).append([name, start, end])
    return [t | {"head_coaches": fixes.get(t["team"], t["head_coaches"])} for t in teams]


def table(head_coaches: dict[int, list[dict]], rows: list[list]) -> dict:
    """Everyone in one table. `head_coaches` maps a season to its team records."""
    heads = []
    for season, teams in sorted(head_coaches.items()):
        for t in teams:
            last = len(t["head_coaches"]) - 1  # the final head coach has no end week, like coordinators
            for i, (name, start, end) in enumerate(t["head_coaches"]):
                heads.append([season, t["team"], "HC", name, start if i else 1, None if i == last else end, None, None, [], True])
    return {"checked": CHECKED, "columns": OUTPUT, "rows": heads + [r for r in rows if r[2] != "HC"]}
