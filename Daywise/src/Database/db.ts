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

// Tasks and Budget each have their own active workspace
export type Scope = "tasks" | "budget";

// Which page lists a workspace. "both" = Main and older shared workspaces
export type WorkspaceScope = Scope | "both";

export type Workspace = {
  id: number;
  name: string;
  scope: WorkspaceScope;
};

/* ───────────── Active workspaces ───────────── */

export const MAIN_WORKSPACE_ID = 1;
export const MAX_WORKSPACE_NAME = 20;

// Two separate values; queries read the one for their page
let activeTasksWs = MAIN_WORKSPACE_ID;
let activeBudgetWs = MAIN_WORKSPACE_ID;

// Instant, in memory. Queries use the new workspace right away.
export function setActiveWorkspaceNow(scope: Scope, id: number) {
  if (scope === "tasks") activeTasksWs = id;
  else activeBudgetWs = id;
}

/* ───────────── Connection ───────────── */

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

// Adds a column only if it is missing, so a partly migrated database can't crash
async function addColumnIfMissing(
  db: SQLite.SQLiteDatabase,
  table: string,
  column: string,
  definition: string
) {
  const cols = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) {
    await db.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

async function migrate(db: SQLite.SQLiteDatabase) {
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  const version = row?.user_version ?? 0;
  if (version >= 3) return; // normal launches skip all migration work

  if (version < 1) {
    await db.withTransactionAsync(async () => {
      await addColumnIfMissing(db, "tasks", "due_time", "TEXT");
      await addColumnIfMissing(db, "tasks", "notified", "INTEGER NOT NULL DEFAULT 0");
      await db.execAsync(`
        UPDATE tasks SET notified = 1
          WHERE due_date IS NOT NULL AND due_date < date('now', 'localtime');
        PRAGMA user_version = 1;
      `);
    });
  }

  // Workspaces. Existing rows get workspace_id = 1 (Main) automatically,
  // and the old single "budget" setting becomes Main's budget.
  if (version < 2) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS workspaces (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        INSERT OR IGNORE INTO workspaces (id, name) VALUES (1, 'Main');
      `);
      await addColumnIfMissing(db, "tasks", "workspace_id", "INTEGER NOT NULL DEFAULT 1");
      await addColumnIfMissing(db, "budget_items", "workspace_id", "INTEGER NOT NULL DEFAULT 1");
      await db.execAsync(`
        CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks (workspace_id);
        CREATE INDEX IF NOT EXISTS idx_budget_items_workspace ON budget_items (workspace_id);
        UPDATE settings SET key = 'budget:1' WHERE key = 'budget';
        PRAGMA user_version = 2;
      `);
    });
  }

  // Separate lists. The table is rebuilt so the same name can exist on each page.
  // Existing workspaces are sorted by what is inside them; mixed or empty stay "both".
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE workspaces_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL COLLATE NOCASE,
        scope TEXT NOT NULL DEFAULT 'both'
      );
      INSERT INTO workspaces_new (id, name, scope)
      SELECT id, name,
        CASE
          WHEN id = 1 THEN 'both'
          WHEN has_tasks AND NOT has_budget THEN 'tasks'
          WHEN has_budget AND NOT has_tasks THEN 'budget'
          ELSE 'both'
        END
      FROM (
        SELECT w.id, w.name,
          EXISTS (SELECT 1 FROM tasks t WHERE t.workspace_id = w.id) AS has_tasks,
          (EXISTS (SELECT 1 FROM budget_items b WHERE b.workspace_id = w.id)
            OR EXISTS (SELECT 1 FROM settings s WHERE s.key = 'budget:' || w.id)) AS has_budget
        FROM workspaces w
      );
      DROP TABLE workspaces;
      ALTER TABLE workspaces_new RENAME TO workspaces;
      PRAGMA user_version = 3;
    `);
  });
}

export function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync("daywise.db");
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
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

/* ───────────── Workspaces ───────────── */

function cleanWorkspaceName(name: string) {
  const n = name.trim().replace(/\s+/g, " ");
  if (!n) throw new Error("Give the workspace a name.");
  if (n.length > MAX_WORKSPACE_NAME) {
    throw new Error(`Name can be up to ${MAX_WORKSPACE_NAME} characters.`);
  }
  return n;
}

// Main is on both pages, and each page keeps its own name for it:
// saved as "main_name:tasks" / "main_name:budget". No saved name = the stored name.
async function mainName(db: SQLite.SQLiteDatabase, page: Scope): Promise<string> {
  const saved = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM settings WHERE key = ?",
    [`main_name:${page}`]
  );
  if (saved?.value) return saved.value;
  const row = await db.getFirstAsync<{ name: string }>(
    "SELECT name FROM workspaces WHERE id = ?",
    [MAIN_WORKSPACE_ID]
  );
  return row?.name ?? "Main";
}

// What each page calls Main
export async function getMainNames(): Promise<{ tasks: string; budget: string }> {
  const db = await getDb();
  const [tasks, budget] = await Promise.all([mainName(db, "tasks"), mainName(db, "budget")]);
  return { tasks, budget };
}

