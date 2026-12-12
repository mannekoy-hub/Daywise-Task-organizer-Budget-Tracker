import { useMemo } from "react";
import { Link, usePathname, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/theme/themeProvider";
import type { Colors } from "@/theme/themes";

type IconName = keyof typeof Ionicons.glyphMap;

type NavItem = {
  label: string;
  href: string;
  icon: IconName;
  iconActive: IconName;
  isActive: (path: string) => boolean;
};

const ITEMS: NavItem[] = [
  {
    label: "Dashboard",
    href: "/",
    icon: "grid-outline",
    iconActive: "grid",
    isActive: (p) => p === "/" || p === "/index",
  },
  {
    label: "Task",
    href: "/page/task",
    icon: "checkbox-outline",
    iconActive: "checkbox",
    isActive: (p) => p.startsWith("/page/task"),
  },
  {
    label: "Budget",
    href: "/page/budget",
    icon: "wallet-outline",
    iconActive: "wallet",
    isActive: (p) => p.startsWith("/page/budget"),
  },
];

// Your active pill color. Dark navy with white text works on both light and dark bars.
const NAV_ACTIVE = "#0e2583";

export default function Navfooter() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  return (
    <View
      style={[styles.wrapper, { paddingBottom: Math.max(insets.bottom, 12) }]}
    >
      <View style={styles.bar}>
        {ITEMS.map((item) => {
          const active = item.isActive(pathname);
          return (
            <Link key={item.href} href={item.href as Href} asChild>
              <Pressable
                style={StyleSheet.flatten([
                  styles.item,
                  active && styles.itemActive,
                ])}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={item.label}
              >
                <Ionicons
                  name={active ? item.iconActive : item.icon}
                  size={22}
                  color={active ? colors.activeText : colors.muted}
                />
                {active && <Text style={styles.label}>{item.label}</Text>}
              </Pressable>
            </Link>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrapper: {
      backgroundColor: colors.background,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.card,
      borderRadius: 28,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 8,
    },
    item: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      height: 48,
      borderRadius: 22,
      gap: 8,
    },
    itemActive: {
      flex: 2,
      backgroundColor: NAV_ACTIVE,
    },
    label: {
      color: colors.activeText,
      fontSize: 14,
      fontWeight: "600",
    },
  });