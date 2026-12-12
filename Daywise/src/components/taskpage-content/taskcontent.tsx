import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  addTask,
  deleteAllTasks,
  deleteTask,
  getTasks,
  setTaskCompleted,
  updateTask,
  type Priority,
  type Task,
} from "@/Database/db";
import { syncTaskNotifications } from "@/notifications/notifications";
import {
  formatDateLong,
  formatTime,
  parseDate,
  parseDateInput,
  parseTimeInput,
  toDateTime,
} from "@/utils/datetime";
import { useTheme } from "@/theme/themeProvider";
import type { Colors } from "@/theme/themes";
import BrandLogo from "../Brand_logo/Brandlogo";

/* ───────────── Theme ───────────── */

function useThemed() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

/* ───────────── Helpers ───────────── */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PRIORITIES: Priority[] = ["high", "medium", "low"];
const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

type Filter = "all" | "done" | "pending" | "overdue";

const FILTERS: { key: Filter; label: string; hint: string }[] = [
  { key: "all", label: "TOTAL TASK", hint: "Tap for all" },
  { key: "done", label: "DONE", hint: "Tap for done" },
  { key: "pending", label: "PENDING", hint: "Tap for pending" },
  { key: "overdue", label: "OVERDUE", hint: "Tap for overdue" },
];

const EMPTY_TEXT: Record<Filter, string> = {
  all: "No tasks yet. Tap “New task” to add one.",
  done: "No completed tasks yet.",
  pending: "No pending tasks. You’re all caught up.",
  overdue: "No overdue tasks. You’re on track.",
};