// Names must be unique within a page (Main is checked by the name its page gives it)
async function assertNameFree(
  db: SQLite.SQLiteDatabase,
  name: string,
  scope: WorkspaceScope,
  exceptId = 0
) {
  const row = await db.getFirstAsync<{ id: number }>(
    "SELECT id FROM workspaces WHERE name = ? COLLATE NOCASE AND id != ? AND id != ? " +
      "AND (scope = 'both' OR ? = 'both' OR scope = ?)",
    [name, exceptId, MAIN_WORKSPACE_ID, scope, scope]
  );
  if (row) throw new Error("That name is already used.");

  if (exceptId !== MAIN_WORKSPACE_ID) {
    const pages: Scope[] = scope === "both" ? ["tasks", "budget"] : [scope];
    for (const p of pages) {
      if ((await mainName(db, p)).toLowerCase() === name.toLowerCase()) {
        throw new Error("That name is already used.");
      }
    }
  }
}

// With a page: only that page's list. Without: every workspace.
// (Main's name here is the stored one; use getMainNames for what each page shows.)
export async function getWorkspaces(page?: Scope): Promise<Workspace[]> {
  const db = await getDb();
  if (!page) {
    return db.getAllAsync<Workspace>("SELECT id, name, scope FROM workspaces ORDER BY id");
  }
  return db.getAllAsync<Workspace>(
    "SELECT id, name, scope FROM workspaces WHERE scope = 'both' OR scope = ? ORDER BY id",
    [page]
  );
}

// Returns the new workspace id
export async function addWorkspace(name: string, scope: WorkspaceScope = "both"): Promise<number> {
  const n = cleanWorkspaceName(name);
  const db = await getDb();
  await assertNameFree(db, n, scope);
  const res = await db.runAsync("INSERT INTO workspaces (name, scope) VALUES (?, ?)", [n, scope]);
  return res.lastInsertRowId;
}

// Renames on the given page and returns the workspace id to use there.
// Main keeps its id and is renamed on that page only.
// Any other shared workspace is split, so the other page keeps the old name.
export async function renameWorkspace(id: number, name: string, page?: Scope): Promise<number> {
  const n = cleanWorkspaceName(name);
  const db = await getDb();

  // Main: only the page you are on gets the new name
  if (id === MAIN_WORKSPACE_ID && page) {
    if ((await mainName(db, page)) === n) return id;
    await assertNameFree(db, n, page, id);
    await db.runAsync(
      "INSERT INTO settings (key, value) VALUES (?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [`main_name:${page}`, n]
    );
    return id;
  }

  const ws = await db.getFirstAsync<Workspace>(
    "SELECT id, name, scope FROM workspaces WHERE id = ?",
    [id]
  );
  if (!ws) throw new Error("That workspace no longer exists.");
  if (ws.name === n) return id;

  const split = !!page && ws.scope === "both" && id !== MAIN_WORKSPACE_ID;
  await assertNameFree(db, n, split ? page! : ws.scope, id);

  if (!split) {
    await db.runAsync("UPDATE workspaces SET name = ? WHERE id = ?", [n, id]);
    return id;
  }

  let newId = id;
  await db.withTransactionAsync(async () => {
    const res = await db.runAsync("INSERT INTO workspaces (name, scope) VALUES (?, ?)", [n, page!]);
    newId = res.lastInsertRowId;
    if (page === "tasks") {
      await db.runAsync("UPDATE tasks SET workspace_id = ? WHERE workspace_id = ?", [newId, id]);
    } else {
      await db.runAsync("UPDATE budget_items SET workspace_id = ? WHERE workspace_id = ?", [
        newId,
        id,
      ]);
      await db.runAsync("UPDATE settings SET key = ? WHERE key = ?", [
        budgetKey(newId),
        budgetKey(id),
      ]);
    }
    await db.runAsync("UPDATE workspaces SET scope = ? WHERE id = ?", [
      page === "tasks" ? "budget" : "tasks",
      id,
    ]);
  });

  const active = page === "tasks" ? activeTasksWs : activeBudgetWs;
  if (active === id) await saveActiveWorkspace(page!, newId);
  return newId;
}

// Deletes from the given page. A shared workspace stays on the other page
// with its data. Without a page, everything is removed. Main can't be deleted.
export async function deleteWorkspace(id: number, page?: Scope) {
  if (id === MAIN_WORKSPACE_ID) throw new Error("Main can't be deleted.");
  const db = await getDb();
  const ws = await db.getFirstAsync<{ scope: WorkspaceScope }>(
    "SELECT scope FROM workspaces WHERE id = ?",
    [id]
  );
  if (!ws || (page && ws.scope !== "both" && ws.scope !== page)) return;

  await db.withTransactionAsync(async () => {
    if (page !== "budget") {
      await db.runAsync("DELETE FROM tasks WHERE workspace_id = ?", [id]);
    }
    if (page !== "tasks") {
      await db.runAsync("DELETE FROM budget_items WHERE workspace_id = ?", [id]);
      await db.runAsync("DELETE FROM settings WHERE key = ?", [budgetKey(id)]);
    }
    if (page && ws.scope === "both") {
      await db.runAsync("UPDATE workspaces SET scope = ? WHERE id = ?", [
        page === "tasks" ? "budget" : "tasks",
        id,
      ]);
    } else {
      await db.runAsync("DELETE FROM workspaces WHERE id = ?", [id]);
    }
  });
}

