"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import PlayerSearch from "./PlayerSearch";
import ThemeToggle from "./ThemeToggle";

const PAGES = [["/", "Home"], ["/rankings", "Rankings"], ["/my-team", "My team"], ["/players", "Players"], ["/compare", "Compare"], ["/matchups", "Matchups"], ["/teams", "Teams"], ["/coaches", "Coaches"], ["/movement", "Movement"], ["/news", "News"], ["/status", "Data status"]];

export default function Header() {
  const path = usePathname();
  const router = useRouter();
  return (
    <header className="border-b-2 border-ink bg-sheet">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <Link href="/" className="text-xl font-extrabold [font-stretch:75%]">FantasyCheck</Link>
        <nav aria-label="Main" className="order-last -mx-2 flex w-full overflow-x-auto md:order-none md:mx-0 md:w-auto">
          {PAGES.map(([href, label]) => (
            <Link
              key={href} href={href} aria-current={path === href ? "page" : undefined}
              className={`flex min-h-11 items-center px-2 whitespace-nowrap md:px-1.5 underline-offset-4 hover:underline ${path === href ? "font-bold underline decoration-2" : ""}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 md:flex-none">
          <div className="w-full max-w-56 md:w-48"><PlayerSearch label="Find a player" onPick={(p) => router.push(`/player?id=${p.id}`)} /></div>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
