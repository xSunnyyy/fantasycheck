"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { withOther } from "./stats";
import { toRows, type Player, type PlayerFile, type Row, type Table } from "./types";

const cache = new Map<string, Promise<unknown>>();

export function getJson<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    const request = fetch(`/data/${path}`).then((r) => {
      if (!r.ok) throw new Error(`${path}: ${r.status}`);
      return r.json();
    });
    request.catch(() => cache.delete(path)); // let a later visit retry
    cache.set(path, request);
  }
  return cache.get(path) as Promise<T>;
}

/** Loads data, returning undefined until it arrives. Pass null to wait. */
export function useLoad<T>(key: string | null, load: () => Promise<T>): { data?: T; failed: boolean } {
  const [state, setState] = useState<{ key: string | null; data?: T; failed: boolean }>({ key: null, failed: false });
  useEffect(() => {
    if (key === null) return;
    let current = true;
    load().then(
      (data) => current && setState({ key, data, failed: false }),
      () => current && setState({ key, failed: true }),
    );
    return () => { current = false; };
    // The key fully describes what load() fetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { failed: false };
}

export const loadPlayers = () => getJson<Table>("players.json").then((t) => toRows<Player>(t.columns, t.rows));
export const usePlayers = (when = true) => useLoad(when ? "players" : null, loadPlayers);

export type PlayerData = { player: Player; seasons: Record<string, Row[]>; coverage: Row[]; injuries: PlayerFile["injuries"] };

/** One player's completed seasons plus the live one, merged. */
export async function loadPlayer(player: Player, season: number): Promise<PlayerData> {
  const files = await Promise.all([
    ...(player.first !== null && player.first < season ? [getJson<PlayerFile>(`players/${player.id}/history.json`)] : []),
    ...(player.last === season ? [getJson<PlayerFile>(`players/${player.id}/current.json`)] : []),
  ]);
  return {
    player,
    seasons: Object.fromEntries(files.flatMap((f) => Object.entries(f.games).map(([y, rows]) => [y, withOther(toRows(f.columns, rows), player.position)]))),
    coverage: files.flatMap((f) => f.coverage),
    injuries: files.flatMap((f) => f.injuries),
  };
}

export const FORMATS = { std: "Standard", half: "Half PPR", ppr: "PPR" } as const;
export type Format = keyof typeof FORMATS;
export const FORMAT_INDEX: Record<Format, number> = { std: 0, half: 1, ppr: 2 };

/** The scoring format, remembered between pages. */
export function useFormat(): [Format, (f: Format) => void] {
  const value = useSyncExternalStore(
    (notify) => { addEventListener("format", notify); return () => removeEventListener("format", notify); },
    () => localStorage.getItem("format"), () => null,
  );
  const format = value && value in FORMATS ? (value as Format) : "half";
  return [format, (f) => { localStorage.setItem("format", f); dispatchEvent(new Event("format")); }];
}
