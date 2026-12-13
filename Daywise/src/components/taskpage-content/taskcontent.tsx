import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Keyboard,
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
import { formatDateLong, formatTime, parseDate, toDateTime } from "@/utils/datetime";
import { useTheme } from "@/theme/themeProvider";
import type { Colors } from "@/theme/themes";
import { useWorkspace } from "@/context/WorkspaceContext";
import BrandLogo from "../Brand_logo/Brandlogo";
import WorkspaceButton from "../Workspace_button/workspacebutton";

/* ───────────── Theme ───────────── */

function useThemed() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

/* ───────────── Helpers ───────────── */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"]; // week starts on Sunday
const MIN_YEAR = 1970;
const MAX_YEAR = 2100;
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

function pad(n: number) {
  return String(n).padStart(2, "0");
}

// "YYYY-MM-DD" from a year, a month (0-11) and a day
function dateKey(y: number, m: number, d: number) {
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}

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
  // Tasks has its own workspace
  const { taskWorkspaceId: workspaceId, taskWorkspaceName } = useWorkspace();

  const PRIORITY_COLOR: Record<Priority, string> = {
    high: COLORS.high,
    medium: COLORS.medium,
    low: COLORS.accentLight,
  };

  const [tasks, setTasks] = useState<Task[]>([]);

  // Filter resets to "all" whenever the workspace changes
  const [filterState, setFilterState] = useState<{ workspaceId: number; value: Filter }>({
    workspaceId,
    value: "all",
  });
  const filter = filterState.workspaceId === workspaceId ? filterState.value : "all";
  const setFilter = (value: Filter | ((current: Filter) => Filter)) => {
    setFilterState((current) => {
      const currentValue = current.workspaceId === workspaceId ? current.value : "all";
      const nextValue = typeof value === "function" ? value(currentValue) : value;
      return { workspaceId, value: nextValue };
    });
  };

  // Current time, refreshed so tasks turn overdue while the page is open
  const [now, setNow] = useState(() => Date.now());

  // Modal form state
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState(""); // "YYYY-MM-DD" or "" (no date)
  const [dueTime, setDueTime] = useState(""); // "HH:MM" (24h) or "" (default 9am)
  const [priority, setPriority] = useState<Priority>("medium");
  const [error, setError] = useState("");
  // Which popup is open on top of the form
  const [picker, setPicker] = useState<"date" | "time" | null>(null);

  // Sort order: true = High → Low, false = Low → High
  const [highFirst, setHighFirst] = useState(true);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  // Reload when this page gains focus or the Tasks workspace changes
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
    }, [workspaceId])
  );

  // Also reload right away when the workspace changes, even if the page stays open
  useEffect(() => {
    let active = true;
    getTasks()
      .then((rows) => {
        if (active) setTasks(rows);
      })
      .catch((e) => console.error("Failed to load tasks", e));
    return () => {
      active = false;
    };
  }, [workspaceId]);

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
    setPicker(null);
    setModalVisible(true);
  };

  const openEdit = (t: Task) => {
    setEditingId(t.id);
    setTitle(t.title);
    setDue(t.dueDate ?? "");
    setDueTime(t.dueDate && t.dueTime ? t.dueTime : "");
    setPriority(t.priority);
    setError("");
    setPicker(null);
    setModalVisible(true);
  };

  const closeModal = () => {
    setPicker(null);
    setModalVisible(false);
  };

  /* ── Date and time popups ── */

  const openDatePicker = () => {
    Keyboard.dismiss();
    setPicker("date");
  };

  const openTimePicker = () => {
    if (!due) {
      setError("Pick a due date first to set a time.");
      return;
    }
    Keyboard.dismiss();
    setPicker("time");
  };

  const pickDate = (key: string) => {
    setDue(key);
    setPicker(null);
    if (error) setError("");
  };

  // A time needs a date, so clearing the date clears the time too
  const clearDate = () => {
    setDue("");
    setDueTime("");
    setPicker(null);
    if (error) setError("");
  };

  const pickTime = (value: string) => {
    setDueTime(value);
    setPicker(null);
    if (error) setError("");
  };

  const clearTime = () => {
    setDueTime("");
    setPicker(null);
  };

  const save = async () => {
    const name = title.trim();
    if (!name) {
      setError("Give your task a title.");
      return;
    }
    const dueDate = due || null;
    const finalTime = dueDate && dueTime ? dueTime : null;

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

  // Deletes only the tasks currently shown (and only in this workspace)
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
        <BrandLogo />
        <View style={styles.headerRow}>
          <Text style={styles.title}>Tasks</Text>
          <View style={styles.headerActions}>
            <WorkspaceButton scope="tasks" />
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
        </View>

        {/* Category boxes, with the workspace chip inside */}
        <View style={[styles.card, styles.statsCard]}>
          <View style={styles.chip}>
            <Ionicons name="checkbox-outline" size={12} color={COLORS.accentLight} />
            <Text style={styles.chipText} numberOfLines={1}>
              {taskWorkspaceName}
            </Text>
          </View>
          <View style={styles.statsRow}>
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
        onRequestClose={() => {
          // Back button closes an open popup first, then the form
          if (picker) setPicker(null);
          else closeModal();
        }}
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
            <Pressable
              onPress={openDatePicker}
              style={({ pressed }) => [styles.field, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={due ? `Due date ${formatDateLong(due)}. Change` : "Pick a due date"}
            >
              <Text
                style={[styles.fieldText, !due && styles.fieldPlaceholder]}
                numberOfLines={1}
              >
                {due ? formatDateLong(due) : "Select a date (optional)"}
              </Text>
              <Ionicons name="calendar-outline" size={18} color={COLORS.accentLight} />
            </Pressable>

            <Text style={styles.fieldLabel}>DUE TIME</Text>
            <Pressable
              onPress={openTimePicker}
              style={({ pressed }) => [styles.field, !due && styles.fieldOff, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={
                dueTime ? `Due time ${formatTime(dueTime)}. Change` : "Pick a due time"
              }
            >
              <Text
                style={[styles.fieldText, !dueTime && styles.fieldPlaceholder]}
                numberOfLines={1}
              >
                {dueTime
                  ? formatTime(dueTime)
                  : due
                    ? "Select a time (default 9am)"
                    : "Pick a date first"}
              </Text>
              <Ionicons name="time-outline" size={18} color={COLORS.accentLight} />
            </Pressable>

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

          {/* Date / time popup, drawn over the form inside the same modal */}
          {picker ? (
            <View style={styles.popupRoot}>
              <Pressable style={styles.popupBackdrop} onPress={() => setPicker(null)} />
              <View style={styles.popup}>
                {picker === "date" ? (
                  <CalendarPopup value={due} onPick={pickDate} onClear={clearDate} />
                ) : (
                  <TimePopup value={dueTime} onPick={pickTime} onClear={clearTime} />
                )}
              </View>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

/* ───────────── Calendar popup ───────────── */

function clampYear(y: number) {
  return Math.min(MAX_YEAR, Math.max(MIN_YEAR, y));
}

type OptionGridProps = {
  options: number[];
  selected: number;
  perRow: number;
  label: (n: number) => string;
  onSelect: (n: number) => void;
};

// A grid of tappable options (months, hours, minutes)
function OptionGrid({ options, selected, perRow, label, onSelect }: OptionGridProps) {
  const { styles } = useThemed();
  const rows: number[][] = [];
  for (let i = 0; i < options.length; i += perRow) rows.push(options.slice(i, i + perRow));
  return (
    <View style={styles.gridWrap}>
      {rows.map((row, r) => (
        <View key={r} style={styles.gridRow}>
          {row.map((n) => {
            const on = n === selected;
            return (
              <Pressable
                key={n}
                onPress={() => onSelect(n)}
                style={[styles.gridBtn, on && styles.gridBtnOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.gridText, on && styles.gridTextOn]}>{label(n)}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

type CalendarProps = {
  value: string; // "YYYY-MM-DD" or ""
  onPick: (key: string) => void;
  onClear: () => void;
};

function CalendarPopup({ value, onPick, onClear }: CalendarProps) {
  const { colors: COLORS, styles } = useThemed();

  // Opens on the saved date's month, or on the current month
  const [view, setView] = useState(() => {
    const [y, m] = value.split("-").map(Number);
    if (Number.isFinite(y) && Number.isFinite(m) && m >= 1 && m <= 12) {
      return { y: clampYear(y), m: m - 1 };
    }
    const t = new Date();
    return { y: t.getFullYear(), m: t.getMonth() };
  });
  // false = days of the month, true = choose a month and year
  const [choosing, setChoosing] = useState(false);

  const shiftMonth = (delta: number) => {
    setView((v) => {
      const idx = v.y * 12 + v.m + delta;
      const y = Math.floor(idx / 12);
      if (y < MIN_YEAR || y > MAX_YEAR) return v;
      return { y, m: idx - y * 12 };
    });
  };

  const shiftYear = (delta: number) => {
    setView((v) => {
      const y = v.y + delta;
      if (y < MIN_YEAR || y > MAX_YEAR) return v;
      return { y, m: v.m };
    });
  };

  const today = new Date();
  const todayKey = dateKey(today.getFullYear(), today.getMonth(), today.getDate());

  const firstDay = new Date(view.y, view.m, 1).getDay(); // 0 = Sunday
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  return (
    <View>
      {/* Month and year header */}
      <View style={styles.calHeader}>
        <Pressable
          onPress={() => (choosing ? shiftYear(-1) : shiftMonth(-1))}
          hitSlop={8}
          style={styles.calNav}
          accessibilityRole="button"
          accessibilityLabel={choosing ? "Previous year" : "Previous month"}
        >
          <Ionicons name="chevron-back" size={20} color={COLORS.text} />
        </Pressable>

        <Pressable
          onPress={() => setChoosing((c) => !c)}
          style={styles.calTitle}
          accessibilityRole="button"
          accessibilityLabel="Choose month and year"
        >
          <Text style={styles.calTitleText}>
            {choosing ? String(view.y) : `${FULL_MONTHS[view.m]} ${view.y}`}
          </Text>
          <Ionicons
            name={choosing ? "chevron-up" : "chevron-down"}
            size={16}
            color={COLORS.accentLight}
          />
        </Pressable>

        <Pressable
          onPress={() => (choosing ? shiftYear(1) : shiftMonth(1))}
          hitSlop={8}
          style={styles.calNav}
          accessibilityRole="button"
          accessibilityLabel={choosing ? "Next year" : "Next month"}
        >
          <Ionicons name="chevron-forward" size={20} color={COLORS.text} />
        </Pressable>
      </View>

      {choosing ? (
        <OptionGrid
          options={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]}
          selected={view.m}
          perRow={3}
          label={(n) => MONTHS[n]}
          onSelect={(n) => {
            setView((v) => ({ y: v.y, m: n }));
            setChoosing(false);
          }}
        />
      ) : (
        <View>
          <View style={styles.weekRow}>
            {WEEKDAYS.map((w, i) => (
              <Text key={i} style={styles.weekText}>
                {w}
              </Text>
            ))}
          </View>
          {weeks.map((week, r) => (
            <View key={r} style={styles.dayRow}>
              {week.map((d, c) => {
                if (d === null) return <View key={c} style={styles.dayCell} />;
                const key = dateKey(view.y, view.m, d);
                const selected = key === value;
                const isToday = key === todayKey;
                return (
                  <Pressable
                    key={c}
                    onPress={() => onPick(key)}
                    style={styles.dayCell}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${FULL_MONTHS[view.m]} ${d}, ${view.y}${isToday ? ", today" : ""}`}
                  >
                    <View
                      style={[
                        styles.dayCircle,
                        isToday && !selected && styles.dayCircleToday,
                        selected && styles.dayCircleOn,
                      ]}
                    >
                      <Text style={[styles.dayText, selected && styles.dayTextOn]}>{d}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      )}

      <View style={styles.popupActions}>
        <Pressable onPress={onClear} style={[styles.btn, styles.btnGhost]}>
          <Text style={styles.btnGhostText}>Clear</Text>
        </Pressable>
        <Pressable onPress={() => onPick(todayKey)} style={[styles.btn, styles.btnPrimary]}>
          <Text style={styles.btnPrimaryText}>Today</Text>
        </Pressable>
      </View>
    </View>
  );
}

/* ───────────── Time popup ───────────── */

type TimeProps = {
  value: string; // "HH:MM" (24h) or "" (starts at 9:00 AM)
  onPick: (value: string) => void;
  onClear: () => void;
};

const HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

function TimePopup({ value, onPick, onClear }: TimeProps) {
  const { colors: COLORS, styles } = useThemed();

  const [initial] = useState(() => {
    let h24 = 9;
    let min = 0;
    const m = /^(\d{1,2}):(\d{2})$/.exec(value);
    if (m) {
      const h = Number(m[1]);
      const mi = Number(m[2]);
      if (h <= 23 && mi <= 59) {
        h24 = h;
        min = mi;
      }
    }
    return { hour: h24 % 12 || 12, minute: min, pm: h24 >= 12 };
  });
  const [hour, setHour] = useState(initial.hour); // 1-12
  const [minute, setMinute] = useState(initial.minute); // 0-59
  const [pm, setPm] = useState(initial.pm);

  // Fine adjustment: one minute at a time, wrapping around
  const stepMinute = (delta: number) => setMinute((m) => (m + delta + 60) % 60);

  const confirm = () => {
    const h24 = (hour % 12) + (pm ? 12 : 0);
    onPick(`${pad(h24)}:${pad(minute)}`);
  };

  return (
    <View>
      <Text style={styles.popupLabel}>SET DUE TIME</Text>

      {/* Selected time, with 1-minute steps */}
      <View style={styles.timeRow}>
        <Pressable
          onPress={() => stepMinute(-1)}
          hitSlop={8}
          style={styles.stepBtn}
          accessibilityRole="button"
          accessibilityLabel="One minute earlier"
        >
          <Ionicons name="remove" size={20} color={COLORS.text} />
        </Pressable>
        <Text style={styles.timeBig}>
          {hour}:{pad(minute)} {pm ? "PM" : "AM"}
        </Text>
        <Pressable
          onPress={() => stepMinute(1)}
          hitSlop={8}
          style={styles.stepBtn}
          accessibilityRole="button"
          accessibilityLabel="One minute later"
        >
          <Ionicons name="add" size={20} color={COLORS.text} />
        </Pressable>
      </View>

      <Text style={styles.popupLabel}>HOUR</Text>
      <OptionGrid
        options={HOURS}
        selected={hour}
        perRow={6}
        label={(n) => String(n)}
        onSelect={setHour}
      />

      <Text style={styles.popupLabel}>MINUTE</Text>
      <OptionGrid
        options={MINUTES}
        selected={minute}
        perRow={6}
        label={(n) => pad(n)}
        onSelect={setMinute}
      />

      <View style={[styles.segment, styles.ampm]}>
        {[false, true].map((isPm) => {
          const on = pm === isPm;
          return (
            <Pressable
              key={isPm ? "pm" : "am"}
              onPress={() => setPm(isPm)}
              style={[styles.segItem, on && styles.segItemOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
            >
              <Text style={[styles.segText, on && styles.segTextOn]}>{isPm ? "PM" : "AM"}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.popupActions}>
        <Pressable onPress={onClear} style={[styles.btn, styles.btnGhost]}>
          <Text style={styles.btnGhostText}>Clear</Text>
        </Pressable>
        <Pressable onPress={confirm} style={[styles.btn, styles.btnPrimary]}>
          <Text style={styles.btnPrimaryText}>Set time</Text>
        </Pressable>
      </View>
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

    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 6,
      marginBottom: 20,
    },
    headerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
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

    statsCard: { paddingVertical: 8, paddingHorizontal: 8 },
    statsRow: { flexDirection: "row", gap: 4, marginTop: 6 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 4,
      maxWidth: "100%",
      marginTop: 4,
      marginLeft: 4,
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderRadius: 10,
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    chipText: { color: COLORS.accentLight, fontSize: 12, fontWeight: "600", flexShrink: 1 },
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

    // Tap-only date and time fields (look like inputs)
    field: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    fieldOff: { opacity: 0.6 },
    fieldText: { flex: 1, color: COLORS.text, fontSize: 15 },
    fieldPlaceholder: { color: COLORS.muted },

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

    /* Date / time popup */
    popupRoot: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      justifyContent: "center",
      paddingHorizontal: 20,
    },
    popupBackdrop: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    popup: {
      width: "100%",
      maxWidth: 360,
      alignSelf: "center",
      backgroundColor: COLORS.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 16,
    },
    popupLabel: {
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.5,
      marginTop: 12,
      marginBottom: 8,
    },
    popupActions: { flexDirection: "row", gap: 10, marginTop: 16 },

    /* Calendar */
    calHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    calNav: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    calTitle: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    calTitleText: { color: COLORS.text, fontSize: 16, fontWeight: "700" },
    weekRow: { flexDirection: "row", marginTop: 10, marginBottom: 4 },
    weekText: {
      flex: 1,
      textAlign: "center",
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
    },
    dayRow: { flexDirection: "row" },
    dayCell: { flex: 1, height: 40, alignItems: "center", justifyContent: "center" },
    dayCircle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderColor: "transparent",
    },
    dayCircleToday: { borderColor: COLORS.accent },
    dayCircleOn: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
    dayText: { color: COLORS.text, fontSize: 14, fontWeight: "600" },
    dayTextOn: { color: COLORS.activeText, fontWeight: "700" },

    /* Option grids (months, hours, minutes) */
    gridWrap: { gap: 8 },
    gridRow: { flexDirection: "row", gap: 8 },
    gridBtn: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.background,
    },
    gridBtnOn: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
    gridText: { color: COLORS.text, fontSize: 14, fontWeight: "600" },
    gridTextOn: { color: COLORS.activeText, fontWeight: "700" },

    /* Time */
    timeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    timeBig: { color: COLORS.text, fontSize: 32, fontWeight: "700" },
    stepBtn: {
      width: 40,
      height: 40,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.background,
      alignItems: "center",
      justifyContent: "center",
    },
    ampm: { marginTop: 12 },
  });