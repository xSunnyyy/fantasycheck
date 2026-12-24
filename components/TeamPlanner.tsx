"use client";
import Link from "next/link";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FORMAT_INDEX, getJson, useFormat, useLoad, usePlayers } from "@/lib/client";
import { useNotes } from "@/lib/news";
import { useRatings, type Rating } from "@/lib/ratings";
import { bestLineup, byeWeeks, CLOSE, EMPTY, parseTeam, SLOTS, strengths, swapIn, type Entry, type Saved, type Slot } from "@/lib/team";
import { ROSTER_STATUS, TEAM_COLORS } from "@/lib/teams";
import type { Week } from "@/lib/types";
import { Loading, ScoringToggle, Select } from "./Controls";
import { NOTE_HELP, NoteList } from "./News";
import PlayerSearch from "./PlayerSearch";
import Team from "./Team";

const KEY = "my-team";
type Member = Entry & { team: string | null; note: string; rating?: Rating; started: boolean };
const UNSURE = ["Questionable", "Did not practice"];

/** The team lives only in this browser. */
function useSaved(): [Saved, (t: Saved) => boolean, boolean] {
  const text = useSyncExternalStore(
    (notify) => {
      const names = ["storage", KEY]; // other tabs, and this one
      names.forEach((n) => addEventListener(n, notify));
      return () => names.forEach((n) => removeEventListener(n, notify));
    },
    () => localStorage.getItem(KEY), () => null,
  );
  const [saved, broken] = useMemo((): [Saved, boolean] => {
    if (!text) return [EMPTY, false];
    try { return [parseTeam(text), false]; } catch { return [EMPTY, true]; }
  }, [text]);
  return [saved, (t) => {
    try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { return false; }
    dispatchEvent(new Event(KEY));
    return true;
  }, broken];
}

const button = "min-h-11 cursor-pointer border border-line bg-sheet px-4";
const cell = "border-t border-line px-2.5 py-1.5 whitespace-nowrap";

