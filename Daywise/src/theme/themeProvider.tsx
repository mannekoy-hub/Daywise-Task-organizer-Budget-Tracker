import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { StatusBar } from "expo-status-bar";
import { getSetting, setSetting } from "@/Database/db";
import { dark, light, type Colors, type Mode } from "./themes";

type ThemeValue = {
  mode: Mode;
  colors: Colors;
  toggle: () => void;
};

const ThemeContext = createContext<ThemeValue>({
  mode: "dark",
  colors: dark,
  toggle: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>("dark");
  const [ready, setReady] = useState(false);

  // Load the saved choice once. Waiting avoids a dark flash for light-mode users.
  useEffect(() => {
    let active = true;
    getSetting("theme")
      .then((v) => {
        if (active && (v === "light" || v === "dark")) setMode(v);
      })
      .catch((error: unknown) => {
        console.error("Failed to load theme preference:", error);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggle = useCallback(() => {
    const next: Mode = mode === "dark" ? "light" : "dark";
    setMode(next);
    setSetting("theme", next).catch((error: unknown) => {
      console.error("Failed to save theme preference:", error);
    });
  }, [mode]);

  const value = useMemo<ThemeValue>(
    () => ({ mode, colors: mode === "dark" ? dark : light, toggle }),
    [mode, toggle]
  );

  if (!ready) return null;

  return (
    <ThemeContext.Provider value={value}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}