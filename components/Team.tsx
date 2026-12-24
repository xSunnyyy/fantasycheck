import Link from "next/link";
import { TEAM_COLORS } from "@/lib/teams";

export default function Team({ team, link = false }: { team: string | null; link?: boolean }) {
  if (!team) return <>No team</>;
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <span aria-hidden className="ml-0.5 h-3.5 w-1.5 self-center ring-1 ring-line" style={{ background: TEAM_COLORS[team] }} />
      {link ? <Link className="link" href={`/team?id=${team}`}>{team}</Link> : team}
    </span>
  );
}
