// Build-time reads of the generated JSON. Server components only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { News } from "./news";
import type { Model, Ratings } from "./ratings";
import { toRows, type Coverage, type Index, type Player, type Status, type Table, type Week } from "./types";

const read = (name: string) => JSON.parse(readFileSync(join(process.cwd(), "public/data", name), "utf8"));
export const getIndex = (): Index => read("index.json");
export const getStatus = (): Status => read("status.json");
export const getCoverage = (): Coverage => read("coverage.json");
export const getWeek = (): Week => read("week.json");
export const getWeather = (): { games: Record<string, unknown>; seasons: number[] } => read("weather.json");
export const getCoaches = (): { checked: string; columns: string[]; rows: unknown[][] } => read("coaches.json");
export const getRatings = (): Ratings => read("ratings.json");
export const getModel = (): Model => read("model.json");
export const getNews = (): News => read("news.json");
export const getPlayers = (ids: Set<string>): Player[] => {
  const { columns, rows }: Table = read("players.json");
  return toRows<Player>(columns, rows).filter((p) => ids.has(p.id));
};
export const getUnmatchedNews = (): { name: string; title: string; link: string }[] => read("unmatched/news.json");
export const getUnmatched = (): number =>
  readdirSync(join(process.cwd(), "public/data/unmatched")).filter((f) => f !== "news.json").reduce((n, f) => n + read(`unmatched/${f}`).length, 0);
