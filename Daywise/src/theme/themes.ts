export type Mode = "dark" | "light";

export type Colors = {
  background: string;
  card: string;
  border: string;
  track: string;
  accent: string;
  accentLight: string;
  activeText: string; // text/icons sitting on the accent color
  text: string;
  muted: string;
  high: string;
  medium: string;
};

export const dark: Colors = {
  background: "#14161D",
  card: "#1E212B",
  border: "#2C303D",
  track: "#2C303D",
  accent: "#032edce3",
  accentLight: "#264ff2e3",
  activeText: "#FFFFFF",
  text: "#F4F4F8",
  muted: "#8B90A3",
  high: "#E0786C",
  medium: "#D9A84E",
};

export const light: Colors = {
  background: "#F4F5F9",
  card: "#FFFFFF",
  border: "#D9DCE6",
  track: "#E3E6EF",
  accent: "#032edce3",
  accentLight: "#264ff2",
  activeText: "#FFFFFF",
  text: "#14161D",
  muted: "#5E6478",
  high: "#C8553F",
  medium: "#B07A14",
};