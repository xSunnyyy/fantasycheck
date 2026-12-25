import { getStatus } from "@/lib/data";
import { formatTime } from "@/lib/types";

/** The newest update on the page, which opens to show every source. Stale sources are flagged in words without opening it. */
export default function Updated({ ids }: { ids: string[] }) {
  const sources = getStatus().sources.filter((s) => ids.includes(s.id));
  const latest = sources.flatMap((s) => s.updated ?? []).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const stale = sources.filter((s) => s.state === "stale");
  return (
    <details className="text-sm text-muted">
      <summary className="cursor-pointer">
        Data updated {formatTime(latest)}
        {stale.length > 0 && <strong className="text-warn"> (stale: {stale.map((s) => s.label).join(", ")})</strong>}
      </summary>
      <ul className="mt-2 grid gap-1">
        {sources.map((s) => (
          <li key={s.id}>
            {s.state === "unpublished" ? `${s.label}: not published yet` : `${s.label}: ${formatTime(s.updated)}`}
            {s.state === "stale" && <strong className="text-warn"> (stale: last update failed)</strong>}
          </li>
        ))}
      </ul>
    </details>
  );
}
