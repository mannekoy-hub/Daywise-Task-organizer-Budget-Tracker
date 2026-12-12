import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getBudget, getBudgetItems, getTasks, type BudgetItem, type Task } from "@/Database/db";
import { formatTime, parseDate, toDateTime } from "@/utils/datetime";
import { useTheme } from "@/theme/themeProvider";
import type { Colors } from "@/theme/themes";
import BrandLogo from "../Brand_logo/Brandlogo";
/* ───────────── Data ───────────── */

type DashboardData = {
  tasks: Task[];
  budget: number;
  items: BudgetItem[];
};

const EMPTY: DashboardData = { tasks: [], budget: 0, items: [] };

// Reloads from SQLite every time the Dashboard tab gains focus
function useDashboardData() {
  const [data, setData] = useState<DashboardData>(EMPTY);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      Promise.all([getTasks(), getBudget(), getBudgetItems()])
        .then(([tasks, budget, items]) => {
          if (active) setData({ tasks, budget, items });
        })
        .catch((e) => console.error("Failed to load dashboard", e));
      return () => {
        active = false;
      };
    }, [])
  );

  return data;
}

/* ───────────── Theme ───────────── */

function useThemed() {
  const { colors, mode, toggle } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return { colors, mode, toggle, styles };
}

/* ───────────── Helpers ───────────── */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const BLOCKS = 10;

function dayDiff(s: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((parseDate(s).getTime() - today.getTime()) / 86400000);
}

function dueTimestamp(t: Task) {
  return t.dueDate ? toDateTime(t.dueDate, t.dueTime).getTime() : Infinity;
}

function isLate(t: Task) {
  return !t.completed && !!t.dueDate && dueTimestamp(t) < Date.now();
}

function dueLabel(s: string | null, time: string | null) {
  if (!s) return "No date";
  const diff = dayDiff(s);
  let label: string;
  if (diff < 0) label = `${Math.abs(diff)}d overdue`;
  else if (diff === 0) label = "Today";
  else if (diff === 1) label = "Tomorrow";
  else {
    const d = parseDate(s);
    label = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  }
  return time && diff >= 0 ? `${label}, ${formatTime(time)}` : label;
}

