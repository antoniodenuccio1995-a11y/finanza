// Formati insegnati in app. Dati sintetici: intestazioni e righe inventate ("NEGOZIO TEST"),
// non sono gli export reali di nessuna banca.
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  amountOf, dateOf, detectDelimiter, findHeaderRow, guessDraft, headerKeys, isUnknownFormat, matchProfile, parseBankFile,
  parseWithProfile, profileFrom, readTable, type Table, type XLSXLike,
} from "../src/import/index.ts";
import { guessDateOrder, signOf, tableFromText } from "../src/import/learned.ts";
import { signature } from "../src/domain/movement.ts";

const X = XLSX as unknown as XLSXLike;
const ctx = { file: "prova", ownerNames: [] };
const fileOf = (name: string, bytes: Uint8Array) => ({ name, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer });
const textFile = (name: string, txt: string) => fileOf(name, new TextEncoder().encode(txt));
function xlsxFile(name: string, aoa: unknown[][]) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), "Movimenti");
  return fileOf(name, new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer));
}

// banca A (inventata): CSV con ";", preambolo, uscite ed entrate in colonne separate, righe di saldo
const BANCA_A = [
  "Conto corrente n. 000000;;;;;",
  "Intestatario: MARIO ROSSI;;;;;",
  ";;;;;",
  "Data contabile;Data valuta;Causale;Descrizione;Uscite;Entrate",
  "02/01/2026;02/01/2026;;SALDO INIZIALE;;1.000,00",
  "15/01/2026;14/01/2026;PAGAMENTO POS;NEGOZIO TEST MILANO;12,50;",
  "16/01/2026;16/01/2026;BONIFICO;STIPENDIO DITTA PROVA;;1.850,00",
  "17/01/2026;17/01/2026;PAGAMENTO POS;CAFFÈ TEST;1,20;",
  "17/01/2026;17/01/2026;PAGAMENTO POS;CAFFÈ TEST;1,20;",
  "31/01/2026;31/01/2026;;SALDO FINALE;;2.835,10",
  "Totale movimenti;;;;14,90;1.850,00",
].join("\r\n");

describe("lettura generica", () => {
  it("separatore, riga delle intestazioni e chiavi delle colonne", () => {
    expect(detectDelimiter(BANCA_A)).toBe(";");
    expect(detectDelimiter("a,b,c\n1,2,3\n4,5,6")).toBe(",");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
    const t = tableFromText(BANCA_A);
    expect(findHeaderRow(t.matrix)).toBe(3);
    expect(headerKeys(["Data", "", "Importo:", "Data"])).toEqual(["DATA", "COL_1", "IMPORTO", "DATA#2"]);
  });

  it("date in tutti i formati comuni", () => {
    expect(dateOf("15/01/2026", "dmy")).toBe("2026-01-15");
    expect(dateOf("01/15/2026", "mdy")).toBe("2026-01-15");
    expect(dateOf("2026-01-15T10:00:00", "dmy")).toBe("2026-01-15");
    expect(dateOf("15-01-26", "dmy")).toBe("2026-01-15");
    expect(dateOf("15.01.2026", "dmy")).toBe("2026-01-15");
    expect(dateOf("20260115", "dmy")).toBe("2026-01-15");
    expect(dateOf("15 gen 2026", "dmy")).toBe("2026-01-15");
    expect(dateOf("15 January 2026", "dmy")).toBe("2026-01-15");
    expect(dateOf(46037, "dmy")).toBe("2026-01-15"); // seriale di Excel
    expect(dateOf("31/02/2026", "dmy")).toBe("");
    expect(dateOf("SALDO", "dmy")).toBe("");
    expect(dateOf("32/01/2026", "dmy")).toBe("");
    expect(guessDateOrder(["01/02/2026", "13/02/2026"])).toBe("dmy");
    expect(guessDateOrder(["01/02/2026", "02/13/2026"])).toBe("mdy");
    expect(guessDateOrder(["2026-01-02"])).toBe("ymd");
  });

  it("importi all'italiana, all'inglese e con il segno in fondo, senza arrotondare", () => {
    expect(amountOf("-1.234,56").value).toBe(-1234.56);
    expect(amountOf("1,234.56").value).toBe(1234.56);
    expect(amountOf("12,50-").value).toBe(-12.5);
    expect(amountOf("(12,50)").value).toBe(-12.5);
    expect(amountOf("€ 1.000").value).toBe(1000);
    expect(amountOf("+0,333").value).toBe(0.333);
    expect(amountOf("1.5").value).toBe(1.5);
    expect(amountOf(-7.125).value).toBe(-7.125);
    expect(Number.isNaN(amountOf("").value)).toBe(true);
    expect(amountOf("abc").issue).toMatch(/non numerico/);
    expect([signOf("D"), signOf("Avere"), signOf("-"), signOf("ALIMENTARI")]).toEqual([-1, 1, -1, 0]);
  });
});

