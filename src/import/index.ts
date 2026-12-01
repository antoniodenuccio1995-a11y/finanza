// Importatori degli estratti conto (porting della v3.10).
// Riconoscimento della banca identico a importOne della v3.10:
//  1. prima riga con le intestazioni Hype → Hype (anche se il file si chiama .xls);
//  2. .csv → Trade Republic, Tinaba o Revolut dalle intestazioni;
//  3. .xls/.xlsx → Easy Bank, Poste o Banca Sella.
// Prima di tutto i formati insegnati in app (Settings.importProfiles): se il file corrisponde a uno
// di questi, vale quello. Un file che non corrisponde a niente dà UnknownFormatError e l'app
// propone di insegnarne il formato.
// SheetJS non è importato qui: il chiamante lo passa in opts.xlsx (import dinamico).
import { norm } from "../domain/movement.ts";
import { firstLine, parseCsv } from "./csv.ts";
import { isEasyBankProbe, parseEasyBankSheet } from "./easybank.ts";
import { isHypeHead, parseHypeCsv } from "./hype.ts";
import { decodeText, isExcel, isTextTable, matchProfile, parseWithProfile, tableFromText, UnknownFormatError, type Table } from "./learned.ts";
import { isPosteProbe, parsePosteSheet } from "./poste.ts";
import { isRevolutHeader, parseRevolutCsv } from "./revolut.ts";
import { isSellaSheet, parseSellaSheet } from "./sella.ts";
import type { ImportContext, ParsedImport } from "./shared.ts";
import type { ImportProfile } from "../domain/types.ts";
import { isTinabaHead, parseTinabaCsv } from "./tinaba.ts";
import { isTradeRepublicHead, parseTradeRepublicCsv } from "./traderepublic.ts";
import { readWorkbook, sheetProbe, type XLSXLike } from "./workbook.ts";

export type { XLSXLike } from "./workbook.ts";
export type { ParsedImport, ParsedRow } from "./shared.ts";
export { baseClassify } from "./base-classify.ts";
export { dedupeKeys } from "./dedupe.ts";
export { num, parseBankAmount, parseItalianFormattedAmount, parseSellaAmountCell } from "./amounts.ts";
export { dateOnly } from "./dates.ts";
export { parseCsv, parseDelimited } from "./csv.ts";
export { categoryIdFromLegacy } from "./legacy-category.ts";
export {
  dateOf, amountOf, detectDelimiter, findHeaderRow, guessDraft, headerKeys, headerLabels, isUnknownFormat, matchProfile,
  parseWithProfile, profileFrom, readTable, sampleColumn, UnknownFormatError, type Draft, type Table,
} from "./learned.ts";

export interface BankFile {
  name: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ParseOptions {
  /** Modulo SheetJS (`await import("xlsx")`): obbligatorio per .xls/.xlsx. */
  xlsx?: XLSXLike;
  /** Nomi del titolare (Settings.ownerNames) per riconoscere i giroconti verso se stessi. */
  ownerNames: string[];
  /** Formati insegnati in app (Settings.importProfiles): hanno la precedenza sugli importatori. */
  profiles?: readonly ImportProfile[];
}

const decode = (bytes: Uint8Array) => new TextDecoder("utf-8").decode(bytes);

/**
 * Legge un estratto conto e restituisce TUTTE le righe, pronte per makeMovement
 * (anche quelle identiche tra loro: i doppioni rispetto all'archivio li gestisce
 * l'app con dedupeKeys). Lancia un Error con un messaggio in italiano se il file
 * non è riconosciuto o se serve la libreria XLSX e manca.
 */
export async function parseBankFile(file: BankFile, opts: ParseOptions): Promise<ParsedImport> {
  const name = norm(file.name);
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const head = norm(firstLine(decode(bytes.slice(0, Math.min(bytes.length, 8192)))));
  const ctx: ImportContext = { file: file.name, ownerNames: opts.ownerNames ?? [] };
  const profiles = opts.profiles ?? [];
  const learned = (t: Table) => { const m = profiles.length ? matchProfile(t, profiles) : null; return m ? parseWithProfile(t, m.headerRow, m.profile, ctx) : null; };
  const unknown = () => new UnknownFormatError(`Non conosco ancora il formato di "${file.name}": indicami una volta le colonne (data, descrizione, importo) e dalla prossima volta lo riconosco da solo.`);

  if (/\.PDF$/.test(name)) throw new Error(`"${file.name}" è un PDF: i PDF non si possono leggere. Dall'home banking scarica l'elenco dei movimenti in Excel (.xls/.xlsx) o CSV.`);

  if (isTextTable(file.name) || (!isExcel(file.name) && isHypeHead(head))) {
    const txt = decodeText(bytes);
    // formati imparati: con il separatore che avevano quando sono stati insegnati
    for (const d of new Set(profiles.filter((p) => p.format === "csv").map((p) => p.delimiter))) {
      const hit = learned(tableFromText(txt, d));
      if (hit) return hit;
    }
  }

  // Hype esporta talvolta un vero CSV con estensione .xls.
  if (isHypeHead(head)) return parseHypeCsv(decode(bytes), ctx);

  if (isTextTable(file.name)) {
    const txt = decode(bytes);
    if (!txt.trim()) throw new Error(`"${file.name}" è vuoto.`);
    const csvHead = norm(firstLine(txt));
    if (name.endsWith(".CSV")) {
      if (isTradeRepublicHead(csvHead)) return parseTradeRepublicCsv(txt, ctx);
      if (isTinabaHead(csvHead)) return parseTinabaCsv(txt, ctx);
      if (isRevolutHeader(parseCsv(firstLine(txt)).flat().map(norm))) return parseRevolutCsv(txt, ctx);
    }
    throw unknown();
  }

  if (isExcel(file.name)) {
    if (!opts.xlsx) throw new Error("Per leggere i file Excel (.xls/.xlsx) serve la libreria XLSX, che non è stata caricata. Riprova quando l'app è online o usa un export CSV.");
    const sheet = readWorkbook(opts.xlsx, buf);
    const hit = learned({ format: "excel", delimiter: "", matrix: sheet.matrix });
    if (hit) return hit;
    const probe = sheetProbe(sheet.matrix);
    if (isEasyBankProbe(probe)) return parseEasyBankSheet(sheet, ctx);
    if (isPosteProbe(probe)) return parsePosteSheet(sheet, ctx);
    if (isSellaSheet(sheet.matrix)) return parseSellaSheet(sheet, ctx);
    throw unknown();
  }

  throw new Error(`Formato non supportato: "${file.name}". Carica un estratto conto .csv, .xls o .xlsx.`);
}

/** Legge un file con un formato preciso (procedura guidata: "salva e importa"). */
export function parseWithLearned(table: Table, headerRow: number, profile: ImportProfile, file: string): ParsedImport {
  return parseWithProfile(table, headerRow, profile, { file, ownerNames: [] });
}