function peso(n: number) {
  const neg = n < 0;
  const [i, f] = Math.abs(n).toFixed(2).split(".");
  const withCommas = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}₱${withCommas}${f === "00" ? "" : "." + f}`;
}

/* ───────────── UI pieces ───────────── */

function BlockBar({ ratio, color }: { ratio: number; color: string }) {
  const { colors: COLORS, styles } = useThemed();
  const filled = Math.max(0, Math.min(BLOCKS, Math.round(ratio * BLOCKS)));
  return (
    <View style={styles.blockRow}>
      {Array.from({ length: BLOCKS }).map((_, i) => (
        <View
          key={i}
          style={[styles.block, { backgroundColor: i < filled ? color : COLORS.track }]}
        />
      ))}
    </View>
  );
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  const { styles } = useThemed();
  return (
    <View style={styles.sectionHead}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
    </View>
  );
}

function Empty({ text }: { text: string }) {
  const { styles } = useThemed();
  return (
    <View style={styles.card}>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

/* ───────────── Screen ───────────── */

export default function Dashboard() {
  const insets = useSafeAreaInsets();
  const { colors: COLORS, mode, toggle, styles } = useThemed();
  const { tasks, budget, items } = useDashboardData();

  const taskStats = useMemo(() => {
    const pending = tasks.filter((t) => !t.completed);
    const done = tasks.length - pending.length;
    const overdue = pending.filter(isLate).length;
    // Due later today (already-late ones are counted under "overdue")
    const today = pending.filter(
      (t) => t.dueDate && dayDiff(t.dueDate) === 0 && !isLate(t)
    ).length;
    const upNext = [...pending]
      .sort((a, b) => {
        const av = dueTimestamp(a);
        const bv = dueTimestamp(b);
        if (av === bv) return a.id - b.id;
        return av < bv ? -1 : 1;
      })
      .slice(0, 4);
    return { pending: pending.length, done, total: tasks.length, overdue, today, upNext };
  }, [tasks]);

  const budgetStats = useMemo(() => {
    const spent = Math.round(items.reduce((s, it) => s + it.amount, 0) * 100) / 100;
    const remaining = Math.round((budget - spent) * 100) / 100;
    const ratio = budget > 0 ? Math.min(spent / budget, 1) : 0;

    const biggest = [...items]
      .sort((a, b) => (a.amount === b.amount ? a.id - b.id : b.amount - a.amount))
      .slice(0, 4);

    const recent = [...items].sort((a, b) => b.id - a.id).slice(0, 5);

    return { spent, remaining, ratio, count: items.length, biggest, recent };
  }, [items, budget]);

  const now = new Date();
  const dateText = `${DAYS[now.getDay()]}, ${MONTHS[now.getMonth()]} ${now.getDate()}`;
  const over = budgetStats.remaining < 0;
  const maxAmount = budgetStats.biggest.length > 0 ? budgetStats.biggest[0].amount : 1;
  const isDark = mode === "dark";

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 20 }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
       <BrandLogo/>
      <View style={styles.dateRow}>
        <Text style={styles.date} numberOfLines={1} adjustsFontSizeToFit>
          {dateText}
        </Text>
        <Pressable
          onPress={toggle}
          hitSlop={8}
          style={({ pressed }) => [styles.themeBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={isDark ? "Switch to light mode" : "Switch to dark mode"}
        >
          <Ionicons
            name={isDark ? "sunny-outline" : "moon-outline"}
            size={20}
            color={COLORS.accentLight}
          />
        </Pressable>
      </View>

      {/* Summary row */}
      <View style={styles.row}>
        <View style={[styles.card, styles.summary]}>
          <Text style={styles.label}>TASKS</Text>
          <View style={styles.bigRow}>
            <Text style={styles.big}>{taskStats.pending}</Text>
            <Text style={styles.bigUnit}>pending</Text>
          </View>
          <BlockBar
            ratio={taskStats.total ? taskStats.done / taskStats.total : 0}
            color={COLORS.accentLight}
          />
          <Text style={styles.sub}>
            {taskStats.done} of {taskStats.total} done
          </Text>
          <View style={styles.divider} />
          <View style={styles.metaRow}>
            <Text style={[styles.meta, taskStats.overdue > 0 && { color: COLORS.high }]}>
              {taskStats.overdue} overdue
            </Text>
            <Text style={styles.meta}>{taskStats.today} today</Text>
          </View>
        </View>

        <View style={[styles.card, styles.summary]}>
          <Text style={styles.label}>BUDGET LEFT</Text>
          <Text
            style={[styles.big, styles.bigMoney, over && { color: COLORS.high }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {peso(budgetStats.remaining)}
          </Text>
          <BlockBar ratio={budgetStats.ratio} color={over ? COLORS.high : COLORS.accentLight} />
          <Text style={styles.sub} numberOfLines={1}>
            {peso(budgetStats.spent)} of {peso(budget)}
          </Text>
          <View style={styles.divider} />
          <View style={styles.metaRow}>
            <Text style={styles.meta}>Items</Text>
            <Text style={styles.metaStrong}>{budgetStats.count}</Text>
          </View>
        </View>
      </View>

      {/* TASK */}
      <SectionTitle title="Pending Task" hint={`${taskStats.pending} open`} />
      {taskStats.upNext.length === 0 ? (
        <Empty text="No pending tasks. Nice and clear." />
      ) : (
        <View style={styles.card}>
          {taskStats.upNext.map((t, i) => {
            const late = isLate(t);
            return (
              <View key={t.id} style={[styles.taskRow, i > 0 && styles.rowBorder]}>
                <View style={styles.flex}>
                  <Text style={styles.itemTitle} numberOfLines={1}>
                    {t.title}
                  </Text>
                  <Text style={styles.itemSub}>{t.priority} priority</Text>
                </View>
                <Text style={[styles.due, late && { color: COLORS.high }]}>
                  {dueLabel(t.dueDate, t.dueTime)}
                </Text>
              </View>
            );
          })}
        </View>
      )}

      {/* Biggest expenses */}
      <SectionTitle title="Biggest expenses" hint="Top 4" />
      {budgetStats.biggest.length === 0 ? (
        <Empty text="No budget items yet." />
      ) : (
        <View style={styles.card}>
          {budgetStats.biggest.map((it, i) => {
            const pct = Math.max(4, Math.round((it.amount / maxAmount) * 100));
            return (
              <View key={it.id} style={[styles.catRow, i > 0 && { marginTop: 14 }]}>
                <View style={styles.catHead}>
                  <Text style={[styles.itemTitle, styles.flex]} numberOfLines={1}>
                    {it.name}
                  </Text>
                  <Text style={styles.itemTitle}>{peso(it.amount)}</Text>
                </View>
                <View style={styles.catTrack}>
                  <View style={[styles.catFill, { width: `${pct}%` }]} />
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Recently added */}
      <SectionTitle title="Recently added" />
      {budgetStats.recent.length === 0 ? (
        <Empty text="No budget items yet." />
      ) : (
        <View style={styles.card}>
          {budgetStats.recent.map((it, i) => (
            <View key={it.id} style={[styles.txRow, i > 0 && styles.rowBorder]}>
              <Text style={[styles.itemTitle, styles.flex]} numberOfLines={1}>
                {it.name}
              </Text>
              <Text style={styles.amount}>{peso(it.amount)}</Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

/* ───────────── Styles ───────────── */

const makeStyles = (COLORS: Colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: COLORS.background },
    content: { paddingHorizontal: 16, paddingBottom: 28 },
    flex: { flex: 1 },
    pressed: { opacity: 0.85 },

    brand: { color: COLORS.accentLight, fontSize: 20, fontWeight: "700", letterSpacing: 3 },
    dateRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginTop: 6,
      marginBottom: 20,
    },
    date: { flex: 1, color: COLORS.text, fontSize: 28, fontWeight: "700" },
    themeBtn: {
      width: 42,
      height: 42,
      borderRadius: 14,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: "center",
      justifyContent: "center",
    },

    row: { flexDirection: "row", gap: 12 },
    card: {
      backgroundColor: COLORS.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 16,
    },
    summary: { flex: 1 },

    label: { color: COLORS.muted, fontSize: 11, fontWeight: "700", letterSpacing: 1.5 },
    bigRow: { flexDirection: "row", alignItems: "baseline", gap: 6, marginTop: 10 },
    big: { color: COLORS.text, fontSize: 38, fontWeight: "700" },
    bigMoney: { fontSize: 28, marginTop: 10, marginBottom: 2 },
    bigUnit: { color: COLORS.muted, fontSize: 13 },

    blockRow: { flexDirection: "row", gap: 3, marginTop: 12 },
    block: { flex: 1, height: 8, borderRadius: 2 },
    sub: { color: COLORS.muted, fontSize: 12, marginTop: 8 },

    divider: { height: 1, backgroundColor: COLORS.border, marginVertical: 12 },
    metaRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    meta: { color: COLORS.muted, fontSize: 12 },
    metaStrong: { color: COLORS.text, fontSize: 12, fontWeight: "600" },

    sectionHead: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "baseline",
      marginTop: 28,
      marginBottom: 10,
    },
    sectionTitle: { color: COLORS.text, fontSize: 16, fontWeight: "700" },
    sectionHint: { color: COLORS.muted, fontSize: 12 },

    taskRow: { flexDirection: "row", alignItems: "center", paddingVertical: 12, gap: 12 },
    rowBorder: { borderTopWidth: 1, borderTopColor: COLORS.border },
    itemTitle: { color: COLORS.text, fontSize: 14, fontWeight: "600" },
    itemSub: { color: COLORS.muted, fontSize: 12, marginTop: 2, textTransform: "capitalize" },
    due: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },

    catRow: {},
    catHead: { flexDirection: "row", justifyContent: "space-between", gap: 12, marginBottom: 8 },
    catTrack: { height: 6, borderRadius: 3, backgroundColor: COLORS.track, overflow: "hidden" },
    catFill: { height: 6, borderRadius: 3, backgroundColor: COLORS.accentLight },

    txRow: { flexDirection: "row", alignItems: "center", paddingVertical: 12, gap: 12 },
    amount: { color: COLORS.text, fontSize: 14, fontWeight: "700" },

    emptyText: { color: COLORS.muted, fontSize: 13, textAlign: "center", paddingVertical: 6 },
  });