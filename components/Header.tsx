"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import PlayerSearch from "./PlayerSearch";
import ThemeToggle from "./ThemeToggle";

type Page = [string, string];
const TABS: Page[] = [["/", "Home"], ["/rankings", "Rankings"], ["/my-team", "My team"], ["/matchups", "Matchups"]];
const REST: Page[] = [["/record", "Accuracy"], ["/teams", "Teams"], ["/coaches", "Coaches"], ["/movement", "Movement"], ["/status", "Data status"]];
const PAGES: Page[] = [...TABS.slice(0, 3), ["/players", "Players"], ["/compare", "Compare"], TABS[3], ["/news", "News"]];
const ICONS: Record<string, string> = {
  "/": "M3 10l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H8v6H4a1 1 0 0 1-1-1z", "/rankings": "M4 19v-7M11 19V4M18 19v-10",
  "/my-team": "M8 4L3 7l2 4 2-1v9h8v-9l2 1 2-4-5-3a3 3 0 0 1-6 0z", "/matchups": "M3 5h16v12H3zM11 5v12M7 9v4M15 9v4", more: "M4 6h14M4 11h14M4 16h14",
};
const wide = (current: boolean) => `flex min-h-11 cursor-pointer items-center rounded-xl px-2.5 font-[550] whitespace-nowrap ${current ? "on" : "text-muted hover:text-ink"}`;
const tab = (current: boolean) => `grid w-full cursor-pointer justify-items-center gap-0.5 rounded-[14px] py-1.5 text-xs font-semibold ${current ? "bg-band text-ink" : "text-muted"}`;
const Icon = ({ name }: { name: string }) => (
  <svg aria-hidden width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"><path d={ICONS[name]} /></svg>
);

/** The pages that don't fit: a drop-down on wide screens, a sheet above the tab bar on phones. */
function More({ path, pages, phone = false }: { path: string; pages: Page[]; phone?: boolean }) {
  const id = useId();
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
  const current = open || pages.some(([href]) => href === path);
  return (
    <div ref={box} className={phone ? "" : "relative"}>
      <button ref={button} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={phone ? tab(current) : `gap-1.5 ${wide(pages.some(([href]) => href === path))}`}>
        {phone && <Icon name="more" />}More
        {!phone && <svg aria-hidden width="10" height="7" viewBox="0 0 10 7" className={open ? "rotate-180" : ""}><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>}
      </button>
      <ul id={id} hidden={!open} className={`absolute z-50 rounded-[20px] bg-sheet p-2 shadow-[0_12px_40px_rgb(4_24_26/.28)] ${phone ? "right-2 bottom-full left-2 mb-2 grid-cols-2 [&:not([hidden])]:grid" : "right-0 mt-1 min-w-44"}`}>
        {pages.map(([href, label]) => (
          <li key={href}><Link href={href} aria-current={path === href ? "page" : undefined} onClick={() => setOpen(false)} className={wide(path === href)}>{label}</Link></li>
        ))}
      </ul>
    </div>
  );
}

export default function Header() {
  const path = usePathname();
  const router = useRouter();
  return (
    <>
      <header className="mx-auto flex h-16 max-w-[1240px] items-center gap-2 px-4 sm:gap-3 nav:h-[76px] nav:px-7">
        <Link href="/" className="mr-auto flex shrink-0 items-center gap-1.5 text-[16px] sm:gap-2 font-extrabold tracking-[-.02em] [font-stretch:118%] sm:text-[19px] nav:mr-2">
          <span aria-hidden className="h-[22px] w-2 rounded-[3px] bg-[var(--pylon)]" />FantasyCheck
        </Link>
        <nav aria-label="Main" className="mr-auto hidden nav:flex">
          {PAGES.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={wide(path === href)}>{label}</Link>)}
          <More path={path} pages={REST} />
        </nav>
        <div className="w-full max-w-52 min-w-0"><PlayerSearch label="Find a player" onPick={(p) => router.push(`/player?id=${p.id}`)} /></div>
        <ThemeToggle />
      </header>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 rounded-t-[24px] bg-sheet px-2 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))] shadow-[0_-6px_24px_rgb(4_24_26/.12)] nav:hidden">
        <div className="mx-auto grid max-w-xl grid-cols-5">
          {TABS.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={tab(path === href)}><Icon name={href} />{label}</Link>)}
          <More path={path} pages={[...PAGES.filter((p) => !TABS.includes(p)), ...REST]} phone />
        </div>
      </nav>
    </>
  );
}
