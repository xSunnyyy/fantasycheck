# FantasyCheck

A personal NFL fantasy research site. A Python pipeline writes compact JSON into `public/data/`, and a static Next.js site reads it. There is no server, database, login or API key.

## Run it

You need Node 22 or later. The data is already in the repo, so this is all the site needs:

```bash
npm ci
npm run dev
```

Then open http://localhost:3000. `npm run build` writes the finished static site to `out/`.

`npm test` checks the My Team rules. Your team is saved only in your browser, so use Export on that page to back it up.

## Refresh the data

You need Python 3.13.

```bash
python3 -m venv .venv
.venv/bin/pip install -r pipeline/requirements.txt
.venv/bin/python -m pytest -q pipeline
.venv/bin/python -m pipeline.build
```

- `pipeline.build --history` also rebuilds completed seasons, which daily runs leave alone.
- `pipeline.coverage` remeasures what each source covers. It downloads about 1 GB.

- `pipeline.backtest` retests and refits the ratings in about a minute. Run it after changing an input. It also runs by itself when a new season starts.

- Player props come from ESPN's public but undocumented odds data. If it stops working, Data status says so and the ratings carry on without them.

A rebuild with `--history` also downloads about 1 GB, and takes a minute or two on a fast connection.

## Automatic updates

`.github/workflows/data.yml` runs the tests, rebuilds the data, and commits to `main` only if something changed. All times are Eastern, and GitHub handles daylight saving:

- September to February: daily at 7:17 a.m., 12:20, 4:20 and 8:20 p.m., plus every half hour in the 100 minutes before a kickoff.
- March to August: Mondays at 7:17 a.m.

It also runs when pipeline code changes on `main`. GitHub can start scheduled runs late. To run one yourself, go to **Actions > Update data > Run workflow**.

If a source is down, the run uses the last cached copy and marks that source stale. If data fails validation, the run fails and the site keeps the last good data.

Commits use the repository owner's GitHub no-reply address. To use a different identity, add the repository variables `COMMIT_NAME` and `COMMIT_EMAIL` under **Settings > Secrets and variables > Actions > Variables**. The email must belong to the GitHub account connected to Vercel.

## Deploy on Vercel

1. In Vercel, choose **Add New > Project** and import this repository. Keep the default settings.
2. Vercel redeploys on every push to `main`. The schedule above makes at most three data commits a day, plus up to two from the notes task, against a Hobby limit of 100 deployments.
3. On the Hobby plan, the project owner must be the author of each commit from a private repo, or the deployment is blocked. See [Vercel's rules](https://vercel.com/docs/deployments/troubleshoot-project-collaboration).

### Make the site private

Vercel Authentication is available on Hobby and can cover the production site ([docs](https://vercel.com/docs/deployment-protection)):

1. Open the project's **Settings > Deployment Protection**.
2. Turn on **Vercel Authentication** and choose **All Deployments**. "Standard Protection" leaves the production domain public.
3. Open the site in a private window. It should ask you to log in to Vercel.

## Claude notes

Optional. A scheduled task in the Claude desktop app can write short player notes from new headlines, using your Claude plan. Setup steps and the exact prompt are in [docs/claude-notes-task.md](docs/claude-notes-task.md). The site works the same without it.

## Updating coordinators

Coordinators and play-callers live in `pipeline/reference/coordinators.csv` and do not update themselves. When one changes, set `end_week` on the old row, add a row with a `source_url`, and change `CHECKED` in `pipeline/coaches.py`. Pushing to `main` rebuilds the data. A malformed row stops the build and keeps the last good data.
