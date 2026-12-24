"""Headlines from public feeds, tagged to players and teams with rules.

Only the headline, link, source and time are kept. Summaries and categories help with tagging and are then dropped.
A player is tagged by ID where the feed gives one (RotoWire, ESPN). Otherwise the full name must appear together with a
second signal: the player's team, or their position beside the name. A name alone is never enough.
"""
import html
import json
import re
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit
from xml.etree import ElementTree

import polars as pl
import requests

FEEDS = {
    # ESPN's RSS feed is empty for GitHub's servers. This public endpoint is not, and it carries player IDs.
    "ESPN": "https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=50",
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
KEEP_DAYS = 14
MAX_BYTES = 5_000_000

# Nicknames as headlines write them, and places that are safe as a second signal for a player.
TEAMS = {
    "ARI": ("Cardinals|Cards", "Arizona"), "ATL": ("Falcons", "Atlanta"), "BAL": ("Ravens", "Baltimore"), "BUF": ("Bills", "Buffalo"),
    "CAR": ("Panthers", "Carolina"), "CHI": ("Bears", "Chicago"), "CIN": ("Bengals", "Cincinnati"), "CLE": ("Browns", "Cleveland"),
    "DAL": ("Cowboys", "Dallas"), "DEN": ("Broncos", "Denver"), "DET": ("Lions", "Detroit"), "GB": ("Packers", "Green Bay"),
    "HOU": ("Texans", "Houston"), "IND": ("Colts", "Indianapolis"), "JAX": ("Jaguars|Jags", "Jacksonville"), "KC": ("Chiefs", "Kansas City"),
    "LA": ("Rams", "Rams"), "LAC": ("Chargers", "Chargers"), "LV": ("Raiders", "Las Vegas"), "MIA": ("Dolphins", "Miami"),
    "MIN": ("Vikings", "Minnesota"), "NE": ("Patriots|Pats", "New England"), "NO": ("Saints", "New Orleans"), "NYG": ("Giants", "Giants"),
    "NYJ": ("Jets", "Jets"), "PHI": ("Eagles", "Philadelphia|Philly"), "PIT": ("Steelers", "Pittsburgh"), "SEA": ("Seahawks", "Seattle"),
    "SF": ("49ers|Niners", "San Francisco"), "TB": ("Buccaneers|Bucs", "Tampa Bay"), "TEN": ("Titans", "Tennessee"), "WAS": ("Commanders", "Washington"),
}
NICKNAME = {t: re.compile(rf"\b(?:{n})\b") for t, (n, _) in TEAMS.items()}
MENTION = {t: re.compile(rf"\b(?:{n}|{p})\b") for t, (n, p) in TEAMS.items()}
POSITION_WORDS = {
    "QB": "qb|quarterback", "RB": "rb|running back", "FB": "fb|fullback", "WR": "wr|wideout|receiver|wide receiver",
    "TE": "te|tight end", "K": "k|pk|kicker",
}
AD = re.compile(r"promo code|bonus bets?|betting promos|sportsbook promo|bonus code", re.I)
# First match wins, so advice that names an injury is still advice.
TYPES = [
    ("Betting", r"\bodds\b|best bets?|early bets|\bprops?\b|parlay|\bATS\b|against the spread|\bbetting\b|survivor|(?<!draft )\bpicks\b.*predict|predict.*\bpicks\b|(?:expert|upset|nfl|week \d+) picks|where to watch|computer model|\bDFS\b|draftkings|fanduel"),
    ("Fantasy advice", r"fantasy|start[ /-]sit|start 'em|should i start|waiver wire|sleepers|streamers|lineup locks"),
    ("Injury", r"injur|\bIR\b|questionable|doubtful|ruled? .*\bout\b|\bout (?:for|until|vs|at|with|indefinitely)\b|officially out|concussion|surgery|sprain|fracture|\btorn\b|\bACL\b|hamstring|\bankle\b|\bribs?\b|\bknee\b|\bactivat|\bpractices?\b(?! squad)|inactive|good to go|cleared (?:to|for)|sidelined|game-time decision|\breturn(?:s|ing)? (?:in|to|from|this|vs)\b|(?:set|unlikely|likely|expected|able) to (?:play|return)|for return"),
    ("Coaching", r"\bcoach|coordinator|\bHC\b|\bOC\b|\bDC\b|play-call"),
    ("Roster move", r"\bsign(?:s|ed|ing)?\b|\bwaiv|\breleas(?:es|ed|ing)\b|\btrad(?:e|es|ed|ing)\b|extension|contract|promot|elevat|practice squad|free agen|\bto tag\b|franchise tag|\bretire|\bto start\b|\bnam(?:e|es|ed) .*starter|\bbenche[sd]\b|roster move|transactions|suspen|exempt list"),
]
TYPES = [(name, re.compile(pattern, re.I)) for name, pattern in TYPES]


def clean(text: str | None) -> str:
    """Plain text on one line. Some feeds escape twice."""
    text = re.sub(r"<[^>]+>", " ", html.unescape(html.unescape(text or "")))
    return re.sub(r"\s+", " ", text).strip()


def parse_time(text: str) -> datetime:
    """RFC 822 or ISO time, including RotoWire's 'Thu, 24 Dec 2026 12:33:00 PM PST'."""
    text = text.strip()
    if re.match(r"\d{4}-", text):
        when = datetime.fromisoformat(text)
    else:
        half = re.search(r" ([AP])M\b", text)
        when = parsedate_to_datetime(re.sub(r" [AP]M\b", "", text))
        if half:
            when = when.replace(hour=when.hour % 12 + (12 if half[1] == "P" else 0))
    if when.tzinfo is None:
        raise ValueError(f"no time zone in {text!r}")
    return when.astimezone(timezone.utc)


def stamp(when: datetime) -> str:
    return when.strftime("%Y-%m-%dT%H:%MZ")


def parse_espn(content: bytes) -> list[dict]:
    items = []
    for a in json.loads(content)["articles"]:
        link = (a.get("links", {}).get("web", {}).get("href") or "").replace("http://", "https://", 1)
        title = clean(a.get("headline"))
        if title and not AD.search(title) and link.startswith("https://www.espn.com/") and a.get("published"):
            items.append({
                "title": title, "link": link, "source": "ESPN", "time": parse_time(a["published"]),
                "context": f"{title} . {clean(a.get('description'))}"[:3000],
                "espn_ids": [str(c["athleteId"]) for c in a.get("categories", []) if c.get("type") == "athlete" and c.get("athleteId")],
            })
    if not items:
        raise ValueError("feed has no usable headlines")
    return items


def parse_feed(source: str, content: bytes) -> list[dict]:
    if source == "ESPN":
        return parse_espn(content)
    if b"<!ENTITY" in content:
        raise ValueError("feed defines XML entities")
    items = []
    for node in ElementTree.fromstring(content).iter():
        if node.tag.split("}")[-1] not in ("item", "entry"):
            continue
        fields: dict[str, list] = {}
        for child in node:
            fields.setdefault(child.tag.split("}")[-1], []).append((child.text or child.get("href") or child.get("term") or "").strip())
        title = clean(" ".join(fields.get("title", [])[:1]))
        link = re.sub(r"(?<!:)//+", "/", (fields.get("link") or [""])[0])
        published = (fields.get("pubDate") or fields.get("published") or fields.get("updated") or [""])[0]
        categories = [clean(c) for c in fields.get("category", [])]
        # RotoBaller's feed covers every sport.
        if not title or AD.search(title) or (source == "RotoBaller" and "NFL Analysis" not in categories):
            continue
        if urlsplit(link).scheme != "https" or not urlsplit(link).netloc:
            continue
        try:
            when = parse_time(published)
        except (ValueError, TypeError):
            continue  # no believable time, so it cannot be shown honestly
        items.append({
            "title": title, "link": link, "source": source, "time": when,
            "context": " . ".join([title, *map(clean, fields.get("description", [])[:2]), *categories])[:3000],
        })
    if not items:
        raise ValueError("feed has no usable headlines")
    return items


def download(source: str) -> tuple[list[dict], str | None]:
    error = None
    for wait in (5, 0):
        try:
            r = requests.get(FEEDS[source], timeout=30, headers={"User-Agent": "rss-reader/1.0", "Accept": "application/rss+xml, application/xml, application/json"})
            r.raise_for_status()
            if not r.content:
                raise ValueError(f"empty response, HTTP {r.status_code}")
            if len(r.content) > MAX_BYTES:
                raise ValueError("feed is too large")
            return parse_feed(source, r.content), None
        except Exception as exc:  # one bad feed never stops the others
            error = f"{type(exc).__name__}: {exc}"[:200]
            time.sleep(wait)
    return [], error


def normal(text: str) -> str:
    """Lower case, no accents, dots or curly quotes. 'D.J. Moore' and 'DJ Moore' become the same."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode() if not text.isascii() else text
    return re.sub(r"\s+", " ", re.sub(r"[-/:,;()?!\"]", " ", re.sub(r"[.'`]", "", text))).strip().lower()


def name_key(name: str) -> str:
    return re.sub(r" (?:jr|sr|ii|iii|iv|v)$", "", normal(name))


class Tagger:
    """Everyone in the league recently counts as a candidate, so a linebacker's namesake is never tagged by mistake."""

    def __init__(self, players: pl.DataFrame, rosters: pl.DataFrame, season: int, published: set[str]):
        recent = players.filter((pl.col("last_season") >= season - 1) & pl.col("gsis_id").is_not_null())
        self.people = {
            r["gsis_id"]: {"position": r["position"], "teams": {r["latest_team"]}, "names": {r["display_name"]}} for r in recent.to_dicts()
        }
        self.rotowire, self.espn = {}, {}
        for r in rosters.filter(pl.col("gsis_id").is_not_null()).to_dicts():
            person = self.people.setdefault(r["gsis_id"], {"position": r["position"], "teams": set(), "names": set()})
            person["teams"].add(r["team"])
            person["team"] = r["team"]
            person["names"].add(r["full_name"])
            if r["football_name"] and r["last_name"]:
                person["names"].add(f"{r['football_name']} {r['last_name']}")
            if r["rotowire_id"]:
                self.rotowire[str(r["rotowire_id"])] = r["gsis_id"]
            if r["espn_id"]:
                self.espn[str(r["espn_id"])] = r["gsis_id"]
        self.names: dict[str, set[str]] = {}
        for player_id, person in self.people.items():
            for name in person["names"]:
                key = name_key(name)
                if " " in key:
                    self.names.setdefault(key, set()).add(player_id)
        self.published = published  # players with a page on the site

    def _confirmed(self, player_id: str, name: str, text: str, context: str) -> bool:
        person = self.people[player_id]
        if any(t in MENTION and MENTION[t].search(context) for t in person["teams"]):
            return True
        words = POSITION_WORDS.get(person["position"])
        return bool(words and re.search(rf"\b(?:{words}) {re.escape(name)}\b", text))

    def players(self, item: dict) -> tuple[list[str], list[str]]:
        """Tagged player IDs, and full names that could not be tied to one person."""
        if item["source"] == "RotoWire":
            found = self.rotowire.get(item["link"].rstrip("/").rsplit("-", 1)[-1])
            return ([found] if found in self.published else []), ([] if found else [item["title"].split(":")[0]])
        title, text = normal(item["title"]), normal(item["context"])
        title_words, words = set(re.sub(r"\b(\w+)s\b", r"\1 \1s", title).split()), text.split()
        # ESPN lists everyone a story touches. Only people its headline names count.
        listed = [self.espn[i] for i in item.get("espn_ids", []) if i in self.espn]
        named = [p for p in listed if any(set(name_key(n).split()[-1:]) & title_words for n in self.people[p]["names"])]
        tagged, unsure = [p for p in named if p in self.published], []
        # Names are two to four words long, so check every such run against the index.
        seen = dict.fromkeys(" ".join(words[i:i + n]) for i in range(len(words)) for n in (4, 3, 2))
        for run in seen:
            key = run if run in self.names else re.sub(r"s$", "", run)  # "Chase Browns injury" was "Chase Brown's"
            if key not in self.names:
                continue
            # A name found only in the summary counts when the headline uses part of it: "Eagles place Saquon on IR".
            if not title_words & {key.split()[0], key.split()[-1]}:
                continue
            matches = [p for p in self.names[key] if self._confirmed(p, key, text, item["context"])]
            if self.names[key] & set(named):
                continue
            if len(matches) == 1:
                tagged += [p for p in matches if p in self.published and p not in tagged]
            elif key in title and self.names[key] & self.published:
                unsure.append(key)
        return tagged, unsure

    def tag(self, item: dict) -> tuple[dict, list[str]]:
        players, unsure = self.players(item)
        teams = {t for t, pattern in NICKNAME.items() if pattern.search(item["title"])}
        teams |= {self.people[p]["team"] for p in players if self.people[p].get("team")}
        kind = next((name for name, pattern in TYPES if pattern.search(item["title"].replace("’", "'"))), "Other")
        return {
            "title": item["title"], "link": item["link"], "source": item["source"], "time": stamp(item["time"]),
            "type": kind, "players": players, "teams": sorted(teams),
        }, unsure


def merge(previous: dict, feeds: dict[str, tuple[list[dict], str | None]], tagger: Tagger, now: datetime) -> tuple[dict, list[dict]]:
    """Old headlines plus new ones, and a report of names that could not be matched."""
    oldest = stamp(now - timedelta(days=KEEP_DAYS))
    # RotoWire links to the player rather than the story, so its headline is part of the key.
    key = lambda i: (re.sub(r"(/id/\d+).*", r"\1", i["link"]), i["title"] if i["source"] == "RotoWire" else "")
    kept = {key(i): i for i in previous.get("items", []) if i["added"] >= oldest}
    titles = {normal(i["title"]): k for k, i in kept.items()}
    unmatched = []
    for items, _ in feeds.values():
        for raw in items:
            if stamp(raw["time"]) < oldest or raw["time"] > now + timedelta(hours=1):
                continue
            item, unsure = tagger.tag(raw)
            if titles.setdefault(normal(item["title"]), key(item)) != key(item):
                continue  # Yahoo reprints other feeds' stories
            kept[key(item)] = item | {"added": kept.get(key(item), {}).get("added", stamp(now))}
            if item["type"] not in ("Betting", "Fantasy advice"):
                unmatched += [{"name": n, "title": item["title"], "link": item["link"]} for n in unsure]
    items = sorted(kept.values(), key=lambda i: (i["time"], i["link"]), reverse=True)
    return {"feeds": {name: error for name, (_, error) in feeds.items()}, "items": items}, unmatched


def build(previous: dict, tagger: Tagger, now: datetime) -> tuple[dict, list[dict]]:
    with ThreadPoolExecutor(5) as pool:
        feeds = dict(zip(FEEDS, pool.map(download, FEEDS)))
    return merge(previous, feeds, tagger, now)
