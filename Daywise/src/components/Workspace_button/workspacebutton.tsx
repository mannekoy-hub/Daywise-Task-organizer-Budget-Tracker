import { useMemo, useState } from "react";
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
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MAIN_WORKSPACE_ID, MAX_WORKSPACE_NAME, type Scope, type Workspace } from "@/Database/db";
import { useWorkspace } from "@/context/WorkspaceContext";
import { useTheme } from "@/theme/themeProvider";
import type { Colors } from "@/theme/themes";

// Needs a scope so Tasks and Budget have their own list and switch independently
export default function WorkspaceButton({ scope }: { scope: Scope }) {
  const insets = useSafeAreaInsets();
  const { colors: COLORS } = useTheme();
  const styles = useMemo(() => makeStyles(COLORS), [COLORS]);
  const {
    taskWorkspaces,
    budgetWorkspaces,
    taskWorkspaceId,
    budgetWorkspaceId,
    taskWorkspaceName,
    budgetWorkspaceName,
    switchWorkspace,
    addWorkspace,
    renameWorkspace,
    deleteWorkspace,
  } = useWorkspace();

  // Only the list and workspace of the page this button belongs to
  const list = scope === "tasks" ? taskWorkspaces : budgetWorkspaces;
  const workspaceId = scope === "tasks" ? taskWorkspaceId : budgetWorkspaceId;
  const workspaceName = scope === "tasks" ? taskWorkspaceName : budgetWorkspaceName;
  const pageLabel = scope === "tasks" ? "Tasks" : "Budget";
  const otherLabel = scope === "tasks" ? "Budget" : "Tasks";

  const [open, setOpen] = useState(false);
  // null = no form, { id: null } = adding, { id: 5 } = renaming workspace 5
  const [form, setForm] = useState<{ id: number | null } | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const closeForm = () => {
    setForm(null);
    setName("");
    setError("");
  };

  const close = () => {
    setOpen(false);
    closeForm();
  };

  const startAdd = () => {
    setForm({ id: null });
    setName("");
    setError("");
  };

  const startRename = (w: Workspace) => {
    setForm({ id: w.id });
    setName(w.name);
    setError("");
  };

  const pick = async (id: number) => {
    if (id !== workspaceId) await switchWorkspace(scope, id);
    close();
  };

  const submit = async () => {
    if (!form || busy) return;
    setBusy(true);
    try {
      if (form.id === null) await addWorkspace(scope, name);
      else await renameWorkspace(form.id, name, scope);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the workspace.");
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = (w: Workspace) => {
    if (w.id === MAIN_WORKSPACE_ID) {
      Alert.alert("Main can't be deleted");
      return;
    }
    const what = scope === "tasks" ? "tasks" : "budget items";
    const shared = w.scope === "both" ? ` It stays on ${otherLabel} with its data.` : "";
    Alert.alert(
      "Delete workspace",
      `"${w.name}" and all its ${what} will be removed.${shared}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            deleteWorkspace(w.id, scope)
              .then(() => {
                if (form?.id === w.id) closeForm();
              })
              .catch(() =>
                Alert.alert("Something went wrong", "Could not delete the workspace.")
              );
          },
        },
      ]
    );
  };

  // Explains what a rename will do to a shared workspace
  const renaming = form && form.id !== null ? list.find((w) => w.id === form.id) : undefined;
  let renameNote = "";
  if (renaming) {
    // Main and other shared workspaces are renamed on this page only
    if (renaming.scope === "both") {
      renameNote = `Only renamed on ${pageLabel}. ${otherLabel} keeps its own name.`;
    }
  }

  return (
    <>
      {/* Header button, with a label so it's clear where to add a workspace */}
      <Pressable
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`${pageLabel} workspaces, current: ${workspaceName}. Add or switch workspace`}
      >
        <Ionicons name="layers-outline" size={18} color={COLORS.accentLight} />
        <Text style={styles.btnText} numberOfLines={1}>
          Workspace
        </Text>
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={close}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.modalRoot}>
          <Pressable style={styles.backdrop} onPress={close} />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>{pageLabel} workspace</Text>
            <Text style={styles.hint}>Tap to switch. Pencil to rename. Long-press to delete.</Text>

            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {list.map((w) => {
                const active = w.id === workspaceId;
                return (
                  <Pressable
                    key={w.id}
                    onPress={() => pick(w.id)}
                    onLongPress={() => confirmDelete(w)}
                    style={[styles.row, active && styles.rowOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.rowText, active && styles.rowTextOn]} numberOfLines={1}>
                      {w.name}
                    </Text>
                    {active && <Ionicons name="checkmark" size={18} color={COLORS.accentLight} />}
                    <Pressable
                      onPress={() => startRename(w)}
                      hitSlop={8}
                      style={styles.iconBtn}
                      accessibilityRole="button"
                      accessibilityLabel={`Rename ${w.name}`}
                    >
                      <Ionicons name="pencil-outline" size={18} color={COLORS.muted} />
                    </Pressable>
                  </Pressable>
                );
              })}
            </ScrollView>

            {form ? (
              <View>
                <Text style={styles.formLabel}>
                  {form.id === null ? "NEW WORKSPACE" : "RENAME WORKSPACE"}
                </Text>
                <TextInput
                  value={name}
                  onChangeText={(v) => {
                    setName(v);
                    if (error) setError("");
                  }}
                  placeholder="Workspace name"
                  placeholderTextColor={COLORS.muted}
                  style={styles.input}
                  maxLength={MAX_WORKSPACE_NAME}
                  autoFocus
                  onSubmitEditing={submit}
                />
                {renameNote ? <Text style={styles.note}>{renameNote}</Text> : null}
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <View style={styles.actions}>
                  <Pressable onPress={closeForm} style={[styles.action, styles.ghost]}>
                    <Text style={styles.ghostText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={submit}
                    disabled={busy}
                    style={[styles.action, styles.primary, busy && styles.disabled]}
                  >
                    <Text style={styles.primaryText}>{form.id === null ? "Create" : "Save"}</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                onPress={startAdd}
                style={({ pressed }) => [styles.addRow, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Add new ${pageLabel} workspace`}
              >
                <Ionicons name="add" size={20} color={COLORS.activeText} />
                <Text style={styles.addText}>New workspace</Text>
              </Pressable>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const makeStyles = (COLORS: Colors) =>
  StyleSheet.create({
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.6 },

    // Header button: icon + label, same height as the "New task" / "New item" button
    btn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      paddingVertical: 10,
      paddingHorizontal: 10,
    },
    btnText: { color: COLORS.text, fontSize: 13, fontWeight: "600" },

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
    sheetTitle: { color: COLORS.text, fontSize: 20, fontWeight: "700" },
    hint: { color: COLORS.muted, fontSize: 12, marginTop: 4, marginBottom: 12 },

    list: { maxHeight: 260 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 14,
      paddingHorizontal: 14,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: "transparent",
      marginBottom: 6,
    },
    rowOn: { borderColor: COLORS.accent, backgroundColor: COLORS.background },
    rowText: { flex: 1, color: COLORS.text, fontSize: 15, fontWeight: "600" },
    rowTextOn: { fontWeight: "700" },
    iconBtn: { padding: 4 },

    // "New workspace" button, styled like "New task"
    addRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 8,
      paddingVertical: 14,
      paddingHorizontal: 14,
      borderRadius: 14,
      backgroundColor: COLORS.accent,
    },
    addText: { color: COLORS.activeText, fontSize: 15, fontWeight: "700" },

    formLabel: {
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.5,
      marginTop: 12,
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
      marginTop: 8,
    },
    note: { color: COLORS.muted, fontSize: 12, marginTop: 10 },
    error: { color: COLORS.high, fontSize: 13, marginTop: 12 },
    actions: { flexDirection: "row", gap: 12, marginTop: 16 },
    action: { flex: 1, alignItems: "center", paddingVertical: 14, borderRadius: 14 },
    ghost: { borderWidth: 1, borderColor: COLORS.border },
    ghostText: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    primary: { backgroundColor: COLORS.accent },
    primaryText: { color: COLORS.activeText, fontSize: 15, fontWeight: "700" },
  });