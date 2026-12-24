"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import PlayerSearch from "./PlayerSearch";
import ThemeToggle from "./ThemeToggle";

const PAGES = [["/", "Home"], ["/rankings", "Rankings"], ["/my-team", "My team"], ["/players", "Players"], ["/compare", "Compare"], ["/matchups", "Matchups"], ["/news", "News"]];
const MORE = [["/teams", "Teams"], ["/coaches", "Coaches"], ["/movement", "Movement"], ["/status", "Data status"]];
const item = (current: boolean) => `flex min-h-11 items-center whitespace-nowrap underline-offset-4 hover:underline ${current ? "font-bold underline decoration-2" : ""}`;

function More({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" aria-expanded={open} aria-controls="more-pages" onClick={() => setOpen(!open)} className={`cursor-pointer gap-1 px-2 md:px-1.5 ${item(MORE.some(([href]) => href === path))}`}>
        More <span aria-hidden className="text-xs">{open ? "▲" : "▼"}</span>
      </button>
      <ul id="more-pages" hidden={!open} className="absolute right-0 z-50 border border-ink bg-sheet py-1 md:right-auto md:left-0">
        {MORE.map(([href, label]) => (
          <li key={href}><Link href={href} aria-current={path === href ? "page" : undefined} onClick={() => setOpen(false)} className={`px-4 ${item(path === href)}`}>{label}</Link></li>
        ))}
      </ul>
    </div>
  );
}

export default function Header() {
  const path = usePathname();
  const router = useRouter();
  return (
    <header className="border-b-2 border-ink bg-sheet">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <Link href="/" className="text-xl font-extrabold [font-stretch:75%]">FantasyCheck</Link>
        <nav aria-label="Main" className="order-last -mx-2 flex w-full flex-wrap md:order-none md:mx-0 md:w-auto">
          {PAGES.map(([href, label]) => (
            <Link
              key={href} href={href} aria-current={path === href ? "page" : undefined}
              className={`px-2 md:px-1.5 ${item(path === href)}`}
            >
              {label}
            </Link>
          ))}
          <More path={path} />
        </nav>
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 md:flex-none">
          <div className="w-full max-w-56 md:w-48"><PlayerSearch label="Find a player" onPick={(p) => router.push(`/player?id=${p.id}`)} /></div>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