describe("procedura guidata: proposta e lettura", () => {
  it("CSV con uscite ed entrate separate: proposta, righe di saldo e totali esclusi", () => {
    const t = tableFromText(BANCA_A);
    const d = guessDraft(t);
    expect(d.headerRow).toBe(3);
    expect(d.amountMode).toBe("split");
    expect(d.columns).toMatchObject({ date: "DATA CONTABILE", valueDate: "DATA VALUTA", description: ["DESCRIZIONE"], sourceType: "CAUSALE", debit: "USCITE", credit: "ENTRATE" });
    const res = parseWithProfile(t, d.headerRow, { ...d, account: "Banca A", label: "Banca A · CSV" }, ctx);
    expect(res.rows.map((r) => [r.date, r.description, r.amount])).toEqual([
      ["2026-01-15", "NEGOZIO TEST MILANO", -12.5],
      ["2026-01-16", "STIPENDIO DITTA PROVA", 1850],
      ["2026-01-17", "CAFFÈ TEST", -1.2],
      ["2026-01-17", "CAFFÈ TEST", -1.2], // righe identiche: restano entrambe, i doppioni li gestisce l'app
    ]);
    expect(res.rows[0]).toMatchObject({ account: "Banca A", valueDate: "2026-01-14", sourceType: "PAGAMENTO POS", currency: "EUR" });
    expect(res.rows[0].raw).toMatchObject({ Descrizione: "NEGOZIO TEST MILANO", Uscite: "12,50" });
    expect(res.skipped).toBe(3); // saldo iniziale, saldo finale, riga dei totali senza data
    expect(res.notes[0]).toMatch(/2 righe di saldo/);
  });

  it("Excel con date vere e importo con il segno: Importo, non Saldo", () => {
    const t: Table = { format: "excel", delimiter: "", matrix: [
      ["Movimenti dal 01/01/2026 al 31/01/2026"],
      [],
      ["Data", "Data valuta", "Descrizione operazione", "Importo", "Divisa", "Saldo"],
      [new Date(2026, 0, 15), new Date(2026, 0, 15), "PAGAMENTO CARTA NEGOZIO TEST", -12.5, "EUR", 987.5],
      [new Date(2026, 0, 20), new Date(2026, 0, 21), "BONIFICO DA LUIGI BIANCHI", 50, "EUR", 1037.5],
    ] };
    const d = guessDraft(t);
    expect(d.headerRow).toBe(2);
    expect(d.amountMode).toBe("signed");
    expect(d.columns).toMatchObject({ date: "DATA", valueDate: "DATA VALUTA", amount: "IMPORTO", currency: "DIVISA", description: ["DESCRIZIONE OPERAZIONE"] });
    const res = parseWithProfile(t, d.headerRow, { ...d, account: "Banca B", label: "x" }, ctx);
    expect(res.rows.map((r) => [r.date, r.valueDate, r.amount])).toEqual([["2026-01-15", "2026-01-15", -12.5], ["2026-01-20", "2026-01-21", 50]]);
  });

  it("importo sempre positivo con colonna D/A, oppure da invertire", () => {
    const t = tableFromText("Data,Descrizione,Importo,Segno\n15/01/2026,NEGOZIO TEST,12.50,D\n16/01/2026,RIMBORSO TEST,3.00,A");
    const d = guessDraft(t);
    expect(d.columns.sign).toBe("SEGNO");
    const res = parseWithProfile(t, d.headerRow, { ...d, account: "C", label: "x" }, ctx);
    expect(res.rows.map((r) => r.amount)).toEqual([-12.5, 3]);
    const t2 = tableFromText("Data,Descrizione,Importo\n15/01/2026,NEGOZIO TEST,12.50\n16/01/2026,RIMBORSO TEST,-3.00");
    const d2 = guessDraft(t2);
    const inv = parseWithProfile(t2, d2.headerRow, { ...d2, invert: true, account: "C", label: "x" }, ctx);
    expect(inv.rows.map((r) => r.amount)).toEqual([-12.5, 3]);
  });

  it("descrizione: la colonna più varia (esercente); quella che si ripete è il tipo operazione", () => {
    const t = tableFromText(["Data;Descrizione;Dettagli;Importo",
      "05/01/2026;PAGAMENTO CARTA;SUPERMERCATO TEST;-45,30", "10/01/2026;BONIFICO RICEVUTO;DITTA PROVA;1500,00",
      "12/01/2026;PAGAMENTO CARTA;PIZZERIA TEST;-28,50", "14/01/2026;PAGAMENTO CARTA;BAR TEST;-1,20"].join("\n"));
    const d = guessDraft(t);
    expect(d.columns.description).toEqual(["DETTAGLI"]);
    expect(d.columns.sourceType).toBe("DESCRIZIONE");
  });

  it("descrizione da più colonne e codice operazione univoco", () => {
    const t = tableFromText("Data;Beneficiario;Dettagli;Importo;Riferimento\n15/01/2026;NEGOZIO TEST;CARTA 1234;-12,50;A1\n16/01/2026;NEGOZIO TEST;CARTA 1234;-3,00;A2");
    const d = guessDraft(t);
    expect(d.columns.externalId).toBe("RIFERIMENTO");
    d.columns.description = ["BENEFICIARIO", "DETTAGLI"];
    const res = parseWithProfile(t, d.headerRow, { ...d, account: "D", label: "x" }, ctx);
    expect(res.rows[0]).toMatchObject({ description: "NEGOZIO TEST CARTA 1234", externalId: "A1", amount: -12.5 });
  });
});

