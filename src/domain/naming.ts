// Nome leggibile di un movimento: quello scritto dal titolare (corrected.description)
// oppure la descrizione della banca ripulita da prefissi tecnici, codici e date.
import type { Movement } from "./types.ts";
import { fnv, merchantOf, norm } from "./movement.ts";

/** Parole tecniche dei bonifici e dei pagamenti con carta, tolte dal nome mostrato. */
const NOISE = new Set([
  "PAGAMENTO", "PAG", "POS", "ACQUISTO", "CARTA", "CARD", "CONTACTLESS", "OPERAZIONE", "TRANSAZIONE", "DISPOSIZIONE",
  "ADDEBITO", "ACCREDITO", "SDD", "SEPA", "SCT", "BONIFICO", "INSTANT", "ISTANTANEO", "ORE", "PRESSO", "C/O", "N", "NUM", "NR",
  "RIF", "CRO", "TRN", "VS", "FAVORE", "BENEF", "ORDINANTE", "DEBIT", "CREDIT", "VISA", "MASTERCARD", "MAESTRO", "BANCOMAT", "EUR",
]);
/** Parole troppo generiche per fare da nome da sole: si tiene la frase della banca. */
const GENERIC = new Set(["ENTRATA", "USCITA", "ENTRATE", "USCITE", "STORNO", "RIMBORSO", "SPESE", "COMMISSIONI", "INTERESSI", "IMPOSTA", "CANONE", "VERSAMENTO", "PRELIEVO", "RICARICA", "GIROCONTO", "TRASFERIMENTO", "ESTERO", "SALDO"]);
/** Particelle che non aprono un nome ("DA SIG. VERDI" → "Sig. Verdi"). */
const LEAD = new Set(["DA", "A", "AD", "DI", "DEL", "DELLA", "PER", "AL", "ALLA", "IN", "SU", "CON", "E", "DEL", "VERSO"]);
/** Parole lasciate minuscole in mezzo al nome. */
const SMALL = new Set(["DA", "DI", "DE", "DEL", "DELLA", "DELLE", "DEI", "DEGLI", "E", "ED", "LA", "IL", "LO", "LE", "GLI", "PER", "A", "AD", "AL", "ALLA", "IN", "SU", "CON", "VIA", "THE", "OF", "AND"]);
/** Sigle lasciate maiuscole. */
const UPPER = new Set(["SPA", "SRL", "SRLS", "SNC", "SAS", "ATM", "IVA", "TIM", "BNL", "ING", "UCI", "OVS", "ASL", "INPS", "IMU", "TARI", "RCA", "ETF", "USA", "UK", "BPER", "MPS", "TR", "PUB", "IBAN"]);

const word = (w: string, first: boolean): string => {
  const u = w.toUpperCase();
  if (/\d|&/.test(w) || UPPER.has(u.replace(/\.$/, ""))) return u;
  if (!first && SMALL.has(u)) return u.toLowerCase();
  const low = w.toLowerCase();
  return low.replace(/(^|[-'’])(\p{L})/gu, (_, p: string, c: string) => p + c.toUpperCase());
};

/** Maiuscole "da titolo" all'italiana: «PIZZERIA DA GINO» → «Pizzeria da Gino». */
export function prettyName(s: string): string {
  return s.split(/\s+/).filter(Boolean).map((w, i) => word(w, i === 0)).join(" ");
}

/** Descrizione della banca ripulita per essere mostrata come nome (non per raggruppare: per quello c'è merchantOf). */
export function cleanTitle(description: string): string {
  const src = String(description ?? "").normalize("NFC")
    .replace(/\b(apple|google|samsung)\s+pay\b/gi, " ")
    .replace(/\b\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?\b/g, " ") // date
    .replace(/\b\d{1,2}[:.]\d{2}(:\d{2})?\b/g, " ") // ore
    .replace(/[*#]+\s*\d+/g, " ") // carta *1234
    .replace(/[|;_]+/g, " ");
  const words = src.split(/\s+/).filter(Boolean).filter((w) => {
    const u = norm(w).replace(/[.:,]+$/, "");
    if (!u || NOISE.has(u)) return false;
    const digits = u.replace(/\D/g, "").length;
    if (digits >= 4 || (digits > 0 && digits === u.length && u.length > 2)) return false; // codici e numeri lunghi
    if (/^[A-Z]*\d[A-Z\d]{5,}$/.test(u)) return false; // codici alfanumerici
    return /[\p{L}\p{N}&]/u.test(u);
  });
  while (words.length > 1 && LEAD.has(norm(words[0]).replace(/\.$/, ""))) words.shift();
  // tolte le parole tecniche resta una parola sola ("BONIFICO IN ENTRATA" → "Entrata"): meglio la frase intera
  const all = src.split(/\s+/).filter((w) => /\p{L}/u.test(w) && !/\d{3,}/.test(w));
  const pick = words.length === 1 && GENERIC.has(norm(words[0])) && all.length > 1 && all.length <= 5 ? all : words;
  const out = prettyName(pick.slice(0, 6).join(" ").replace(/[,;:]+$/, ""));
  return out || prettyName(merchantOf(description)) || String(description ?? "").trim();
}

/** Nome mostrato: quello corretto dal titolare (così com'è scritto) o la descrizione ripulita. */
export function titleOf(m: Pick<Movement, "description" | "corrected">): string {
  const c = m.corrected?.description?.trim();
  return c || cleanTitle(m.description);
}

/** Iniziali per l'avatar (una o due lettere). */
export function initialsOf(title: string): string {
  const ws = norm(title).split(/[^\p{L}\p{N}&]+/u).filter((w) => w && !SMALL.has(w) && !/^\d+$/.test(w));
  if (!ws.length) return "•";
  return (ws.length > 1 ? ws[0][0] + ws[1][0] : ws[0][0]).toUpperCase();
}

/** Tonalità stabile (0–359) per un testo: stesso esercente, stesso colore. */
export function hueOf(text: string): number {
  return parseInt(fnv(norm(text)), 16) % 360;
}
