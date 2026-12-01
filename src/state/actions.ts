// Azioni sui dati: importazione, modifica dei movimenti, regole, backup.
import type { Account, ImportedRow, ImportProfile, Movement, MovementType, Rule, Snapshot, Split } from "../domain/types.ts";
import { amountOf, descOf, makeMovement, norm, uid } from "../domain/movement.ts";
import { applyRules, reprocess, rematchTransfers, ruleTextFrom, type BaseClassifier } from "../domain/classify.ts";
import { isTransfer } from "../domain/categories.ts";
import { getSnap, mutate, replace } from "./store.ts";
import { emptySnapshot } from "./defaults.ts";
import { baseClassify as bankBase } from "../import/base-classify.ts";
import type { XLSXLike } from "../import/index.ts";

const base: BaseClassifier = (m, owners) => bankBase(m, owners);

// ---------- SheetJS su richiesta ----------
let xlsxPromise: Promise<XLSXLike> | null = null;
export function loadXlsx(): Promise<XLSXLike> {
  const w = globalThis as unknown as { XLSX?: XLSXLike };
  if (w.XLSX) return Promise.resolve(w.XLSX);
  const embedded = document.getElementById("xlsx-src");
  if (embedded) { // file unico: libreria incorporata come testo, eseguita solo ora
    const s = document.createElement("script");
    s.textContent = embedded.textContent;
    document.head.appendChild(s);
    return w.XLSX ? Promise.resolve(w.XLSX) : Promise.reject(new Error("Lettore Excel non disponibile"));
  }
  const load = (src: string) => new Promise<XLSXLike>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => (w.XLSX ? resolve(w.XLSX) : reject(new Error("Lettore Excel non disponibile")));
    s.onerror = () => { s.remove(); reject(new Error("Impossibile caricare il lettore Excel")); };
    document.head.appendChild(s);
  });
  // copia locale (sito); in una pagina ospitata senza la cartella vendor, la stessa versione da cdnjs
  return (xlsxPromise ??= load("./vendor/xlsx.full.min.js")
    .catch(() => load("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"))
    .catch((e) => { xlsxPromise = null; throw e; }));
}
export const prefetchXlsx = () => { void import("../import/index.ts"); void loadXlsx().catch(() => {}); };

// ---------- importazione estratti conto ----------
export interface FileReport {
  file: string; account: string; added: number; dups: number; skipped: number; notes: string[]; error?: string;
  /** Formato sconosciuto: si può insegnare con la procedura guidata. */
  unknown?: boolean;
  /** Importazione registrata (per annullarla se il conto o le colonne sono sbagliati). */
  importId?: string;
}

function rowOf(m: Movement): ImportedRow {
  return { account: m.account, date: m.date, dateTime: m.dateTime, valueDate: m.valueDate, description: m.description, amount: m.amount, currency: m.currency,
    externalId: m.externalId, sourceType: m.sourceType, sourceCategory: m.sourceCategory, raw: m.raw, inputIssue: m.inputIssue,
    type: m.type, categoryId: m.categoryId, counterparty: m.counterparty, ruleStatus: m.ruleStatus };
}

export async function importBankFiles(files: File[]): Promise<FileReport[]> {
  const s = getSnap();
  const needsXlsx = files.some((f) => /\.xlsx?$/i.test(f.name));
  // importatori caricati solo ora: non pesano sull'avvio
  const [{ parseBankFile, dedupeKeys, isUnknownFormat }, xlsx] = await Promise.all([import("../import/index.ts"), needsXlsx ? loadXlsx() : Promise.resolve(undefined)]);
  // Conteggio per chiave: una riga è doppia solo se l'archivio ha già almeno tante righe
  // con la stessa chiave quante ne ha visto finora questo file (due caffè uguali restano due).
  const known = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const m of s.movements) for (const k of dedupeKeys(rowOf(m))) bump(known, k);
  const reports: FileReport[] = [];
  const fresh: Movement[] = [];
  for (const f of files) {
    try {
      const res = await parseBankFile(f, { xlsx, ownerNames: s.settings.ownerNames, profiles: s.settings.importProfiles ?? [] });
      const importId = uid();
      const seen = new Map<string, number>();
      let added = 0, dups = 0;
      for (const row of res.rows) {
        const keys = dedupeKeys(row);
        const dup = keys.some((k) => (seen.get(k) ?? 0) < (known.get(k) ?? 0));
        keys.forEach((k) => bump(seen, k));
        if (dup) { dups++; continue; }
        keys.forEach((k) => bump(known, k));
        const m = makeMovement({ ...row }, importId);
        applyRules(m, s.rules, base, s.settings.ownerNames);
        fresh.push(m); added++;
      }
      reports.push({ file: f.name, account: res.account, added, dups, skipped: res.skipped, notes: res.notes, importId });
      s.imports.push({ id: importId, file: f.name, account: res.account, at: new Date().toISOString(), added, dups, skipped: res.skipped, notes: res.notes });
    } catch (e) {
      reports.push({ file: f.name, account: "", added: 0, dups: 0, skipped: 0, notes: [], error: (e as Error).message, unknown: isUnknownFormat(e) });
    }
  }
  mutate((x) => {
    if (x.meta.demo && fresh.length) { x.movements = []; x.meta.demo = false; }
    x.movements.push(...fresh);
    for (const m of fresh) if (!x.accounts.some((a) => a.id === m.account)) x.accounts.push({ id: m.account, name: m.account, kind: "other", color: nextAccountColor(x.accounts), initialBalance: 0, initialDate: "", archived: false });
    rematchTransfers(x.movements);
  });
  return reports;
}