describe("riconoscimento dei formati imparati", () => {
  const t = tableFromText(BANCA_A);
  const profile = profileFrom(t, guessDraft(t), "BBVA", "estratto-gennaio.csv", "p1");

  it("profilo salvato: intestazioni, colonne, etichetta", () => {
    expect(profile).toMatchObject({ id: "p1", label: "BBVA · CSV", account: "BBVA", format: "csv", delimiter: ";", amountMode: "split", learnedFrom: "estratto-gennaio.csv" });
    expect(profile.headers).toEqual(["DATA CONTABILE", "DATA VALUTA", "CAUSALE", "DESCRIZIONE", "USCITE", "ENTRATE"]);
  });

  it("riconosce il mese dopo (colonne spostate, preambolo diverso), non un'altra banca", () => {
    const febbraio = "Estratto conto febbraio\n\nData valuta;Data contabile;Descrizione;Causale;Entrate;Uscite\n03/02/2026;03/02/2026;NEGOZIO TEST;PAGAMENTO POS;;5,00";
    const m = matchProfile(tableFromText(febbraio), [profile]);
    expect(m).toMatchObject({ headerRow: 2, profile: { id: "p1" } });
    const altra = "Data,Descrizione,Importo\n03/02/2026,NEGOZIO TEST,-5.00";
    expect(matchProfile(tableFromText(altra), [profile])).toBeNull();
    // stesso file ma Excel: il formato è per CSV
    expect(matchProfile({ ...tableFromText(febbraio), format: "excel" }, [profile])).toBeNull();
  });

  it("parseBankFile: il formato imparato vale prima degli importatori e dà firme stabili", async () => {
    const a = await parseBankFile(textFile("gennaio.csv", BANCA_A), { ownerNames: [], profiles: [profile] });
    expect(a.account).toBe("BBVA");
    expect(a.rows).toHaveLength(4);
    const b = await parseBankFile(textFile("gennaio (1).csv", BANCA_A), { ownerNames: [], profiles: [profile] });
    expect(b.rows.map(signature)).toEqual(a.rows.map(signature));
    const senza = await parseBankFile(textFile("gennaio.csv", BANCA_A), { ownerNames: [] }).catch((e) => e);
    expect(isUnknownFormat(senza)).toBe(true);
  });

  it("CSV in Windows-1252 (accenti) e .txt con tabulazioni", async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode("Data;Descrizione;Importo\n15/01/2026;CAFF"), 0xc8, ...new TextEncoder().encode(" TEST;-1,20\n")]);
    const t = readTable("x.csv", bytes.slice().buffer as ArrayBuffer);
    expect(t.matrix[1][1]).toBe("CAFFÈ TEST");
    const tab = readTable("x.txt", new TextEncoder().encode("Data\tDescrizione\tImporto\n15/01/2026\tNEGOZIO TEST\t-1,00").buffer as ArrayBuffer);
    expect(tab.delimiter).toBe("\t");
  });

  it("Excel imparato: ha la precedenza anche su un file che sembrerebbe Banca Sella", async () => {
    const aoa = [["Data operazione", "Data valuta", "Descrizione", "Importo", "Canale"], ["15/01/2026", "15/01/2026", "NEGOZIO TEST", "-12,50", "APP"]];
    const f = xlsxFile("widiba.xlsx", aoa);
    const sella = await parseBankFile(f, { xlsx: X, ownerNames: [] });
    expect(sella.account).toBe("Banca Sella"); // senza formato imparato: il vecchio riconoscimento
    const t = readTable("widiba.xlsx", await f.arrayBuffer(), X);
    const p = profileFrom(t, guessDraft(t), "Widiba", "widiba.xlsx", "p2");
    const res = await parseBankFile(f, { xlsx: X, ownerNames: [], profiles: [profile, p] });
    expect(res.account).toBe("Widiba");
    expect(res.rows[0]).toMatchObject({ date: "2026-01-15", description: "NEGOZIO TEST", amount: -12.5 });
  });

  it("Excel sconosciuto → da insegnare", async () => {
    const e = await parseBankFile(xlsxFile("nuova.xlsx", [["Fecha", "Concepto", "Importe"], ["15/01/2026", "NEGOZIO TEST", -1]]), { xlsx: X, ownerNames: [] }).catch((x) => x);
    expect(isUnknownFormat(e)).toBe(true);
  });
});
