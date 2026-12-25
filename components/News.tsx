"use client";
import Link from "next/link";
import { useState } from "react";
import { usePlayers } from "@/lib/client";
import { useNews, useNotes, type Headline, type Note } from "@/lib/news";
import { formatTime, type Player } from "@/lib/types";
import Team from "./Team";

const IMPACT = { up: "▲ Likely up", down: "▼ Likely down", unclear: "Impact unclear" };

/** Links go to other sites, so only plain web addresses are ever rendered. */
function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return href.startsWith("https://") ? <a className="link" href={href} target="_blank" rel="noreferrer">{children}</a> : <>{children}</>;
}

export function NewsList({ items, players, limit = 50 }: { items: Headline[]; players?: Player[]; limit?: number }) {
  const [all, setAll] = useState(false);
  const names = new Map((players ?? []).map((p) => [p.id, p.name]));
  return (
    <>
      <ul className="panel text-[15px]">
        {items.slice(0, all ? undefined : limit).map((i) => (
          <li key={i.link + i.title} className="grid gap-0.5 border-t border-line px-5 py-3 first:border-t-0">
            <span className="font-[550]"><Out href={i.link}>{i.title}</Out></span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
              <span>{i.source}</span><span>{formatTime(i.time)}</span><span>{i.type}</span>
              {i.players.filter((p) => names.has(p)).map((p) => <Link key={p} className="link" href={`/player?id=${p}`}>{names.get(p)}</Link>)}
              {i.teams.map((t) => <Team key={t} team={t} link />)}
            </span>
          </li>
        ))}
      </ul>
      {!all && items.length > limit && (
        <button className="control justify-self-start" onClick={() => setAll(true)}>Show all {items.length}</button>
      )}
    </>
  );
}

export function NoteList({ notes, players }: { notes: Note[]; players?: Pick<Player, "id" | "name">[] }) {
  const names = new Map((players ?? []).map((p) => [p.id, p.name]));
  return (
    <ul className="panel text-sm">
      {notes.map((n) => (
        <li key={n.player_id} className="grid gap-1 border-t border-line px-5 py-3 first:border-t-0">
          <span className="flex flex-wrap items-center gap-x-3 font-semibold">
            {names.has(n.player_id) && <Link className="link" href={`/player?id=${n.player_id}`}>{names.get(n.player_id)}</Link>}
            <span className={`pill ${n.impact}`}>{IMPACT[n.impact]}</span><span className="font-normal text-muted">{n.confidence[0].toUpperCase() + n.confidence.slice(1)} confidence</span>
          </span>
          <span className="max-w-[80ch]">{n.summary}</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
            <span>Written {formatTime(n.created_at)}</span><span>Expires {formatTime(n.expires_at)}</span>
            {n.sources.map((s) => <Out key={s} href={s}>{s.split("/")[2].replace("www.", "")}</Out>)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export const NOTE_HELP = "Written by Claude from the linked reports. It can be wrong, and it never changes a number on this site.";

/** Claude's note and tagged headlines for one player or team. */
export function RelatedNews({ player, team }: { player?: string; team?: string }) {
  const { data, failed } = useNews();
  const notes = useNotes().filter((n) => n.player_id === player);
  const { data: players } = usePlayers(!!team);
  const items = (data?.items ?? []).filter((i) => (player ? i.players.includes(player) : i.teams.includes(team!)));
  return (
    <>
      {notes.length > 0 && (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2>Claude analysis</h2>
          <p className="text-sm text-muted">{NOTE_HELP}</p>
          <NoteList notes={notes} />
        </section>
      )}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <h2>News</h2>
        {failed ? <p role="alert">The news didn’t load. Check your connection and reload the page.</p> : !data ? <p>Loading news…</p>
          : items.length === 0 ? <p className="text-sm">No tagged headlines in the last 14 days.</p> : <NewsList items={items} players={players} limit={6} />}
      </section>
    </>
  );
}