// ---------- modifica movimenti ----------
const find = (s: Snapshot, id: string) => s.movements.find((m) => m.id === id);

export function updateMovement(id: string, patch: Partial<Movement>, lock = true) {
  mutate((s) => {
    const m = find(s, id); if (!m) return;
    const wasTransfer = isTransfer(m.type);
    Object.assign(m, patch);
    if (lock) { m.lock = true; m.ruleStatus = m.ruleStatus === "ambiguous" ? "" : m.ruleStatus; }
    if (wasTransfer !== isTransfer(m.type) || "counterparty" in patch || "amount" in patch) rematchTransfers(s.movements);
  });
}
export const setCategory = (id: string, categoryId: string) => {
  const m = find(getSnap(), id);
  const type: MovementType | undefined = m && !m.type ? (categoryId.startsWith("inc.") ? "income" : categoryId ? "expense" : "") : undefined;
  updateMovement(id, type !== undefined ? { categoryId, type } : { categoryId });
};
export function setCategoryMany(ids: string[], categoryId: string) {
  mutate((s) => { const set = new Set(ids); for (const m of s.movements) if (set.has(m.id)) { m.categoryId = categoryId; if (!m.type) m.type = categoryId.startsWith("inc.") ? "income" : "expense"; m.lock = true; } });
}
export const trash = (id: string, on = true) => mutate((s) => { const m = find(s, id); if (m) { m.deletedAt = on ? new Date().toISOString() : null; rematchTransfers(s.movements); } });
export const unlock = (id: string) => mutate((s) => { const m = find(s, id); if (m) { m.lock = false; m.ruleStatus = ""; applyRules(m, s.rules, base, s.settings.ownerNames); rematchTransfers(s.movements); } });

export function linkTransfer(a: string, b: string) {
  mutate((s) => {
    const x = find(s, a), y = find(s, b); if (!x || !y) return;
    for (const m of s.movements) if (m.matchedTo === a || m.matchedTo === b) { m.matchedTo = null; m.manualMatch = false; }
    x.matchedTo = b; y.matchedTo = a; x.manualMatch = y.manualMatch = true;
    x.counterparty = y.account; y.counterparty = x.account; x.lock = y.lock = true;
  });
}
export function unlinkTransfer(a: string) {
  mutate((s) => { const x = find(s, a); if (!x) return; const y = x.matchedTo ? find(s, x.matchedTo) : null; x.matchedTo = null; x.manualMatch = false; if (y) { y.matchedTo = null; y.manualMatch = false; } });
}
export function transferCandidates(id: string): Movement[] {
  const s = getSnap(), m = find(s, id); if (!m) return [];
  const t = Date.parse(m.date), a = amountOf(m);
  return s.movements.filter((x) => x.id !== id && !x.deletedAt && x.account !== m.account && Math.abs(amountOf(x) + a) < 0.005 && Math.abs(Date.parse(x.date) - t) <= 12 * 86400000)
    .sort((p, q) => Math.abs(Date.parse(p.date) - t) - Math.abs(Date.parse(q.date) - t)).slice(0, 8);
}

export function setSplits(id: string, splits: Split[]) { updateMovement(id, { splits }); }
export const newSplit = (amount: number, categoryId = "", type: MovementType = "expense"): Split => ({ id: uid(), amount, type, categoryId, counterparty: "", description: "" });

export function addManual(p: { account: string; date: string; description: string; amount: number; type: MovementType; categoryId: string; counterparty?: string }) {
  mutate((s) => {
    const m = makeMovement({ ...p, counterparty: p.counterparty ?? "", lock: true, raw: { manuale: true } }, "manual");
    s.movements.push(m);
    if (isTransfer(m.type)) rematchTransfers(s.movements);
  });
}

