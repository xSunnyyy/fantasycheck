import type { Metadata } from "next";
import { Mona_Sans } from "next/font/google";
import Header from "@/components/Header";
import "./globals.css";

const mona = Mona_Sans({ subsets: ["latin"], axes: ["wdth"], variable: "--font-mona" });

export const metadata: Metadata = {
  title: "FantasyCheck", description: "Personal NFL fantasy research", robots: { index: false, follow: false },
};

// Runs before paint so the page never flashes the wrong theme.
const theme = `document.documentElement.dataset.theme=localStorage.getItem("theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={mona.variable} suppressHydrationWarning>
      <body className="font-sans">
        <script dangerouslySetInnerHTML={{ __html: theme }} />
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:rounded-xl focus:bg-sheet focus:p-3">Skip to content</a>
        <Header />
        <main id="main" className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-7 px-4 pt-2 pb-32 nav:px-7 nav:pb-16">{children}</main>
      </body>
    </html>
  );
}
