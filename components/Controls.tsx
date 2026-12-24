"use client";
import { FORMATS, useFormat, type Format } from "@/lib/client";

export function ScoringToggle() {
  const [format, setFormat] = useFormat();
  return (
    <fieldset className="flex flex-wrap items-center">
      <legend className="mb-1 text-sm text-muted">Fantasy scoring</legend>
      {(Object.keys(FORMATS) as Format[]).map((f) => (
        <button
          key={f} aria-pressed={format === f} onClick={() => setFormat(f)}
          className={`-ml-px min-h-11 cursor-pointer border border-line px-4 first-of-type:ml-0 ${format === f ? "on" : "bg-sheet"}`}
        >
          {FORMATS[f]}
        </button>
      ))}
    </fieldset>
  );
}

export function Select({ label, value, options, onChange }: {
  label: string; value: string; options: (string | [string, string])[]; onChange: (v: string) => void;
}) {
  return (
    <label className="grid gap-1 text-sm text-muted">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="min-h-11 border border-line bg-sheet px-3 text-base text-ink">
        {options.map((o) => { const [v, text] = Array.isArray(o) ? o : [o, o]; return <option key={v} value={v}>{text}</option>; })}
      </select>
    </label>
  );
}

export function Loading({ failed, what }: { failed: boolean; what: string }) {
  return failed
    ? <p role="alert">The {what} didn’t load. Check your connection and reload the page.</p>
    : <p>Loading {what}…</p>;
}
