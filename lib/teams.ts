export const TEAM_COLORS: Record<string, string> = {
  ARI: "#97233F", ATL: "#A71930", BAL: "#241773", BUF: "#00338D", CAR: "#0085CA", CHI: "#0B162A", CIN: "#FB4F14", CLE: "#FF3C00",
  DAL: "#002244", DEN: "#002244", DET: "#0076B6", GB: "#203731", HOU: "#03202F", IND: "#002C5F", JAX: "#006778", KC: "#E31837",
  LA: "#003594", LAC: "#007BC7", LV: "#000000", MIA: "#008E97", MIN: "#4F2683", NE: "#002244", NO: "#D3BC8D", NYG: "#0B2265",
  NYJ: "#003F2D", PHI: "#004C54", PIT: "#000000", SEA: "#002244", SF: "#AA0000", TB: "#A71930", TEN: "#4495D2", WAS: "#5A1414",
};

export const ROSTER_STATUS: Record<string, string> = {
  ACT: "Active roster", INA: "Inactive", RES: "Reserve list (injured or other)", DEV: "Practice squad", PUP: "Physically unable to perform",
  SUS: "Suspended", RSN: "Reserve list (non-football)", NWT: "Not with team", EXE: "Exempt list", CUT: "Released", RET: "Retired",
};

const brightness = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Team background with whichever of white or black text passes 4.5 to 1 on it. */
export const teamStyle = (team: string) => {
  const background = TEAM_COLORS[team] ?? "#4b6266";
  return { background, color: 1.05 / (brightness(background) + 0.05) >= 4.5 ? "#fff" : "#000" };
};
