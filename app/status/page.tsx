import { getCoverage, getIndex, getStatus, getUnmatched } from "@/lib/data";
import { formatTime } from "@/lib/types";

const cell = "border-b border-line px-2.5 py-1.5 text-right whitespace-nowrap";

function Grid({ caption, seasons, data, suffix = "" }: {
  caption: string; seasons: number[]; data: Record<string, Record<string, number | null>>; suffix?: string;
}) {
  return (
    <div className="overflow-x-auto border border-line bg-sheet" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="bg-band">
            <th scope="col" className="sticky left-0 border-b border-line bg-band px-2.5 py-2 text-left">Source</th>
            {seasons.map((s) => <th key={s} scope="col" className={cell}>{s}</th>)}
          </tr>
        </thead>
        <tbody>
          {Object.entries(data).map(([label, counts]) => (
            <tr key={label}>
              <th scope="row" className="sticky left-0 max-w-40 border-b border-line bg-sheet px-2.5 py-1.5 text-left font-semibold">{label}</th>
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

export default function StatusPage() {
  const { sources, probes, season } = getStatus();
  const coverage = getCoverage();
  const index = getIndex();
  const unmatched = getUnmatched();
  return (
    <>
      <h1>Data status</h1>

      <section className="grid gap-2">
        <h2>Sources in use, {season} season</h2>
        <div className="overflow-x-auto border border-line bg-sheet" tabIndex={0} role="region" aria-label="Sources in use">
          <table className="w-full text-sm">
            <thead className="bg-band text-left">
              <tr>{["Source", "State", "Last updated by source", "Rows"].map((h) => <th key={h} scope="col" className="px-2.5 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <th scope="row" className="px-2.5 py-1.5 text-left font-semibold">{s.label}</th>
                  <td className="px-2.5 py-1.5">{s.state === "ok" ? "Current" : s.state === "unpublished" ? "Published after the season" : <strong className="text-warn">Stale: last update failed</strong>}</td>
                  <td className="px-2.5 py-1.5">{formatTime(s.updated)}</td>
                  <td className="px-2.5 py-1.5">{s.rows?.toLocaleString("en-US") ?? "Not available"}</td>
                </tr>
              ))}
              {probes.map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <th scope="row" className="px-2.5 py-1.5 text-left font-semibold">{p.label}</th>
                  <td className="px-2.5 py-1.5" colSpan={3}>
                    {p.state === "ok" ? "Working" : <strong className="text-warn">Not available ({p.error})</strong>}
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
        <h2>Model test results</h2>
        <p>Not available. Ratings and their tests arrive in Phase 5.</p>
      </section>

      <section className="grid gap-2">
        <h2>Known gaps</h2>
        <ul className="grid max-w-[75ch] list-disc gap-1.5 pl-5">
          <li>Man, zone and coverage type start in 2018. The provider changed in 2023 and labels plays differently, so compare teams only within a season.</li>
          <li>Participation data (personnel, box, pressure, coverage) is published after a season ends.</li>
          <li>This season’s personnel, coverage and pressure figures are last season’s, marked Estimate. Blitz, motion and play action are current.</li>
          <li>Raiders and Chargers games before their moves appear under LV and LAC.</li>
          <li>FTN charting (play action, motion, screens, blitz) starts in 2022.</li>
          <li>Depth charts are weekly through 2024 and dated snapshots from 2025.</li>
          <li>The trades file stops at April 17, 2026, so trades made during the 2026 season are missing.</li>
          <li>Many outdoor games since 2022 have no recorded temperature.</li>
          <li>Weekly expert rankings start in late 2020.</li>
        </ul>
      </section>

      <section className="grid gap-2">
        <h2>News feeds tested</h2>
        <p className="text-sm text-muted">Headlines returned when coverage was measured. News arrives in Phase 4.</p>
        <ul className="flex flex-wrap gap-x-6 gap-y-1">
          {Object.entries(coverage.feeds).map(([name, items]) => (
            <li key={name}>{name}: {items ? items : <strong className="text-warn">not working</strong>}</li>
          ))}
        </ul>
      </section>

      <section className="grid gap-2">
        <h2>Credits</h2>
        <ul className="grid max-w-[75ch] gap-1.5">
          <li>Stats, rosters and schedules: <a className="link" href="https://nflverse.nflverse.com">nflverse</a> (CC BY 4.0). Snap counts originate from Pro Football Reference.</li>
          <li>Charting, and participation from 2023: FTN Data through nflverse (CC BY-SA 4.0).</li>
          <li>Average draft position: <a className="link" href="https://fantasyfootballcalculator.com">Fantasy Football Calculator</a>.</li>
          <li>Weather: <a className="link" href="https://open-meteo.com">Open-Meteo</a> (CC BY 4.0).</li>
        </ul>
      </section>
    </>
  );
}
