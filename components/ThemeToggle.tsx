"use client";

export default function ThemeToggle() {
  function toggle() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
  }
  return (
    <button onClick={toggle} aria-label="Theme: switch between light and dark theme" className="min-h-11 cursor-pointer border border-line px-2 text-sm sm:px-3">
      Theme
    </button>
  );
}
