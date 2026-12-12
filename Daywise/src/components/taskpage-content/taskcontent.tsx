import { useCallback, useMemo, useState } from "react";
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
import { useTheme } from "@/theme/themeProvider";
import type { Colors } from "@/theme/themes";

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

function toISO(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function parseDate(s: string) {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function isValidDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return toISO(parseDate(s)) === s;
}

function dayDiff(s: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((parseDate(s).getTime() - today.getTime()) / 86400000);
}

function dueLabel(s: string | null) {
  if (!s) return "No date";
  const diff = dayDiff(s);
  if (diff < 0) return `${Math.abs(diff)}d overdue`;
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  const d = parseDate(s);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function isOverdue(t: Task) {
  return !t.completed && !!t.dueDate && dayDiff(t.dueDate) < 0;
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

  // Modal form state
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [error, setError] = useState("");

  // Sort order: true = High → Low, false = Low → High
  const [highFirst, setHighFirst] = useState(true);

  // Load from SQLite every time this page gains focus
  useFocusEffect(
    useCallback(() => {
      let active = true;
      getTasks()
        .then((rows) => {
          if (active) setTasks(rows);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [])
  );

  // Runs a DB write, then reloads the list. Returns true on success.
  const run = async (action: () => Promise<void>) => {
    try {
      await action();
      setTasks(await getTasks());
      return true;
    } catch {
      Alert.alert("Something went wrong", "Could not update your tasks. Please try again.");
      return false;
    }
  };

  const stats = useMemo(() => {
    const done = tasks.filter((t) => t.completed).length;
    return {
      total: tasks.length,
      done,
      pending: tasks.length - done,
      overdue: tasks.filter(isOverdue).length,
    };
  }, [tasks]);

  const sorted = useMemo(() => {
    return [...tasks].sort((a, b) => {
      // 1. pending first, completed last
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      // 2. priority (direction depends on the sort button)
      const byPriority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (byPriority !== 0) return highFirst ? byPriority : -byPriority;
      // 3. same priority: earliest due date first, no date last
      const av = a.dueDate ? parseDate(a.dueDate).getTime() : Infinity;
      const bv = b.dueDate ? parseDate(b.dueDate).getTime() : Infinity;
      if (av === bv) return 0;
      return av < bv ? -1 : 1;
    });
  }, [tasks, highFirst]);

  const openAdd = () => {
    setEditingId(null);
    setTitle("");
    setDue("");
    setPriority("medium");
    setError("");
    setModalVisible(true);
  };

  const openEdit = (t: Task) => {
    setEditingId(t.id);
    setTitle(t.title);
    setDue(t.dueDate ?? "");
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
    const date = due.trim();
    if (date && !isValidDate(date)) {
      setError("Use the date format YYYY-MM-DD.");
      return;
    }
    const dueDate = date || null;

    const ok = await run(() =>
      editingId === null
        ? addTask(name, dueDate, priority)
        : updateTask(editingId, name, dueDate, priority)
    );
    if (ok) closeModal();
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

  const confirmDeleteAll = () => {
    if (tasks.length === 0) return;
    Alert.alert("Delete all tasks", `All ${tasks.length} tasks will be removed.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete all",
        style: "destructive",
        onPress: () => {
          run(() => deleteAllTasks());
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
        <Text style={styles.brand}>DAYWISE</Text>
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

        {/* Stats card */}
        <View style={[styles.card, styles.statsCard]}>
          <Stat label="TOTAL TASK" value={stats.total} />
          <View style={styles.vDivider} />
          <Stat label="DONE" value={stats.done} />
          <View style={styles.vDivider} />
          <Stat label="PENDING" value={stats.pending} />
          <View style={styles.vDivider} />
          <Stat label="OVERDUE" value={stats.overdue} danger={stats.overdue > 0} />
        </View>

        {/* Delete all + Sort */}
        <View style={styles.sortRow}>
          <Pressable
            onPress={confirmDeleteAll}
            disabled={tasks.length === 0}
            style={({ pressed }) => [
              styles.sortBtn,
              tasks.length === 0 && styles.disabled,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Delete all tasks"
          >
            <Ionicons name="trash-outline" size={16} color={COLORS.high} />
            <Text style={styles.sortText}>Delete all</Text>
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
        {sorted.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.emptyText}>No tasks yet. Tap “New task” to add one.</Text>
          </View>
        ) : (
          <View style={styles.card}>
            {sorted.map((t, i) => {
              const late = isOverdue(t);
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
                        {dueLabel(t.dueDate)}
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
              placeholder="YYYY-MM-DD (optional)"
              placeholderTextColor={COLORS.muted}
              style={styles.input}
              keyboardType="numbers-and-punctuation"
              maxLength={10}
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

function Stat({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  const { colors: COLORS, styles } = useThemed();
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, danger && { color: COLORS.high }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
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

    statsCard: { flexDirection: "row", alignItems: "center", paddingVertical: 18 },
    stat: { flex: 1, alignItems: "center" },
    statValue: { color: COLORS.text, fontSize: 28, fontWeight: "700" },
    statLabel: {
      color: COLORS.muted,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 1.2,
      marginTop: 4,
    },
    vDivider: { width: 1, height: 36, backgroundColor: COLORS.border },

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