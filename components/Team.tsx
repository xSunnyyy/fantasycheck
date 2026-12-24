import { TEAM_COLORS } from "@/lib/teams";

export default function Team({ team }: { team: string | null }) {
  if (!team) return <>No team</>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="h-3.5 w-1.5 ring-1 ring-line" style={{ background: TEAM_COLORS[team] }} />
      {team}
    </span>
  );
}
