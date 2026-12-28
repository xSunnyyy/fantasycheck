"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FORMAT_INDEX, FORMATS, useFormat, usePlayers, type Format } from "@/lib/client";
import { expected, outlook, useLive, type Now } from "@/lib/live";
import { useNotes } from "@/lib/news";
import { percent, useRatings, type Rating } from "@/lib/ratings";
import { bestLineup, byeWeeks, CLOSE, EMPTY, extra, likelyTaken, MOST_TEAMS, moves, NAME_LENGTH, ordinal, parseLeague, parseTeam, pickups, reproject, RULES, SLOTS, strengths, swapIn, teamName, winChance, type Entry, type League, type Locks, type Rule, type Rules, type Saved, type Slot } from "@/lib/team";
import { ROSTER_STATUS, TEAM_COLORS } from "@/lib/teams";
import { AHEAD_HELP, Opponent, useAhead } from "./Ahead";
import { Head, Loading, Segments, Select } from "./Controls";
import { NOTE_HELP, NoteList } from "./News";
import PlayerSearch from "./PlayerSearch";
import { Clock, Field, LiveNote, PlayerLine, Score, Who } from "./Projection";
import { Connect, Connection, leagueName, linkKey, useSleeper } from "./Sleeper";
import Team from "./Team";

const KEY = "my-team";
type Member = Entry & { team: string | null; note: string; rating?: Rating; out: boolean; started: boolean; final: boolean; now?: Now; kickoff?: number | null };
const UNSURE = ["Questionable", "Did not practice"];

const NEW: League & { lost: number } = { version: 2, active: 0, list: [EMPTY], lost: 0 };