function dayDiff(s: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((parseDate(s).getTime() - today.getTime()) / 86400000);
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

function isOverdue(t: Task, now: number) {
  return !t.completed && !!t.dueDate && toDateTime(t.dueDate, t.dueTime).getTime() < now;
}

function matches(t: Task, filter: Filter, now: number) {
  if (filter === "done") return t.completed;
  if (filter === "pending") return !t.completed;
  if (filter === "overdue") return isOverdue(t, now);
  return true;
}

/* ───────────── Screen ───────────── */

export default function Taskcontent() {
  const insets = useSafeAreaInsets();
  const { colors: COLORS, styles } = useThemed();

  const PRIORITY_COLOR: Record<Priority, string> = {
    high: COLORS.high,
    medium: COLORS.medium,
    low: COLORS.accentLight,
  };

  const [tasks, setTasks] = useState<Task[]>([]);
  const [filter, setFilter] = useState<Filter>("all");

  // Current time, refreshed so tasks turn overdue while the page is open
  const [now, setNow] = useState(() => Date.now());

  // Modal form state
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [error, setError] = useState("");

  // Sort order: true = High → Low, false = Low → High
  const [highFirst, setHighFirst] = useState(true);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  // Load from SQLite every time this page gains focus
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setNow(Date.now());
      getTasks()
        .then((rows) => {
          if (active) setTasks(rows);
        })
        .catch((e) => console.error("Failed to load tasks", e));
      return () => {
        active = false;
      };
    }, [])
  );

  const reload = async () => {
    const rows = await getTasks();
    setTasks(rows);
    syncTaskNotifications();
  };

  // Runs a DB write, reloads the list, then re-syncs notifications.
  // Covers add / edit / complete / delete in one place.
  const run = async (action: () => Promise<void>) => {
    try {
      await action();
      await reload();
      return true;
    } catch (e) {
      console.error("Task update failed", e);
      // Show what is really saved, even if only part of the action worked
      reload().catch((err) => console.error("Failed to reload tasks", err));
      Alert.alert("Something went wrong", "Could not update your tasks. Please try again.");
      return false;
    }
  };

  // Counts always cover every task, not only the filtered list
  const stats: Record<Filter, number> = {
    all: tasks.length,
    done: tasks.filter((t) => matches(t, "done", now)).length,
    pending: tasks.filter((t) => matches(t, "pending", now)).length,
    overdue: tasks.filter((t) => matches(t, "overdue", now)).length,
  };

  const sorted = useMemo(() => {
    return [...tasks].sort((a, b) => {
      // 1. pending first, completed last
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      // 2. priority (direction depends on the sort button)
      const byPriority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (byPriority !== 0) return highFirst ? byPriority : -byPriority;
      // 3. same priority: earliest due date + time first, no date last
      const av = a.dueDate ? toDateTime(a.dueDate, a.dueTime).getTime() : Infinity;
      const bv = b.dueDate ? toDateTime(b.dueDate, b.dueTime).getTime() : Infinity;
      if (av === bv) return 0;
      return av < bv ? -1 : 1;
    });
  }, [tasks, highFirst]);

  const visible = sorted.filter((t) => matches(t, filter, now));
  const deleteLabel = filter === "all" ? "Delete all" : `Delete ${filter}`;

  // Tapping the selected box again goes back to all tasks
  const selectFilter = (key: Filter) => {
    setFilter((current) => (current === key ? "all" : key));
  };

  const openAdd = () => {
    setEditingId(null);
    setTitle("");
    setDue("");
    setDueTime("");
    setPriority("medium");
    setError("");
    setModalVisible(true);
  };

  const openEdit = (t: Task) => {
    setEditingId(t.id);
    setTitle(t.title);
    setDue(t.dueDate ? formatDateLong(t.dueDate) : "");
    setDueTime(t.dueTime ? formatTime(t.dueTime) : "");
    setPriority(t.priority);
    setError("");
    setModalVisible(true);
  };

  const closeModal = () => setModalVisible(false);

  const save = async () => {
    const name = title.trim();
    if (!name) {
      setError("Give your task a title.");
      return;
    }
    const dateText = due.trim();
    const timeText = dueTime.trim();
    const dueDate = dateText ? parseDateInput(dateText) : null;
    const parsedTime = timeText ? parseTimeInput(timeText) : null;

    if (dateText && !dueDate) {
      setError("Date not recognized. Try December 23, 2026 or 2026-12-23.");
      return;
    }
    if (timeText && !dueDate) {
      setError("Add a due date to use a time.");
      return;
    }
    if (timeText && !parsedTime) {
      setError("Time not recognized. Try 9pm, 8:30am or 21:30.");
      return;
    }
    const finalTime = dueDate ? parsedTime : null;

    const ok = await run(() =>
      editingId === null
        ? addTask(name, dueDate, finalTime, priority)
        : updateTask(editingId, name, dueDate, finalTime, priority)
    );
    if (ok) {
      // A new task would be hidden under Done or Overdue, so show all
      if (editingId === null && (filter === "done" || filter === "overdue")) setFilter("all");
      closeModal();
    }
  };

  const toggleDone = (t: Task) => {
    run(() => setTaskCompleted(t.id, !t.completed));
  };

  const confirmDelete = (t: Task) =>
    Alert.alert("Delete task", `"${t.title}" will be removed.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          run(() => deleteTask(t.id));
        },
      },
    ]);

  // Deletes only the tasks currently shown
  const confirmDeleteShown = () => {
    const ids = visible.map((t) => t.id);
    if (ids.length === 0) return;
    const kind = filter === "all" ? "" : `${filter} `;
    const noun = ids.length === 1 ? "task" : "tasks";
    const note = filter === "pending" ? " This includes overdue tasks." : "";

    Alert.alert(deleteLabel, `${ids.length} ${kind}${noun} will be removed.${note}`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          run(async () => {
            if (filter === "all") {
              await deleteAllTasks();
              return;
            }
            for (const id of ids) await deleteTask(id);
          });
        },
      },
    ]);
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 20 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <BrandLogo/>
        <View style={styles.headerRow}>
          <Text style={styles.title}>Tasks</Text>
          <Pressable
            onPress={openAdd}
            style={({ pressed }) => [styles.newBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Add new task"
          >
            <Ionicons name="add" size={20} color={COLORS.activeText} />
            <Text style={styles.newBtnText}>New task</Text>
          </Pressable>
        </View>

        {/* Category boxes */}
        <View style={[styles.card, styles.statsCard]}>
          {FILTERS.map((f) => (
            <Stat
              key={f.key}
              label={f.label}
              hint={f.hint}
              value={stats[f.key]}
              selected={filter === f.key}
              danger={f.key === "overdue" && stats.overdue > 0}
              onPress={() => {
                setNow(Date.now());
                selectFilter(f.key);
              }}
            />
          ))}
        </View>

        {/* Delete shown + Sort */}
        <View style={styles.sortRow}>
          <Pressable
            onPress={confirmDeleteShown}
            disabled={visible.length === 0}
            style={({ pressed }) => [
              styles.sortBtn,
              visible.length === 0 && styles.disabled,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`${deleteLabel} tasks`}
          >
            <Ionicons name="trash-outline" size={16} color={COLORS.high} />
            <Text style={styles.sortText}>{deleteLabel}</Text>
          </Pressable>

          <Pressable
            onPress={() => setHighFirst((v) => !v)}
            style={({ pressed }) => [styles.sortBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Toggle priority sort order"
          >
            <Ionicons name="swap-vertical" size={16} color={COLORS.accentLight} />
            <Text style={styles.sortText}>
              Sort: {highFirst ? "High → Low" : "Low → High"}
            </Text>
          </Pressable>
        </View>

        {/* List */}
        {visible.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.emptyText}>{EMPTY_TEXT[filter]}</Text>
          </View>
        ) : (
          <View style={styles.card}>
            {visible.map((t, i) => {
              const late = isOverdue(t, now);
              return (
                <View key={t.id} style={[styles.taskRow, i > 0 && styles.rowBorder]}>
                  <Pressable
                    onPress={() => toggleDone(t)}
                    hitSlop={8}
                    style={[styles.check, t.completed && styles.checkOn]}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: t.completed }}
                    accessibilityLabel={`Mark ${t.title} as ${t.completed ? "pending" : "done"}`}
                  >
                    {t.completed && (
                      <Ionicons name="checkmark" size={14} color={COLORS.activeText} />
                    )}
                  </Pressable>

                  <View style={styles.flex}>
                    <Text
                      style={[styles.taskTitle, t.completed && styles.taskDone]}
                      numberOfLines={2}
                    >
                      {t.title}
                    </Text>
                    <View style={styles.metaRow}>
                      <Text style={[styles.meta, late && { color: COLORS.high }]}>
                        {dueLabel(t.dueDate, t.dueTime)}
                      </Text>
                      <Text style={styles.metaDot}>·</Text>
                      <Text style={[styles.meta, { color: PRIORITY_COLOR[t.priority] }]}>
                        {t.priority}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    onPress={() => openEdit(t)}
                    hitSlop={8}
                    style={styles.iconBtn}
                    accessibilityLabel={`Edit ${t.title}`}
                  >
                    <Ionicons name="pencil-outline" size={18} color={COLORS.muted} />
                  </Pressable>
                  <Pressable
                    onPress={() => confirmDelete(t)}
                    hitSlop={8}
                    style={styles.iconBtn}
                    accessibilityLabel={`Delete ${t.title}`}
                  >
                    <Ionicons name="trash-outline" size={18} color={COLORS.muted} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Add / Edit modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closeModal}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.modalRoot}>
          <Pressable style={styles.backdrop} onPress={closeModal} />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>{editingId === null ? "New task" : "Edit task"}</Text>

            <Text style={styles.fieldLabel}>TITLE</Text>
            <TextInput
              value={title}
              onChangeText={(v) => {
                setTitle(v);
                if (error) setError("");
              }}
              placeholder="What needs to be done?"
              placeholderTextColor={COLORS.muted}
              style={styles.input}
              maxLength={80}
            />

            <Text style={styles.fieldLabel}>DUE DATE</Text>
            <TextInput
              value={due}
              onChangeText={(v) => {
                setDue(v);
                if (error) setError("");
              }}
              placeholder="December 23, 2026 (optional)"
              placeholderTextColor={COLORS.muted}
              style={styles.input}
              maxLength={20}
            />

            <Text style={styles.fieldLabel}>DUE TIME</Text>
            <TextInput
              value={dueTime}
              onChangeText={(v) => {
                setDueTime(v);
                if (error) setError("");
              }}
              placeholder="9pm, 8:30am or 21:30 (default 9am)"
              placeholderTextColor={COLORS.muted}
              style={styles.input}
              autoCapitalize="none"
              maxLength={8}
            />

            <Text style={styles.fieldLabel}>PRIORITY</Text>
            <View style={styles.segment}>
              {PRIORITIES.map((p) => {
                const on = priority === p;
                return (
                  <Pressable
                    key={p}
                    onPress={() => setPriority(p)}
                    style={[styles.segItem, on && styles.segItemOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                  >
                    <Text style={[styles.segText, on && styles.segTextOn]}>{p}</Text>
                  </Pressable>
                );
              })}
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <View style={styles.actions}>
              <Pressable onPress={closeModal} style={[styles.btn, styles.btnGhost]}>
                <Text style={styles.btnGhostText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={save} style={[styles.btn, styles.btnPrimary]}>
                <Text style={styles.btnPrimaryText}>
                  {editingId === null ? "Add task" : "Save changes"}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

type StatProps = {
  label: string;
  hint: string;
  value: number;
  selected: boolean;
  danger: boolean;
  onPress: () => void;
};

function Stat({ label, hint, value, selected, danger, onPress }: StatProps) {
  const { colors: COLORS, styles } = useThemed();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.stat,
        selected && styles.statOn,
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${label}: ${value}. ${hint}`}
    >
      <Text style={[styles.statValue, danger && { color: COLORS.high }]}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit>
        {label}
      </Text>
      <Text style={styles.statHint} numberOfLines={1} adjustsFontSizeToFit>
        {hint}
      </Text>
    </Pressable>
  );
}

