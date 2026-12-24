// Build-time reads of the generated JSON. Server components only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Coverage, Index, Status, Week } from "./types";

const read = (name: string) => JSON.parse(readFileSync(join(process.cwd(), "public/data", name), "utf8"));
export const getIndex = (): Index => read("index.json");
export const getStatus = (): Status => read("status.json");
export const getCoverage = (): Coverage => read("coverage.json");
export const getWeek = (): Week => read("week.json");
export const getWeather = (): { games: Record<string, unknown>; seasons: number[] } => read("weather.json");
export const getCoaches = (): { checked: string; columns: string[]; rows: unknown[][] } => read("coaches.json");
export const getUnmatched = (): number =>
  readdirSync(join(process.cwd(), "public/data/unmatched")).reduce((n, f) => n + read(`unmatched/${f}`).length, 0);
