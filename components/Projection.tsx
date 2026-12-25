import Link from "next/link";
import Team from "./Team";

const YARDS = [0, 5, 10, 15, 20, 25, 30, 35];
const at = (points: number) => Math.max(0, Math.min(100, (points / YARDS[YARDS.length - 1]) * 100));

/** The likely range as a bar on a 0 to 35 point field, with a pylon at the projection. */
export function Strip({ points, low, high }: { points: number; low: number; high: number }) {
  return (
    <span className="strip">
      <span className="low" style={{ right: `${100 - at(low)}%` }}><span className="sr-only">Low to high: </span>{low.toFixed(1)}</span>
      <span aria-hidden className="range" style={{ left: `${at(low)}%`, width: `${at(high) - at(low)}%` }} />
      <span className="high" style={{ left: `${at(high)}%` }}><span className="sr-only">to </span>{high.toFixed(1)}</span>
      <span aria-hidden className="pylon" style={{ left: `${at(points)}%` }} />
    </span>
  );
}

export const Scale = () => <span aria-hidden className="scale">{YARDS.map((y) => <span key={y} style={{ left: `${at(y)}%` }}>{y}</span>)}</span>;

export function Delta({ value }: { value: number | null }) {
  return value === null ? <span className="pill">New</span> : value === 0 ? <span className="pill">0.0</span>
    : <span className={`pill ${value > 0 ? "up" : "down"}`}>{value > 0 ? "▲" : "▼"}<span className="sr-only"> {value > 0 ? "up" : "down"}</span> {Math.abs(value).toFixed(1)}</span>;
}

/** A player's name over a smaller line. Defenses have no page to link to. */
export function Who({ id, name, children }: { id: string; name: string; children?: React.ReactNode }) {
  return (
    <span className="who grid min-w-0 flex-1">
      {id.startsWith("DST") ? <span className="name">{name}</span> : <Link className="name justify-self-start" href={`/player?id=${id}`}>{name}</Link>}
      {children && <span className="text-[13px] leading-snug text-muted">{children}</span>}
    </span>
  );
}

/** One line in a panel: team, player, then whatever matters on the right. */
export function PlayerLine({ team, id, name, detail, children }: { team: string | null; id: string; name: string; detail?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
      {team && <Team team={team} large />}<Who id={id} name={name}>{detail}</Who>{children}
    </li>
  );
}

export type FieldRow = { key: string; slot?: string; id?: string; name?: string; team?: string | null; detail?: React.ReactNode; points: number | null; low?: number; high?: number };

/** Projections side by side on one field. */
export function Field({ title, note, total, rows }: { title: string; note?: React.ReactNode; total?: number; rows: FieldRow[] }) {
  return (
    <section className="field">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div className="grid gap-1.5">
          <h2>{title}</h2>
          <p className="text-sm text-muted">{note ?? "The bar shows the likely range. The pylon marks the projection."}</p>
        </div>
        {total !== undefined && (
          <p className="text-right"><strong className="block text-[clamp(2.4rem,7vw,3.25rem)] leading-[.95] font-[750] tracking-[-.04em] [font-stretch:125%]">{total.toFixed(1)}</strong><span className="text-sm whitespace-nowrap text-muted">projected, Estimate</span></p>
        )}
      </div>
      <ol className={rows.some((r) => r.slot) ? "" : "slotless"}>
        {rows.map((r) => (
          <li key={r.key} className="row">
            {r.slot && <span className="slot text-sm font-semibold text-muted">{r.slot}</span>}
            {r.team ? <Team team={r.team} large /> : <span />}
            {r.id ? <Who id={r.id} name={r.name!}>{r.slot && <span className="min-[900px]:hidden">{r.slot} </span>}{r.detail}</Who> : <span className="who font-semibold text-warn">{r.slot && <span className="min-[900px]:hidden">{r.slot}: </span>}{r.detail}</span>}
            {r.points !== null && r.low !== undefined ? <Strip points={r.points} low={r.low} high={r.high!} /> : <span className="strip" />}
            <span className="number">{r.points?.toFixed(1) ?? (r.id && <span className="block text-xs leading-tight font-semibold">Not available</span>)}</span>
          </li>
        ))}
        <li aria-hidden className="row foot">{rows.some((r) => r.slot) && <span className="slot" />}<span /><span /><Scale /><span /></li>
      </ol>
    </section>
  );
}
