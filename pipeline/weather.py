"""Open-Meteo: forecasts for this week, and estimates for past outdoor games with no recorded temperature."""
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import polars as pl
import requests

EASTERN = ZoneInfo("America/New_York")
FORECAST = "https://api.open-meteo.com/v1/forecast"
ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
# Stadiums that are open to the weather, or can be.
STADIUMS = {
    "ATL97": (33.755, -84.401), "BAL00": (39.278, -76.623), "BOS00": (42.091, -71.264), "BUF00": (42.774, -78.787),
    "CAR00": (35.226, -80.853), "CHI98": (41.862, -87.617), "CIN00": (39.095, -84.516), "CLE00": (41.506, -81.700),
    "DAL00": (32.748, -97.093), "DEN00": (39.744, -105.020), "FRA00": (50.069, 8.645), "GER00": (48.219, 11.625),
    "GNB00": (44.501, -88.062), "HOU00": (29.685, -95.411), "IND00": (39.760, -86.164), "JAX00": (30.324, -81.637),
    "KAN00": (39.049, -94.484), "LAX97": (33.864, -118.261), "LAX99": (34.014, -118.288), "LON00": (51.556, -0.280),
    "LON01": (51.456, -0.342), "LON02": (51.604, -0.066), "MEX00": (19.303, -99.150), "MIA00": (25.958, -80.239),
    "NAS00": (36.166, -86.771), "NYC01": (40.814, -74.074), "OAK00": (37.752, -122.201), "PHI00": (39.901, -75.168),
    "PHO00": (33.528, -112.263), "PIT00": (40.447, -80.016), "RIO00": (-22.912, -43.230), "SAO00": (-23.545, -46.474),
    "SDG00": (32.783, -117.120), "SEA00": (47.595, -122.332), "SFO01": (37.403, -121.970), "TAM00": (27.976, -82.503),
    "WAS00": (38.908, -76.864),
}


def kickoff_hour(gameday: str, gametime: str | None) -> datetime:
    """The UTC hour closest to kickoff. Games with no listed time use 1 p.m. Eastern."""
    local = datetime.fromisoformat(f"{gameday} {gametime or '13:00'}").replace(tzinfo=EASTERN)
    return (local.astimezone(timezone.utc) + timedelta(minutes=30)).replace(minute=0, second=0, microsecond=0)


def _request(url: str, games: list[dict], hourly: list[str]) -> list[dict]:
    """One dict of hourly values at kickoff per game, in order. Raises requests.RequestException or ValueError."""
    out = []
    for start in range(0, len(games), 40):
        batch = games[start:start + 40]
        hours = [kickoff_hour(str(g["gameday"]), g["gametime"]) for g in batch]
        r = requests.get(url, timeout=60, params={
            "latitude": ",".join(str(STADIUMS[g["stadium_id"]][0]) for g in batch),
            "longitude": ",".join(str(STADIUMS[g["stadium_id"]][1]) for g in batch),
            "start_date": ",".join(f"{h:%Y-%m-%d}" for h in hours), "end_date": ",".join(f"{h:%Y-%m-%d}" for h in hours),
            "hourly": ",".join(hourly), "timezone": "UTC",
            "temperature_unit": "fahrenheit", "wind_speed_unit": "mph", "precipitation_unit": "inch",
        })
        r.raise_for_status()
        places = r.json()
        places = places if isinstance(places, list) else [places]
        if len(places) != len(batch):
            raise ValueError("Open-Meteo returned the wrong number of places")
        for place, hour in zip(places, hours):
            row = place["hourly"]["time"].index(f"{hour:%Y-%m-%dT%H:%M}")
            out.append({name: place["hourly"][name][row] for name in hourly})
    return out


