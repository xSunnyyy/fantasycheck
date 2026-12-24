"use client";
import { useState } from "react";
import { usePlayers } from "@/lib/client";
import { TYPES, useNews, useNotes } from "@/lib/news";
import { TEAM_COLORS } from "@/lib/teams";
import { Loading, Select } from "./Controls";
import { NewsList, NOTE_HELP, NoteList } from "./News";

export default function NewsView() {
  const { data, failed } = useNews();
  const { data: players } = usePlayers();
  const notes = useNotes();
  const [player, setPlayer] = useState("All");
  const [team, setTeam] = useState("All");
  const [type, setType] = useState("All");

  const mentioned = new Set(data?.items.flatMap((i) => i.players));
  const options = (players ?? []).filter((p) => mentioned.has(p.id)).map((p): [string, string] => [p.id, `${p.name}, ${p.position}`]);
  const items = (data?.items ?? []).filter((i) =>
    (player === "All" || i.players.includes(player)) && (team === "All" || i.teams.includes(team)) && (type === "All" || i.type === type));
  const down = Object.entries(data?.feeds ?? {}).filter(([, error]) => error).map(([name]) => name);
  return (
    <>
      <div className="grid gap-1">
        <h1>News</h1>
        <p className="max-w-[80ch]">Headlines from the last 14 days. Players and teams are tagged by rules, so some mentions are missed. Headlines never change a rating.</p>
      </div>
      {notes.length > 0 && (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2>Claude analysis</h2>
          <p className="text-sm text-muted">{NOTE_HELP}</p>
          <NoteList notes={notes} players={players} />
        </section>
      )}
      {!data ? <Loading failed={failed} what="news" /> : (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <h2>Headlines</h2>
          <div className="flex flex-wrap gap-4">
            <Select label="Player" value={player} onChange={setPlayer} options={["All", ...options]} />
            <Select label="Team" value={team} onChange={setTeam} options={["All", ...Object.keys(TEAM_COLORS)]} />
            <Select label="Type" value={type} onChange={setType} options={["All", ...TYPES]} />
          </div>
          {down.length > 0 && <p className="text-sm"><strong className="text-warn">Not updating:</strong> {down.join(", ")}. The last headlines from there are still shown.</p>}
          {items.length === 0 ? <p>No headlines match these filters.</p> : <NewsList key={player + team + type} items={items} players={players} />}
        </section>
      )}
    </>
  );
}
