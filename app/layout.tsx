import type { Metadata } from "next";
import { Archivo } from "next/font/google";
import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo" });

export const metadata: Metadata = {
  title: "FantasyCheck", description: "Personal NFL fantasy research", robots: { index: false, follow: false },
};

// Runs before paint so the page never flashes the wrong theme.
const theme = `document.documentElement.dataset.theme=localStorage.getItem("theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <body className="font-sans">
        <script dangerouslySetInnerHTML={{ __html: theme }} />
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-sheet focus:p-3">Skip to content</a>
        <header className="border-b-2 border-ink bg-sheet">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-1 px-4 py-2 sm:gap-x-6">
            <Link href="/" className="text-xl font-extrabold [font-stretch:75%]">FantasyCheck</Link>
            <nav aria-label="Main" className="flex sm:gap-1">
              <Link href="/" className="flex min-h-11 items-center px-1.5 sm:px-2 underline-offset-4 hover:underline">Players</Link>
              <Link href="/status" className="flex min-h-11 items-center px-1.5 sm:px-2 underline-offset-4 hover:underline">Data status</Link>
            </nav>
            <div className="ml-auto"><ThemeToggle /></div>
          </div>
        </header>
        <main id="main" className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
