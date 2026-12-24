// Build-time reads of the generated JSON. Server components only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Coverage, Index, Status } from "./types";

const read = (name: string) => JSON.parse(readFileSync(join(process.cwd(), "public/data", name), "utf8"));
export const getIndex = (): Index => read("index.json");
export const getStatus = (): Status => read("status.json");
export const getCoverage = (): Coverage => read("coverage.json");