def fell(text: str | None) -> tuple[float, float]:
    """(rain, snow) as 1 or 0, from the conditions a game book describes at kickoff. A mere chance does not count."""
    sky = (text or "").split("Temp:")[0]
    if re.search(r"no rain|chance|possible|threat|%", sky, re.I):
        return 0.0, 0.0
    snow = bool(re.search(r"snow|flurr|sleet|wintry", sky, re.I))
    return float(not snow and bool(re.search(r"\brain|shower|drizzle|storm", sky, re.I))), float(snow)


def expected(forecast: dict | None) -> tuple:
    """(temperature, wind, rain, snow) for the ratings. A 60% chance of rain counts 60% as much as rain."""
    w = forecast or {}
    chance, temp = (w.get("precip_chance") or 0) / 100, w.get("temp")
    snow = bool(w.get("snow")) or (temp is not None and temp <= 32)
    return temp, w.get("wind"), 0.0 if snow else chance, chance if snow else 0.0


def describe(exc: Exception) -> str:
    code = getattr(getattr(exc, "response", None), "status_code", None)
    return f"HTTP {code}" if code else type(exc).__name__


def fill_gaps(schedule: pl.DataFrame, known: dict[str, list]) -> tuple[pl.DataFrame, str | None]:
    """Add model estimates where a finished open-air game has no temperature. `known` is updated in place.

    Estimated games are flagged in `weather_est`. An error means the gaps stay "Not available".
    """
    error = None
    gaps = schedule.filter(
        pl.col("temp").is_null() & pl.col("roof").is_in(["outdoors", "open"]) & pl.col("home_score").is_not_null()
        & pl.col("stadium_id").is_in(list(STADIUMS)) & ~pl.col("game_id").is_in(list(known))
    ).to_dicts()
    try:
        for game, values in zip(gaps, _request(ARCHIVE, gaps, ["temperature_2m", "wind_speed_10m"]) if gaps else []):
            temp, wind = values["temperature_2m"], values["wind_speed_10m"]
            if temp is not None and wind is not None and -40 <= temp <= 130 and 0 <= wind <= 100:
                known[game["game_id"]] = [round(temp), round(wind)]
    except (requests.RequestException, ValueError, KeyError) as exc:
        error = describe(exc)
    known = dict(known)  # seasons are processed in parallel and share it
    estimate = lambda i: pl.col("game_id").replace_strict({g: v[i] for g, v in known.items()}, default=None, return_dtype=pl.Int64)
    use = pl.col("temp").is_null() & pl.col("game_id").is_in(list(known))
    return schedule.with_columns(
        temp=pl.when(use).then(estimate(0)).otherwise(pl.col("temp")), wind=pl.when(use).then(estimate(1)).otherwise(pl.col("wind")),
        weather_est=use,
    ), error


def forecasts(games: list[dict], previous: dict[str, dict], now: datetime) -> tuple[dict[str, dict], str | None]:
    """Kickoff-hour forecast for upcoming games that could be played in the open, keyed by game."""
    wanted = [
        g for g in games
        if g["home_score"] is None and g["roof"] not in ("dome", "closed") and g["stadium_id"] in STADIUMS
        and now <= kickoff_hour(str(g["gameday"]), g["gametime"]) <= now + timedelta(days=15)
    ]
    kept = {g["game_id"]: previous[g["game_id"]] for g in games if previous.get(g["game_id"])}
    fields = {
        "temp": "temperature_2m", "wind": "wind_speed_10m", "gusts": "wind_gusts_10m",
        "precip_chance": "precipitation_probability", "precip": "precipitation", "snow": "snowfall",
    }
    try:
        rows = _request(FORECAST, wanted, list(fields.values())) if wanted else []
    except (requests.RequestException, ValueError, KeyError) as exc:
        return kept, describe(exc)
    for game, values in zip(wanted, rows):
        if values["temperature_2m"] is not None:
            kept[game["game_id"]] = {k: values[v] for k, v in fields.items()} | {"made": f"{now:%Y-%m-%dT%H:%MZ}"}
    return kept, None