/** The teams live only in this browser. */
function useSaved(): [League & { lost: number }, (l: League) => boolean] {
  const text = useSyncExternalStore(
    (notify) => {
      const names = ["storage", KEY]; // other tabs, and this one
      names.forEach((n) => addEventListener(n, notify));
      return () => names.forEach((n) => removeEventListener(n, notify));
    },
    () => localStorage.getItem(KEY), () => null,
  );
  const league = useMemo(() => {
    if (!text) return NEW;
    try { return parseLeague(text); } catch { return { ...NEW, lost: 1 }; }
  }, [text]);
  return [league, ({ version, active, list }) => {
    try { localStorage.setItem(KEY, JSON.stringify({ version, active, list })); } catch { return false; }
    dispatchEvent(new Event(KEY));
    return true;
  }];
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

/** Saves where players were when their games started, on every team, so later updates can't move them. */
function KeepLocks({ list, locks, save }: { list: Saved[]; locks: Locks[]; save: (list: Saved[]) => void }) {
  useEffect(() => {
    const next = list.map((t, i) => ((locks[i].in.length || locks[i].out.length) && JSON.stringify(locks[i]) !== JSON.stringify(t.locks) ? { ...t, locks: locks[i] } : t));
    if (next.some((t, i) => t !== list[i])) save(next);
  });
  return null;
}

const TextBox = ({ label, value, placeholder, onChange, id }: { label: string; value: string; placeholder: string; onChange: (v: string) => void; id?: string }) => (
  <label className="grid w-64 max-w-full gap-1 text-[13px] font-semibold text-muted">
    {label}
    <input id={id} type="text" maxLength={NAME_LENGTH} value={value} placeholder={placeholder} autoComplete="off" onChange={(e) => onChange(e.target.value)} className="control w-full !text-base !font-normal placeholder:text-muted" />
  </label>
);

export default function TeamPlanner({ updated }: { updated: React.ReactNode }) {
  const [league, store] = useSaved();
  const saved = league.list[league.active];
  const [message, setMessage] = useState("");
  const [shared, setShared] = useFormat();
  const format = saved.scoring ?? shared;
  const file = useRef<HTMLInputElement>(null);
  const list = usePlayers();
  const ratings = useRatings();
  const [everyone, setEveryone] = useState(false);
  const [editing, setEditing] = useState(false);
  const later = useAhead(format);
  const week = { data: later.week, failed: later.failed };
  const [synced, sync] = useSleeper(league.list, week.data?.season, week.data?.week, () => { try { return parseLeague(localStorage.getItem(KEY) ?? ""); } catch { return null; } }, (l) => { setShared(l.list[l.active].scoring ?? format); return store(l); });
  // Every team with a player here, in any of the leagues or their opponents.
  const mine = new Set(league.list.flatMap((t) => [...t.players, ...(t.opponent?.players ?? [])]));
  const live = useLive([...new Set([...(list.data ?? []).flatMap((p) => (mine.has(p.id) && p.team) || []), ...[...mine].flatMap((id) => (id.startsWith("DST-") ? id.slice(4) : []))])].sort(), true);
  const notes = useNotes().filter((n) => saved.players.includes(n.player_id));
  if (!list.data || !ratings.data || !week.data) return <><Head title="My team" updated={updated} /><Loading failed={list.failed || ratings.failed || week.failed} what="your team" /></>;

  const put = (next: League, done: string) => setMessage(store(next) ? done : "Your browser refused to save the team. Export it to keep it.");
  const change = (t: Saved, done: string) => {
    if (!saved.players.length) setEditing(true); // an empty team is always open, so keep it open once it has its first player
    put({ ...league, list: league.list.map((old, i) => (i === league.active ? t : old)) }, done);
  };
  const open = (active: number) => {
    setEditing(false);
    put({ ...league, active }, "");
    setShared(league.list[active].scoring ?? format); // other pages follow the team on show
  };
  const add = () => {
    put({ ...league, active: league.list.length, list: [...league.list.map((t) => ({ ...t, scoring: t.scoring ?? shared })), { ...EMPTY, scoring: format }] }, "Added a team. Connect it to Sleeper, or name it and add its players.");
    requestAnimationFrame(() => { document.getElementById("sleeper-id")?.focus(); });
  };
  const several = league.list.length > 1;
  const title = teamName(saved, league.active);
  const changed = Object.keys(saved.rules ?? {}) as Rule[];
  const f = FORMAT_INDEX[format];
  /** Every projection, under this league's own rules. */
  const under = (rules: Rules = {}) => ({
    rows: ratings.data!.rows.map((r) => reproject(r, rules)),
    absent: (ratings.data!.absent ?? []).map((a) => ({ ...reproject(a, rules), before: a.before && reproject({ position: a.position, points: a.before, stats: a.stats_before }, rules).points })),
  });
  const { rows, absent } = under(saved.rules);
  const { games, byes, week: now, season } = week.data;
  const when = `${season}-${now}`;
  const describe = (id: string, f: number, rows: Rating[], rules: Rules = {}): Member => {
    const player = list.data!.find((p) => p.id === id);
    const team = id.startsWith("DST-") ? id.slice(4) : player?.team ?? null;
    const rating = rows.find((r) => r.id === id);
    const position = id.startsWith("DST-") ? "DST" : player?.position === "FB" ? "RB" : player?.position ?? "Unknown";
    const game = games.find((g) => g.home === team || g.away === team);
    const bye = (team && byes[team]) || null;
    // A backup is rated in case the starter sits, but should not be started until he does.
    const waiting = rating?.status?.startsWith("Plays if");
    const started = !!game && (game.home_score !== null || (game.time_known && Date.parse(game.kickoff) < Date.now()));
    const out = rating ? rating.status === "Out" : !!ratings.data!.unrated_out?.includes(id);
    let seen = started ? live.of(id, team) : undefined;
    if (seen?.points && position !== "K" && position !== "DST" && Object.keys(rules).length) {
      const { points, stats } = seen; // without his stats, his points in this league aren't known
      seen = { ...seen, points: stats ? (points.map((p) => Math.round((p + extra(rules, stats, position)) * 100) / 100) as typeof points) : null };
    }
    const real = seen?.points && (seen.listed || !out) ? seen : undefined;
    const state = !player && !id.startsWith("DST-") ? "No longer in the data" : !team ? "Not on a roster" : !game ? (bye === now ? "On bye" : "No game this week")
      : out ? "Out" : !rating ? (player?.status && player.status !== "ACT" && ROSTER_STATUS[player.status]) || "Not rated: not an expected regular" : rating.status ?? "";
    return {
      out, started, now: real, final: real?.state === "final", id, name: player?.name ?? (id.startsWith("DST-") ? `${team} defense` : id), position, team, rating, bye,
      points: !game || !rating || rating.status === "Out" || waiting ? null : rating.points[f],
      note: [real?.listed && !rating ? "" : state, started && !real && "game has started"].filter(Boolean).join(", "),
    };
  };
  /** One team's week: its lineup, its opponent and its chance to win. */
  const plan = (t: Saved) => {
    const f = FORMAT_INDEX[t.scoring ?? shared];
    const { rows } = under(t.rules);
    /** Real points once he is done, and until then the projection, updated while he plays. `kickoff` keeps the original. */
    const settle = (m: Member): Member => ({ ...m, kickoff: m.points, points: m.now ? expected(m.now, f, m.id, m.points ?? 0) : m.points });
    const projected = t.players.map((id) => describe(id, f, rows, t.rules));
    // A started player stays where he was. The first time this page sees that, it assumes he was where the best lineup had him.
    const kept = t.locks?.when === when ? t.locks : { when, in: [], out: [] };
    const lock = (m: Member) => (!m.started ? undefined : kept.in.includes(m.id) ? "in" : kept.out.includes(m.id) ? "out" : undefined);
    const assumed = bestLineup(projected.map((m) => ({ ...m, locked: lock(m) })), t.slots).starters.map((s) => s.player?.id);
    const members = projected.map((m) => settle({ ...m, locked: m.started ? lock(m) ?? (assumed.includes(m.id) ? "in" : "out") : undefined }));
    const locks: Locks = { when, in: members.filter((m) => m.locked === "in").map((m) => m.id), out: members.filter((m) => m.locked === "out").map((m) => m.id) };
    const { starters, bench } = bestLineup(members, t.slots);
    const total = starters.reduce((n, s) => n + (s.player?.points ?? 0), 0);
    // This week's opponent, whose lineup is typed in.
    const facing = t.opponent?.when === when ? t.opponent : { when, players: [] };
    const theirs = facing.players.map((id) => settle(describe(id, f, rows, t.rules)));
    const size = Object.values(t.slots).reduce((a, b) => a + b, 0);
    const side = (list: Member[]) => list.map((m) => {
      if (m.final || m.points === null || !m.rating || m.kickoff == null) return { points: m.points ?? 0 };
      const { low, high } = outlook(m.now, f, m.id, { points: m.kickoff, low: m.rating.low[f], high: m.rating.high[f] });
      return { points: m.points, low, high };
    });
    const sofar = (list: Member[]) => (list.some((m) => m.now) ? list.reduce((n, m) => n + (m.now?.points![f] ?? 0), 0) : undefined);
    const ours = starters.flatMap((s) => (s.player ? [s.player] : []));
    const settled = [...ours, ...theirs].every((m) => m.final || m.points === null);
    const chance = swing && members.length && (t.sleeper ? theirs.length : theirs.length === size) ? winChance(side(ours), side(theirs), swing) : null;
    // What to change in Sleeper, where the lineup is set. Null when it isn't known.
    const todo = t.sleeper && t.locks?.when === when ? moves(members, t.locks.in, t.slots) : null;
    const full = t.sleeper ? theirs.length > 0 : theirs.length === size; // a Sleeper opponent can leave a spot empty
    return { todo, full, projected, members, locks, starters, bench, total, facing, theirs, size, settled, done: ours.length > 0 && ours.every((m) => m.final || m.points === null) && ours.some((m) => m.final), scored: sofar(ours), against: sofar(theirs), odds: chance === null ? null : settled ? chance : Math.min(0.99, Math.max(0.01, chance)) };
  };
  const swing = ratings.data.swing;
  const plans = league.list.map(plan);
  const { todo, full, projected, members, locks, starters, bench, total, facing, theirs, size, settled, done, scored, against, odds } = plans[league.active];
  const face = (players: string[], done: string) => change({ ...saved, opponent: { ...facing, players } }, done);
  const move = (m: Member) => change({ ...saved, locks: { when, in: m.locked === "in" ? locks.in.filter((p) => p !== m.id) : [...locks.in, m.id], out: m.locked === "in" ? [...locks.out, m.id] : locks.out.filter((p) => p !== m.id) } }, "");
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

  // Players worth adding: not on either team, not taken, and still to play.
  const taken = new Set([...saved.players, ...(saved.taken ?? []), ...theirs.map((m) => m.id)]);
  // A connected league says exactly who is taken.
  const likely = saved.sleeper ? new Set<string>() : likelyTaken(list.data.filter((p) => p.team && p.games >= 4).map((p) => ({ id: p.id, position: p.position === "FB" ? "RB" : p.position, average: p[format] / p.games })), saved);
  const free = rows.filter((r) => !taken.has(r.id) && (everyone || !likely.has(r.id))).map((r) => describe(r.id, f, rows, saved.rules)).filter((m) => !m.started && m.points !== null);
  const newStarters = new Set(absent.filter((a) => a.status === "Out" && (!a.before || a.points[f] - a.before[f] >= 0.5)).map((a) => a.backup));
  const adds = pickups(members, free, saved.slots).filter((a, i, all) => all.slice(0, i).filter((b) => b.player.position === a.player.position).length < 2).slice(0, 8);
  const alsoNew = free.filter((m) => newStarters.has(m.id) && !adds.some((a) => a.player.id === m.id)).sort((a, b) => b.points! - a.points!).slice(0, 4);
  const off = byeWeeks(projected, saved.slots, now);
  const strength = strengths(projected, rows.filter((r) => r.status !== "Out" && !r.status?.startsWith("Plays if")).map((r) => ({ position: r.position, points: r.points[f] })), saved);
  const weeksAhead = [...new Set(members.flatMap((m) => later.ahead?.(m.team, m.position).map((g) => g.week) ?? []))].sort((a, b) => a - b).slice(0, 4);

  const exportTeam = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 2)], { type: "application/json" }));
    link.download = `fantasycheck-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "team"}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    setMessage(`${title} exported.`);
  };
  const importTeam = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      const next = parseTeam(chosen.size > 100_000 ? "" : await chosen.text());
      if (saved.players.length && !confirm(`Replace ${title}, ${saved.players.length} players, with the ${next.players.length} players in this file?`)) return;
      const unknown = next.players.filter((id) => !id.startsWith("DST-") && !list.data!.some((p) => p.id === id)).length;
      change({ ...next, name: next.name ?? saved.name, scoring: next.scoring ?? saved.scoring }, `Imported ${next.players.length} players.${unknown ? ` ${unknown} of them are not in the data.` : ""}`);
    } catch (e) { setMessage((e as Error).message); }
  };
  const detail = (m: Member, extra?: string, slot?: string) => {
    const note = m.out ? m.note.replace(/^Out(, )?/, "") : m.note; // the bench already tags him Out
    const notes = [extra, ...promoted(m.id), note && note[0].toUpperCase() + note.slice(1)].filter(Boolean);
    return <>{[slot !== m.position && m.position, m.rating && `${m.rating.home < 0 ? "at" : "vs"} ${m.rating.opp}`].filter(Boolean).join(" ")}<Clock now={m.now} />{notes.map((t) => <span key={t} className="block font-semibold text-warn">{t}</span>)}
      {m.locked && !saved.sleeper && <button className="link block min-h-6 cursor-pointer text-left !text-inherit" onClick={() => move(m)}>{m.locked === "in" ? `I benched ${m.position === "DST" ? "them" : "him"}` : `I started ${m.position === "DST" ? "them" : "him"}`}<span className="sr-only">: {m.name}</span></button>}</>;
  };
  const upcoming = Object.values(byes).some((w) => w >= now);
  const read = saved.sleeper && synced[linkKey(saved.sleeper)];
  const problem = read && "error" in read ? read.error : null;
  const shown = editing || !members.length;
  const status = <p role="status" className="min-h-5 text-sm">{message}</p>; // other sections report here too, so it stays visible when this one is closed
  const manage = (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
    <details id="edit" className="panel scroll-mt-4" open={shown} onToggle={(e) => setEditing(e.currentTarget.open)}>
      <summary className={`flex list-none items-center justify-between gap-3 p-5 [&::-webkit-details-marker]:hidden ${members.length ? "cursor-pointer" : ""}`} onClick={(e) => { e.preventDefault(); setEditing(!shown); }}>
        <h2>Edit {several ? title : "team"}</h2>{members.length > 0 && <span aria-hidden className="control flex items-center">{shown ? "Hide" : "Show"}</span>}
      </summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-5 pb-5">
      <p className="-mt-3 text-sm text-muted">Saved only in this browser. Export a copy to back it up or move it to another device.{several && " Export and Import cover this team only."}</p>
      {saved.sleeper ? <Connection link={saved.sleeper} state={synced[linkKey(saved.sleeper)]} onSync={sync} onLeave={() => change({ ...saved, sleeper: undefined }, `${title} no longer follows Sleeper. Its players and settings stay as they were.`)} />
        : <Connect key={league.active} season={season} taken={league.list.flatMap((t) => (t.sleeper ? [linkKey(t.sleeper)] : []))} onPick={({ league: id, roster, name }) => {
          if (saved.players.length && !confirm(`Replace the ${saved.players.length} players and the settings on ${title} with your Sleeper team?`)) return;
          change({ ...saved, name: saved.name ?? (leagueName(name) || undefined), sleeper: { league: id, roster } }, "Connected to Sleeper.");
        }} />}
      <div className="flex flex-wrap items-end gap-3">
        <TextBox id="team-name" label="Team name" value={saved.name ?? ""} placeholder={teamName(EMPTY, league.active)} onChange={(name) => change({ ...saved, name: name || undefined }, "")} />
        {several && <Select label="Place in your list" value={String(league.active)} options={league.list.map((_, i): [string, string] => [String(i), ordinal(i + 1)])} onChange={(v) => {
          const list = league.list.filter((t) => t !== saved);
          list.splice(Number(v), 0, saved);
          // An unnamed team is called after its place, so say where it went instead.
          put({ ...league, active: Number(v), list }, `Moved to ${ordinal(Number(v) + 1)}.`);
        }} />}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {!saved.sleeper && <><div className="w-64 max-w-full"><PlayerSearch label="Add a player" exclude={saved.players} onPick={(p) => change({ ...saved, players: [...saved.players, p.id] }, `Added ${p.name}.`)} /></div>
        <Select
          label="Add a defense" value="" options={[["", "Choose a team"], ...Object.keys(TEAM_COLORS).filter((t) => !saved.players.includes(`DST-${t}`)).map((t): [string, string] => [t, t])]}
          onChange={(t) => t && change({ ...saved, players: [...saved.players, `DST-${t}`] }, `Added the ${t} defense.`)}
        /></>}
        <button className="control" onClick={exportTeam} disabled={!saved.players.length}>Export</button>
        {!saved.sleeper && <button className="control" onClick={() => file.current?.click()}>Import</button>}
        <input ref={file} type="file" accept=".json,application/json" aria-label="Team file" className="hidden" onChange={(e) => { importTeam(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {status}
      {!saved.sleeper && <><details>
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
      <details>
        <summary className="min-h-8 cursor-pointer font-semibold">Scoring rules: {changed.length ? `${changed.length} changed` : "usual"}</summary>
        <p className="mt-1 max-w-[80ch] text-sm text-muted">Set these to match your league. Points per catch follow the Standard, Half PPR or PPR choice at the top of the page. Yardage bonuses, kickers and defenses aren’t covered. Other pages keep the usual rules.</p>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          {(Object.keys(RULES) as Rule[]).map((r) => (
            <Select
              key={r} label={RULES[r].label} value={String(saved.rules?.[r] ?? RULES[r].usual)} options={[...new Set([...RULES[r].choices, saved.rules?.[r] ?? RULES[r].usual])].map((n): [string, string] => [String(n), String(n).replace("-", "−")])}
              onChange={(v) => { const { [r]: _, ...rest } = saved.rules ?? {}; const rules = Number(v) === RULES[r].usual ? rest : { ...rest, [r]: Number(v) }; change({ ...saved, rules: Object.keys(rules).length ? rules : undefined }, ""); }}
            />
          ))}
        </div>
      </details></>}
      {members.length > 0 && (
        <div>
          <h3>Roster ({members.length})</h3>
          <ul className="grid gap-x-10 md:grid-cols-2">
            {members.map((m) => (
              <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={`${m.position}, bye ${m.bye ? `week ${m.bye}` : "not available"}`}>
                {!saved.sleeper && <button className="control" aria-label={`Remove ${m.name}`} onClick={() => change({ ...saved, players: saved.players.filter((p) => p !== m.id) }, `Removed ${m.name}.`)}>Remove</button>}
              </PlayerLine>
            ))}
          </ul>
        </div>
      )}
      {several && (
        <button className="control justify-self-start text-warn" onClick={() => {
          if (!saved.players.length || confirm(`Delete ${title} and its ${saved.players.length} players?`)) put({ ...league, active: Math.max(0, league.active - 1), list: league.list.filter((_, i) => i !== league.active) }, `Deleted ${title}.`);
        }}>Delete {title}</button>
      )}
      </div>
    </details>
    {!shown && status}
    </div>
  );

  return (
    <>
      <Head title="My team" updated={updated}>
        {members.length > 0 && <a className="control flex items-center" href="#edit" onClick={() => setEditing(true)}>Edit team</a>}
        {league.list.length < MOST_TEAMS ? <button className="control" onClick={add}>Add team</button> : <span className="flex min-h-11 items-center text-sm text-muted">{MOST_TEAMS} teams, the most you can add</span>}
        {!saved.sleeper && <Segments label={several ? `Fantasy scoring for ${title}` : "Fantasy scoring"} value={format} options={Object.entries(FORMATS) as [Format, string][]} onChange={(scoring) => { if (saved.scoring) change({ ...saved, scoring }, ""); setShared(scoring); }} />}
      </Head>
      <KeepLocks list={league.list} locks={plans.map((p, i) => (league.list[i].sleeper ? { when, in: [], out: [] } : p.locks))} save={(list) => store({ ...league, list })} />
      {several && (
        <nav aria-label="Your teams" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 nav:grid-cols-5">
          {plans.map((p, i) => {
            const rival = p.facing.name?.trim();
            return (
              <button key={i} aria-current={i === league.active ? "true" : undefined} onClick={() => open(i)} className={`team-tab grid min-w-0 cursor-pointer content-start gap-0.5 rounded-[20px] px-4 py-3 text-left ${i === league.active ? "on" : "card"}`}>
                <span className="font-bold [overflow-wrap:anywhere]">{teamName(league.list[i], i)}</span>
                <span className="text-[13px] [overflow-wrap:anywhere]">{!p.members.length ? "No players yet" : p.odds !== null ? `${percent(p.odds)} to win${rival ? ` vs ${rival}` : ""}` : rival ? `vs ${rival}` : "No opponent yet"}</span>
                {p.members.length > 0 && <span className="text-[13px]">{p.total.toFixed(1)}{p.full && ` to ${p.theirs.reduce((n, m) => n + (m.points ?? 0), 0).toFixed(1)}`} {p.done ? "final" : "projected"}</span>}
                {!!p.todo?.length && <span className="text-[13px] font-bold">{p.todo.length} {p.todo.length === 1 ? "move" : "moves"} to make</span>}
              </button>
            );
          })}
        </nav>
      )}
      {league.lost > 0 && <p role="alert" className="text-warn">{league.lost === 1 ? "A saved team" : `${league.lost} saved teams`} couldn’t be read. Import a backup, or add players to start again.</p>}

      {members.length === 0 ? <><p>No players yet. Search for one below to start.</p>{manage}</> : (
        <>
          <div className="grid gap-3">
            <Field title={several ? `${title}, week ${now}` : `Week ${now} lineup`} f={f} total={total} sofar={scored} done={done} rows={starters.map((s, i) => ({
              key: `${s.slot}${i}`, slot: SLOTS[s.slot].label.split(" (")[0], id: s.player?.id, name: s.player?.name, team: s.player?.team,
              detail: s.player ? detail(s.player, s.close ? `Close call with ${s.close.name} (${s.close.points!.toFixed(1)})` : undefined, s.slot) : "Empty: no one can fill this",
              points: s.player?.kickoff ?? null, low: s.player?.rating?.low[f], high: s.player?.rating?.high[f], now: s.player?.now,
            }))} />
            <p className="max-w-[80ch] text-sm text-muted">
              Your highest projected lineup. A typical miss is 4 to 6 points a player, so anyone within {CLOSE} points is marked as a close call.
              {" "}{saved.sleeper ? "Once a game starts, its players count where your Sleeper lineup has them." : "Once a game starts, its players stay where this page had them, so correct any it has wrong."} <Link className="link" href="/status#tests">How the ratings tested</Link>
            </p>
            {changed.length > 0 && <p className="max-w-[80ch] text-sm text-muted">Points on this page use this league’s rules: {changed.map((r) => `${RULES[r].label.toLowerCase()} ${String(saved.rules![r]).replace("-", "−")}`).join(", ")}. Other pages use the usual rules. {!saved.sleeper && <a className="link" href="#edit" onClick={() => setEditing(true)}>Change rules</a>}</p>}
            <LiveNote live={live} />
          </div>
          <div className={`grid grid-cols-[minmax(0,1fr)] gap-7 ${bench.length ? "min-[960px]:grid-cols-2" : ""}`}>
            {bench.length > 0 && (
              <section className="panel flex flex-col p-5">
                <h2>Bench</h2>
                <ul className="mt-1 grid flex-1">
                  {bench.map((m) => (
                    <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={detail(m)}>
                      {m.now ? <Score now={m.now} id={m.id} points={m.kickoff ?? null} f={f} />
                        : m.points !== null ? <span className="text-right"><span className="number block">{m.points.toFixed(1)}</span><span className="text-xs text-muted">{m.rating!.low[f].toFixed(1)} to {m.rating!.high[f].toFixed(1)}</span></span>
                        : m.out ? <span className="pill down">Out</span> : <span className="text-xs text-muted">Not available</span>}
                    </PlayerLine>
                  ))}
                </ul>
              </section>
            )}
            <section className="panel grid grid-cols-[minmax(0,1fr)] content-start gap-3 p-5">
              <h2>This week’s matchup{facing.name?.trim() && ` vs ${facing.name.trim()}`}</h2>
              {odds !== null && (
                <div className="grid gap-2">
                  <p><strong className="text-[clamp(2.2rem,6vw,3rem)] leading-none font-[750] tracking-[-.04em] [font-stretch:125%]">{percent(odds)}</strong> chance to win{!settled && <> <span className="pill">Estimate</span></>}</p>
                  <span aria-hidden className="block h-3 overflow-hidden rounded-md bg-band"><span className="block h-full rounded-md bg-[var(--spruce)]" style={{ width: percent(odds) }} /></span>
                  <p>You {total.toFixed(1)}, them {theirs.reduce((n, m) => n + (m.points ?? 0), 0).toFixed(1)}{settled ? "" : " projected"}.{!settled && (scored ?? against) !== undefined && ` So far: you ${(scored ?? 0).toFixed(1)}, them ${(against ?? 0).toFixed(1)}.`}</p>
                </div>
              )}
              {!swing ? <p>The chance to win isn’t shown, because it did not test well enough.</p> : saved.sleeper ? !full && <p>Sleeper has no opponent’s lineup for you this week.</p> : !full && (
                <p>{theirs.length === 0 ? `Add the ${size} players your opponent is starting to see your chance to win.` : theirs.length < size ? `Add ${size - theirs.length} more to see your chance to win.` : `That’s ${theirs.length - size} more than the ${size} starters in your league settings.`}</p>
              )}
              {!saved.sleeper && <><TextBox label="Opponent’s name" value={facing.name ?? ""} placeholder="Optional" onChange={(name) => change({ ...saved, opponent: { ...facing, name: name || undefined } }, "")} />
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-60 max-w-full"><PlayerSearch label="Add their player" exclude={[...saved.players, ...theirs.map((m) => m.id)]} onPick={(p) => face([...theirs.map((m) => m.id), p.id], `Added ${p.name} to your opponent.`)} /></div>
                <Select
                  label="Their defense" value="" options={[["", "Choose a team"], ...Object.keys(TEAM_COLORS).filter((t) => ![...saved.players, ...theirs.map((m) => m.id)].includes(`DST-${t}`)).map((t): [string, string] => [t, t])]}
                  onChange={(t) => t && face([...theirs.map((m) => m.id), `DST-${t}`], `Added the ${t} defense to your opponent.`)}
                />
                {theirs.length > 0 && <button className="control" onClick={() => face([], "Cleared your opponent’s lineup.")}>Clear</button>}
              </div></>}
              {theirs.length > 0 && (
                <ul>
                  {theirs.map((m) => (
                    <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={<>{m.position}<Clock now={m.now} />{m.note && `, ${m.note}`}</>}>
                      <Score now={m.now} id={m.id} points={m.now ? m.kickoff ?? null : m.points ?? 0} f={f} />
                      {!saved.sleeper && <button className="control" aria-label={`Remove ${m.name} from your opponent`} onClick={() => face(theirs.filter((p) => p.id !== m.id).map((p) => p.id), `Removed ${m.name} from your opponent.`)}>Remove</button>}
                    </PlayerLine>
                  ))}
                </ul>
              )}
              <p className="text-sm text-muted">Compares both lineups and how far players usually land from their projections. A player who can’t play counts as 0. While games are on, it uses points so far and the time left, which hasn’t been tested the way the kickoff number has. {saved.sleeper ? "Theirs is the lineup set on Sleeper, and yours is your best one until games start." : "Their lineup clears each week."} <Link className="link" href="/status#tests">How it tested</Link></p>
            </section>
          </div>
          {saved.sleeper && members.length > 0 && (
            <section className="panel grid grid-cols-[minmax(0,1fr)] gap-3 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h2>Moves to make</h2><p className="text-sm text-muted">Make these in the Sleeper app. This page can’t change your team.</p></div>
                <div className="flex gap-2.5"><a className="control flex items-center" href={`https://sleeper.com/leagues/${saved.sleeper.league}`} target="_blank" rel="noreferrer">Open Sleeper</a><button className="control" onClick={sync}>Sync now</button></div>
              </div>
              {problem && <p className="text-sm font-semibold text-warn">{problem} These moves use what was last read.</p>}
              {!todo ? <p>Sleeper has no lineup for you this week, so there’s nothing to compare.</p> : (todo.length > 0 || (adds.length > 0 && members.some((m) => !m.started))) ? (
                <ul className="grid gap-x-10 min-[960px]:grid-cols-2 min-[960px]:[&>li:nth-child(2)]:border-t-0">
                  {todo.map(({ start, sit, gain }) => {
                    const why = sit && sit.points === null ? (sit.note.split(",")[0] || "can’t play").replace(/^./, (c) => c.toLowerCase()) : null;
                    const m = (start ?? sit)!;
                    return (
                      <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={!start ? <strong className="text-warn">Bench: {why}, and no one on your team can fill his spot</strong> : <>
                        Start{sit ? <> over <strong className="text-ink">{sit.name}</strong>{why ? <strong className="text-warn">, {why}</strong> : ` (${sit.points!.toFixed(1)})`}</> : <strong className="text-warn"> in your open spot</strong>}. {m.position}, {m.points!.toFixed(1)} projected.
                        {sit && !why && gain < CLOSE && <span className="block">Close call, so either is fine.</span>}</>}>
                        {start ? <span className="pill up"><span className="sr-only">adds </span>+{gain.toFixed(1)}</span> : <span className="pill down">Bench</span>}
                      </PlayerLine>
                    );
                  })}
                  {adds.slice(0, 1).map(({ player: p, gain, over }) => (
                    <PlayerLine key={p.id} team={p.team} id={p.id} name={p.name} detail={<>Pick up{over ? <> and start over <strong className="text-ink">{over.name}</strong> ({(over.points ?? 0).toFixed(1)})</> : " for your empty spot"}. {p.position}, {p.points!.toFixed(1)} projected.</>}>
                      <span className="pill up"><span className="sr-only">adds </span>+{gain.toFixed(1)}</span>
                    </PlayerLine>
                  ))}
                </ul>
              ) : <p>{members.every((m) => m.started || m.points === null) ? "Every game has started, so there’s nothing left to change this week." : "Nothing to change. Your Sleeper lineup is already your best one."}</p>}
              {!!todo?.length && <p className="text-sm text-muted">{todo.some((m) => m.start) && <>Lineup changes add <strong>{todo.reduce((n, m) => n + m.gain, 0).toFixed(1)}</strong> projected points in all (Estimate). </>}{adds.length > 0 && todo.some((m) => m.start) && "The pickup’s gain is on top of those. "}Players whose games have started are left alone.</p>}
            </section>
          )}
          <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <h2>Who steps in</h2>
            {missing.length === 0 ? <p>None of your rated players is out, questionable or missing practice.</p> : (
              <ul className="grid gap-3.5 grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))]">
                {missing.map(({ m, out, absence, starts, next }) => {
                  const mine = absence && saved.players.includes(absence.backup);
                  const better = absence && starts && !mine && absence.points[f] > (next?.points ?? 0);
                  return (
                    <li key={m.id} className="panel content-start p-2 pb-4">
                      <div className="flex items-center gap-3 p-3">
                        {m.team && <Team team={m.team} large />}
                        <Who id={m.id} name={m.name}>{m.position}, <strong className="font-semibold text-warn">{out ? "Out" : `${m.rating!.status}, no game status yet`}</strong></Who>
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
            <p className="text-sm text-muted">From official injury reports, players ESPN lists as out, rosters, depth charts and the inactives named 90 minutes before kickoff, as of the last update. The backup is his team’s most-used healthy player behind him. All projections are Estimates.</p>
          </section>
          {!saved.sleeper && <section className="panel grid grid-cols-[minmax(0,1fr)] gap-3 p-5">
            <h2>Pickups that would help this week</h2>
            {adds.length === 0 ? <p>No {everyone ? "" : "likely available "}player would raise your lineup this week.</p> : (
              <ul className="grid gap-x-10 min-[960px]:grid-cols-2 min-[960px]:[&>li:nth-child(2)]:border-t-0">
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
                <ul>{saved.taken!.map((id) => describe(id, f, rows, saved.rules)).map((m) => (
                  <PlayerLine key={m.id} team={m.team} id={m.id} name={m.name} detail={m.position}>
                    <button className="control" aria-label={`${m.name} is available`} onClick={() => change({ ...saved, taken: saved.taken!.filter((p) => p !== m.id) }, `${m.name} is available again.`)}>Available</button>
                  </PlayerLine>
                ))}</ul>
              </details>
            )}
            <p className="text-sm text-muted">The + is how much your projected total would rise. This site can’t see your league, so it hides the best season averages, enough to fill {saved.teams} teams (Estimate; defenses aren’t hidden). Mark anyone else who’s taken.</p>
          </section>}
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
