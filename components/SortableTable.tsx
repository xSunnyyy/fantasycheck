"use client";
import { useState } from "react";
import type { Row, Value } from "@/lib/types";
import Link from "next/link";
import Team from "./Team";

export type Column = { key: string; label: string; title?: string; format?: "percent" | "decimal" | "hundredths" | "team" | "player" | "text" | "change" | "spots"; render?: (row: Row) => React.ReactNode };

function Cell({ column, row }: { column: Column; row: Row }) {
  const value = row[column.key];
  if (column.render) return column.render(row);
  if (column.format === "team") return <Team team={value as string | null} link />;
  if (value === null || value === undefined) return <span className="text-muted">Not available</span>;
  if (column.format === "player") return <Link className="link font-semibold" href={`/player?id=${row.id}`}>{value}</Link>;
  if (column.format === "percent") return <>{Math.round(Number(value) * 100)}%</>;
  if (column.format === "decimal") return <>{Number(value).toFixed(1)}</>;
  if (column.format === "hundredths") return <>{Number(value).toFixed(2)}</>;
  if (column.format === "change" || column.format === "spots") {
    const n = Number(value);
    return <>{n > 0 ? "▲ +" : n < 0 ? "▼ −" : ""}{Math.abs(n).toFixed(column.format === "spots" ? 0 : 1)}</>;
  }
  return <>{value}</>;
}

function compare(a: Value, b: Value) {
  return typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
}

/** The first column stays put when scrolling sideways, and the header stays put when scrolling down. */
export default function SortableTable({ caption, columns, rows, sortBy, descending = false, limit = Infinity }: {
  caption: string; columns: Column[]; rows: Row[]; sortBy: string; descending?: boolean; limit?: number;
}) {
  const [sort, setSort] = useState({ key: sortBy, desc: descending });
  const sorted = [...rows].sort((x, y) => {
    const [a, b] = [x[sort.key] ?? null, y[sort.key] ?? null];
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1; // missing values always last
    return sort.desc ? compare(b, a) : compare(a, b);
  });
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? sorted : sorted.slice(0, limit);
  const isText = (c: Column) => c.format === "text" || c.format === "team" || c.format === "player";

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
    <div className="max-h-[80vh] overflow-auto border border-line bg-sheet" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c, i) => {
              const active = sort.key === c.key;
              return (
                <th
                  key={c.key} scope="col" aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
                  className={`sticky top-0 border-b border-line p-0 ${active ? "on" : "bg-band"} ${i === 0 ? "left-0 z-20" : "z-10"}`}
                >
                  <button
                    title={c.title}
                    onClick={() => setSort({ key: c.key, desc: active ? !sort.desc : !isText(c) })}
                    className={`w-full cursor-pointer px-2.5 py-2 whitespace-nowrap -outline-offset-2 ${isText(c) ? "text-left" : "text-right"}`}
                  >
                    {c.label}<span aria-hidden className="inline-block w-3 text-center">{active ? (sort.desc ? "▾" : "▴") : ""}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {visible.map((row, r) => (
            <tr key={r}>
              {columns.map((c, i) => {
                const className = `border-b border-line px-2.5 py-1.5 whitespace-nowrap ${isText(c) ? "text-left" : "pr-5 text-right"}`;
                return i === 0
                  ? <th key={c.key} scope="row" className={`${className} sticky left-0 bg-sheet font-semibold`}><Cell column={c} row={row} /></th>
                  : <td key={c.key} className={className}><Cell column={c} row={row} /></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {visible.length < sorted.length && (
      <button onClick={() => setShowAll(true)} className="min-h-11 cursor-pointer justify-self-start border border-line bg-sheet px-4">
        Show all {sorted.length.toLocaleString("en-US")}
      </button>
    )}
    </div>
  );
}
