import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { File, Paths } from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {
  addBudgetItem,
  deleteAllBudgetItems,
  deleteBudgetItem,
  getBudget,
  getBudgetItems,
  setBudget,
  updateBudgetItem,
  type BudgetItem,
} from "@/Database/db";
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

const BLOCKS = 10;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function peso(n: number) {
  const neg = n < 0;
  const [i, f] = Math.abs(n).toFixed(2).split(".");
  const withCommas = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}₱${withCommas}${f === "00" ? "" : "." + f}`;
}

// Keeps digits and a single decimal point only
function cleanAmount(v: string) {
  const s = v.replace(/[^0-9.]/g, "");
  const i = s.indexOf(".");
  return i === -1 ? s : s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, "");
}

function parseAmount(v: string) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

/* ───────────── Receipt (PDF) ───────────── */

// Makes user text safe to place inside HTML
function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Peso text for the receipt (the peso sign as an HTML entity so every PDF viewer shows it)
function pesoHtml(n: number) {
  return peso(n).replace("₱", "&#8369;");
}

function receiptDate(d: Date) {
  const h = d.getHours();
  const h12 = h % 12 || 12;
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${h12}:${min} ${
    h >= 12 ? "PM" : "AM"
  }`;
}

type ReceiptData = {
  workspace: string;
  items: BudgetItem[];
  budget: number;
  spent: number;
  remaining: number;
};

