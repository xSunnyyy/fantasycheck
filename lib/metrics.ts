export type Metric = { key: string; label: string; help?: string; kind?: "percent" | "number" };

const shared = (side: "off" | "def"): Metric[] => [
  { key: `${side}_epa_play`, label: "EPA per play", help: "Expected points added", kind: "number" },
  { key: `${side}_epa_pass`, label: "EPA per dropback", kind: "number" },
  { key: `${side}_epa_rush`, label: "EPA per rush", kind: "number" },
  { key: `${side}_success_rate`, label: "Success rate", help: "Plays that add expected points" },
];

/** Metrics marked as participation are published after a season, so the live season borrows last year's. */
export const PARTICIPATION = /personnel|pressure|man_rate|cover\d|man2|box|nickel|dime/;

export const OFFENSE: { title: string; metrics: Metric[] }[] = [
  { title: "Pace and play calling", metrics: [
    { key: "off_plays", label: "Plays per game", kind: "number" },
    { key: "off_pace", label: "Seconds between snaps", help: "Game clock, neutral situations. Lower is faster.", kind: "number" },
    { key: "off_neutral_pass_rate", label: "Neutral pass rate", help: "Early downs, win chance 20 to 80%, outside the last 2 minutes of a half" },
    { key: "off_pass_over_expected", label: "Pass rate over expected" },
    { key: "off_shotgun_rate", label: "Shotgun" }, { key: "off_no_huddle_rate", label: "No huddle" },
    { key: "off_air_yards", label: "Air yards per attempt", kind: "number" },
  ] },
  { title: "Efficiency", metrics: shared("off") },
  { title: "Design", metrics: [
    { key: "off_play_action_rate", label: "Play action", help: "Share of dropbacks" }, { key: "off_motion_rate", label: "Motion", help: "Share of plays" },
    { key: "off_screen_rate", label: "Screens", help: "Share of dropbacks" },
    { key: "off_personnel_11_rate", label: "11 personnel", help: "1 back, 1 tight end" }, { key: "off_personnel_12_rate", label: "12 personnel", help: "1 back, 2 tight ends" },
    { key: "off_personnel_21_rate", label: "21 personnel", help: "2 backs, 1 tight end" },
  ] },
  { title: "Protection", metrics: [
    { key: "off_sack_rate", label: "Sack rate" }, { key: "off_hit_rate", label: "QB hit or sack rate" }, { key: "off_pressure_rate", label: "Pressure rate allowed" },
    { key: "off_blitz_rate", label: "Blitz rate faced" },
  ] },
];

export const DEFENSE: { title: string; metrics: Metric[] }[] = [
  { title: "Efficiency allowed", metrics: [
    ...shared("def"), { key: "def_plays", label: "Plays faced per game", kind: "number" }, { key: "def_neutral_pass_rate", label: "Neutral pass rate faced" },
  ] },
  { title: "Pass rush", metrics: [
    { key: "def_blitz_rate", label: "Blitz rate" }, { key: "def_pressure_rate", label: "Pressure rate" },
    { key: "def_hit_rate", label: "QB hit or sack rate" }, { key: "def_sack_rate", label: "Sack rate" },
  ] },
  { title: "Coverage", metrics: [
    { key: "def_man_rate", label: "Man coverage" }, { key: "def_cover0_rate", label: "Cover 0" }, { key: "def_cover1_rate", label: "Cover 1" },
    { key: "def_cover2_rate", label: "Cover 2" }, { key: "def_man2_rate", label: "2-man" }, { key: "def_cover3_rate", label: "Cover 3" },
    { key: "def_cover4_rate", label: "Cover 4" }, { key: "def_cover6_rate", label: "Cover 6" },
  ] },
  { title: "Personnel", metrics: [
    { key: "def_nickel_rate", label: "Nickel", help: "5 defensive backs" }, { key: "def_dime_rate", label: "Dime", help: "6 or more defensive backs" },
    { key: "def_light_box_rate", label: "Light box", help: "6 or fewer in the box, on runs" }, { key: "def_heavy_box_rate", label: "Heavy box", help: "8 or more in the box, on runs" },
  ] },
];

export function formatMetric(m: Metric, value: unknown): string {
  if (typeof value !== "number") return "Not available";
  if (m.kind !== "number") return `${(value * 100).toFixed(1)}%`;
  return value.toFixed(m.key.includes("epa") ? 2 : 1);
}