// ---------- regole ----------
export function ruleFromMovement(id: string): Rule | null {
  const s = getSnap(), m = find(s, id); if (!m) return null;
  return { id: uid(), account: m.account, contains: ruleTextFrom(descOf(m)), sign: amountOf(m) < 0 ? "-" : "+", type: m.type, categoryId: m.categoryId, counterparty: isTransfer(m.type) ? m.counterparty : "", priority: 60, active: true };
}
export function saveRule(r: Rule, applyNow = true) {
  mutate((s) => {
    const i = s.rules.findIndex((x) => x.id === r.id);
    if (i >= 0) s.rules[i] = r; else s.rules.push(r);
    if (applyNow) for (const m of s.movements) if (!m.lock && !m.deletedAt) applyRules(m, s.rules, base, s.settings.ownerNames);
    rematchTransfers(s.movements);
  });
}
export const deleteRule = (id: string) => mutate((s) => { s.rules = s.rules.filter((r) => r.id !== id); });
export const reclassifyAll = () => mutate((s) => reprocess(s.movements, s.rules, base, s.settings.ownerNames));
export const rulePreview = (r: Rule) => {
  const n = norm(r.contains); if (!n) return 0;
  return getSnap().movements.filter((m) => !m.deletedAt && (!r.account || m.account === r.account) && norm(descOf(m)).includes(n) && (r.sign !== "+" || amountOf(m) > 0) && (r.sign !== "-" || amountOf(m) < 0)).length;
};

