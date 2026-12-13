import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import { router, useRootNavigationState } from "expo-router";
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import { getAllTasks, markTasksNotified, type Priority } from "@/Database/db"; // CHANGED
import { formatDateLong, toDateTime } from "@/utils/datetime";

export const LEAD_MINUTES = 10; // "due soon" warning
export const EARLY_DAYS = 3; // early heads-up
const EARLY_PRIORITIES: Priority[] = ["high", "medium"]; // low priority gets no early reminder
const CHANNEL_ID = "tasks";
const PREFIX = "task-";
const MAX_SCHEDULED = 60; // iOS keeps only 64 scheduled notifications

// Show the banner even while the app is open
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

type NotifData = { taskId?: number; kind?: "early" | "soon" | "due" | "overdue" };

/* ───────────── Setup ───────────── */

export async function setupNotifications(): Promise<boolean> {
  try {
    // Android: channel must exist before the permission prompt (Android 13+)
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: "Task reminders",
        importance: AndroidImportance.MAX, // heads-up popup
        vibrationPattern: [0, 250, 250, 250],
      });
    }
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  } catch (e) {
    console.warn("Notification setup failed", e);
    return false;
  }
}

/* ───────────── Helpers ───────────── */

// EARLY_DAYS before the due date. Keeps the task's clock time when it is a
// reasonable hour (8 AM - 9 PM), otherwise uses 9 AM so nobody is woken up.
function earlyReminderDate(due: Date) {
  const d = new Date(due);
  d.setDate(d.getDate() - EARLY_DAYS);
  const hour = d.getHours() + d.getMinutes() / 60;
  if (hour < 8 || hour > 21) d.setHours(9, 0, 0, 0);
  return d;
}

/* ───────────── Sync (single source of truth) ───────────── */

type Planned = { identifier: string; date: Date; title: string; body: string; data: NotifData };

async function doSync() {
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return;

  // CHANGED: tasks from every workspace, so switching never cancels reminders
  const tasks = await getAllTasks();
  const now = Date.now();

  // 1. Cancel everything we scheduled before
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.identifier.startsWith(PREFIX))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
  );

  // 2. Plan future notifications + collect overdue ones
  const plan: Planned[] = [];
  const overdue = [] as typeof tasks;

  for (const t of tasks) {
    if (t.completed || !t.dueDate) continue;
    const due = toDateTime(t.dueDate, t.dueTime);

    if (due.getTime() <= now) {
      if (!t.notified) overdue.push(t);
      continue;
    }

    // Early heads-up (high and medium priority only; skipped if already past)
    if (EARLY_PRIORITIES.includes(t.priority)) {
      const early = earlyReminderDate(due);
      if (early.getTime() > now) {
        plan.push({
          identifier: `${PREFIX}${t.id}-early`,
          date: early,
          title: `Due in ${EARLY_DAYS} days`,
          body: `${t.title} is due on ${formatDateLong(t.dueDate)}`,
          data: { taskId: t.id, kind: "early" },
        });
      }
    }

    const soon = new Date(due.getTime() - LEAD_MINUTES * 60000);
    if (soon.getTime() > now) {
      plan.push({
        identifier: `${PREFIX}${t.id}-soon`,
        date: soon,
        title: "Due soon",
        body: `${t.title} is due in ${LEAD_MINUTES} minutes`,
        data: { taskId: t.id, kind: "soon" },
      });
    }
    plan.push({
      identifier: `${PREFIX}${t.id}-due`,
      date: due,
      title: "Task due",
      body: t.title,
      data: { taskId: t.id, kind: "due" },
    });
  }

  // 3. Schedule the nearest ones first (respects the iOS 64 limit)
  plan.sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const p of plan.slice(0, MAX_SCHEDULED)) {
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: p.identifier,
        content: { title: p.title, body: p.body, data: p.data },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: p.date,
          channelId: CHANNEL_ID,
        },
      });
    } catch (e) {
      console.warn("Could not schedule", p.identifier, e);
    }
  }

  // 4. Overdue catch-up (one summary notification, once per task)
  if (overdue.length > 0) {
    // If the "due" notification is still in the tray, the user already saw it
    let shown = new Set<string>();
    try {
      const presented = await Notifications.getPresentedNotificationsAsync();
      shown = new Set(presented.map((n) => n.request.identifier));
    } catch {}

    const missed = overdue.filter((t) => !shown.has(`${PREFIX}${t.id}-due`));
    if (missed.length > 0) {
      const title = missed.length === 1 ? "Overdue task" : `${missed.length} overdue tasks`;
      const body =
        missed.length === 1
          ? `${missed[0].title} was due earlier`
          : missed
              .slice(0, 3)
              .map((t) => t.title)
              .join(", ") + (missed.length > 3 ? "…" : "");
      await Notifications.scheduleNotificationAsync({
        content: { title, body, data: { kind: "overdue" } as NotifData },
        trigger: { channelId: CHANNEL_ID }, // fire immediately
      });
    }
    await markTasksNotified(overdue.map((t) => t.id));
  }
}

// Runs one sync at a time so overlapping calls can't cancel each other's work
let queue: Promise<void> = Promise.resolve();
export function syncTaskNotifications(): Promise<void> {
  queue = queue.then(doSync).catch((e) => console.warn("Notification sync failed", e));
  return queue;
}

/* ───────────── Hook (call once in _layout.tsx) ───────────── */

function markSeen(data: NotifData | undefined) {
  if (data?.kind === "due" && typeof data.taskId === "number") {
    markTasksNotified([data.taskId]).catch(() => {});
  }
}

export function useTaskNotifications() {
  const navState = useRootNavigationState();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  // Permission, initial sync, re-sync when the app returns to foreground
  useEffect(() => {
    let alive = true;
    setupNotifications().then((ok) => {
      if (alive && ok) syncTaskNotifications();
    });

    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active") syncTaskNotifications();
    });
    const recvSub = Notifications.addNotificationReceivedListener((n) =>
      markSeen(n.request.content.data as NotifData)
    );

    return () => {
      alive = false;
      appSub.remove();
      recvSub.remove();
    };
  }, []);

  // Tapping a notification (warm or cold start) opens the Tasks page
  useEffect(() => {
    if (!navState?.key || !response) return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;

    const key = `${response.notification.request.identifier}:${response.notification.date}`;
    if (handled.current === key) return;
    handled.current = key;

    markSeen(response.notification.request.content.data as NotifData);
    router.push("/page/task");
  }, [navState?.key, response]);
}