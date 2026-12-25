"use client";

export default function ThemeToggle() {
  function toggle() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
  }
  return (
    <button onClick={toggle} aria-label="Switch between light and dark theme" title="Light or dark theme" className="control grid w-11 shrink-0 place-items-center !p-0">
      <svg aria-hidden width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M9 2a7 7 0 0 1 0 14z" fill="currentColor" /></svg>
    </button>
  );
}