// ---------- backup ----------
export function download(name: string, content: string, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export function exportBackup() {
  const s = getSnap();
  download(`finanza-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: "finanza-personale", schema: 4, exportedAt: new Date().toISOString(), snapshot: s }));
}
export function exportCsv() {
  const s = getSnap(), cats = new Map(s.categories.map((c) => [c.id, c.label]));
  const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Data", "Conto", "Descrizione", "Importo", "Tipo", "Categoria", "Controparte", "Note"].join(";")];
  for (const m of [...s.movements].filter((m) => !m.deletedAt).sort((a, b) => a.date.localeCompare(b.date)))
    rows.push([m.corrected.date || m.date, m.account, descOf(m), String(amountOf(m)).replace(".", ","), m.type, cats.get(m.categoryId) ?? "", m.counterparty, m.note].map(q).join(";"));
  download(`movimenti-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + rows.join("\n"), "text/csv;charset=utf-8");
}

/** Legge un backup JSON della v4 o della v3.10 e restituisce l'istantanea pronta, senza applicarla. */
export async function readBackup(file: File): Promise<{ snapshot: Snapshot; source: string; report: string[] }> {
  const data = JSON.parse(await file.text());
  if (data?.app === "finanza-personale" && data.snapshot?.schema === 4) return { snapshot: data.snapshot, source: "v4", report: [`${data.snapshot.movements.length} movimenti`] };
  if (data?.schema === 4 && Array.isArray(data.movements)) return { snapshot: data, source: "v4", report: [`${data.movements.length} movimenti`] };
  const { fromLegacy, isLegacyBackup } = await import("../storage/legacy.ts");
  if (isLegacyBackup(data)) { const r = fromLegacy(data); return { snapshot: r.snapshot, source: "v3.10", report: r.report }; }
  throw new Error("File non riconosciuto: serve un backup JSON di Finanza Personale (v3.x o v4).");
}
export const applyBackup = (s: Snapshot) => replace(s);
export const loadDemo = async () => { const { demoSnapshot } = await import("./demo.ts"); replace(demoSnapshot()); };
export const resetAll = () => replace(emptySnapshot());
export function updateSettings(patch: Partial<Snapshot["settings"]>) { mutate((s) => Object.assign(s.settings, patch)); }

// ---------- budget e conti ----------
/** Imposta il budget di una categoria: per un mese preciso oppure come valore predefinito di tutti i mesi. */
export function setBudget(categoryId: string, value: number | null, month?: string) {
  mutate((s) => {
    const target = month ? (s.budgets.months[month] ??= {}) : s.budgets.default;
    if (value == null || !Number.isFinite(value)) delete target[categoryId]; else target[categoryId] = Math.max(0, Math.round(value * 100) / 100);
  });
}
export function copyBudgetMonth(from: string, to: string) {
  mutate((s) => { s.budgets.months[to] = { ...s.budgets.default, ...(s.budgets.months[from] ?? {}) }; });
}
export function updateAccount(id: string, patch: Partial<Account>) {
  mutate((s) => { const a = s.accounts.find((x) => x.id === id); if (a) Object.assign(a, patch); });
}

/** Colori proposti ai conti nuovi: il primo non ancora usato. */
export const ACCOUNT_COLORS = ["#1f6fd6", "#00a3a3", "#d8467b", "#e08a00", "#7a5cf0", "#2e9e4f", "#c0503a", "#5b6b8c"];
export const nextAccountColor = (accounts: readonly Account[]) =>
  ACCOUNT_COLORS.find((c) => !accounts.some((a) => a.color.toLowerCase() === c)) ?? ACCOUNT_COLORS[accounts.length % ACCOUNT_COLORS.length];

/** Conto con lo stesso nome (senza badare a maiuscole e spazi), se c'è. */
export const findAccount = (name: string) => getSnap().accounts.find((a) => norm(a.id) === norm(name));

/**
 * Nuovo conto (es. "BBVA", "Widiba"). Il nome è anche l'identificativo che finisce nei movimenti:
 * se esiste già un conto con quel nome lo restituisce senza crearne un altro.
 */
export function createAccount(p: { name: string; kind: Account["kind"]; color?: string; check?: { date: string; balance: number } }): string {
  const name = p.name.trim().replace(/\s+/g, " ");
  if (!name) throw new Error("Scrivi il nome del conto");
  const dup = findAccount(name);
  if (dup) { if (dup.archived) updateAccount(dup.id, { archived: false }); }
  else mutate((s) => { s.accounts.push({ id: name, name, kind: p.kind, color: p.color || nextAccountColor(s.accounts), initialBalance: 0, initialDate: "", archived: false }); });
  const id = dup?.id ?? name;
  if (p.check) addBalanceCheck(id, p.check.date, p.check.balance);
  return id;
}

/** Saldo reale del conto a fine giornata `date` (sostituisce un saldo già inserito per lo stesso giorno). */
export function addBalanceCheck(id: string, date: string, balance: number) {
  mutate((s) => {
    const a = s.accounts.find((x) => x.id === id);
    if (!a) return;
    a.checks = [...(a.checks ?? []).filter((c) => c.date !== date), { date, balance: Math.round(balance * 100) / 100, at: new Date().toISOString() }]
      .sort((x, y) => x.date.localeCompare(y.date));
  });
}
/**
 * Chiude un conto alla data indicata: resta nello storico (movimenti e grafici) ma esce dagli elenchi.
 * Con `zero` aggiunge un saldo reale di 0 a quella data, così il conto torna a zero.
 */
export function closeAccount(id: string, date: string, zero: boolean) {
  if (zero) addBalanceCheck(id, date, 0);
  mutate((s) => { const a = s.accounts.find((x) => x.id === id); if (a) { a.archived = true; a.closedAt = date; } });
}
export function reopenAccount(id: string) {
  mutate((s) => { const a = s.accounts.find((x) => x.id === id); if (a) { a.archived = false; delete a.closedAt; } });
}
export function removeBalanceCheck(id: string, date: string) {
  mutate((s) => { const a = s.accounts.find((x) => x.id === id); if (a) a.checks = (a.checks ?? []).filter((c) => c.date !== date); });
}

// ---------- formati insegnati in app ----------
/** Salva (o sostituisce) un formato di estratto conto imparato. Viaggia con le impostazioni sincronizzate. */
export function saveImportProfile(p: ImportProfile) {
  // un formato nuovo per lo stesso file sostituisce quello vecchio (es. conto corretto)
  const same = (x: ImportProfile) => x.id === p.id || (x.format === p.format && [...x.headers].sort().join("|") === [...p.headers].sort().join("|"));
  mutate((s) => { s.settings.importProfiles = [...(s.settings.importProfiles ?? []).filter((x) => !same(x)), p]; });
}
export function deleteImportProfile(id: string) {
  mutate((s) => { s.settings.importProfiles = (s.settings.importProfiles ?? []).filter((x) => x.id !== id); });
}

/**
 * Annulla un'importazione: toglie i movimenti che ha aggiunto (definitivamente, così reimportando
 * il file non risultano doppi) e la voce dello storico. Restituisce quanti movimenti ha tolto.
 */
export function undoImport(importId: string): number {
  let n = 0;
  mutate((s) => {
    const before = s.movements.length;
    s.movements = s.movements.filter((m) => m.importId !== importId);
    n = before - s.movements.length;
    s.imports = s.imports.filter((i) => i.id !== importId);
    rematchTransfers(s.movements);
  });
  return n;
}
