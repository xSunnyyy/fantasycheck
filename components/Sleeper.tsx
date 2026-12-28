"use client";
import { useEffect, useRef, useState } from "react";
import { getJson } from "@/lib/client";
import { findTeams, readTeam, type Choice, type Read } from "@/lib/sleeper";
import { NAME_LENGTH, parseTeam, type League, type Link, type Saved } from "@/lib/team";

const EVERY = 5 * 60_000;
export type Synced = Record<string, Pick<Read, "league" | "ignored" | "unknown"> | { error: string }>;
export const linkKey = (l: Link) => `${l.league}:${l.roster}`;

/** Keeps connected teams up to date while the page is open. `latest` and `store` go to what is saved now, so an edit made meanwhile isn't lost. */
export function useSleeper(list: Saved[], season: number | undefined, week: number | undefined, latest: () => League | null, store: (l: League) => boolean): [Synced, () => void] {
  const [synced, setSynced] = useState<Synced>({});
  const links = JSON.stringify([...new Map(list.flatMap((t) => (t.sleeper ? [[linkKey(t.sleeper), { league: t.sleeper.league, roster: t.sleeper.roster }]] : []))).values()]);
  const act = useRef({ latest, store });
  const again = useRef(() => {});
  useEffect(() => { act.current = { latest, store }; });
  useEffect(() => {
    const wanted = JSON.parse(links) as Link[];
    if (!wanted.length || !season || !week) return;
    let current = true, busy = false, last = 0;
    const run = async () => {
      if (busy) return;
      busy = true;
      last = Date.now();
      const ids = await getJson<{ ids: Record<string, string> }>("sleeper.json").catch(() => null);
      const reads = await Promise.all(wanted.map(async (link): Promise<[string, Read | { error: string }]> => {
        try {
          if (!ids) throw new Error("");
          const read = await readTeam(link, season, week, ids.ids);
          return [linkKey(link), { ...read, team: parseTeam(JSON.stringify(read.team)) }];
        } catch (e) { return [linkKey(link), { error: /^(Sleeper no|This Sleeper)/.test((e as Error).message) ? (e as Error).message : "Sleeper couldn’t be read just now." }]; }
      }));
      busy = false;
      if (!current) return;
      const found = new Map(reads);
      const now = act.current.latest();
      if (now && reads.some(([, r]) => "team" in r)) act.current.store({ ...now, list: now.list.map((t) => {
        const read = t.sleeper && found.get(linkKey(t.sleeper));
        return read && "team" in read ? { ...read.team, name: t.name } : t;
      }) });
      setSynced(Object.fromEntries(reads.map(([k, r]) => [k, "team" in r ? { league: r.league, ignored: r.ignored, unknown: r.unknown } : r])));
    };
    again.current = run;
    const due = () => { if (!document.hidden && Date.now() - last >= EVERY) run(); };
    run();
    const timer = setInterval(due, 60_000);
    document.addEventListener("visibilitychange", due);
    return () => { current = false; clearInterval(timer); document.removeEventListener("visibilitychange", due); };
  }, [links, season, week]);
  return [synced, () => again.current()];
}

/** Finds someone's Sleeper teams and lets them pick one. */
export function Connect({ season, taken, onPick }: { season: number; taken: string[]; onPick: (c: Choice) => void }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<Choice[]>([]);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const find = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setFound([]); setSaid("Looking on Sleeper…");
    try {
      const teams = await findTeams(text, season);
      setFound(teams);
      setSaid(teams.length ? `Pick your team${teams.length > 1 ? `, ${teams.length} found` : ""}.` : `No ${season} teams found. Check the spelling, or paste your league’s web address instead.`);
    } catch (e) { setSaid(/^That league/.test((e as Error).message) ? (e as Error).message : "Sleeper couldn’t be read just now. Try again in a minute."); }
    setBusy(false);
  };
  return (
    <form className="grid gap-2 rounded-[20px] bg-band p-4" onSubmit={(e) => { e.preventDefault(); find(); }}>
      <div><h3>Connect a Sleeper team</h3><p className="text-sm">Fills in your roster, league settings, scoring and this week’s opponent, and keeps them up to date. No password needed.</p></div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid w-72 max-w-full gap-1 text-[13px] font-semibold">
          Sleeper username or league ID
          <input id="sleeper-id" type="text" value={text} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => setText(e.target.value)} className="control w-full !bg-sheet !text-base !font-normal" />
        </label>
        <button className="control !bg-sheet" disabled={busy}>Find my teams</button>
      </div>
      <p role="status" className="text-sm empty:hidden">{said}</p>
      {found.length > 0 && (
        <ul className="flex flex-wrap gap-2.5">
          {found.map((c) => (
            <li key={linkKey(c)}><button type="button" className="control !bg-sheet" disabled={taken.includes(linkKey(c))} onClick={() => { setFound([]); setSaid(""); setText(""); onPick(c); }}>{c.label}{taken.includes(linkKey(c)) && ", already added"}</button></li>
          ))}
        </ul>
      )}
    </form>
  );
}

/** What a connected team is synced with, and what couldn't be followed. */
export function Connection({ link, state, onSync, onLeave }: { link: Link; state?: Synced[string]; onSync: () => void; onLeave: () => void }) {
  const ok = state && "league" in state ? state : undefined;
  return (
    <div className="grid gap-2 rounded-[20px] bg-band p-4">
      <h3>Synced with Sleeper{ok && `: ${ok.league}`}</h3>
      <p role="status" className="text-sm">
        {state && "error" in state && <strong className="text-warn">{state.error} </strong>}
        {link.at ? `Last read ${new Date(link.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. Checks again when you open this page and every 5 minutes while it’s open.` : !state && "Reading your league…"}
      </p>
      {ok && ok.unknown > 0 && <p className="text-sm">{ok.unknown} {ok.unknown === 1 ? "player on your roster isn’t" : "players on your roster aren’t"} in this site’s data, so {ok.unknown === 1 ? "he’s" : "they’re"} left out.</p>}
      {ok && ok.ignored.length > 0 && <p className="text-sm"><strong>Your league differs in ways this site can’t follow:</strong> {ok.ignored.join("; ")}. Points may be off for those.</p>}
      <div className="flex flex-wrap gap-3"><button className="control !bg-sheet" onClick={onSync}>Sync now</button><button className="control !bg-sheet" onClick={onLeave}>Disconnect</button></div>
    </div>
  );
}
export const leagueName = (name: string) => name.trim().slice(0, NAME_LENGTH);
