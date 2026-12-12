import * as SQLite from "expo-sqlite";

/* ───────────── Types ───────────── */

export type Priority = "high" | "medium" | "low";

export type Task = {
  id: number;
  title: string;
  dueDate: string | null; // "YYYY-MM-DD"
  priority: Priority;
  completed: boolean;
};

export type BudgetItem = {
  id: number;
  name: string;
  amount: number;
};

/* ───────────── Connection (opened once, tables created once) ───────────── */

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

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
  priority: Priority;
  completed: number;
};

export async function getTasks(): Promise<Task[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<TaskRow>(
    "SELECT id, title, due_date, priority, completed FROM tasks"
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    dueDate: r.due_date,
    priority: r.priority,
    completed: r.completed === 1,
  }));
}

export async function addTask(title: string, dueDate: string | null, priority: Priority) {
  const db = await getDb();
  await db.runAsync(
    "INSERT INTO tasks (title, due_date, priority, completed) VALUES (?, ?, ?, 0)",
    [title, dueDate, priority]
  );
}

export async function updateTask(
  id: number,
  title: string,
  dueDate: string | null,
  priority: Priority
) {
  const db = await getDb();
  await db.runAsync("UPDATE tasks SET title = ?, due_date = ?, priority = ? WHERE id = ?", [
    title,
    dueDate,
    priority,
    id,
  ]);
}

export async function setTaskCompleted(id: number, completed: boolean) {
  const db = await getDb();
  await db.runAsync("UPDATE tasks SET completed = ? WHERE id = ?", [completed ? 1 : 0, id]);
}

export async function deleteTask(id: number) {
  const db = await getDb();
  await db.runAsync("DELETE FROM tasks WHERE id = ?", [id]);
}

export async function deleteAllTasks() {
  const db = await getDb();
  await db.runAsync("DELETE FROM tasks");
}

/* ───────────── Budget ───────────── */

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