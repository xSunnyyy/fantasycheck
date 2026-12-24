import { getStatus } from "@/lib/data";
import { formatTime } from "@/lib/types";

/** Shows when each source used on a page was last published, and flags stale ones in words. */
export default function Updated({ ids }: { ids: string[] }) {
  const sources = getStatus().sources.filter((s) => ids.includes(s.id));
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
      {sources.map((s) => (
        <li key={s.id}>
          {s.state === "unpublished" ? `${s.label}: not published yet` : `${s.label} updated ${formatTime(s.updated)}`}
          {s.state === "stale" && <strong className="text-warn"> (stale: last update failed)</strong>}
        </li>
      ))}
    </ul>
  );
}
