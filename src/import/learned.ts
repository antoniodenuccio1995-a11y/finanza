// Formati insegnati in app: per le banche senza importatore dedicato (BBVA, Widiba, …)
// il titolare indica una volta quali colonne usare; il formato viene salvato
// (Settings.importProfiles) e i file successivi della stessa banca sono riconosciuti da soli.
// Funzioni pure: lettura della tabella, proposta automatica delle colonne, riconoscimento,
// lettura delle righe. Nessun DOM, testate in tests/import-learned.test.ts.
import type { ImportProfile, ProfileColumns } from "../domain/types.ts";
import { norm } from "../domain/movement.ts";
import { parseDelimited } from "./csv.ts";
import { finishRow, isBlankRow, noClass, plural, rawFrom, type ImportContext, type ParsedImport, type ParsedRow } from "./shared.ts";
import { readWorkbook, type XLSXLike } from "./workbook.ts";

/** Tabella letta dal file: righe e celle così come arrivano (numeri e date di Excel compresi). */
export interface Table { format: "csv" | "excel"; delimiter: string; matrix: unknown[][] }

/** File che non corrisponde a nessun importatore né formato imparato: l'app propone di insegnarlo. */
export class UnknownFormatError extends Error {
  readonly unknownFormat = true;
  constructor(message: string) { super(message); this.name = "UnknownFormatError"; }
}
export const isUnknownFormat = (e: unknown) => !!(e as { unknownFormat?: boolean } | null)?.unknownFormat;

// ---------- lettura ----------

/** Testo del file: UTF-8 (senza BOM); se non lo è, Windows-1252 (export di molte banche italiane). */
export function decodeText(bytes: Uint8Array): string {
  const utf = new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
  if (!utf.includes("�")) return utf;
  try { return new TextDecoder("windows-1252").decode(bytes); } catch { return utf; }
}

