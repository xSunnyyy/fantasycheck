"use client";
import { useId, useState } from "react";
import { usePlayers } from "@/lib/client";
import type { Player } from "@/lib/types";

const plain = (s: string) => s.normalize("NFD").replace(/[^a-zA-Z0-9 ]/g, "").toLowerCase();

/** Type-ahead player picker. The player list loads the first time the box is focused. */
export default function PlayerSearch({ label, onPick, exclude = [] }: { label: string; onPick: (p: Player) => void; exclude?: string[] }) {
  const id = useId();
  const [wanted, setWanted] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const { data, failed } = usePlayers(wanted);
  const query = plain(text.trim());
  const matches = !query || !data ? [] : data
    .filter((p) => !exclude.includes(p.id) && plain(p.name).includes(query))
    .sort((a, b) => Number(!!b.team) - Number(!!a.team) || b.half - a.half || (b.last ?? 0) - (a.last ?? 0))
    .slice(0, 8);
  const pick = (p: Player) => { setText(""); setActive(0); onPick(p); };

  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setText(""); }}>
      <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="pointer-events-none absolute top-3.5 left-3 text-muted"><circle cx="7" cy="7" r="5" /><path d="M11 11l3.5 3.5" /></svg>
      <input
        type="search" role="combobox" aria-label={label} placeholder={label} autoComplete="off"
        aria-expanded={matches.length > 0} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={matches[active] ? `${id}-${active}` : undefined}
        value={text} onFocus={() => setWanted(true)} onChange={(e) => { setText(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, matches.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && matches[active]) { e.preventDefault(); pick(matches[active]); }
          else if (e.key === "Escape") setText("");
        }}
        className="control w-full !pr-2 !pl-9 !text-base !font-normal placeholder:text-muted"
      />
      <ul id={id} role="listbox" aria-label="Matching players" className={`absolute right-0 z-50 mt-1.5 w-full min-w-72 rounded-2xl bg-sheet p-1.5 shadow-[0_12px_40px_rgb(4_24_26/.28)] ${matches.length ? "" : "hidden"}`}>
        {matches.map((p, i) => (
          <li
            key={p.id} id={`${id}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}
            className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-[10px] px-3 ${i === active ? "on" : ""}`}
          >
            <span>{p.name}</span><span className="text-sm">{p.position}, {p.team ?? `last played ${p.last}`}</span>
          </li>
        ))}
      </ul>
      <p role="status" className={query && !matches.length ? "absolute right-0 z-50 mt-1.5 w-full min-w-56 rounded-2xl bg-sheet p-3 text-sm shadow-[0_12px_40px_rgb(4_24_26/.28)]" : "sr-only"}>
        {!query ? "" : failed ? "Players didn’t load. Reload the page." : !data ? "Loading players…" : matches.length ? `${matches.length} matches` : "No player matches that name."}
      </p>
    </div>
  );
}