function Grid({ label, heads, children }: { label: string; heads: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto border border-line bg-sheet" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full text-sm">
        <thead className="bg-band text-left"><tr>{heads.map((h) => <th key={h} scope="col" className="px-2.5 py-2">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const Name = ({ member: m }: { member: Member }) => m.position === "DST" ? <strong>{m.name}</strong> : <Link className="link font-semibold" href={`/player?id=${m.id}`}>{m.name}</Link>;

export default function TeamPlanner() {
  const [saved, save, broken] = useSaved();
  const [message, setMessage] = useState("");
  const [format] = useFormat();
  const file = useRef<HTMLInputElement>(null);
  const list = usePlayers();
  const ratings = useRatings();
  const week = useLoad("week", () => getJson<Week>("week.json"));
  const notes = useNotes().filter((n) => saved.players.includes(n.player_id));
  if (!list.data || !ratings.data || !week.data) return <><h1>My team</h1><Loading failed={list.failed || ratings.failed || week.failed} what="your team" /></>;

  const change = (t: Saved, done: string) => setMessage(save(t) ? done : "Your browser refused to save the team. Export it to keep it.");
  const f = FORMAT_INDEX[format];
  const { rows, absent = [] } = ratings.data;
  const { games, byes, week: now, season } = week.data;
  const members = saved.players.map((id): Member => {
    const player = list.data!.find((p) => p.id === id);
    const team = id.startsWith("DST-") ? id.slice(4) : player?.team ?? null;
    const rating = rows.find((r) => r.id === id);
    const position = id.startsWith("DST-") ? "DST" : player?.position === "FB" ? "RB" : player?.position ?? "Unknown";
    const game = games.find((g) => g.home === team || g.away === team);
    const bye = (team && byes[team]) || null;
    // A backup is rated in case the starter sits, but should not be started until he does.
    const waiting = rating?.status?.startsWith("Plays if");
    const started = !!game && (game.home_score !== null || (game.time_known && Date.parse(game.kickoff) < Date.now()));
    const state = !player && !id.startsWith("DST-") ? "No longer in the data" : !team ? "Not on a roster" : !game ? (bye === now ? "On bye" : "No game this week")
      : !rating ? (player?.status && player.status !== "ACT" && ROSTER_STATUS[player.status]) || "Not rated: not an expected regular" : rating.status === "Out" ? "Out" : rating.status ?? "";
    return {
      started, id, name: player?.name ?? (id.startsWith("DST-") ? `${team} defense` : id), position, team, rating, bye,
      points: !game || !rating || rating.status === "Out" || waiting ? null : rating.points[f],
      note: [state, started && "game has started"].filter(Boolean).join(", "),
    };
  });
  const { starters, bench } = bestLineup(members, saved.slots);
  // Everyone who is out or might be: who takes his spot here, and who takes his job on his own team.
  const missing = members.filter((m) => !m.started && m.rating && (m.rating.status === "Out" || UNSURE.includes(m.rating.status ?? ""))).map((m) => {
    const absence = absent.find((a) => a.id === m.id);
    const out = m.rating!.status === "Out";
    const playing = members.map((p) => (p.id === m.id ? { ...p, points: m.rating!.points[f] } : p));
    const without = members.map((p) => (p.id === m.id ? { ...p, points: null } : p.id === absence?.backup ? { ...p, points: p.started ? p.points : absence.points[f] } : p));
    const starts = bestLineup(playing, saved.slots).starters.some((s) => s.player?.id === m.id);
    return { m, out, absence, starts, next: swapIn(playing, without, saved.slots)[0] as Member | undefined };
  });
  const promoted = (id: string) => absent.filter((a) => a.backup === id).map((a) => {
    const [now, before] = [a.points[f], a.before?.[f]];
    const from = before !== undefined && now - before >= 0.5 ? `, up from ${before.toFixed(1)}` : "";
    return a.status === "Out" ? `Steps in for ${a.name}, who is out${from}` : `Steps in if ${a.name} sits: ${now.toFixed(1)}${from}`;
  });
  const total = starters.reduce((n, s) => n + (s.player?.points ?? 0), 0);
  const off = byeWeeks(members, saved.slots, now);
  const league = rows.filter((r) => r.status !== "Out" && !r.status?.startsWith("Plays if")).map((r) => ({ position: r.position, points: r.points[f] }));

  const exportTeam = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 2)], { type: "application/json" }));
    link.download = "fantasycheck-team.json";
    link.click();
    URL.revokeObjectURL(link.href);
    setMessage("Team exported.");
  };
  const importTeam = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      const next = parseTeam(chosen.size > 100_000 ? "" : await chosen.text());
      if (saved.players.length && !confirm(`Replace your current team of ${saved.players.length} with the ${next.players.length} players in this file?`)) return;
      const unknown = next.players.filter((id) => !id.startsWith("DST-") && !list.data!.some((p) => p.id === id)).length;
      change(next, `Imported ${next.players.length} players.${unknown ? ` ${unknown} of them are not in the data.` : ""}`);
    } catch (e) { setMessage((e as Error).message); }
  };
  const row = (m: Member | null, first: React.ReactNode, key: string, extra?: React.ReactNode) => (
    <tr key={key}>
      <th scope="row" className={`${cell} text-left`}>{first}</th>
      <td className={cell}>{m ? <><Name member={m} /> {m.position}, <Team team={m.team} /></> : <strong className="text-warn">Empty: no one can fill this</strong>}</td>
      <td className={cell}>{m && (m.points !== null ? m.points.toFixed(1) : "Not available")}</td>
      <td className={cell}>{m && m.rating && m.points !== null && `${m.rating.low[f].toFixed(1)} to ${m.rating.high[f].toFixed(1)}`}</td>
      <td className={cell}>{extra}{m && promoted(m.id).map((t) => <strong key={t} className="mr-3">{t}</strong>)}{m?.note && <span className="text-warn">{m.note[0].toUpperCase() + m.note.slice(1)}</span>}</td>
    </tr>
  );

  return (
    <>
      <div className="grid gap-1">
        <h1>My team</h1>
        <p className="max-w-[75ch]">Saved only in this browser. Export a copy to back it up or move it to another device.</p>
      </div>
      {broken && <p role="alert" className="text-warn">The saved team couldn’t be read. Import a backup, or add players to start again.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-64"><PlayerSearch label="Add a player" exclude={saved.players} onPick={(p) => change({ ...saved, players: [...saved.players, p.id] }, `Added ${p.name}.`)} /></div>
        <Select
          label="Add a defense" value="" options={[["", "Choose a team"], ...Object.keys(TEAM_COLORS).filter((t) => !saved.players.includes(`DST-${t}`)).map((t): [string, string] => [t, t])]}
          onChange={(t) => t && change({ ...saved, players: [...saved.players, `DST-${t}`] }, `Added the ${t} defense.`)}
        />
        <button className={button} onClick={exportTeam} disabled={!saved.players.length}>Export</button>
        <button className={button} onClick={() => file.current?.click()}>Import</button>
        <input ref={file} type="file" accept=".json,application/json" aria-label="Team file" className="hidden" onChange={(e) => { importTeam(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <p role="status" className="min-h-6 text-sm">{message}</p>
      <ScoringToggle />
      <details className="border border-line bg-sheet p-3">
        <summary className="min-h-8 cursor-pointer font-semibold">League settings: {saved.teams} teams, {Object.values(saved.slots).reduce((a, b) => a + b, 0)} starters</summary>
        <div className="mt-2 flex flex-wrap gap-3">
          <Select label="Teams" value={String(saved.teams)} options={[8, 10, 12, 14, 16].concat([8, 10, 12, 14, 16].includes(saved.teams) ? [] : saved.teams).map(String)} onChange={(v) => change({ ...saved, teams: Number(v) }, "")} />
          {(Object.keys(SLOTS) as Slot[]).map((s) => (
            <Select
              key={s} label={SLOTS[s].label} value={String(saved.slots[s])} options={Array.from({ length: SLOTS[s].most + 1 }, (_, i) => String(i))}
              onChange={(v) => change({ ...saved, slots: { ...saved.slots, [s]: Number(v) } }, "")}
            />
          ))}
        </div>
      </details>

      {members.length === 0 ? <p>No players yet. Search for one above to start.</p> : (
        <>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>Week {now} lineup</h2>
            <p className="max-w-[80ch] text-sm text-muted">
              The highest projected lineup, {total.toFixed(1)} points (Estimate). A typical miss is 4 to 6 points a player, so anyone within {CLOSE} points is marked as a close call.
              {" "}Lineup locks aren’t tracked, so check any player whose game has started. <Link className="link" href="/status#tests">How the ratings tested</Link>
            </p>
            <Grid label="Suggested lineup" heads={["Start", "Player", "Projected", "Low to high", "Notes"]}>
              {starters.map((s, i) => row(s.player, SLOTS[s.slot].label, `${s.slot}${i}`, s.close && <span className="mr-3">Close call with {s.close.name} ({s.close.points!.toFixed(1)})</span>))}
            </Grid>
          </section>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>Injuries and who steps in</h2>
            {missing.length === 0 ? <p>None of your rated players is out, questionable or missing practice.</p> : (
              <ul className="border border-line bg-sheet">
                {missing.map(({ m, out, absence, starts, next }) => {
                  const mine = absence && saved.players.includes(absence.backup);
                  const better = absence && starts && !mine && absence.points[f] > (next?.points ?? 0);
                  return (
                    <li key={m.id} className="grid gap-1 border-t border-line px-3 py-2.5 first:border-t-0">
                      <p><Name member={m} /> {m.position}, <Team team={m.team} /> <strong className="text-warn">{out ? "Out" : `${m.rating!.status}, not ruled out`}</strong></p>
                      <p>
                        {!starts ? "He wouldn’t be in your best lineup, so nothing changes."
                          : next ? <>{out ? "Start " : "If he sits, start "}<strong>{next.name}</strong> in his place, projected {next.points!.toFixed(1)}.</>
                          : <strong className="text-warn">{out ? "No one on your bench can fill his spot." : "If he sits, no one on your bench can fill his spot."}</strong>}
                      </p>
                      {absence && (
                        <p>
                          <Link className="link" href={`/player?id=${absence.backup}`}>{absence.backup_name}</Link> takes over for {m.team}, projected {absence.points[f].toFixed(1)}
                          {absence.before && absence.points[f] - absence.before[f] >= 0.5 && `, up from ${absence.before[f].toFixed(1)}`}. {mine ? (next?.id !== absence.backup && starters.some((s) => s.player?.id === absence.backup) ? "He’s already in your lineup." : "He’s on your team.") : "He’s not on your team."}
                          {better && <strong> He projects higher than your replacement, so add him if he’s available.</strong>}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="max-w-[80ch] text-sm text-muted">From official injury reports, rosters and depth charts, as of the last update. The backup is his team’s most-used healthy player behind him. All projections are Estimates.</p>
          </section>
          {bench.length > 0 && (
            <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
              <h2>Sit</h2>
              <Grid label="Bench" heads={["Sit", "Player", "Projected", "Low to high", "Notes"]}>{bench.map((m) => row(m, "Bench", m.id))}</Grid>
            </section>
          )}
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>Weak positions this week</h2>
            <p className="max-w-[80ch] text-sm text-muted">Your best available starters against the average starter in a {saved.teams}-team league. Within 10% counts as average. Flex spots aren’t counted.</p>
            <Grid label="Position strength" heads={["Position", "Verdict", "Your average", "Typical starter"]}>
              {strengths(members, league, saved).map((s) => (
                <tr key={s.position}>
                  <th scope="row" className={`${cell} text-left`}>{s.position}</th>
                  <td className={cell}><strong className={s.verdict === "Weak" ? "text-warn" : ""}>{s.verdict}</strong>{s.missing > 0 && `, ${s.missing} ${s.missing === 1 ? "spot" : "spots"} empty`}</td>
                  <td className={cell}>{s.yours?.toFixed(1) ?? "Not available"}</td>
                  <td className={cell}>{s.typical?.toFixed(1) ?? "Not available"}</td>
                </tr>
              ))}
            </Grid>
          </section>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>Bye weeks to come</h2>
            {off.length === 0 ? <p>{Object.values(byes).some((w) => w >= now) ? "None of your players has a bye left." : `Every ${season} bye is over. Next season’s appear once its schedule loads.`}</p> : (
              <Grid label="Bye weeks" heads={["Week", "On bye", "Effect"]}>
                {off.map((b) => (
                  <tr key={b.week}>
                    <th scope="row" className={`${cell} text-left`}>{b.week}</th>
                    <td className="border-t border-line px-2.5 py-1.5">{b.off.map((p) => `${p.name} (${p.position})`).join(", ")}</td>
                    <td className={cell}>{b.short > 0 ? <strong className="text-warn">Conflict: {b.short} lineup {b.short === 1 ? "spot" : "spots"} you can’t fill</strong> : "Covered by your bench"}</td>
                  </tr>
                ))}
              </Grid>
            )}
          </section>
          {notes.length > 0 && (
            <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
              <h2>Claude analysis</h2>
              <p className="text-sm text-muted">{NOTE_HELP}</p>
              <NoteList notes={notes} players={members} />
            </section>
          )}
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <h2>Roster ({members.length})</h2>
            <Grid label="Roster" heads={["Player", "Pos", "Team", "Bye", "Remove"]}>
              {members.map((m) => (
                <tr key={m.id}>
                  <th scope="row" className={`${cell} text-left`}><Name member={m} /></th>
                  <td className={cell}>{m.position}</td><td className={cell}><Team team={m.team} link /></td>
                  <td className={cell}>{m.bye ? `Week ${m.bye}` : "Not available"}</td>
                  <td className={cell}><button className={button} aria-label={`Remove ${m.name}`} onClick={() => change({ ...saved, players: saved.players.filter((p) => p !== m.id) }, `Removed ${m.name}.`)}>Remove</button></td>
                </tr>
              ))}
            </Grid>
          </section>
        </>
      )}
    </>
  );
}
