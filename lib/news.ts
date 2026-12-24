import { getJson, useLoad } from "./client";

export const TYPES = ["Injury", "Roster move", "Coaching", "Fantasy advice", "Betting", "Other"];
export type Headline = {
  title: string; link: string; source: string; time: string; type: string; players: string[]; teams: string[]; added: string;
};
export type News = { feeds: Record<string, string | null>; items: Headline[] };
export type Note = {
  player_id: string; summary: string; impact: "up" | "down" | "unclear"; confidence: "low" | "medium" | "high";
  sources: string[]; created_at: string; expires_at: string;
};

export const useNews = () => useLoad("news", () => getJson<News>("news.json"));

/** Claude's unexpired notes. The site works the same when the file is missing or the task has never run. */
export const useNotes = () => useLoad("notes", () => getJson<{ notes: Note[] }>("notes/notes.json").then(
  ({ notes }) => notes.filter((n) => Date.parse(n.expires_at) > Date.now()).sort((a, b) => b.created_at.localeCompare(a.created_at)), () => [],
)).data ?? [];
