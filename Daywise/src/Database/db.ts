import * as SQLite from "expo-sqlite";
import { toDateTime } from "@/utils/datetime";

/* ───────────── Types ───────────── */

export type Priority = "high" | "medium" | "low";

export type Task = {
  id: number;
  title: string;
  dueDate: string | null; // "YYYY-MM-DD"
  dueTime: string | null; // "HH:MM" (24h), null = default 09:00
  priority: Priority;
  completed: boolean;
  notified: boolean; // overdue catch-up already handled
};

export type BudgetItem = {
  id: number;
  name: string;
  amount: number;
};

/* ───────────── Connection ───────────── */

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function migrate(db: SQLite.SQLiteDatabase) {
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  const version = row?.user_version ?? 0;

  if (version < 1) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`
        ALTER TABLE tasks ADD COLUMN due_time TEXT;
        ALTER TABLE tasks ADD COLUMN notified INTEGER NOT NULL DEFAULT 0;
        UPDATE tasks SET notified = 1
          WHERE due_date IS NOT NULL AND due_date < date('now', 'localtime');
        PRAGMA user_version = 1;
      `);
    });
  }
}

export function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync("daywise.db");
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS tasks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          due_date TEXT,
          priority TEXT NOT NULL DEFAULT 'medium',
          completed INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS budget_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          amount REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
      `);
      await migrate(db);
      return db;
    })().catch((e) => {
      dbPromise = null; // allow a retry if opening failed
      throw e;
    });
  }
  return dbPromise;
}

/* ───────────── Tasks ───────────── */

type TaskRow = {
  id: number;
  title: string;
  due_date: string | null;
  due_time: string | null;
  priority: Priority;
  completed: number;
  notified: number;
};

// A task created/edited with a time that already passed must not fire "overdue"
function alreadyPast(dueDate: string | null, dueTime: string | null) {
  return !!dueDate && toDateTime(dueDate, dueTime).getTime() <= Date.now();
}

export async function getTasks(): Promise<Task[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<TaskRow>(
    "SELECT id, title, due_date, due_time, priority, completed, notified FROM tasks"
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    dueDate: r.due_date,
    dueTime: r.due_time,
    priority: r.priority,
    completed: r.completed === 1,
    notified: r.notified === 1,
  }));
}

export async function addTask(
  title: string,
  dueDate: string | null,
  dueTime: string | null,
  priority: Priority
) {
  const db = await getDb();
  await db.runAsync(
    "INSERT INTO tasks (title, due_date, due_time, priority, completed, notified) VALUES (?, ?, ?, ?, 0, ?)",
    [title, dueDate, dueTime, priority, alreadyPast(dueDate, dueTime) ? 1 : 0]
  );
}

export async function updateTask(
  id: number,
  title: string,
  dueDate: string | null,
  dueTime: string | null,
  priority: Priority
) {
  const db = await getDb();
  await db.runAsync(
    "UPDATE tasks SET title = ?, due_date = ?, due_time = ?, priority = ?, notified = ? WHERE id = ?",
    [title, dueDate, dueTime, priority, alreadyPast(dueDate, dueTime) ? 1 : 0, id]
  );
}

export async function setTaskCompleted(id: number, completed: boolean) {
  const db = await getDb();
  await db.runAsync("UPDATE tasks SET completed = ? WHERE id = ?", [completed ? 1 : 0, id]);
}

export async function markTasksNotified(ids: number[]) {
  if (ids.length === 0) return;
  const db = await getDb();
  const marks = ids.map(() => "?").join(",");
  await db.runAsync(`UPDATE tasks SET notified = 1 WHERE id IN (${marks})`, ids);
}

export async function deleteTask(id: number) {
  const db = await getDb();
  await db.runAsync("DELETE FROM tasks WHERE id = ?", [id]);
}

export async function deleteAllTasks() {
  const db = await getDb();
  await db.runAsync("DELETE FROM tasks");
}

/* ───────────── Budget (unchanged) ───────────── */

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM settings WHERE key = ?",
    [key]
  );
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    "INSERT INTO settings (key, value) VALUES (?, ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value]
  );
}

export async function getBudget(): Promise<number> {
  const value = await getSetting("budget");
  const n = value === null ? 0 : parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

export async function setBudget(amount: number) {
  await setSetting("budget", String(amount));
}

export async function getBudgetItems(): Promise<BudgetItem[]> {
  const db = await getDb();
  return db.getAllAsync<BudgetItem>("SELECT id, name, amount FROM budget_items");
}

export async function addBudgetItem(name: string, amount: number) {
  const db = await getDb();
  await db.runAsync("INSERT INTO budget_items (name, amount) VALUES (?, ?)", [name, amount]);
}

export async function updateBudgetItem(id: number, name: string, amount: number) {
  const db = await getDb();
  await db.runAsync("UPDATE budget_items SET name = ?, amount = ? WHERE id = ?", [
    name,
    amount,
    id,
  ]);
}

export async function deleteBudgetItem(id: number) {
  const db = await getDb();
  await db.runAsync("DELETE FROM budget_items WHERE id = ?", [id]);
}

export async function deleteAllBudgetItems() {
  const db = await getDb();
  await db.runAsync("DELETE FROM budget_items");
}