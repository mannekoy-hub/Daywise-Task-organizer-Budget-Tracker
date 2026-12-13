import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  addWorkspace as dbAddWorkspace,
  deleteWorkspace as dbDeleteWorkspace,
  getMainNames,
  getWorkspaces,
  loadActiveWorkspaces,
  MAIN_WORKSPACE_ID,
  renameWorkspace as dbRenameWorkspace,
  saveActiveWorkspace,
  setActiveWorkspaceNow,
  type Scope,
  type Workspace,
} from "@/Database/db";
import { syncTaskNotifications } from "@/notifications/notifications";

// Tasks and Budget each have their own list and active workspace
type WorkspaceContextValue = {
  workspaces: Workspace[]; // every workspace
  taskWorkspaces: Workspace[]; // list for the Tasks page
  budgetWorkspaces: Workspace[]; // list for the Budget page
  taskWorkspaceId: number;
  budgetWorkspaceId: number;
  taskWorkspaceName: string;
  budgetWorkspaceName: string;
  switchWorkspace: (scope: Scope, id: number) => Promise<void>;
  addWorkspace: (scope: Scope, name: string) => Promise<void>; // throws a readable Error
  renameWorkspace: (id: number, name: string, scope?: Scope) => Promise<void>; // throws too
  deleteWorkspace: (id: number, scope?: Scope) => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  // Each page can give Main its own name
  const [mainNames, setMainNames] = useState<{ tasks: string; budget: string }>({
    tasks: "Main",
    budget: "Main",
  });
  const [taskWorkspaceId, setTaskWorkspaceId] = useState(MAIN_WORKSPACE_ID);
  const [budgetWorkspaceId, setBudgetWorkspaceId] = useState(MAIN_WORKSPACE_ID);
  const [ready, setReady] = useState(false);

  // Restore the last used workspace of each page before any screen loads its data
  useEffect(() => {
    (async () => {
      try {
        const [active, list, names] = await Promise.all([
          loadActiveWorkspaces(),
          getWorkspaces(),
          getMainNames(),
        ]);
        setWorkspaces(list);
        setMainNames(names);
        setTaskWorkspaceId(active.tasks);
        setBudgetWorkspaceId(active.budget);
      } catch (e) {
        console.error("Failed to load workspaces", e);
      }
      setReady(true);
    })();
  }, []);

  const refresh = async () => {
    const [list, names] = await Promise.all([getWorkspaces(), getMainNames()]);
    setWorkspaces(list);
    setMainNames(names);
  };

  // Updates memory and screen state first, saves to SQLite in the background.
  // Switches one page only; the other page keeps its workspace.
  const switchWorkspace = async (scope: Scope, id: number) => {
    setActiveWorkspaceNow(scope, id); // queries use the new workspace immediately
    if (scope === "tasks") setTaskWorkspaceId(id);
    else setBudgetWorkspaceId(id); // screens reload because their effect depends on this
    saveActiveWorkspace(scope, id).catch((e) => console.warn("Could not save workspace", e));
  };

  // The new workspace belongs only to the page that created it
  const addWorkspace = async (scope: Scope, name: string) => {
    const id = await dbAddWorkspace(name, scope);
    await refresh();
    await switchWorkspace(scope, id);
  };

  // Renaming a shared workspace gives this page a new id, so follow it.
  // Main keeps its id; only the renamed page shows the new name.
  const renameWorkspace = async (id: number, name: string, scope?: Scope) => {
    const newId = await dbRenameWorkspace(id, name, scope);
    await refresh();
    if (newId === id) return;
    if (scope === "tasks" && taskWorkspaceId === id) await switchWorkspace("tasks", newId);
    if (scope === "budget" && budgetWorkspaceId === id) await switchWorkspace("budget", newId);
  };

  const deleteWorkspace = async (id: number, scope?: Scope) => {
    await dbDeleteWorkspace(id, scope);
    // A page that was on the deleted workspace falls back to Main
    if (scope !== "budget" && id === taskWorkspaceId) {
      await switchWorkspace("tasks", MAIN_WORKSPACE_ID);
    }
    if (scope !== "tasks" && id === budgetWorkspaceId) {
      await switchWorkspace("budget", MAIN_WORKSPACE_ID);
    }
    await refresh();
    syncTaskNotifications(); // cancel reminders of the deleted tasks
  };

  if (!ready) return null;

  // One page's list, with Main shown under that page's own name for it
  const forPage = (page: Scope): Workspace[] =>
    workspaces
      .filter((w) => w.scope === "both" || w.scope === page)
      .map((w) => (w.id === MAIN_WORKSPACE_ID ? { ...w, name: mainNames[page] } : w));

  const taskWorkspaces = forPage("tasks");
  const budgetWorkspaces = forPage("budget");

  const nameOf = (list: Workspace[], id: number) =>
    list.find((w) => w.id === id)?.name ?? mainNames.tasks;

  return (
    <WorkspaceContext.Provider
      value={{
        workspaces,
        taskWorkspaces,
        budgetWorkspaces,
        taskWorkspaceId,
        budgetWorkspaceId,
        taskWorkspaceName: nameOf(taskWorkspaces, taskWorkspaceId),
        budgetWorkspaceName: nameOf(budgetWorkspaces, budgetWorkspaceId),
        switchWorkspace,
        addWorkspace,
        renameWorkspace,
        deleteWorkspace,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}