/* ───────────── Styles ───────────── */

const makeStyles = (COLORS: Colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: COLORS.background },
    content: { paddingHorizontal: 16, paddingBottom: 28 },
    flex: { flex: 1 },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.4 },

    brand: { color: COLORS.accentLight, fontSize: 20, fontWeight: "700", letterSpacing: 3 },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 6,
      marginBottom: 20,
    },
    title: { color: COLORS.text, fontSize: 28, fontWeight: "700" },
    newBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: COLORS.accent,
      borderRadius: 14,
      paddingVertical: 10,
      paddingLeft: 10,
      paddingRight: 14,
    },
    newBtnText: { color: COLORS.activeText, fontSize: 14, fontWeight: "600" },

    card: {
      backgroundColor: COLORS.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 16,
    },

    statsCard: { flexDirection: "row", gap: 4, paddingVertical: 8, paddingHorizontal: 8 },
    stat: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 10,
      paddingHorizontal: 2,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: "transparent",
    },
    statOn: { borderColor: COLORS.accent, backgroundColor: COLORS.background },
    statValue: { color: COLORS.text, fontSize: 28, fontWeight: "700" },
    statLabel: {
      color: COLORS.muted,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.5,
      marginTop: 4,
      textAlign: "center",
    },
    statHint: { color: COLORS.muted, fontSize: 9, marginTop: 3, textAlign: "center" },

    sortRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginTop: 20,
      marginBottom: 12,
    },
    sortBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
      borderRadius: 12,
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    sortText: { color: COLORS.text, fontSize: 13, fontWeight: "600" },

    taskRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, gap: 12 },
    rowBorder: { borderTopWidth: 1, borderTopColor: COLORS.border },
    check: {
      width: 24,
      height: 24,
      borderRadius: 8,
      borderWidth: 2,
      borderColor: COLORS.muted,
      alignItems: "center",
      justifyContent: "center",
    },
    checkOn: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
    taskTitle: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    taskDone: { color: COLORS.muted, textDecorationLine: "line-through" },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3 },
    meta: { color: COLORS.muted, fontSize: 12, textTransform: "capitalize" },
    metaDot: { color: COLORS.muted, fontSize: 12 },
    iconBtn: { padding: 6 },

    emptyText: { color: COLORS.muted, fontSize: 13, textAlign: "center", paddingVertical: 22 },

    /* Modal */
    modalRoot: { flex: 1, justifyContent: "flex-end" },
    backdrop: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: "rgba(0,0,0,0.6)",
    },
    sheet: {
      backgroundColor: COLORS.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: COLORS.border,
      paddingHorizontal: 20,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: COLORS.border,
      marginBottom: 16,
    },
    sheetTitle: { color: COLORS.text, fontSize: 20, fontWeight: "700", marginBottom: 4 },
    fieldLabel: {
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.5,
      marginTop: 18,
      marginBottom: 8,
    },
    input: {
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: COLORS.text,
      fontSize: 15,
    },
    segment: {
      flexDirection: "row",
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      padding: 4,
      gap: 4,
    },
    segItem: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 10 },
    segItemOn: { backgroundColor: COLORS.accent },
    segText: { color: COLORS.muted, fontSize: 13, fontWeight: "600", textTransform: "capitalize" },
    segTextOn: { color: COLORS.activeText },
    error: { color: COLORS.high, fontSize: 13, marginTop: 14 },
    actions: { flexDirection: "row", gap: 12, marginTop: 24 },
    btn: { flex: 1, alignItems: "center", paddingVertical: 14, borderRadius: 14 },
    btnGhost: { borderWidth: 1, borderColor: COLORS.border },
    btnGhostText: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    btnPrimary: { backgroundColor: COLORS.accent },
    btnPrimaryText: { color: COLORS.activeText, fontSize: 15, fontWeight: "700" },
  });