// Both saved choices are read together, then checked in one query
export async function loadActiveWorkspaces() {
  const [savedTasks, savedBudget] = await Promise.all([
    getSetting("active_workspace:tasks"),
    getSetting("active_workspace:budget"),
  ]);
  const t = parseInt(savedTasks ?? "", 10);
  const b = parseInt(savedBudget ?? "", 10);

  const rows = await getWorkspaces();
  const onPage = (id: number, page: Scope) =>
    rows.some((w) => w.id === id && (w.scope === "both" || w.scope === page));

  // A workspace that is gone from the page falls back to Main
  activeTasksWs = onPage(t, "tasks") ? t : MAIN_WORKSPACE_ID;
  activeBudgetWs = onPage(b, "budget") ? b : MAIN_WORKSPACE_ID;
  return { tasks: activeTasksWs, budget: activeBudgetWs };
}

// Updates memory first, then remembers the choice for the next launch
export async function saveActiveWorkspace(scope: Scope, id: number) {
  setActiveWorkspaceNow(scope, id);
  await setSetting(`active_workspace:${scope}`, String(id));
}

/* ───────────── Tasks (scoped by the Tasks workspace) ───────────── */

type TaskRow = {
  id: number;
  title: string;
  due_date: string | null;
  due_time: string | null;
  priority: Priority;
  completed: number;
  notified: number;
};

const TASK_COLUMNS = "id, title, due_date, due_time, priority, completed, notified";

function mapTask(r: TaskRow): Task {
  return {
    id: r.id,
    title: r.title,
    dueDate: r.due_date,
    dueTime: r.due_time,
    priority: r.priority,
    completed: r.completed === 1,
    notified: r.notified === 1,
  };
}

// A task created/edited with a time that already passed must not fire "overdue"
function alreadyPast(dueDate: string | null, dueTime: string | null) {
  return !!dueDate && toDateTime(dueDate, dueTime).getTime() <= Date.now();
}

// Tasks workspace only (used by the screens)
export async function getTasks(): Promise<Task[]> {
  const ws = activeTasksWs;
  const db = await getDb();
  const rows = await db.getAllAsync<TaskRow>(
    `SELECT ${TASK_COLUMNS} FROM tasks WHERE workspace_id = ?`,
    [ws]
  );
  return rows.map(mapTask);
}

// Every workspace (used by notifications so no reminder is lost)
export async function getAllTasks(): Promise<Task[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<TaskRow>(`SELECT ${TASK_COLUMNS} FROM tasks`);
  return rows.map(mapTask);
}

export async function addTask(
  title: string,
  dueDate: string | null,
  dueTime: string | null,
  priority: Priority
) {
  const ws = activeTasksWs;
  const db = await getDb();
  await db.runAsync(
    "INSERT INTO tasks (title, due_date, due_time, priority, completed, notified, workspace_id) VALUES (?, ?, ?, ?, 0, ?, ?)",
    [title, dueDate, dueTime, priority, alreadyPast(dueDate, dueTime) ? 1 : 0, ws]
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

// Only the Tasks workspace
export async function deleteAllTasks() {
  const ws = activeTasksWs;
  const db = await getDb();
  await db.runAsync("DELETE FROM tasks WHERE workspace_id = ?", [ws]);
}

/* ───────────── Settings ───────────── */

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

/* ───────────── Budget (scoped by the Budget workspace) ───────────── */

// One budget amount per workspace: "budget:1", "budget:2", ...
function budgetKey(workspaceId: number) {
  return `budget:${workspaceId}`;
}

export async function getBudget(): Promise<number> {
  const value = await getSetting(budgetKey(activeBudgetWs));
  const n = value === null ? 0 : parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

export async function setBudget(amount: number) {
  await setSetting(budgetKey(activeBudgetWs), String(amount));
}

export async function getBudgetItems(): Promise<BudgetItem[]> {
  const ws = activeBudgetWs;
  const db = await getDb();
  return db.getAllAsync<BudgetItem>(
    "SELECT id, name, amount FROM budget_items WHERE workspace_id = ?",
    [ws]
  );
}

export async function addBudgetItem(name: string, amount: number) {
  const ws = activeBudgetWs;
  const db = await getDb();
  await db.runAsync(
    "INSERT INTO budget_items (name, amount, workspace_id) VALUES (?, ?, ?)",
    [name, amount, ws]
  );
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

// Only the Budget workspace
export async function deleteAllBudgetItems() {
  const ws = activeBudgetWs;
  const db = await getDb();
  await db.runAsync("DELETE FROM budget_items WHERE workspace_id = ?", [ws]);
}