# FantasyCheck

Personal, non-commercial NFL fantasy research site. Built in phases; stop for the owner's go-ahead after each one.

## Status

- Phases 1 (foundation), 2 (core research, all seasons from 2016), 3 (coaches, movement, weather) and 4 (news, Claude notes), 5 (ratings, backtests, draft board) and 6 (My Team): built. All planned phases are done.

## Architecture

- `pipeline/` (Python, Polars) -> `public/data/*.json` -> static Next.js export (`app/`, `components/`, `lib/`).
- `sources.py` downloads with cached fallback, `validate.py` gates publishing, `transform.py` builds game logs, `teams.py` derives tendencies and man/zone splits, `matchups.py` builds the current week, `coaches.py` merges coaches, `movement.py` finds team changes and vacated work, `weather.py` calls Open-Meteo, `news.py` reads and tags RSS headlines, `build.py` runs it all, `coverage.py` measures sources by hand.
- `players/{gsis_id}/history.json` holds completed seasons and is not rewritten on daily runs. `current.json` holds the live season. Game rows are arrays that match `columns`.
- `players.json` is the searchable index, `teams/{season}.json` holds all 32 teams, `week.json` the current matchups, `depth.json` the latest depth charts. `facts.json` carries what daily runs need from past seasons.
- `pipeline/reference/coordinators.csv` is edited by hand: OC, DC, plus OPC and DPC for play-callers without the title, and HC rows that correct the schedule. Every row needs a source. Blank means no source supports a value. After editing, update `CHECKED` in `coaches.py`.
- `coaches.json`, `trades.json` and `movement/{season}.json` feed the Coaches, Movement and player timeline views. `weather.json` stores estimates for past games once; a history rebuild repeats until every completed season has been filled.
- When a new season starts, the next run rebuilds history by itself.
- `ratings.py` computes every weekly input in `Panel.features`, which the backtest and live ratings share and which reads only earlier weeks. `draft.py` does the same for a season. `backtest.py` runs the walk-forward tests, picks inputs, fits weights and writes `model.json` and the live season's `draft.json`.
- Daily runs only apply `model.json` to write `ratings.json`. The backtest reruns when history is rebuilt (each new season), or by hand after changing an input. Once every game is played, daily runs build next season's board.
- `props.py` reads DraftKings player lines through ESPN's keyless odds endpoint into `props/{season}.json` as `[opening, latest]`. The backtest uses opening lines and live ratings the latest. `props_test` keeps props only where they beat the model on both measures. A failed read never blocks a run.
- Each rated QB, RB, WR and TE has `td`, the chance of a rushing or receiving touchdown: a logistic model in `ratings.py`, tested by `touchdown_test`. It is display-only and never changes the points.
- `absent` in `ratings.json` lists regulars who are out or may be (`status`), who takes the job (`step_ins`) and his points with and without them. My Team turns it into who to start instead. This must keep working for every team and position the site rates. Only the league report, rosters, official inactives and ESPN's Out list trigger it, never headlines or notes.
- `freed_work` gives players the share of an absent teammate's work that matches their own. It fixed next-man-up RBs being projected 2.6 points too low. The TE test rejected it.
- `inactives.py` reads ESPN's public injury list. On every run `listed_out` marks everyone ESPN lists as Out (saved with `by: "espn"`), at every position: the owner asked for this, because the league report gives no game status until about two days before kickoff. A league status always replaces it. ESPN's Questionable and Doubtful are never used. Official inactives (`apply`) are read only in the 100 minutes before a kickoff, once that team has posted. The workflow's `check` job decides, every half hour, whether a kickoff is that close, with the standard library only. Full runs are at 7:17 a.m., 12:20, 4:20 and 8:20 p.m. Eastern in season.
- Once a game starts, its rows in `ratings.json` and its injury report are frozen. `record.py` relies on that: `record.json` holds what the site showed at kickoff, then the result. Never backfill weeks that had no published projection.
- Live points: `lib/live.ts` reads ESPN's scoreboard and box scores in the visitor's browser about every 45 seconds while a game is on, joining on `espn` in `week.json` and `espn.json` (ESPN ID to GSIS ID). `lib/score.ts` turns a box score into points and updates the projection. It has no runtime imports, so `npm test` can load it. If a scoring rule changes in the pipeline, change it there too. It matched every player and defense in 224 games of 2026. Published results in `record.json` replace it the next morning, and live numbers never reach the pipeline.
- During a game the projection is points so far plus the projection times the share of the game left, with the range times its square root. Extrapolating pace was worse, and fitting weights gained at most 0.2 points. The chance to win uses the same numbers but is untested mid-game.
- `matchup_test` in `backtest.py` fits `swing` for the chance to win. My Team hides the chance if the test fails.
- `ahead` in `week.json` lists each team's later games. Schedule difficulty is a weak signal (0.2 to 1.3 points a game per position), so it is display-only.
- `ratings.json` keeps last week's projections in `before` for the change column.
- My Team is saved in the browser under `my-team`, never on a server: up to five teams, one per league, each with its own name, scoring, settings, taken players, locks and opponent. `parseLeague` reads it and still accepts the older single team. A lone team follows the site-wide scoring; adding a second fixes each team's own. Locks and the opponent are stored with the week they belong to. Its rules (lineup, locks, pickups, chance to win, byes, weak positions, import checks) are in `lib/team.ts`, which must stay free of runtime imports so `npm test` can load it.
- Custom scoring: each team can store `rules` (only what differs from the site's scoring). `ratings.json` carries expected `stats` for each rated QB, RB, WR and TE, and My Team adds each stat times the rule's difference (`extra` and `reproject` in `lib/team.ts`) to projections and live points. A linear model gives the same points this way as refitting for every rule. `stats_test` picks the model or the player's average per stat and checks one example rule per position. Yardage bonuses, kickers and defenses aren't covered, and other pages keep the usual rules. `RULE_STATS`, `RULES` and `Stats` must name the same stats.
- Sleeper: a team with `sleeper` (`{league, roster, at}`) is read from `api.sleeper.app` by the visitor's browser when My Team opens and every 5 minutes. `convert` in `lib/sleeper.ts` turns the league into a saved team: roster, slots, scoring and `rules`, who is taken, the lineup as `locks`, and the opponent's starters. Everything but the name is overwritten, so manual controls are hidden. Scoring it can't follow is listed on the page. `pipeline/sleeper.py` writes `sleeper.json` (Sleeper ID to GSIS ID) from rosters, then by shared RotoWire ID from Sleeper's player list, which may be read once a day at most. Usernames aren't stored. `moves` in `lib/team.ts` compares the lineup set on Sleeper with the best one for "Moves to make", which also names the best pickup. Teams typed in by hand get the Pickups box instead.
- Design: projections are drawn on a football field (`Projection.tsx`: yard lines are points, the pylon is the projection). Colors and the shared classes (`field`, `panel`, `card`, `control`, `pill`, `tile`, `strip`) are in `app/globals.css`. Corners shrink with the job: field 32, panel 24, card 20, control 12, tile 8. The font is Mona Sans. Don't use `tabular-nums`: its zeros are slashed.
- Compare is one table (`.versus`): equal player columns, stats in groups, the best number in bold. No badges beside numbers: the owner found them hard to read.
- Under 70rem wide, `Header.tsx` swaps the menu for a bottom tab bar. `Head` puts the title, `Updated` line and controls on every page.
- Pages take IDs from the query string (`/player?id=`) and fetch JSON in the browser, so there is one page per type.
- `.github/workflows/data.yml` runs the schedule and commits to `main`.
- `news.json` keeps 14 days of headlines with tags and the time each was first seen. A player tag needs a RotoWire ID, or a full name plus the player's team or position. Names that fail go to `unmatched/news.json`.
- Claude notes live in `public/data/notes/notes.json`, one per player. The pipeline must never touch that folder, and the notes task must touch nothing else.
- `pipeline/notes.py` (standard library only) lists new headlines, validates notes and does the git work for the desktop task in `docs/claude-notes-task.md`. If a command or rule changes, update that prompt too.
- Players on a current depth chart who have never played are in `players.json` with a null `first` and `last` and no stats files.

## Commands

- Site: `npm ci`, `npm run dev`, `npm run build`, `npm test`
- Pipeline: `python -m pytest -q pipeline`, `python -m pipeline.build [--history]`, `python -m pipeline.coverage`, `python -m pipeline.backtest` (about a minute), `python -m pipeline.props 2024 2025` (past lines, already stored), `python -m pipeline.notes start|find|check|publish`

## Hard rules

- The only fantasy-league connection is Sleeper's public, documented API, read-only, for My Team: the owner asked for it on 2026-12-28. Never use its undocumented projections. No ESPN, Yahoo or other league connections, API keys, paid data, server database, accounts or backend.
- Never invent data. Missing is "Not available". Estimates are labelled "Estimate" with the method. Small samples and stale sources are labelled.
- Every page shows when its data was last updated.
- Join on GSIS ID through ID mappings, never on name alone. Unmatched players go in `public/data/unmatched/`.
- Never commit raw data (`.cache/`). Never force-push.
- No NFL or team logos: abbreviations and colors only.
- News stores headline, link, source and time only. The owner approved using all tested feeds because the site is personal.
- Headlines and Claude notes never change a rating. Official injury status and ESPN's Out list can.
- Ratings: walk-forward tests only, with no future data. Use the baseline wherever the model does not beat it, and say so.
- Do not scrape Pro Football Reference.
- WCAG AA contrast, keyboard support, and never color alone. Keep files and dependencies few.

## Data facts worth knowing

- Man/zone starts in 2018, and its provider and labelling changed in 2023: compare only within a season.
- Schedules, snaps, rosters and injuries use OAK and SD for old seasons while stats use LV and LAC. `sources.fetch` normalizes them.
- Participation is published after the season. The site shows last season's values marked Estimate. FTN charting starts in 2022 and covers the current season.
- Depth charts changed format in 2025 (dated snapshots, no week). The trades file lacks in-season 2026 trades.
- Points add `fumbles_lost_total` and `fumble_recovery_tds`, so 364 games since 2016 differ from nflverse's `fantasy_points` on purpose.
- A practice missed for rest is not an injury: those players played 90% of the time. `transform.injury_report` drops it unless there is a game status.
- `team_season` lists all 32 teams even before they play, and old `current.json` files are deleted. Both keep Week 1 working.
- FTN and participation play IDs need casting to integers before joining play-by-play.
- nflverse posts rosters and injuries around noon Eastern, so inactives come from ESPN instead. `load_team_stats` for the live season also returns last season.
- nflverse schedules miss some midseason head-coach changes, mostly since 2024. Compare with Wikipedia team-season pages when updating the CSV. One-game stand-ins are left out.
- Open-Meteo refuses some shared cloud addresses with HTTP 429. It works from GitHub Actions.
- ESPN's RSS feed answers GitHub Actions with an empty HTTP 202, so `news.py` reads ESPN's public news endpoint instead, which also carries player IDs. RotoWire's feed holds only five items.
- Weekly expert rankings start in late 2020. Use them for testing and do not republish them. They order players slightly better than the weekly model at every position.
- Player props helped RB, WR and TE in both 2025 and 2026, not QB. Letting each line have its own weight made the average miss worse, so there is one weight per position. ESPN has no lines for 2025 weeks 14 to 18, and its past "current" lines may postdate kickoff.
- No sportsbook touchdown odds: ESPN lists DraftKings' touchdown bets without prices, FanDuel's terms ban automated access and Kalshi's API agreement bans storing or sharing its data. The Odds API allows it but needs a key. Yardage lines did not help the touchdown chance.
- ADP beats every draft projection tried at QB, RB and TE. Production adds a little only at WR. Combine results, landing spot and vacated work did not help rookies.
- Fantasy Football Calculator ADP has no shared IDs, so `match_adp` needs name plus position, and team for namesakes.
- Weather (rain, wind over 10 mph, snow, freezing) is in the weekly model because the owner asked for it. `backtest.pick_weather` judges it on bad-weather games, since they are too rare to move the overall miss: QB, RB, WR and K keep all four, TE drops freezing, DST uses none. Past rain and snow come from the play-by-play `weather` text; `weather.expected` turns forecasts into the same inputs by chance. A roof of null counts as closed.
- How good the starting QB is does not help projections of his RBs, WRs and TEs: passing efficiency, experience and past games with him were all tested, and the best cut the average miss by about 0.1%. The yes-or-no `starting_qb_change`, the team total and prop lines already cover it.
- Boosted trees, averaged with the weekly model or correcting it, look 1 to 2% better at RB and WR, but only because debut players nobody starts are projected 4 to 5 points too high. For players with two or more games they are no better, so they were not built. Check any gain on `games_before >= 2`. Lowering newcomers instead put real rookie starters about 3 points too low.
- Tested without a clear gain (six seasons): injured offensive linemen and opposing defenders, limited practices, first game back, teammates coming back, rest, night, division, turf, final week, expected points, pace, pass volume, and yards and sacks allowed. "Teammates coming back" only looked good when it used who ended up playing.
- Refitting the weights before every week instead of once a season changed the average miss by 0.004 points or less at every position (2021 to 2026), and counting this season's games three times didn't help either. Weights stay yearly.
- The depth chart's first healthy QB started 96% of games in 2025 and 2026, better than assuming last week's starter.
