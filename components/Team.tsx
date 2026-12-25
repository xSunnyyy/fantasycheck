import Link from "next/link";
import { teamStyle } from "@/lib/teams";

/** A team's abbreviation on its color. */
export default function Team({ team, link = false, large = false }: { team: string | null; link?: boolean; large?: boolean }) {
  if (!team) return <>No team</>;
  const look = { className: `tile ${large ? "large" : ""}`, style: teamStyle(team) };
  return link ? <Link {...look} href={`/team?id=${team}`}>{team}</Link> : <span {...look}>{team}</span>;
}
