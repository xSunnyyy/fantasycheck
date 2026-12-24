# FantasyCheck

Personal, non-commercial NFL fantasy research site. Built in phases; stop for the owner's go-ahead after each one.

## Status

- Phase 1 (foundation): built. Eight sample players, 2025 plus the current season.
- Next, Phase 2: all seasons from 2016; Players, Compare, Teams, Matchups, Data status.
- Then 3 context (schemes, coaches, movement, weather), 4 news and Claude notes, 5 ratings, 6 My Team.

## Architecture

- `pipeline/` (Python, Polars) -> `public/data/*.json` -> static Next.js export (`app/`, `components/`, `lib/`).
- `sources.py` downloads with cached fallback, `validate.py` gates publishing, `transform.py` builds game logs, `build.py` runs it all, `coverage.py` measures sources by hand.
- `players/{gsis_id}/history.json` holds completed seasons and is not rewritten on daily runs. `current.json` holds the live season. Game rows are arrays that match `columns`.
- `.github/workflows/data.yml` runs the schedule and commits to `main`.
- Claude notes (Phase 4) will live in `public/data/notes/`. The pipeline must never touch that folder, and the notes task must touch nothing else.

## Commands

- Site: `npm ci`, `npm run dev`, `npm run build`
- Pipeline: `python -m pytest -q pipeline`, `python -m pipeline.build [--history]`, `python -m pipeline.coverage`

## Hard rules

- No fantasy-league connections, API keys, paid data, server database, accounts or backend.
- Never invent data. Missing is "Not available". Estimates are labelled "Estimate" with the method. Small samples and stale sources are labelled.
- Every page shows when its data was last updated.
- Join on GSIS ID through ID mappings, never on name alone. Unmatched players go in `public/data/unmatched/`.
- Never commit raw data (`.cache/`). Never force-push.
- No NFL or team logos: abbreviations and colors only.
- News stores headline, link, source and time only. The owner approved using all tested feeds because the site is personal.
- Headlines and Claude notes never change a rating. Official injury status can.
- Ratings: walk-forward tests only, with no future data. Use the baseline wherever the model does not beat it, and say so.
- Do not scrape Pro Football Reference.
- WCAG AA contrast, keyboard support, and never color alone. Keep files and dependencies few.

## Data facts worth knowing

- Man/zone starts in 2018, and its provider and labelling changed in 2023: compare only within a season.
- Participation is published after the season. FTN charting starts in 2022 and covers the current season.
- Depth charts changed format in 2025 (dated snapshots, no week). The trades file lacks in-season 2026 trades.
- FTN and participation play IDs need casting to integers before joining play-by-play.
- nflverse posts rosters and injuries around noon Eastern, so an 11:35 a.m. run may miss inactives.
- Weekly expert rankings start in late 2020. Use them for testing and do not republish them.