/** Separatore del CSV: quello che dà più righe con lo stesso numero (> 1) di colonne. */
export function detectDelimiter(txt: string): string {
  const sample = txt.split(/\r?\n/).filter((l) => l.trim()).slice(0, 25).join("\n");
  let best = ",", bestScore = -1;
  for (const d of [";", ",", "\t", "|"]) {
    const widths = parseDelimited(sample, d).map((r) => r.length);
    const freq = new Map<number, number>();
    for (const w of widths) if (w > 1) freq.set(w, (freq.get(w) ?? 0) + 1);
    let modeW = 0, modeN = 0;
    for (const [w, n] of freq) if (n > modeN || (n === modeN && w > modeW)) { modeW = w; modeN = n; }
    const score = modeN + modeW / 1000;
    if (modeW > 1 && score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

export const isTextTable = (name: string) => /\.(csv|txt|tsv)$/i.test(name);
export const isExcel = (name: string) => /\.(xls|xlsx)$/i.test(name);

export function tableFromText(txt: string, delimiter = detectDelimiter(txt)): Table {
  return { format: "csv", delimiter, matrix: parseDelimited(txt, delimiter) };
}

/** Legge un estratto conto come tabella (primo foglio per Excel). */
export function readTable(name: string, buf: ArrayBuffer, xlsx?: XLSXLike): Table {
  if (isExcel(name)) {
    if (!xlsx) throw new Error("Per leggere i file Excel (.xls/.xlsx) serve la libreria XLSX, che non è stata caricata. Riprova quando l'app è online.");
    return { format: "excel", delimiter: "", matrix: readWorkbook(xlsx, buf).matrix };
  }
  return tableFromText(decodeText(new Uint8Array(buf)));
}

// ---------- intestazioni ----------

/** Chiavi delle colonne: intestazione normalizzata, "#2" per i doppioni, "COL_i" se vuota. */
export function headerKeys(row: readonly unknown[]): string[] {
  const seen = new Map<string, number>();
  return row.map((c, i) => {
    const k = norm(c instanceof Date ? "" : c).replace(/[\s:.]+$/, "");
    if (!k) return "COL_" + i;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? `${k}#${n}` : k;
  });
}
/** Etichette leggibili delle colonne (per i menu della procedura guidata). */
export const headerLabels = (row: readonly unknown[]) =>
  row.map((c, i) => (c instanceof Date ? "" : String(c ?? "").trim()) || `Colonna ${i + 1}`);

const HEAD_WORDS = ["DATA", "IMPORTO", "DESCRIZIONE", "CAUSALE", "ENTRATE", "USCITE", "DARE", "AVERE", "ADDEBIT", "ACCREDIT",
  "DIVISA", "VALUTA", "SALDO", "OPERAZIONE", "DETTAGLI", "CATEGORIA", "BENEFICIARIO", "CONTROPARTE", "MOVIMENT",
  "DATE", "AMOUNT", "DESCRIPTION", "FECHA", "IMPORTE", "CONCEPTO"];

/** Riga delle intestazioni: tra le prime 30, quella con più parole tipiche e celle di testo. */
export function findHeaderRow(matrix: unknown[][]): number {
  let best = 0, bestScore = 0;
  for (let i = 0; i < Math.min(30, matrix.length); i++) {
    const row = matrix[i] ?? [];
    const texts = row.filter((c) => typeof c === "string" && c.trim() && !looksNumber(c) && !dateOf(c, "dmy"));
    if (texts.length < 2) continue;
    const below = matrix.slice(i + 1, i + 4).filter((r) => (r ?? []).filter((c) => String(c ?? "").trim()).length >= 2).length;
    if (!below) continue;
    const hits = texts.filter((c) => HEAD_WORDS.some((w) => norm(c).includes(w))).length;
    const score = hits * 3 + texts.length;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

// ---------- date e importi ----------

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const MONTHS: Record<string, number> = {
  GEN: 1, JAN: 1, ENE: 1, FEB: 2, MAR: 3, APR: 4, ABR: 4, MAG: 5, MAY: 5, GIU: 6, JUN: 6, LUG: 7, JUL: 7,
  AGO: 8, AUG: 8, SET: 9, SEP: 9, OTT: 10, OCT: 10, NOV: 11, DIC: 12, DEC: 12,
};
const iso = (y: number, m: number, d: number) => {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate())) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
const year4 = (y: string) => (y.length === 2 ? (Number(y) < 70 ? 2000 : 1900) + Number(y) : Number(y));

/**
 * Data YYYY-MM-DD da una cella: Date di Excel, numero seriale di Excel, "2026-01-15",
 * "15/01/2026", "15-01-26", "15.01.2026", "20260115", "15 gen 2026". "" se non è una data.
 */
export function dateOf(v: unknown, order: ImportProfile["dateOrder"]): string {
  if (v instanceof Date) return isNaN(v.getTime()) ? "" : new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (typeof v === "number") return v > 20000 && v < 80000 ? new Date(EXCEL_EPOCH + Math.floor(v) * 86400000).toISOString().slice(0, 10) : "";
  const s = String(v ?? "").trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/.exec(s);
  if (m) return order === "mdy" ? iso(year4(m[3]), +m[1], +m[2]) : iso(year4(m[3]), +m[2], +m[1]);
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[\s-]+([A-Za-zÀ-ÿ]{3,})\.?[\s-]+(\d{4}|\d{2})(?!\d)/.exec(s);
  if (m) { const mm = MONTHS[norm(m[2]).slice(0, 3)]; return mm ? iso(year4(m[3]), mm, +m[1]) : ""; }
  return "";
}

/** Ordine delle date testuali: giorno/mese salvo prove contrarie (un "mese" maggiore di 12). */
export function guessDateOrder(values: readonly unknown[]): ImportProfile["dateOrder"] {
  let dmy = false, mdy = false, ymd = 0, n = 0;
  for (const v of values) {
    if (typeof v !== "string") continue;
    const s = v.trim();
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(s)) { ymd++; n++; continue; }
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(s);
    if (!m) continue;
    n++;
    if (+m[1] > 12) dmy = true;
    if (+m[2] > 12) mdy = true;
  }
  if (n && ymd === n) return "ymd";
  return mdy && !dmy ? "mdy" : "dmy";
}

function looksNumber(v: unknown) { const a = amountOf(v); return !isNaN(a.value) && !a.issue; }

/**
 * Importo da una cella: numero di Excel o testo all'italiana o all'inglese
 * ("-1.234,56", "1,234.56", "12,50-", "(12,50)", "€ 12,50", "+12.5").
 * Il separatore decimale è l'ultimo tra punto e virgola; un solo punto seguito da tre
 * cifre è il separatore delle migliaia (1.000 = mille), come negli export italiani.
 */
export function amountOf(v: unknown): { value: number; issue: string } {
  if (typeof v === "number") return Number.isFinite(v) ? { value: v, issue: "" } : { value: 0, issue: "Importo non numerico" };
  const original = String(v ?? "").trim();
  if (!original) return { value: NaN, issue: "" };
  let s = original.replace(/[\s '€$£]/g, "").replace(/EUR/gi, "").replace(/−/g, "-");
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/-$/.test(s)) { neg = !neg; s = s.slice(0, -1); }
  if (/^[-+]/.test(s)) { if (s[0] === "-") neg = !neg; s = s.slice(1); }
  if (!/^\d[\d.,]*$/.test(s)) return { value: 0, issue: "Importo non numerico: " + original };
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  let n: number;
  if (lastDot >= 0 && lastComma >= 0) n = lastComma > lastDot ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s.replace(/,/g, ""));
  else if (lastComma >= 0) n = (s.match(/,/g)!.length > 1) ? Number(s.replace(/,/g, "")) : Number(s.replace(",", "."));
  else if (lastDot >= 0) n = (s.match(/\./g)!.length > 1 || /^\d{1,3}\.\d{3}$/.test(s)) ? Number(s.replace(/\./g, "")) : Number(s);
  else n = Number(s);
  if (!Number.isFinite(n)) return { value: 0, issue: "Importo non numerico: " + original };
  return { value: neg ? -n : n, issue: "" };
}

/** Segno da una colonna "D/A", "Dare/Avere", "+/-", "Uscita/Entrata". 0 = non riconosciuto. */
export function signOf(v: unknown): -1 | 0 | 1 {
  const s = norm(v);
  if (!s) return 0;
  if (s === "-" || /^(D|DARE|U|USCITA|ADDEBITO|DEBIT|DEBITO|DR)\b/.test(s)) return -1;
  if (s === "+" || /^(A|AVERE|E|ENTRATA|ACCREDITO|CREDIT|CREDITO|CR)\b/.test(s)) return 1;
  return 0;
}

// ---------- proposta automatica ----------

export interface Draft {
  headerRow: number;
  columns: ProfileColumns;
  amountMode: ImportProfile["amountMode"];
  invert: boolean;
  dateOrder: ImportProfile["dateOrder"];
}
export const emptyColumns = (): ProfileColumns => ({ date: "", description: [], amount: "", sign: "", debit: "", credit: "", valueDate: "", currency: "", externalId: "", sourceType: "" });

/** Valori non vuoti della colonna `key` nelle prime righe dopo l'intestazione. */
export function sampleColumn(matrix: unknown[][], headerRow: number, key: string, max = 60): unknown[] {
  const i = headerKeys(matrix[headerRow] ?? []).indexOf(key);
  if (i < 0) return [];
  const out: unknown[] = [];
  for (let r = headerRow + 1; r < matrix.length && out.length < max; r++) {
    const v = matrix[r]?.[i];
    if (v !== undefined && v !== null && String(v).trim() !== "") out.push(v);
  }
  return out;
}

/** Proposta delle colonne a partire dalle intestazioni e dal contenuto (il titolare può correggerla). */
export function guessDraft(table: Table, headerRow = findHeaderRow(table.matrix)): Draft {
  const keys = headerKeys(table.matrix[headerRow] ?? []);
  const col = (k: string) => sampleColumn(table.matrix, headerRow, k);
  const share = (k: string, test: (v: unknown) => boolean) => { const v = col(k); return v.length ? v.filter(test).length / v.length : 0; };
  const isDateCol = (k: string) => share(k, (v) => !!dateOf(v, "dmy") || !!dateOf(v, "mdy")) >= 0.6;
  const isNumCol = (k: string) => share(k, (v) => looksNumber(v) && !(v instanceof Date)) >= 0.6;
  const isCurrencyCol = (k: string) => share(k, (v) => /^[A-Z]{3}$/.test(String(v).trim().toUpperCase()) || String(v).trim() === "€") >= 0.8;
  const used = new Set<string>();
  const pick = (words: string[], ok: (k: string) => boolean, not: string[] = []) => {
    for (const w of words) {
      const k = keys.find((x) => !used.has(x) && (x === w || x.startsWith(w + " ") || x.includes(w)) && !not.some((n) => x.includes(n)) && ok(x));
      if (k) { used.add(k); return k; }
    }
    return "";
  };
  const c = emptyColumns();
  c.date = pick(["DATA OPERAZIONE", "DATA CONTABILE", "DATA CONTABILIZZAZIONE", "DATA REGISTRAZIONE", "DATA MOVIMENTO", "DATA", "DATE", "FECHA"], isDateCol, ["VALUTA", "DATA VAL"])
    || pick(["DATA"], isDateCol)
    || (() => { const k = keys.find((x) => !used.has(x) && isDateCol(x)) ?? ""; if (k) used.add(k); return k; })();
  c.valueDate = pick(["DATA VALUTA", "DATA VAL", "VALUTA", "VALUE DATE", "FECHA VALOR"], isDateCol);
  c.debit = pick(["USCITE", "ADDEBITI", "ADDEBITO", "DARE", "USCITA", "DEBIT", "PAGAMENTI", "CARGO"], isNumCol, ["SALDO"]);
  c.credit = c.debit ? pick(["ENTRATE", "ACCREDITI", "ACCREDITO", "AVERE", "ENTRATA", "CREDIT", "INCASSI", "ABONO"], isNumCol, ["SALDO"]) : "";
  if (c.debit && !c.credit) { used.delete(c.debit); c.debit = ""; }
  if (!c.debit) c.amount = pick(["IMPORTO", "AMOUNT", "IMPORTE", "VALORE", "MOVIMENTO", "EURO"], isNumCol, ["SALDO", "COMMISSION"]);
  if (!c.debit && !c.amount) { const k = keys.find((x) => !used.has(x) && !x.includes("SALDO") && isNumCol(x)) ?? ""; if (k) { used.add(k); c.amount = k; } }
  c.sign = c.amount ? pick(["SEGNO", "DARE/AVERE", "D/A", "TIPO MOVIMENTO", "SIGN"], (k) => share(k, (v) => signOf(v) !== 0) >= 0.9) : "";
  c.currency = pick(["DIVISA", "VALUTA", "CURRENCY", "MONEDA"], isCurrencyCol);
  const textLen = (k: string) => { const v = col(k).filter((x) => typeof x === "string"); return v.length ? v.reduce((n: number, x) => n + String(x).length, 0) / v.length : 0; };
  const isTextCol = (k: string) => textLen(k) > 0 && !isDateCol(k) && !isNumCol(k);
  // Colonne di testo candidate: la descrizione è quella con più valori diversi (l'esercente o il
  // beneficiario); un'altra che si ripete molto ("Pagamento carta", "Bonifico") è il tipo operazione.
  const DESC_WORDS = ["DESCRIZIONE", "DETTAGL", "BENEFICIARIO", "CONTROPARTE", "ESERCENTE", "DESCRIPTION", "CONCEPTO", "MOVIMENTO", "OPERAZIONE", "CAUSALE", "TIPOLOGIA", "TIPO", "CATEGORIA"];
  const variety = (k: string) => { const v = col(k).map((x) => norm(x)); return v.length ? new Set(v).size / v.length : 0; };
  const texts = keys.filter((k) => !used.has(k) && isTextCol(k) && DESC_WORDS.some((w) => k.includes(w)))
    .map((k) => ({ k, v: variety(k), prio: DESC_WORDS.findIndex((w) => k.includes(w)) }));
  const byVariety = [...texts].sort((a, b) => b.v - a.v || a.prio - b.prio);
  if (byVariety.length) {
    c.description = [byVariety[0].k];
    const rest = byVariety.slice(1).sort((a, b) => a.v - b.v || a.prio - b.prio);
    if (rest.length && rest[0].v < 0.8) c.sourceType = rest[0].k;
    used.add(byVariety[0].k);
  } else {
    const k = keys.filter((x) => !used.has(x) && isTextCol(x)).sort((a, b) => textLen(b) - textLen(a))[0];
    if (k) { used.add(k); c.description = [k]; }
  }
  c.externalId = pick(["CODICE IDENTIFICATIVO", "IDENTIFICATIVO", "ID OPERAZIONE", "NUMERO OPERAZIONE", "RIFERIMENTO", "CRO", "TRN", "ID TRANSAZIONE", "TRANSACTION ID"],
    (k) => { const v = col(k).map(String); return v.length > 0 && new Set(v).size === v.length; });
  const dateOrder = guessDateOrder(c.date ? col(c.date) : []);
  // importo in una colonna sola ma sempre positivo con le uscite indicate altrove: lo sistema il titolare
  return { headerRow, columns: c, amountMode: c.debit ? "split" : "signed", invert: false, dateOrder };
}

// ---------- riconoscimento ----------

const required = (c: ProfileColumns, mode: ImportProfile["amountMode"]) =>
  [c.date, ...c.description, ...(mode === "split" ? [c.debit, c.credit] : [c.amount, c.sign])].filter(Boolean);

/**
 * Formato imparato che corrisponde alla tabella: tutte le colonne usate presenti e intestazioni
 * quasi uguali (indice di Jaccard ≥ 0,75 sulle intestazioni con un nome). Il migliore, se c'è.
 */
export function matchProfile(table: Table, profiles: readonly ImportProfile[]): { profile: ImportProfile; headerRow: number; score: number } | null {
  let best: { profile: ImportProfile; headerRow: number; score: number } | null = null;
  for (let i = 0; i < Math.min(30, table.matrix.length); i++) {
    const keys = headerKeys(table.matrix[i] ?? []);
    const named = new Set(keys.filter((k) => !k.startsWith("COL_")));
    if (named.size < 2) continue;
    for (const p of profiles) {
      if (p.format !== table.format) continue;
      if (!required(p.columns, p.amountMode).every((k) => keys.includes(k))) continue;
      const ph = new Set(p.headers.filter((k) => !k.startsWith("COL_")));
      let inter = 0;
      for (const k of named) if (ph.has(k)) inter++;
      const score = inter / (named.size + ph.size - inter);
      if (score >= 0.75 && (!best || score > best.score)) best = { profile: p, headerRow: i, score };
    }
  }
  return best;
}

// ---------- lettura con un formato ----------

const SALDO_ROW = /^SALDO (INIZIALE|FINALE|CONTABILE|DISPONIBILE|INIZIO|FINE|AL|DEL|ALLA|PRECEDENTE|ATTUALE)\b/;

/** Righe del file lette con il formato (account, colonne, segno). Tutte, anche se identiche tra loro. */
export function parseWithProfile(table: Table, headerRow: number, p: Pick<ImportProfile, "account" | "columns" | "amountMode" | "invert" | "dateOrder" | "label">, ctx: ImportContext): ParsedImport {
  const head = table.matrix[headerRow] ?? [];
  const keys = headerKeys(head), labels = headerLabels(head);
  const ix = (k: string) => (k ? keys.indexOf(k) : -1);
  const c = p.columns;
  const iDate = ix(c.date), iVal = ix(c.valueDate), iAmt = ix(c.amount), iSign = ix(c.sign), iDeb = ix(c.debit), iCred = ix(c.credit);
  const iCur = ix(c.currency), iId = ix(c.externalId), iType = ix(c.sourceType);
  const iDesc = c.description.map(ix).filter((i) => i >= 0);
  const cell = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
  const text = (r: unknown[], i: number) => { const v = cell(r, i); return v === undefined || v === null || v instanceof Date ? "" : String(v).trim(); };
  const out: ParsedRow[] = [];
  let skipped = 0, issues = 0, saldo = 0;

  for (let idx = headerRow + 1; idx < table.matrix.length; idx++) {
    const r = table.matrix[idx] ?? [];
    if (isBlankRow(r)) continue;
    const date = dateOf(cell(r, iDate), p.dateOrder);
    if (!date) { skipped++; continue; }
    let amount: number, issue = "";
    if (p.amountMode === "split") {
      const d = amountOf(cell(r, iDeb)), cr = amountOf(cell(r, iCred));
      if (isNaN(d.value) && isNaN(cr.value)) { skipped++; continue; }
      issue = d.issue || cr.issue;
      amount = (isNaN(cr.value) ? 0 : Math.abs(cr.value)) - (isNaN(d.value) ? 0 : Math.abs(d.value));
    } else {
      const a = amountOf(cell(r, iAmt));
      if (isNaN(a.value)) { skipped++; continue; }
      issue = a.issue;
      amount = a.value;
      if (iSign >= 0) { const sg = signOf(cell(r, iSign)); if (sg) amount = sg * Math.abs(amount); }
    }
    if (p.invert) amount = -amount;
    if (amount === 0) amount = 0; // niente -0
    if (issue) issues++;
    const sourceType = text(r, iType);
    const parts: string[] = [];
    for (const i of iDesc) { const t = text(r, i); if (t && !parts.includes(t)) parts.push(t); }
    const description = parts.join(" ") || sourceType || "(senza descrizione)";
    if (SALDO_ROW.test(norm(description))) { saldo++; skipped++; continue; }
    const cur = text(r, iCur).toUpperCase();
    out.push(finishRow({
      account: p.account, externalId: text(r, iId),
      date, dateTime: "", valueDate: iVal >= 0 ? dateOf(cell(r, iVal), p.dateOrder) : "",
      description, amount, currency: /^[A-Z]{3}$/.test(cur) ? cur : "EUR",
      sourceType, sourceCategory: "",
      raw: rawFrom(labels, r), inputIssue: issue,
    }, noClass()));
  }

  const notes = [`Formato imparato «${p.label}» · righe lette ${out.length} · ignorate ${skipped}${saldo ? ` (di cui ${plural(saldo, "riga di saldo", "righe di saldo")})` : ""}`];
  if (issues) notes.push(plural(issues, "importo non leggibile", "importi non leggibili") + ": vedi “Input”.");
  return { account: p.account, file: ctx.file, rows: out, skipped, notes };
}

/** Formato completo dalla bozza della procedura guidata. */
export function profileFrom(table: Table, d: Draft, account: string, file: string, id: string): ImportProfile {
  return {
    id, label: `${account} · ${table.format === "csv" ? "CSV" : "Excel"}`, account,
    format: table.format, delimiter: table.delimiter, headers: headerKeys(table.matrix[d.headerRow] ?? []),
    columns: { ...d.columns, description: d.columns.description.filter(Boolean) }, amountMode: d.amountMode, invert: d.invert, dateOrder: d.dateOrder,
    learnedFrom: file, createdAt: new Date().toISOString(),
  };
}
