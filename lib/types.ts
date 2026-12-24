export type Player = {
  id: string; name: string; position: string; team: string | null; birth_date: string | null;
  rookie_season: number | null; roster_status: string;
};
export type Index = { season: number; through_week: number; history_seasons: number[]; players: Player[] };
export type Source = {
  id: string; label: string; season: number; state: "ok" | "stale"; rows: number | null; updated: string | null; error: string | null;
};
export type Status = { season: number; sources: Source[]; probes: { id: string; label: string; state: string; error: string | null }[] };
export type Value = string | number | null;
export type Games = { columns: string[]; rows: Value[][] };
export type Row = Record<string, Value>;
export type Coverage = {
  measured: string; seasons: number[]; rows: Record<string, Record<string, number | null>>;
  fields: Record<string, Record<string, number>>; feeds: Record<string, number | null>;
};

export const toRows = (g: Games): Row[] => g.rows.map((r) => Object.fromEntries(g.columns.map((c, i) => [c, r[i]])));

export function formatTime(iso: string | null): string {
  if (!iso) return "Not available";
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
}