// A narrow, centered slip on a normal page. Black on white so it prints cleanly.
function buildReceiptHtml({ workspace, items, budget, spent, remaining }: ReceiptData) {
  const over = remaining < 0;

  const rows = items
    .map(
      (it) =>
        `<tr><td class="name">${escapeHtml(it.name)}</td><td class="price">${pesoHtml(
          it.amount
        )}</td></tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px 16px;
    background: #ffffff;
    color: #111111;
    font-family: Helvetica, Arial, sans-serif;
  }
  .slip { width: 320px; max-width: 100%; margin: 0 auto; }
  .center { text-align: center; }
  .title { font-size: 18px; font-weight: 700; letter-spacing: 3px; margin: 0; }
  .workspace { font-size: 14px; margin-top: 6px; font-weight: 600; word-break: break-word; }
  .date { font-size: 11px; color: #555555; margin-top: 4px; }
  .rule { border: 0; border-top: 1px dashed #888888; margin: 16px 0; }
  table { width: 100%; border-collapse: collapse; }
  tr { page-break-inside: avoid; }
  td { padding: 5px 0; font-size: 13px; vertical-align: top; }
  td.name { padding-right: 12px; word-break: break-word; }
  td.price { text-align: right; white-space: nowrap; font-weight: 600; }
  .totals td { font-size: 13px; padding: 4px 0; }
  .grand td { font-size: 15px; font-weight: 700; padding-top: 8px; }
  .over { text-align: center; font-size: 12px; font-weight: 700; letter-spacing: 2px; margin-top: 10px; }
  .count { font-size: 11px; color: #555555; text-align: center; margin-top: 16px; }
</style>
</head>
<body>
  <div class="slip">
    <div class="center">
      <p class="title">BUDGET RECEIPT</p>
      <div class="workspace">${escapeHtml(workspace)}</div>
      <div class="date">${escapeHtml(receiptDate(new Date()))}</div>
    </div>
    <hr class="rule" />
    <table>${rows}</table>
    <hr class="rule" />
    <table class="totals">
      <tr><td>Budget</td><td class="price">${pesoHtml(budget)}</td></tr>
      <tr><td>Expenses</td><td class="price">${pesoHtml(spent)}</td></tr>
      <tr class="grand"><td>Remaining</td><td class="price">${pesoHtml(remaining)}</td></tr>
    </table>
    ${over ? '<div class="over">OVER BUDGET</div>' : ""}
    <div class="count">${items.length} ${items.length === 1 ? "item" : "items"}</div>
  </div>
</body>
</html>`;
}

/* ───────────── Screen ───────────── */

export default function Budgetpage() {
  const insets = useSafeAreaInsets();
  const { colors: COLORS, styles } = useThemed();
  // Budget has its own workspace
  const { budgetWorkspaceId: workspaceId, budgetWorkspaceName } = useWorkspace();

  const [budget, setBudgetAmount] = useState(0);
  const [items, setItems] = useState<BudgetItem[]>([]);

  // Sort order: true = highest price first
  const [highFirst, setHighFirst] = useState(true);

  // Item modal state
  const [itemModal, setItemModal] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [itemError, setItemError] = useState("");

  // Budget modal state
  const [budgetModal, setBudgetModal] = useState(false);
  const [budgetInput, setBudgetInput] = useState("");
  const [budgetError, setBudgetError] = useState("");

  // Share receipt state. The ref blocks a second tap before the screen has re-rendered.
  const [sharing, setSharing] = useState(false);
  const sharingRef = useRef(false);

  // Reload when this page gains focus or the Budget workspace changes
  useFocusEffect(
    useCallback(() => {
      let active = true;
      Promise.all([getBudget(), getBudgetItems()])
        .then(([b, rows]) => {
          if (!active) return;
          setBudgetAmount(b);
          setItems(rows);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [workspaceId])
  );

  // Also reload right away when the workspace changes, even if the page stays open
  useEffect(() => {
    let active = true;
    Promise.all([getBudget(), getBudgetItems()])
      .then(([b, rows]) => {
        if (!active) return;
        setBudgetAmount(b);
        setItems(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [workspaceId]);

  // Runs a DB write, then reloads the data. Returns true on success.
  const run = async (action: () => Promise<void>) => {
    try {
      await action();
      const [b, rows] = await Promise.all([getBudget(), getBudgetItems()]);
      setBudgetAmount(b);
      setItems(rows);
      return true;
    } catch {
      Alert.alert("Something went wrong", "Could not save your changes. Please try again.");
      return false;
    }
  };

  const stats = useMemo(() => {
    const spent = Math.round(items.reduce((s, it) => s + it.amount, 0) * 100) / 100;
    const remaining = Math.round((budget - spent) * 100) / 100;
    const ratio = budget > 0 ? Math.min(spent / budget, 1) : 0;
    return { spent, remaining, ratio, count: items.length };
  }, [items, budget]);

  const sorted = useMemo(() => {
    return [...items].sort((a, b) => {
      if (a.amount === b.amount) return a.id - b.id;
      return highFirst ? b.amount - a.amount : a.amount - b.amount;
    });
  }, [items, highFirst]);

  /* ── Item modal handlers ── */

  const openAdd = () => {
    setEditingId(null);
    setName("");
    setPrice("");
    setItemError("");
    setItemModal(true);
  };

  const openEdit = (it: BudgetItem) => {
    setEditingId(it.id);
    setName(it.name);
    setPrice(String(it.amount));
    setItemError("");
    setItemModal(true);
  };

  const closeItemModal = () => setItemModal(false);

  const saveItem = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setItemError("Give the item a name.");
      return;
    }
    const amount = parseAmount(price);
    if (!(amount > 0)) {
      setItemError("Enter a price greater than 0.");
      return;
    }

    const ok = await run(() =>
      editingId === null
        ? addBudgetItem(trimmed, amount)
        : updateBudgetItem(editingId, trimmed, amount)
    );
    if (ok) closeItemModal();
  };

  const confirmDelete = (it: BudgetItem) =>
    Alert.alert("Delete item", `"${it.name}" will be removed.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          run(() => deleteBudgetItem(it.id));
        },
      },
    ]);

  const confirmDeleteAll = () => {
    if (items.length === 0) return;
    Alert.alert("Delete all items", `All ${items.length} items will be removed.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete all",
        style: "destructive",
        onPress: () => {
          run(() => deleteAllBudgetItems());
        },
      },
    ]);
  };

  /* ── Share receipt ── */

  // Builds a PDF receipt of the items shown (in the current order) and opens the share sheet
  const shareReceipt = async () => {
    if (sharingRef.current || sorted.length === 0) return;
    sharingRef.current = true;
    setSharing(true);
    let step = "checking that sharing is available";
    try {
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        Alert.alert("Sharing not available", "This device can't share files from the app.");
        return;
      }

      step = "creating the PDF";
      const html = buildReceiptHtml({
        workspace: `Budget · ${budgetWorkspaceName}`,
        items: sorted,
        budget,
        spent: stats.spent,
        remaining: stats.remaining,
      });
      const { base64 } = await Print.printToFileAsync({ html, base64: true });
      if (!base64) throw new Error("The PDF came back empty.");

      // Android won't let the app (or the share sheet) read the file expo-print saves,
      // so write the PDF ourselves into the app's cache folder, with a readable file name
      step = "saving the PDF file";
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const target = new File(Paths.cache, "Budget-Receipt.pdf");
      if (target.exists) await target.delete();
      await target.create();
      await target.write(bytes);

      step = "opening the share sheet";
      await Sharing.shareAsync(target.uri, {
        mimeType: "application/pdf",
        dialogTitle: "Share receipt",
        UTI: "com.adobe.pdf",
      });
    } catch (e) {
      console.error(`Receipt failed while ${step}`, e);
      const detail = e instanceof Error ? e.message : String(e);
      Alert.alert("Could not share the receipt", `Problem while ${step}.\n\n${detail}`);
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  };

  /* ── Budget modal handlers ── */

  const openBudget = () => {
    setBudgetInput(budget > 0 ? String(budget) : "");
    setBudgetError("");
    setBudgetModal(true);
  };

  const closeBudgetModal = () => setBudgetModal(false);

  const saveBudget = async () => {
    const amount = parseAmount(budgetInput);
    if (!(amount > 0)) {
      setBudgetError("Enter an amount greater than 0.");
      return;
    }
    const ok = await run(() => setBudget(amount));
    if (ok) closeBudgetModal();
  };

  const over = stats.remaining < 0;
  const filled = Math.max(0, Math.min(BLOCKS, Math.round(stats.ratio * BLOCKS)));

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 20 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <BrandLogo />
        <View style={styles.headerRow}>
          <Text style={styles.title}>Budget</Text>
          <View style={styles.headerActions}>
            <WorkspaceButton scope="budget" />
            <Pressable
              onPress={openAdd}
              style={({ pressed }) => [styles.newBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Add new item"
            >
              <Ionicons name="add" size={20} color={COLORS.activeText} />
              <Text style={styles.newBtnText}>New item</Text>
            </Pressable>
          </View>
        </View>

        {/* Summary card */}
        <View style={styles.card}>
          <View style={styles.budgetTop}>
            <View style={styles.flex}>
              <Text style={styles.label}>BUDGET</Text>
              <View style={styles.chip}>
                <Ionicons name="wallet-outline" size={12} color={COLORS.accentLight} />
                <Text style={styles.chipText} numberOfLines={1}>
                  {budgetWorkspaceName}
                </Text>
              </View>
              <Text style={styles.budgetValue} numberOfLines={1} adjustsFontSizeToFit>
                {peso(budget)}
              </Text>
            </View>
            <Pressable
              onPress={openBudget}
              style={({ pressed }) => [styles.setBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Set budget"
            >
              <Ionicons name="create-outline" size={16} color={COLORS.accentLight} />
              <Text style={styles.setBtnText}>Set budget</Text>
            </Pressable>
          </View>

          <View style={styles.blockRow}>
            {Array.from({ length: BLOCKS }).map((_, i) => (
              <View
                key={i}
                style={[
                  styles.block,
                  {
                    backgroundColor:
                      i < filled ? (over ? COLORS.high : COLORS.accentLight) : COLORS.track,
                  },
                ]}
              />
            ))}
          </View>
          <Text style={styles.usedText}>{Math.round(stats.ratio * 100)}% used</Text>

          <View style={styles.divider} />

          <View style={styles.statsRow}>
            <Stat label="EXPENSES" value={peso(stats.spent)} />
            <View style={styles.vDivider} />
            <Stat
              label="REMAINING"
              value={peso(stats.remaining)}
              color={over ? COLORS.high : COLORS.text}
            />
            <View style={styles.vDivider} />
            <Stat label="ITEMS" value={String(stats.count)} />
          </View>
        </View>

        {/* Delete all + Share + Sort */}
        <View style={styles.sortRow}>
          <Pressable
            onPress={confirmDeleteAll}
            disabled={items.length === 0}
            style={({ pressed }) => [
              styles.sortBtn,
              items.length === 0 && styles.disabled,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Delete all items"
          >
            <Ionicons name="trash-outline" size={15} color={COLORS.high} />
            <Text style={styles.sortText} numberOfLines={1}>
              Delete all
            </Text>
          </Pressable>

          <Pressable
            onPress={shareReceipt}
            disabled={items.length === 0 || sharing}
            style={({ pressed }) => [
              styles.sortBtn,
              (items.length === 0 || sharing) && styles.disabled,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Share receipt"
          >
            <Ionicons name="share-outline" size={15} color={COLORS.accentLight} />
            <Text style={styles.sortText} numberOfLines={1}>
              Share
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setHighFirst((v) => !v)}
            style={({ pressed }) => [styles.sortBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Toggle price sort order"
          >
            <Ionicons name="swap-vertical" size={15} color={COLORS.accentLight} />
            <Text style={styles.sortText} numberOfLines={1}>
              Price: {highFirst ? "High → Low" : "Low → High"}
            </Text>
          </Pressable>
        </View>

        {/* List */}
        {sorted.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.emptyText}>No items yet. Tap “New item” to add one.</Text>
          </View>
        ) : (
          <View style={[styles.card, styles.listCard]}>
            {sorted.map((it, i) => (
              <View key={it.id} style={[styles.itemRow, i > 0 && styles.rowBorder]}>
                <View style={styles.badge}>
                  <Ionicons name="pricetag-outline" size={16} color={COLORS.muted} />
                </View>

                <Text style={[styles.itemName, styles.flex]} numberOfLines={2}>
                  {it.name}
                </Text>

                <Text style={styles.itemPrice}>{peso(it.amount)}</Text>

                <Pressable
                  onPress={() => openEdit(it)}
                  hitSlop={8}
                  style={styles.iconBtn}
                  accessibilityLabel={`Edit ${it.name}`}
                >
                  <Ionicons name="pencil-outline" size={18} color={COLORS.muted} />
                </Pressable>
                <Pressable
                  onPress={() => confirmDelete(it)}
                  hitSlop={8}
                  style={styles.iconBtn}
                  accessibilityLabel={`Delete ${it.name}`}
                >
                  <Ionicons name="trash-outline" size={18} color={COLORS.muted} />
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Add / Edit item modal */}
      <Modal
        visible={itemModal}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closeItemModal}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.modalRoot}>
          <Pressable style={styles.backdrop} onPress={closeItemModal} />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>{editingId === null ? "New item" : "Edit item"}</Text>

            <Text style={styles.fieldLabel}>ITEM NAME</Text>
            <TextInput
              value={name}
              onChangeText={(v) => {
                setName(v);
                if (itemError) setItemError("");
              }}
              placeholder="What did you buy?"
              placeholderTextColor={COLORS.muted}
              style={styles.input}
              maxLength={60}
            />

            <Text style={styles.fieldLabel}>PRICE</Text>
            <TextInput
              value={price}
              onChangeText={(v) => {
                setPrice(cleanAmount(v));
                if (itemError) setItemError("");
              }}
              placeholder="0.00"
              placeholderTextColor={COLORS.muted}
              style={styles.input}
              keyboardType="decimal-pad"
              maxLength={10}
            />

            {itemError ? <Text style={styles.error}>{itemError}</Text> : null}

            <View style={styles.actions}>
              <Pressable onPress={closeItemModal} style={[styles.btn, styles.btnGhost]}>
                <Text style={styles.btnGhostText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveItem} style={[styles.btn, styles.btnPrimary]}>
                <Text style={styles.btnPrimaryText}>
                  {editingId === null ? "Add item" : "Save changes"}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Set budget modal */}
      <Modal
        visible={budgetModal}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closeBudgetModal}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.modalRoot}>
          <Pressable style={styles.backdrop} onPress={closeBudgetModal} />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>Set budget</Text>

            <Text style={styles.fieldLabel}>BUDGET AMOUNT</Text>
            <TextInput
              value={budgetInput}
              onChangeText={(v) => {
                setBudgetInput(cleanAmount(v));
                if (budgetError) setBudgetError("");
              }}
              placeholder="0.00"
              placeholderTextColor={COLORS.muted}
              style={styles.input}
              keyboardType="decimal-pad"
              maxLength={10}
            />

            {budgetError ? <Text style={styles.error}>{budgetError}</Text> : null}

            <View style={styles.actions}>
              <Pressable onPress={closeBudgetModal} style={[styles.btn, styles.btnGhost]}>
                <Text style={styles.btnGhostText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveBudget} style={[styles.btn, styles.btnPrimary]}>
                <Text style={styles.btnPrimaryText}>Save budget</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  const { styles } = useThemed();
  return (
    <View style={styles.stat}>
      <Text
        style={[styles.statValue, color ? { color } : null]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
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
      padding: 16,
    },
    listCard: { paddingVertical: 4 },

    label: { color: COLORS.muted, fontSize: 11, fontWeight: "700", letterSpacing: 1.5 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 4,
      maxWidth: "100%",
      marginTop: 8,
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderRadius: 10,
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    chipText: { color: COLORS.accentLight, fontSize: 12, fontWeight: "600", flexShrink: 1 },
    budgetTop: { flexDirection: "row", alignItems: "center", gap: 12 },
    budgetValue: { color: COLORS.text, fontSize: 34, fontWeight: "700", marginTop: 6 },
    setBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 12,
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    setBtnText: { color: COLORS.text, fontSize: 13, fontWeight: "600" },

    blockRow: { flexDirection: "row", gap: 3, marginTop: 16 },
    block: { flex: 1, height: 8, borderRadius: 2 },
    usedText: { color: COLORS.muted, fontSize: 12, marginTop: 8 },

    divider: { height: 1, backgroundColor: COLORS.border, marginVertical: 16 },
    statsRow: { flexDirection: "row", alignItems: "center" },
    stat: { flex: 1, alignItems: "center", paddingHorizontal: 4 },
    statValue: { color: COLORS.text, fontSize: 18, fontWeight: "700", maxWidth: "100%" },
    statLabel: {
      color: COLORS.muted,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 1.2,
      marginTop: 4,
    },
    vDivider: { width: 1, height: 32, backgroundColor: COLORS.border },

    // Three buttons in one row: slightly tighter than before, and able to shrink on narrow phones
    sortRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
      marginTop: 20,
      marginBottom: 12,
    },
    sortBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 1,
      gap: 5,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
      borderRadius: 12,
      paddingVertical: 8,
      paddingHorizontal: 9,
    },
    sortText: { color: COLORS.text, fontSize: 12, fontWeight: "600", flexShrink: 1 },

    itemRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, gap: 12 },
    rowBorder: { borderTopWidth: 1, borderTopColor: COLORS.border },
    badge: {
      width: 36,
      height: 36,
      borderRadius: 12,
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: "center",
      justifyContent: "center",
    },
    itemName: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    itemPrice: { color: COLORS.text, fontSize: 15, fontWeight: "700", flexShrink: 0 },
    iconBtn: { padding: 6 },

    emptyText: { color: COLORS.muted, fontSize: 13, textAlign: "center", paddingVertical: 6 },

    /* Modals */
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
    error: { color: COLORS.high, fontSize: 13, marginTop: 14 },
    actions: { flexDirection: "row", gap: 12, marginTop: 24 },
    btn: { flex: 1, alignItems: "center", paddingVertical: 14, borderRadius: 14 },
    btnGhost: { borderWidth: 1, borderColor: COLORS.border },
    btnGhostText: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    btnPrimary: { backgroundColor: COLORS.accent },
    btnPrimaryText: { color: COLORS.activeText, fontSize: 15, fontWeight: "700" },
  });