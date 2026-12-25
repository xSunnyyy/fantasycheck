export type Value = string | number | null;
export type Row = Record<string, Value>;
export type Table = { columns: string[]; rows: Value[][] };

export type Player = {
  id: string; name: string; position: string; team: string | null; status: string | null; prev_team: string | null;
  first: number | null; last: number | null; rookie_season: number | null; birth_date: string | null; height: number | null; weight: number | null;
  college: string | null; draft_year: number | null; draft_round: number | null; draft_pick: number | null;
  games: number; std: number; half: number; ppr: number; snap_pct: number | null; target_share: number | null;
};
export type PlayerFile = {
  columns: string[]; games: Record<string, Value[][]>; coverage: Row[];
  injuries: [number, number, string | null, string | null, string | null][];
};
export type Points = [number, number, number];
export type MatchupPlayer = {
  id: string; name: string; position: string; games: number; avg: Points | null; last4: Points | null;
  snap_pct: number | null; target_share: number | null; vs_games: number; vs_avg: Points | null;
};
export type Forecast = { temp: number; wind: number; gusts: number | null; precip_chance: number | null; precip: number | null; snow: number | null; made: string };
export type Game = {
  id: string; /** ESPN's number for the game. */ espn?: string | null; kickoff: string; time_known: boolean; stage: string; home: string; away: string;
  home_score: number | null; away_score: number | null; neutral: boolean; spread: number | null; total: number | null;
  home_implied: number | null; away_implied: number | null; roof: string | null; weather: Forecast | null; stadium: string | null;
  /** When both or either team’s official inactives were read, if they have been. */
  inactives?: string | null;
  home_players: MatchupPlayer[]; away_players: MatchupPlayer[];
};
export type Injury = { id: string; name: string; position: string; injury: string | null; status: string | null; practice: string | null };
export type Week = { season: number; week: number; games: Game[]; injuries: Record<string, Injury[]>; byes: Record<string, number>; ahead: Record<string, [week: number, opp: string, home: number][]> };
export type Recorded = {
  week: number; id: string; name: string; position: string; team: string; opp: string; points: Points; low: Points; high: Points; td: number | null;
  state: "waiting" | "final" | "did not play"; actual: Points | null; usual: Points | null; scored: boolean | null;
};
export type TeamSeason = {
  team: string; record: [number, number, number]; head_coaches: [string, number, number][];
  target_split: Record<string, number>; allowed: Record<string, Points>; scored: Record<string, Points>;
} & Record<string, unknown>;
export type Depth = Record<string, [string, number, string, string][]>;
export type Usage = {
  games: number; std: number; half: number; ppr: number; snap_pct: number | null; target_share: number | null;
  targets: number; carries: number; ypa: number | null; ypc: number | null; ypt: number | null;
};
export type Move = {
  id: string; name: string; position: string; kind: "trade" | "rookie" | "other"; how: string; from: string | null; to: string;
  week: number | null; date: string | null; before: Usage | null; after: Usage | null;
};
export type Movement = { moves: Move[]; vacated: Record<string, { targets: number | null; carries: number | null }> };
export type Trades = Record<string, { season: number; date: string; from: string; to: string }[]>;
export type Index = { season: number; through_week: number; history_seasons: number[]; players: number };
export type Source = {
  id: string; label: string; season: number; state: "ok" | "stale" | "unpublished"; rows: number | null; updated: string | null; error: string | null;
};
export type Status = { season: number; sources: Source[]; probes: { id: string; label: string; state: string; error: string | null }[] };
export type Coverage = {
  measured: string; seasons: number[]; rows: Record<string, Record<string, number | null>>;
  fields: Record<string, Record<string, number>>;
};

export const toRows = <T = Row>(columns: string[], rows: Value[][]): T[] =>
  rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]])) as T);

export const eastern = (options: Intl.DateTimeFormatOptions) => (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", ...options });
const full = eastern({ month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const kickoff = eastern({ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = eastern({ weekday: "short", month: "short", day: "numeric" });

export const formatTime = (iso: string | null) => (iso ? full(iso) : "Not available");
export const formatKickoff = (g: Game) => (g.time_known ? `${kickoff(g.kickoff)} ET` : `${day(g.kickoff)}, time not set`);
export const formatDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
export function formatForecast(g: Game): string {
  if (g.roof === "dome" || g.roof === "closed") return "Indoors";
  const w = g.weather;
  if (!w) return "Not available";
  const gusts = w.gusts !== null && w.gusts >= w.wind + 5 ? `, gusts ${Math.round(w.gusts)}` : "";
  const rain = w.precip_chance === null ? "" : `, ${Math.round(w.precip_chance)}% chance of ${w.snow || w.temp <= 32 ? "snow" : "rain"}`;
  return `${g.roof ? "" : "Outside, if the roof is open: "}${Math.round(w.temp)}°F, wind ${Math.round(w.wind)} mph${gusts}${rain}`;
}
/** "BUF -3" from nflverse's home-positive spread. */
export const formatSpread = (g: Game) =>
  g.spread === null ? "Not available" : g.spread === 0 ? "Even" : `${g.spread > 0 ? g.home : g.away} -${Math.abs(g.spread)}`;
export const mean = (values: (Value | undefined)[]) => {
  const numbers = values.filter((v): v is number => typeof v === "number");
  return numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null;
};
