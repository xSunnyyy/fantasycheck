"use client";
import Link from "next/link";
import { outlook, type Live, type Now } from "@/lib/live";
import Team from "./Team";

const YARDS = [0, 5, 10, 15, 20, 25, 30, 35];
const at = (points: number) => Math.max(0, Math.min(100, (points / YARDS[YARDS.length - 1]) * 100));

/** The likely range as a bar on a 0 to 35 point field, with a pylon at the projection and a ball at his real points. */
export function Strip({ points, low, high, real }: { points: number; low: number; high: number; real?: number }) {
  const hidden = (yes: boolean) => (yes ? { opacity: 0 } : {}); // the ball would sit on that number
  return (
    <span className="strip">
      <span className="low" style={{ right: `${100 - at(low)}%`, ...hidden(real !== undefined && real < low + 1) }}><span className="sr-only">Low to high: </span>{low.toFixed(1)}</span>
      <span aria-hidden className="range" style={{ left: `${at(low)}%`, width: `${at(high) - at(low)}%` }} />
      <span className="high" style={{ left: `${at(high)}%`, ...hidden(real !== undefined && real > high - 1) }}><span className="sr-only">to </span>{high.toFixed(1)}</span>
      <span aria-hidden className="pylon" style={{ left: `${at(points)}%` }} />
      {real !== undefined && <span aria-hidden className="ball" style={{ left: `${at(real)}%` }} />}
    </span>
  );
}

/** The projection until his game starts. Then his real points, with the updated projection under them, or the one from kickoff once he is done. */
export function Score({ now, id, points, f }: { now?: Now; id: string; points: number | null; f: number }) {
  if (!now?.points) return <span className="number">{points?.toFixed(1) ?? <span className="block text-xs leading-tight font-semibold">Not available</span>}</span>;
  return (
    <span className="grid justify-items-end text-right text-xs leading-tight whitespace-nowrap text-muted">
      <span className="number text-ink">{now.points[f].toFixed(1)}</span>
      <span className={`font-bold ${now.state === "live" ? "live" : ""}`}>{now.missed ? "Didn’t play" : now.state === "live" ? "Live" : "Final"}</span>
      {points !== null && <span><span className="sr-only">, projected </span><span aria-hidden>proj. </span>{outlook(now, f, id, { points, low: 0, high: 0 }).points.toFixed(1)}</span>}
    </span>
  );
}

/** The game clock beside a player's matchup, while his game is on. */
export const Clock = ({ now }: { now?: Now }) => (now?.state === "live" ? <>, {now.clock}</> : null);

/** Where the real points come from, once there are any. */
export function LiveNote({ live }: { live: Live }) {
  if (live.failed) return <p role="status" className="text-sm text-muted">Live points couldn’t be read from ESPN just now, so some may be missing or old. Trying again.</p>;
  if (!Object.keys(live.games).length) return null;
  const on = Object.values(live.games).some((g) => g.state === "live");
  return (
    <p className="max-w-[80ch] text-sm text-muted">
      Once a game starts, you see real points with the projection under them. {on && "While a game is on, that projection is updated: points so far plus what is still expected in the time left (Estimate). It can’t know that a player got hurt. "}{live.read && <>Real points were read from ESPN’s public box scores at {new Date(live.read).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}{on && " and update about every 45 seconds"}. </>}Official stats replace them the next morning and can change them slightly.
    </p>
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

export type FieldRow = { key: string; slot?: string; id?: string; name?: string; team?: string | null; detail?: React.ReactNode; points: number | null; low?: number; high?: number; now?: Now };

/** Projections side by side on one field. */
export function Field({ title, note, total, sofar, done, rows, f }: { title: string; note?: React.ReactNode; total?: number; sofar?: number; done?: boolean; rows: FieldRow[]; f: number }) {
  return (
    <section className="field">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div className="grid gap-1.5">
          <h2>{title}</h2>
          <p className="text-sm text-muted">{note ?? "The bar shows the likely range. The pylon marks the projection."}{rows.some((r) => r.now?.points) && " The ball marks real points."}</p>
        </div>
        {total !== undefined && (
          <p className="text-right"><strong className="block text-[clamp(2.4rem,7vw,3.25rem)] leading-[.95] font-[750] tracking-[-.04em] [font-stretch:125%]">{total.toFixed(1)}</strong><span className="block text-sm whitespace-nowrap text-muted">{done ? "final" : "projected, Estimate"}</span>{sofar !== undefined && !done && <span className="block text-sm whitespace-nowrap"><strong>{sofar.toFixed(1)}</strong> scored so far</span>}</p>
        )}
      </div>
      <ol className={rows.some((r) => r.slot) ? "" : "slotless"}>
        {rows.map((r) => {
          const bar = r.id && r.points !== null && r.low !== undefined ? outlook(r.now, f, r.id, { points: r.points, low: r.low, high: r.high! }) : null;
          return (
          <li key={r.key} className="row">
            {r.slot && <span className="slot text-sm font-semibold text-muted">{r.slot}</span>}
            {r.team ? <Team team={r.team} large /> : <span />}
            {r.id ? <Who id={r.id} name={r.name!}>{r.slot && <span className="min-[900px]:hidden">{r.slot} </span>}{r.detail}</Who> : <span className="who font-semibold text-warn">{r.slot && <span className="min-[900px]:hidden">{r.slot}: </span>}{r.detail}</span>}
            {bar ? <Strip {...bar} real={r.now?.points?.[f]} /> : <span className="strip" />}
            {r.id ? <Score now={r.now} id={r.id} points={r.points} f={f} /> : <span />}
          </li>
          );
        })}
        <li aria-hidden className="row foot">{rows.some((r) => r.slot) && <span className="slot" />}<span /><span /><Scale /><span /></li>
      </ol>
    </section>
  );
}
