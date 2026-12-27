import { Head } from "@/components/Controls";
import { getCoaches, getCoverage, getIndex, getModel, getNews, getStatus, getUnmatched, getUnmatchedNews, getWeather } from "@/lib/data";
import type { Coach } from "@/lib/coaches";
import { percent } from "@/lib/ratings";
import type { PositionModel } from "@/lib/ratings";
import { formatDay, formatTime, toRows, type Value } from "@/lib/types";

const cell = "border-b border-line px-2.5 py-2.5 text-right whitespace-nowrap";

function Grid({ caption, seasons, data, suffix = "" }: {
  caption: string; seasons: number[]; data: Record<string, Record<string, number | null>>; suffix?: string;
}) {
  return (
    <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 border-b border-line bg-sheet px-2.5 py-2 text-left">Source</th>
            {seasons.map((s) => <th key={s} scope="col" className={cell}>{s}</th>)}
          </tr>
        </thead>
        <tbody>
          {Object.entries(data).map(([label, counts]) => (
            <tr key={label}>
              <th scope="row" className="sticky left-0 max-w-40 border-b border-line bg-sheet px-2.5 py-2.5 text-left font-semibold">{label}</th>
              {seasons.map((s) => (
                <td key={s} className={cell}>
                  {counts[s] ? `${counts[s].toLocaleString("en-US")}${suffix}` : <strong className="text-warn">None</strong>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const words = (groups: string[] | undefined) => (groups?.length ? groups.map((g) => g.replaceAll("_", " ")).join(", ") : "none");

function Tests({ caption, models, digits, miss = "Average miss" }: { caption: string; models: Record<string, Pick<PositionModel, "tests" | "seasons" | "used">>; digits: number; miss?: string }) {
  return (
    <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-left"><tr>{["Position", "Method", miss, "Order", "Used"].map((h) => <th key={h} scope="col" className="px-2.5 py-2">{h}</th>)}</tr></thead>
        {Object.entries(models).map(([position, m]) => (
          <tbody key={position} className="border-t-2 border-line">
            {m.tests.map((t, i) => (
              <tr key={t.name}>
                {i === 0 && <th scope="rowgroup" rowSpan={m.tests.length} className="px-2.5 py-1 text-left align-top !text-ink">{position}<span className="block font-normal text-muted">{m.seasons[0]} to {m.seasons[1]}</span></th>}
                <td className="px-2.5 py-1 whitespace-nowrap">{t.name}</td>
                <td className="px-2.5 py-1">{t.miss.toFixed(digits)}</td>
                <td className="px-2.5 py-1">{t.order?.toFixed(3) ?? "Not tested"}</td>
                <td className="px-2.5 py-1">{t.name === m.used && <strong className="pill on">Used</strong>}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export default function StatusPage() {
  const model = getModel();
  const { sources, probes, season } = getStatus();
  const coverage = getCoverage();
  const index = getIndex();
  const unmatched = getUnmatched();
  const news = getNews();
  const unsure = getUnmatchedNews();
  const weather = getWeather();
  const coaches = getCoaches();
  const titled = toRows<Coach>(coaches.columns, coaches.rows as Value[][]).filter((c) => c.role === "OC" || c.role === "DC");
  const blank = titled.filter((c) => !c.name);
  const single = titled.filter((c) => c.name && !c.verified);
  const names = (list: Coach[]) => list.map((c) => `${c.season} ${c.team} ${c.role}${c.name ? ` (${c.name})` : ""}`).join(", ");
  return (
    <>
      <Head title="Data status" />

      <section className="grid gap-2">
        <h2>Sources in use, {season} season</h2>
        <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label="Sources in use">
          <table className="w-full text-sm">
            <thead className="text-left">
              <tr>{["Source", "State", "Last updated by source", "Rows"].map((h) => <th key={h} scope="col" className="px-2.5 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <th scope="row" className="px-2.5 py-2.5 text-left font-semibold">{s.label}</th>
                  <td className="px-2.5 py-2.5">{s.state === "ok" ? "Current" : s.state === "unpublished" ? (s.id === "inactives" ? "Nobody listed yet" : "Published after the season") : <strong className="text-warn">Stale: last update failed</strong>}</td>
                  <td className="px-2.5 py-2.5">{formatTime(s.updated)}</td>
                  <td className="px-2.5 py-2.5">{s.rows?.toLocaleString("en-US") ?? "Not available"}</td>
                </tr>
              ))}
              {probes.map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <th scope="row" className="px-2.5 py-2.5 text-left font-semibold">{p.label}</th>
                  <td className="px-2.5 py-2.5" colSpan={3}>
                    {p.state === "ok" ? "Working" : p.state === "partial" ? "Working. Past games are being filled in." : <strong className="text-warn">Not available ({p.error})</strong>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-2">
        <h2>Rows by season</h2>
        <p className="text-sm text-muted">Measured {formatTime(coverage.measured)}. The latest season is still in progress.</p>
        <Grid caption="Rows by season" seasons={coverage.seasons} data={coverage.rows} />
      </section>

      <section className="grid gap-2">
        <h2>How complete the partial fields are</h2>
        <p className="max-w-[75ch] text-sm text-muted">
          Share of all plays with a value, or of outdoor games for temperature. Coverage is charted on pass plays only, so
          about 40 to 50% is complete.
        </p>
        <Grid caption="Field completeness" seasons={coverage.seasons} data={coverage.fields} suffix="%" />
      </section>

      <section className="grid gap-2">
        <h2>Player matching</h2>
        <p className="max-w-[75ch]">
          {index.players.toLocaleString("en-US")} players since 2016, joined by ID and never by name.{" "}
          {unmatched === 0 ? "Every quarterback, back, receiver, tight end and kicker with a snap was matched." : `${unmatched} player-seasons in the snap counts could not be matched, so those games have no snap data.`}
        </p>
      </section>

      <section className="grid gap-2">
        <h2>Coordinators and play-callers</h2>
        <p className="max-w-[75ch]">
          Compiled by hand from Wikipedia team-season pages, checked against each coach’s own article, plus a few news reports. Last checked {formatDay(coaches.checked)}.
          This list does not update itself, so a firing after that date won’t appear until someone edits the file. Coaches who filled in for a single game are left out.
        </p>
        <p className="max-w-[75ch]"><strong>No one listed with the title ({blank.length}):</strong> {names(blank)}. Usually the head coach did the job.</p>
        <p className="max-w-[75ch]"><strong>Found in only one place ({single.length}):</strong> {names(single)}.</p>
        <p className="max-w-[75ch]">Play-callers are recorded only where a source says so. That covers every 2026 offense as of the opener, but few defenses or past seasons. Scheme names are blank throughout.</p>
      </section>

      <section id="tests" className="grid gap-2">
        <h2>Model test results</h2>
        <p className="max-w-[75ch]">
          Each season was projected using earlier seasons only, including the choice of which inputs to keep. A method is used only if it beats every baseline on both measures.
          Average miss is in half-PPR points, lower is better. Order runs from 0, no better than chance, to 1, a perfect ranking.
        </p>
        <h3>Weekly ratings</h3>
        <Tests caption="Weekly rating tests" models={model.weekly} digits={2} />
        <ul className="grid max-w-[75ch] list-disc gap-1.5 pl-5">
          <li>
            <strong>Before player props, expert consensus orders players better than this model:</strong>{" "}
            {Object.entries(model.weekly).filter(([, m]) => m.expert).map(([q, m]) => `${q} ${m.expert!.expert.toFixed(3)} against ${m.expert!.model.toFixed(3)}`).join(", ")}{" "}
            (PPR, same players, {Math.max(...Object.values(model.weekly).map((m) => m.expert?.weeks ?? 0))} weeks). Those rankings can’t be republished here, so the site uses its own.
          </li>
          <li>Tests cover likely starters who played: the top {Object.entries(model.weekly).filter(([, m]) => m.expert).map(([q, m]) => `${m.judged} ${q}s`).join(", ")} by recent average each week. Late scratches are not counted as misses.</li>
          <li>Past weeks use the weather and starting quarterback that actually happened. Live ratings use a forecast and the depth chart, so expect them to do slightly worse.</li>
          <li>
            <strong>Weather</strong> means rain, wind above 10 mph, snow and temperatures below freezing. It is judged on past games with rain, snow, freezing cold or 15 mph wind, and kept only if it cuts the average miss there without adding more than 0.1% to the miss overall.{" "}
            {Object.entries(model.weekly).flatMap(([q, m]) => (m.weather ? [`${q} ${m.weather.miss[0].toFixed(2)} to ${m.weather.miss[1].toFixed(2)}${m.weather.kept.length === 2 ? "" : m.weather.kept.length ? " (freezing left out)" : " (not used)"}`] : [])).join(", ")}.
            {" "}Rain and snow count by their forecast chance, and a roof that might open counts as closed. Only about 24 games since 2017 had snow, so that effect is the least certain.
          </li>
          <li>The low to high range held {Object.entries(model.weekly).map(([q, m]) => `${Math.round((m.inside ?? 0) * 100)}% of ${q}`).join(", ")} results, against a goal of 60%.</li>
          {Object.entries(model.weekly).filter(([, m]) => m.expert).map(([q, m]) => <li key={q}><strong>{q}</strong> keeps {words(m.groups)}. Tested and left out: {words(m.dropped)}.</li>)}
          <li><strong>K and DST</strong> use a simple method: their own average pulled toward the league’s, plus betting lines, a roof and the weather for kickers, and what the opponent usually gives up to defenses.</li>
          <li>Weights were last fitted through week {model.trained_through[1]} of {model.trained_through[0]}. They are refitted when a new season starts.</li>
        </ul>
        <h3>Player props</h3>
        <p className="max-w-[75ch]">
          The weekly rating is then moved toward the player’s over/under lines, but only where that beat the model above on both measures. Kickers and defenses don’t use them.
        </p>
        <Tests caption="Player prop tests" digits={2} models={Object.fromEntries(Object.entries(model.weekly).flatMap(([q, m]) => m.props?.tests
          ? [[q, { ...m, tests: m.props.tests, seasons: m.props.seasons!, used: m.props.use ? "With player props" : "Without" }]] : []))} />
        <ul className="grid max-w-[75ch] list-disc gap-1.5 pl-5">
          <li>
            <strong>Against expert rankings with props included:</strong>{" "}
            {Object.entries(model.weekly).filter(([, m]) => m.props?.use && m.props.expert).map(([q, m]) => `${q} ${m.props!.expert!.with.toFixed(3)} against ${m.props!.expert!.expert.toFixed(3)}, up from ${m.props!.expert!.without.toFixed(3)}`).join("; ")}{" "}
            (PPR order, {Math.max(...Object.values(model.weekly).map((m) => m.props?.expert?.weeks ?? 0))} weeks).
          </li>
          <li>This rests on fewer seasons than the main tests. Lines are stored from 2024, and none are available for weeks 14 to 18 of 2025.</li>
          <li>Tests use each player’s opening line, so nothing from the game can leak in. Live ratings use the latest line, and a player without one keeps the model’s number.</li>
          <li>Lines come from DraftKings through ESPN’s public but undocumented odds data. If it stops working, the ratings fall back to the model alone.</li>
        </ul>
        <h3>Your league’s scoring rules</h3>
        <p className="max-w-[75ch]">
          In My team, each projection is adjusted by the stats the model expects times what your league pays differently. One common rule per position was tested on the same past seasons, starting from half PPR. Average miss without and with the adjustment:
        </p>
        <ul className="grid max-w-[75ch] list-disc gap-1.5 pl-5">
          {Object.entries(model.weekly).filter(([, m]) => m.stats).map(([q, m]) => <li key={q}><strong>{q}</strong>, {m.stats!.example}: {m.stats!.miss.map((n) => n.toFixed(2)).join(" to ")}. The adjusted range held {percent(m.stats!.inside)} of results.</li>)}
          <li>Other rules use the same method but weren’t each tested. Bonuses for long games, kickers and defenses aren’t covered.</li>
        </ul>
        <h3>Touchdown chance</h3>
        <p className="max-w-[75ch]">
          The chance that a player runs or catches a touchdown, if he plays. Passing touchdowns don’t count. It uses how often he has scored, his red-zone carries and targets, his workload and snaps, and the points betting lines expect from his team.
          Error is the Brier score, lower is better. Order here is how often a player who scored had been given a higher chance than one who didn’t, so 0.5 is no better than chance.
        </p>
        <Tests caption="Touchdown chance tests" digits={3} miss="Error" models={Object.fromEntries(Object.entries(model.weekly).flatMap(([q, m]) => m.touchdowns ? [[q, m.touchdowns]] : []))} />
        <ul className="grid max-w-[75ch] list-disc gap-1.5 pl-5">
          {Object.entries(model.weekly).filter(([, m]) => m.touchdowns).map(([q, m]) => (
            <li key={q}><strong>{q}</strong>, from the least to the most likely fifth: {m.touchdowns!.calibration.map(([said, did]) => `said ${percent(said)}, scored ${percent(did)}`).join("; ")}.</li>
          ))}
          <li>No sportsbook touchdown odds are used, because no free source was found that allows it without a key. DraftKings yardage lines were tried as an input and barely helped, so they are left out.</li>
          <li>It is shown on its own and does not change the projected points, which already allow for touchdowns.</li>
        </ul>
        <h3>Projections during games</h3>
        <p className="max-w-[75ch]">
          While a game is on, a projection becomes points so far plus the share of the kickoff projection for the time left. This was checked after each quarter on 4,579 games from 2025 and 2026, using each player’s recent average in place of the projection.
          At halftime the average miss fell from 6.7 to 4.9 points at QB, 5.9 to 4.0 at RB, 5.5 to 3.8 at WR and 4.8 to 3.4 at TE. Assuming a player keeps up his pace did worse. Kickers and defenses weren’t tested. The live points themselves matched the published stats in all 224 games checked, weeks 1 to 15 of 2026.
        </p>
        <h3>Chance of winning a matchup</h3>
        <p className="max-w-[75ch]">
          {model.matchup.games.toLocaleString("en-US")} pairs of random lineups from {model.matchup.seasons[0]} to {model.matchup.seasons[1]}, with the size of a typical swing fitted on earlier seasons only.{" "}
          {model.matchup.calibration.map(([said, did]) => `When it said ${percent(said)}, that side won ${percent(did)}`).join(". ")}.
          {!model.matchup.use && " That was not accurate enough, so My team does not show it."} It covers players who played, so a late scratch makes a real matchup less certain.
        </p>
        <h3>Draft board, once ADP exists</h3>
        <Tests caption="Draft board tests with ADP" models={model.draft} digits={1} />
        <h3>Draft board, before ADP exists</h3>
        <Tests caption="Draft board tests without ADP" models={model.draft_early} digits={1} />
        <ul className="grid max-w-[75ch] list-disc gap-1.5 pl-5">
          <li>Tests cover veterans with an ADP, full-season points. ADP’s own order scored {Object.entries(model.draft).filter(([, m]) => m.adp_order).map(([q, m]) => `${q} ${m.adp_order!.toFixed(3)}`).join(", ")} in PPR. With only six seasons, small gaps between methods mean little.</li>
          <li>Rookies are projected from ADP alone, or from NFL draft position until ADP exists. Average miss with ADP: {Object.entries(model.draft).filter(([, m]) => m.rookie_miss).map(([q, m]) => `${q} ${m.rookie_miss!.toFixed(0)} points (${m.rookies_tested} players)`).join(", ")}. QB and TE are very small samples. Adding NFL draft position to ADP helped only at WR. Combine results, landing spot and vacated work did not clearly help anywhere.</li>
        </ul>
      </section>

      <section className="grid gap-2">
        <h2>Known gaps</h2>
        <ul className="grid max-w-[75ch] list-disc gap-1.5 pl-5">
          <li>Man, zone and coverage type start in 2018. The provider changed in 2023 and labels plays differently, so compare teams only within a season.</li>
          <li>Participation data (personnel, box, pressure, coverage) is published after a season ends.</li>
          <li>This season’s personnel, coverage and pressure figures are last season’s, marked Estimate. Blitz, motion and play action are current.</li>
          <li>Raiders and Chargers games before their moves appear under LV and LAC.</li>
          <li>Official inactives come from ESPN’s public injury list, read every half hour in the 100 minutes before a kickoff. Before that, everyone ESPN lists as Out counts as out, including a few it only expects to miss the game. The league’s status replaces it once announced. If a read fails, the last list stands.</li>
          <li>FTN charting (play action, motion, screens, blitz) starts in 2022.</li>
          <li>Depth charts are weekly through 2024 and dated snapshots from 2025.</li>
          <li>The trades file stops at April 17, 2026, so later trades show as “Not a listed trade”.</li>
          <li>{Object.keys(weather.games).length ? `${Object.keys(weather.games).length} outdoor games had no recorded temperature. They use Open-Meteo’s historical weather model for the kickoff hour, marked Estimate.` : "Some outdoor games, mostly in 2022, have no recorded temperature. Estimates have not been filled in yet."}</li>
          <li>Weekly expert rankings start in late 2020. They are used for testing only.</li>
        </ul>
      </section>

      <section className="grid gap-2">
        <h2>News feeds</h2>
        <ul className="flex flex-wrap gap-x-6 gap-y-1">
          {Object.entries(news.feeds).map(([name, error]) => (
            <li key={name}>{name}: {error ? <strong className="text-warn">stale, last update failed</strong> : `${news.items.filter((i) => i.source === name).length} headlines`}</li>
          ))}
        </ul>
        <p className="max-w-[75ch]">
          Only the headline, link, source and time are kept, for 14 days. Promo-code ads and exact reprints are dropped. RotoWire and ESPN tags use their player IDs.
          Elsewhere a full name counts only beside the player’s team or position.
          RotoWire’s feed holds five updates at a time, so most of its updates between runs are missed.
        </p>
        <p className="max-w-[75ch]">
          <strong>Names left untagged in the latest headlines ({unsure.length}):</strong>{" "}
          {unsure.length ? unsure.map((u, i) => <span key={u.link + u.name}>{i > 0 && ", "}<a className="link" href={u.link}>{u.name.replace(/\b[a-z]/g, (c) => c.toUpperCase())}</a></span>) : "none"}.
        </p>
      </section>

      <section className="grid gap-2">
        <h2>Credits</h2>
        <ul className="grid max-w-[75ch] gap-1.5">
          <li>Coordinators and play-callers: compiled from <a className="link" href="https://en.wikipedia.org">Wikipedia</a> (CC BY-SA 4.0) and the news reports linked on each coach’s page.</li>
          <li>Stats, rosters and schedules: <a className="link" href="https://nflverse.nflverse.com">nflverse</a> (CC BY 4.0). Snap counts originate from Pro Football Reference.</li>
          <li>Charting, and participation from 2023: FTN Data through nflverse (CC BY-SA 4.0).</li>
          <li>Average draft position: <a className="link" href="https://fantasyfootballcalculator.com">Fantasy Football Calculator</a>.</li>
          <li>News: headlines link to {Object.keys(news.feeds).join(", ")}, who own them.</li>
          <li>Weather: <a className="link" href="https://open-meteo.com">Open-Meteo</a> (CC BY 4.0).</li>
        </ul>
      </section>
    </>
  );
}
