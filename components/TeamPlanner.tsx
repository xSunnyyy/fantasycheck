"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FORMAT_INDEX, getJson, useFormat, useLoad, usePlayers } from "@/lib/client";
import { useNotes } from "@/lib/news";
import { percent, useRatings, type Rating } from "@/lib/ratings";
import { bestLineup, byeWeeks, CLOSE, EMPTY, likelyTaken, parseTeam, pickups, SLOTS, strengths, swapIn, winChance, type Entry, type Locks, type Saved, type Slot } from "@/lib/team";
import { ROSTER_STATUS, TEAM_COLORS } from "@/lib/teams";
import { toRows, type Recorded } from "@/lib/types";
import { AHEAD_HELP, Opponent, useAhead } from "./Ahead";
import { Head, Loading, ScoringToggle, Select } from "./Controls";
import { NOTE_HELP, NoteList } from "./News";
import PlayerSearch from "./PlayerSearch";
import { Field, PlayerLine, Who } from "./Projection";
import Team from "./Team";

const KEY = "my-team";
type Member = Entry & { team: string | null; note: string; rating?: Rating; started: boolean; final: boolean };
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

const cell = "border-t border-line px-2.5 py-2.5 whitespace-nowrap";

function Grid({ label, heads, children }: { label: string; heads: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto panel" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full text-sm">
        <thead className="text-left"><tr>{heads.map((h) => <th key={h} scope="col" className="px-2.5 py-2">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Saves where players were when their games started, so later updates can't move them. */
function KeepLocks({ locks, stored, save }: { locks: Locks; stored: Locks | undefined; save: (l: Locks) => void }) {
  const text = JSON.stringify(locks);
  useEffect(() => { if ((locks.in.length || locks.out.length) && text !== JSON.stringify(stored)) save(locks); });
  return null;
}

export default function TeamPlanner({ updated }: { updated: React.ReactNode }) {
  const [saved, save, broken] = useSaved();
  const [message, setMessage] = useState("");
  const [format] = useFormat();
  const file = useRef<HTMLInputElement>(null);
  const list = usePlayers();
  const ratings = useRatings();
  const [everyone, setEveryone] = useState(false);
  const later = useAhead();
  const week = { data: later.week, failed: later.failed };
  const record = useLoad("record", () => getJson<{ season: number; columns: string[]; rows: never[][] }>("record.json"));
  const notes = useNotes().filter((n) => saved.players.includes(n.player_id));
  if (!list.data || !ratings.data || !week.data) return <><Head title="My team" updated={updated} /><Loading failed={list.failed || ratings.failed || week.failed} what="your team" /></>;

  const change = (t: Saved, done: string) => setMessage(save(t) ? done : "Your browser refused to save the team. Export it to keep it.");
  const f = FORMAT_INDEX[format];
  const { rows, absent = [] } = ratings.data;
  const { games, byes, week: now, season } = week.data;
  const when = `${season}-${now}`;
  const results = new Map(record.data?.season === season ? toRows<Recorded>(record.data.columns, record.data.rows).filter((r) => r.week === now && r.state !== "waiting").map((r) => [r.id, r.actual ?? [0, 0, 0]]) : []);
  const describe = (id: string): Member => {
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
      started, final: started && results.has(id), id, name: player?.name ?? (id.startsWith("DST-") ? `${team} defense` : id), position, team, rating, bye,
      points: !game || !rating || rating.status === "Out" || waiting ? null : rating.points[f],
      note: [state, started && (results.has(id) ? "Final" : "game has started")].filter(Boolean).join(", "),
    };
  };
  /** Real points once the stats are published, the projection until then. */
  const settle = (m: Member): Member => (m.final ? { ...m, points: results.get(m.id)![f] } : m);
  const projected = saved.players.map(describe);
  // A started player stays where he was. The first time this page sees that, it assumes he was where the best lineup had him.
  const kept = saved.locks?.when === when ? saved.locks : { when, in: [], out: [] };
  const lock = (m: Member) => (!m.started ? undefined : kept.in.includes(m.id) ? "in" : kept.out.includes(m.id) ? "out" : undefined);
  const assumed = bestLineup(projected.map((m) => ({ ...m, locked: lock(m) })), saved.slots).starters.map((s) => s.player?.id);
  const members = projected.map((m) => settle({ ...m, locked: m.started ? lock(m) ?? (assumed.includes(m.id) ? "in" : "out") : undefined }));
  const locks: Locks = { when, in: members.filter((m) => m.locked === "in").map((m) => m.id), out: members.filter((m) => m.locked === "out").map((m) => m.id) };
  const move = (m: Member) => change({ ...saved, locks: { when, in: m.locked === "in" ? locks.in.filter((p) => p !== m.id) : [...locks.in, m.id], out: m.locked === "in" ? [...locks.out, m.id] : locks.out.filter((p) => p !== m.id) } }, "");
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

  // This week's opponent, whose lineup is typed in.
  const theirs = (saved.opponent?.when === when ? saved.opponent.players : []).map((id) => settle(describe(id)));
  const face = (players: string[], done: string) => change({ ...saved, opponent: { when, players } }, done);
  const size = Object.values(saved.slots).reduce((a, b) => a + b, 0);
  const side = (list: Member[]) => list.map((m) => ({ points: m.points ?? 0, ...(m.final || m.points === null ? {} : { low: m.rating!.low[f], high: m.rating!.high[f] }) }));
  const ours = starters.flatMap((s) => (s.player ? [s.player] : []));
  const swing = ratings.data.swing;
  const settled = [...ours, ...theirs].every((m) => m.final || m.points === null);
  const chance = swing && theirs.length === size ? winChance(side(ours), side(theirs), swing) : null;
  const odds = chance === null ? null : settled ? chance : Math.min(0.99, Math.max(0.01, chance));

  // Players worth adding: not on either team, not taken, and still to play.
  const taken = new Set([...saved.players, ...(saved.taken ?? []), ...theirs.map((m) => m.id)]);
  const likely = likelyTaken(list.data.filter((p) => p.team && p.games >= 4).map((p) => ({ id: p.id, position: p.position === "FB" ? "RB" : p.position, average: p[format] / p.games })), saved);
  const free = rows.filter((r) => !taken.has(r.id) && (everyone || !likely.has(r.id))).map((r) => describe(r.id)).filter((m) => !m.started && m.points !== null);
  const newStarters = new Set(absent.filter((a) => a.status === "Out").map((a) => a.backup));
  const adds = pickups(members, free, saved.slots).filter((a, i, all) => all.slice(0, i).filter((b) => b.player.position === a.player.position).length < 2).slice(0, 8);
  const alsoNew = free.filter((m) => newStarters.has(m.id) && !adds.some((a) => a.player.id === m.id)).sort((a, b) => b.points! - a.points!).slice(0, 4);
  const off = byeWeeks(projected, saved.slots, now);
  const strength = strengths(projected, rows.filter((r) => r.status !== "Out" && !r.status?.startsWith("Plays if")).map((r) => ({ position: r.position, points: r.points[f] })), saved);
  const weeksAhead = [...new Set(members.flatMap((m) => later.ahead?.(m.team, m.position).map((g) => g.week) ?? []))].sort((a, b) => a - b).slice(0, 4);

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
  const detail = (m: Member, extra?: string, slot?: string) => {
    const note = m.rating?.status === "Out" ? m.note.replace(/^Out(, )?/, "") : m.note; // the bench already tags him Out
    const notes = [extra, ...promoted(m.id), note && note[0].toUpperCase() + note.slice(1)].filter(Boolean);
    return <>{[slot !== m.position && m.position, m.rating && `${m.rating.home < 0 ? "at" : "vs"} ${m.rating.opp}`].filter(Boolean).join(" ")}{notes.map((t) => <span key={t} className="block font-semibold text-warn">{t}</span>)}
      {m.locked && <button className="link min-h-6 cursor-pointer text-left !text-inherit" onClick={() => move(m)}>{m.locked === "in" ? `I benched ${m.position === "DST" ? "them" : "him"}` : `I started ${m.position === "DST" ? "them" : "him"}`}<span className="sr-only">: {m.name}</span></button>}</>;
  };
  const upcoming = Object.values(byes).some((w) => w >= now);
  const manage = (
    <section id="edit" className="panel grid grid-cols-[minmax(0,1fr)] gap-4 p-5">
      <div><h2>Edit team</h2><p className="mt-1 text-sm text-muted">Saved only in this browser. Export a copy to back it up or move it to another device.</p></div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-64 max-w-full"><PlayerSearch label="Add a player" exclude={saved.players} onPick={(p) => change({ ...saved, players: [...saved.players, p.id] }, `Added ${p.name}.`)} /></div>
        <Select
          label="Add a defense" value="" options={[["", "Choose a team"], ...Object.keys(TEAM_COLORS).filter((t) => !saved.players.includes(`DST-${t}`)).map((t): [string, string] => [t, t])]}
          onChange={(t) => t && change({ ...saved, players: [...saved.players, `DST-${t}`] }, `Added the ${t} defense.`)}
        />
        <button className="control" onClick={exportTeam} disabled={!saved.players.length}>Export</button>
        <button className="control" onClick={() => file.current?.click()}>Import</button>
        <input ref={file} type="file" accept=".json,application/json" aria-label="Team file" className="hidden" onChange={(e) => { importTeam(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <p role="status" className="min-h-5 text-sm">{message}</p>
      <details>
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
      {members.length > 0 && (
        <div>
          <h3>Roster ({members.length})</h3>
          <ul className="grid gap-x-10 md:grid-cols-2">
            {members.map((m) => (
              <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={`${m.position}, bye ${m.bye ? `week ${m.bye}` : "not available"}`}>
                <button className="control" aria-label={`Remove ${m.name}`} onClick={() => change({ ...saved, players: saved.players.filter((p) => p !== m.id) }, `Removed ${m.name}.`)}>Remove</button>
              </PlayerLine>
            ))}
          </ul>
        </div>
      )}
    </section>
  );

  return (
    <>
      <Head title="My team" updated={updated}>
        {members.length > 0 && <a className="control flex items-center" href="#edit">Edit team</a>}
        <ScoringToggle />
      </Head>
      {broken && <p role="alert" className="text-warn">The saved team couldn’t be read. Import a backup, or add players to start again.</p>}

      {members.length === 0 ? <><p>No players yet. Search for one below to start.</p>{manage}</> : (
        <>
          <KeepLocks locks={locks} stored={saved.locks} save={(l) => save({ ...saved, locks: l })} />
          <div className="grid gap-3">
            <Field title={`Week ${now} lineup`} total={total} rows={starters.map((s, i) => ({
              key: `${s.slot}${i}`, slot: SLOTS[s.slot].label.split(" (")[0], id: s.player?.id, name: s.player?.name, team: s.player?.team,
              detail: s.player ? detail(s.player, s.close ? `Close call with ${s.close.name} (${s.close.points!.toFixed(1)})` : undefined, s.slot) : "Empty: no one can fill this",
              points: s.player?.points ?? null, ...(s.player?.final ? {} : { low: s.player?.rating?.low[f], high: s.player?.rating?.high[f] }),
            }))} />
            <p className="max-w-[80ch] text-sm text-muted">
              Your highest projected lineup. A typical miss is 4 to 6 points a player, so anyone within {CLOSE} points is marked as a close call.
              {" "}Once a game starts, its players stay where this page had them, so correct any it has wrong. Real points replace the projection when the stats are published, usually the next morning. <Link className="link" href="/status#tests">How the ratings tested</Link>
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-7 min-[960px]:grid-cols-[minmax(0,1fr)_380px]">
            <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
              <h2>Who steps in</h2>
              {missing.length === 0 ? <p>None of your rated players is out, questionable or missing practice.</p> : (
                <ul className="grid gap-3.5 md:grid-cols-2">
                  {missing.map(({ m, out, absence, starts, next }) => {
                    const mine = absence && saved.players.includes(absence.backup);
                    const better = absence && starts && !mine && absence.points[f] > (next?.points ?? 0);
                    return (
                      <li key={m.id} className="panel content-start p-2 pb-4">
                        <div className="flex items-center gap-3 p-3">
                          {m.team && <Team team={m.team} large />}
                          <Who id={m.id} name={m.name}>{m.position}, <strong className="font-semibold text-warn">{out ? "Out" : `${m.rating!.status}, not ruled out`}</strong></Who>
                        </div>
                        {absence && (
                          <div className="flex items-center gap-3 rounded-[17px] bg-band p-3">
                            <Team team={absence.team} large />
                            <Who id={absence.backup} name={absence.backup_name}>{out ? "takes his job" : "takes his job if he sits"}</Who>
                            <span className="flex items-baseline gap-2">
                              {absence.before && absence.points[f] - absence.before[f] >= 0.5 && <span className="text-muted"><span className="sr-only">up from </span><s>{absence.before[f].toFixed(1)}</s></span>}
                              <strong className="text-2xl font-[750] tracking-[-.02em] [font-stretch:118%]">{absence.points[f].toFixed(1)}</strong>
                            </span>
                          </div>
                        )}
                        <p className="px-3 pt-3">
                          {!starts ? "He wouldn’t be in your best lineup, so nothing changes."
                            : next ? <>{out ? "Start " : "If he sits, start "}<strong>{next.name}</strong> in his place, projected {next.points!.toFixed(1)}.</>
                            : <strong className="text-warn">{out ? "No one on your bench can fill his spot." : "If he sits, no one on your bench can fill his spot."}</strong>}
                          {absence && next?.id !== absence.backup && ` ${absence.backup_name} ${!mine ? "isn’t on your team." : starters.some((s) => s.player?.id === absence.backup) ? "is already in your lineup." : "is on your team."}`}
                          {better && <strong> He projects higher than your replacement, so add him if he’s available.</strong>}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="max-w-[80ch] text-sm text-muted">From official injury reports, rosters, depth charts and the inactives teams name 90 minutes before kickoff, as of the last update. The backup is his team’s most-used healthy player behind him. All projections are Estimates.</p>
            </section>
            {bench.length > 0 && (
              <section className="panel p-5">
                <h2>Bench</h2>
                <ul className="mt-1">
                  {bench.map((m) => (
                    <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={detail(m)}>
                      {m.points !== null ? <span className="text-right"><span className="number block">{m.points.toFixed(1)}</span><span className="text-xs text-muted">{m.final ? "scored" : `${m.rating!.low[f].toFixed(1)} to ${m.rating!.high[f].toFixed(1)}`}</span></span>
                        : m.rating?.status === "Out" ? <span className="pill down">Out</span> : <span className="text-xs text-muted">Not available</span>}
                    </PlayerLine>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-7 min-[960px]:grid-cols-2">
            <section className="panel grid grid-cols-[minmax(0,1fr)] gap-3 p-5">
              <h2>This week’s matchup</h2>
              {odds !== null && (
                <div className="grid gap-2">
                  <p><strong className="text-[clamp(2.2rem,6vw,3rem)] leading-none font-[750] tracking-[-.04em] [font-stretch:125%]">{percent(odds)}</strong> chance to win{!settled && <> <span className="pill">Estimate</span></>}</p>
                  <span aria-hidden className="block h-3 overflow-hidden rounded-md bg-band"><span className="block h-full rounded-md bg-[var(--spruce)]" style={{ width: percent(odds) }} /></span>
                  <p>You {total.toFixed(1)}, them {theirs.reduce((n, m) => n + (m.points ?? 0), 0).toFixed(1)}{settled ? "" : " projected"}.</p>
                </div>
              )}
              {!swing ? <p>The chance to win isn’t shown, because it did not test well enough.</p> : theirs.length !== size && (
                <p>{theirs.length === 0 ? `Add the ${size} players your opponent is starting to see your chance to win.` : theirs.length < size ? `Add ${size - theirs.length} more to see your chance to win.` : `That’s ${theirs.length - size} more than the ${size} starters in your league settings.`}</p>
              )}
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-60 max-w-full"><PlayerSearch label="Add their player" exclude={[...saved.players, ...theirs.map((m) => m.id)]} onPick={(p) => face([...theirs.map((m) => m.id), p.id], `Added ${p.name} to your opponent.`)} /></div>
                <Select
                  label="Their defense" value="" options={[["", "Choose a team"], ...Object.keys(TEAM_COLORS).filter((t) => ![...saved.players, ...theirs.map((m) => m.id)].includes(`DST-${t}`)).map((t): [string, string] => [t, t])]}
                  onChange={(t) => t && face([...theirs.map((m) => m.id), `DST-${t}`], `Added the ${t} defense to your opponent.`)}
                />
                {theirs.length > 0 && <button className="control" onClick={() => face([], "Cleared your opponent’s lineup.")}>Clear</button>}
              </div>
              {theirs.length > 0 && (
                <ul>
                  {theirs.map((m) => (
                    <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={[m.position, m.note].filter(Boolean).join(", ")}>
                      <span className="number">{m.points?.toFixed(1) ?? "0.0"}</span>
                      <button className="control" aria-label={`Remove ${m.name} from your opponent`} onClick={() => face(theirs.filter((p) => p.id !== m.id).map((p) => p.id), `Removed ${m.name} from your opponent.`)}>Remove</button>
                    </PlayerLine>
                  ))}
                </ul>
              )}
              <p className="text-sm text-muted">Compares both lineups and how far players usually land from their projections. A player who can’t play counts as 0. Their lineup clears each week. <Link className="link" href="/status#tests">How it tested</Link></p>
            </section>
            <section className="panel grid grid-cols-[minmax(0,1fr)] gap-3 p-5">
              <h2>Pickups that would help this week</h2>
              {adds.length === 0 ? <p>No {everyone ? "" : "likely available "}player would raise your lineup this week.</p> : (
                <ul>
                  {adds.map(({ player: p, gain, over }) => {
                    const next = later.ahead?.(p.team, p.position, 1)[0];
                    return (
                      <PlayerLine key={p.id} team={p.team} id={p.id} name={p.name} detail={<>
                        {p.position} {p.rating!.home < 0 ? "at" : "vs"} {p.rating!.opp}, {p.points!.toFixed(1)} projected. {over ? `Would replace ${over.name}.` : "Would fill an empty spot."}
                        {next && <span className="block">Next: <Opponent game={next} /></span>}
                        {(newStarters.has(p.id) || strength.some((s) => s.position === p.position && s.verdict === "Weak")) && <span className="mt-1 flex flex-wrap gap-1.5">{newStarters.has(p.id) && <span className="pill up">New starter</span>}{strength.some((s) => s.position === p.position && s.verdict === "Weak") && <span className="pill">Your weak spot</span>}</span>}
                      </>}>
                        <span className="pill up"><span className="sr-only">adds </span>+{gain.toFixed(1)}</span>
                        <button className="control" aria-label={`Mark ${p.name} as taken`} onClick={() => change({ ...saved, taken: [...(saved.taken ?? []), p.id] }, `Marked ${p.name} as taken.`)}>Taken</button>
                      </PlayerLine>
                    );
                  })}
                </ul>
              )}
              {alsoNew.length > 0 && <p><strong className="font-semibold">Also starting now because someone is out:</strong> {alsoNew.map((m, i) => <span key={m.id}>{i > 0 && ", "}<Link className="link" href={`/player?id=${m.id}`}>{m.name}</Link> ({m.position}, {m.points!.toFixed(1)})</span>)}. They wouldn’t improve your lineup this week.</p>}
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5"><input type="checkbox" className="size-5" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />Include players who are probably taken</label>
              {(saved.taken?.length ?? 0) > 0 && (
                <details>
                  <summary className="min-h-8 cursor-pointer font-semibold">Marked as taken ({saved.taken!.length})</summary>
                  <ul>{saved.taken!.map(describe).map((m) => (
                    <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={m.position}>
                      <button className="control" aria-label={`${m.name} is available`} onClick={() => change({ ...saved, taken: saved.taken!.filter((p) => p !== m.id) }, `${m.name} is available again.`)}>Available</button>
                    </PlayerLine>
                  ))}</ul>
                </details>
              )}
              <p className="text-sm text-muted">The + is how much your projected total would rise. This site can’t see your league, so it hides the best season averages, enough to fill {saved.teams} teams (Estimate; defenses aren’t hidden). Mark anyone else who’s taken.</p>
            </section>
          </div>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <h2>Weeks ahead</h2>
            {later.ahead && weeksAhead.length > 0 ? (
              <Grid label="Weeks ahead" heads={["Player", ...weeksAhead.map((w) => `Week ${w}`)]}>
                {members.map((m) => {
                  const next = later.ahead!(m.team, m.position);
                  return (
                    <tr key={m.id}>
                      <th scope="row" className={`${cell} text-left font-semibold`}>{m.name} <span className="font-normal text-muted">{m.position}</span></th>
                      {weeksAhead.map((w) => <td key={w} className={cell}><Opponent game={next.find((g) => g.week === w)} /></td>)}
                    </tr>
                  );
                })}
              </Grid>
            ) : <p>No games are scheduled after this week yet.</p>}
            <p className="max-w-[80ch] text-sm text-muted">{AHEAD_HELP}</p>
          </section>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-7 min-[960px]:grid-cols-2">
            <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
              <h2>Weak positions this week</h2>
              <Grid label="Position strength" heads={["Position", "Verdict", "Your average", "Typical starter"]}>
                {strength.map((s) => (
                  <tr key={s.position}>
                    <th scope="row" className={`${cell} text-left`}>{s.position}</th>
                    <td className={cell}><span className={`pill ${s.verdict === "Weak" ? "down" : s.verdict === "Strong" ? "up" : ""}`}>{s.verdict}</span>{s.missing > 0 && ` ${s.missing} ${s.missing === 1 ? "spot" : "spots"} empty`}</td>
                    <td className={cell}>{s.yours?.toFixed(1) ?? "Not available"}</td>
                    <td className={cell}>{s.typical?.toFixed(1) ?? "Not available"}</td>
                  </tr>
                ))}
              </Grid>
              <p className="text-sm text-muted">Your best available starters against the average starter in a {saved.teams}-team league. Within 10% counts as average. Flex spots aren’t counted.</p>
            </section>
            <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
              <h2>Bye weeks to come</h2>
              {off.length === 0 ? <p>{upcoming ? "None of your players has a bye left." : `Every ${season} bye is over. Next season’s appear once its schedule loads.`}</p> : (
                <Grid label="Bye weeks" heads={["Week", "On bye", "Effect"]}>
                  {off.map((b) => (
                    <tr key={b.week}>
                      <th scope="row" className={`${cell} text-left`}>{b.week}</th>
                      <td className="border-t border-line px-2.5 py-2.5">{b.off.map((p) => `${p.name} (${p.position})`).join(", ")}</td>
                      <td className={cell}>{b.short > 0 ? <strong className="text-warn">Conflict: {b.short} lineup {b.short === 1 ? "spot" : "spots"} you can’t fill</strong> : "Covered by your bench"}</td>
                    </tr>
                  ))}
                </Grid>
              )}
            </section>
          </div>
          {notes.length > 0 && (
            <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
              <h2>Claude analysis</h2>
              <p className="text-sm text-muted">{NOTE_HELP}</p>
              <NoteList notes={notes} players={members} />
            </section>
          )}
          {manage}
        </>
      )}
    </>
  );
}
