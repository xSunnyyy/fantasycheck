"use client";
import { FORMATS, useFormat, type Format } from "@/lib/client";

export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="segments">
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={value === v ? "on" : ""}>{text}</button>)}
    </div>
  );
}

export function ScoringToggle() {
  const [format, setFormat] = useFormat();
  return <Segments label="Fantasy scoring" value={format} options={Object.entries(FORMATS) as [Format, string][]} onChange={setFormat} />;
}

export function Select({ label, value, options, onChange }: {
  label: string; value: string; options: (string | [string, string])[]; onChange: (v: string) => void;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-[13px] font-semibold text-muted">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="control max-w-full">
        {options.map((o) => { const [v, text] = Array.isArray(o) ? o : [o, o]; return <option key={v} value={v}>{text}</option>; })}
      </select>
    </label>
  );
}

/** Page title with the update time under it and the page's main controls beside it. */
export function Head({ title, updated, note, children }: { title: React.ReactNode; updated?: React.ReactNode; note?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pt-3 pb-1">
      <div className="grid min-w-0 gap-2.5"><h1>{title}</h1>{note && <p className="max-w-[75ch]">{note}</p>}{updated}</div>
      {children && <div className="flex min-w-0 flex-wrap items-end gap-3">{children}</div>}
    </div>
  );
}

export function Loading({ failed, what }: { failed: boolean; what: string }) {
  return failed
    ? <p role="alert">The {what} didn’t load. Check your connection and reload the page.</p>
    : <p>Loading {what}…</p>;
}
