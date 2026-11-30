// Suggerimenti di classificazione (la "stellina dorata").
// Per i movimenti ancora da classificare propone tipo, categoria e controparte
// imparando da ciò che il titolare ha già classificato. Fonti, dalla più forte:
//  1. stesso esercente (merchantOf) già classificato a mano o da regola;
//  2. parole in comune con descrizioni già classificate (pesate per rarità);
//  3. stesso importo sullo stesso conto intorno allo stesso giorno dei mesi scorsi;
//  4. dizionario di parole chiave italiane (bar, farmacia, eni, f24…) e testi delle regole;
//  5. giroconti tra i propri conti (importo opposto su un altro conto, "giroconto", nome del titolare).
// Gli indici si costruiscono una volta (O(n)); ogni richiesta costa poche ricerche in mappe.
import type { Category, Movement, MovementType, Rule } from "./types.ts";
import { amountOf, dateOf, descOf, merchantOf, norm } from "./movement.ts";
import { isTransfer, needsCategory } from "./categories.ts";
import { prettyName } from "./naming.ts";

export type SuggestionBasis = "merchant" | "similar" | "keyword" | "recurring" | "transfer";
export interface Suggestion {
  type: MovementType;
  categoryId: string;
  counterparty?: string;
  /** 0..1 */
  confidence: number;
  /** Motivo breve, in italiano, da mostrare accanto alla stellina. */
  reason: string;
  basis: SuggestionBasis;
  /** Per i giroconti riconosciuti dall'importo opposto: il movimento gemello. */
  pairId?: string;
}
export interface SuggestOptions {
  /** Nomi del titolare (Settings.ownerNames), per riconoscere i bonifici a sé stessi. */
  ownerNames?: readonly string[];
  /** Nomi dei conti oltre a quelli che compaiono nei movimenti. */
  accounts?: readonly string[];
  /** Sotto questa fiducia non si suggerisce nulla (predefinito 0,35). */
  minConfidence?: number;
}

/**
 * Il movimento aspetta una classificazione: niente tipo, oppure entrata/uscita senza categoria.
 * Anche se bloccato a mano: il blocco protegge ciò che il titolare ha scelto (il tipo, rispettato
 * da okFor), non la categoria che manca ancora.
 */
export function needsSuggestion(m: Movement): boolean {
  if (m.deletedAt || m.excluded || m.splits.length) return false;
  if (!m.type) return true;
  return needsCategory(m.type) && !m.categoryId && !m.deferredWallet;
}

// ---------- testo ----------
/** Parole di servizio delle banche: non dicono nulla sull'esercente. */
const STOP = new Set([
  "PAGAMENTO", "PAG", "POS", "CARTA", "CARD", "DEBIT", "CREDIT", "VISA", "MASTERCARD", "MAESTRO", "ACQUISTO", "OPERAZIONE", "TRANSAZIONE",
  "CONTACTLESS", "BONIFICO", "SEPA", "SCT", "SDD", "ADDEBITO", "ACCREDITO", "DISPOSIZIONE", "ORDINANTE", "BENEFICIARIO", "BENEF", "FAVORE",
  "DEL", "DELLA", "DELLE", "DEI", "DEGLI", "DI", "DA", "AL", "ALLA", "IL", "LA", "LO", "LE", "GLI", "ED", "PER", "CON", "SU", "IN", "ORE",
  "DATA", "VALUTA", "NUM", "NR", "RIF", "ID", "CRO", "TRN", "EUR", "EURO", "IT", "ITA", "ITALIA", "ITALY", "SRL", "SRLS", "SPA", "SNC", "SAS",
  "COM", "WWW", "HTTPS", "HTTP", "CAUSALE", "INSTANT", "ISTANTANEO", "PRESSO", "MESE", "VS", "NS", "CLIENTE", "CODICE", "TRAMITE", "VIA",
  "GEN", "FEB", "MAR", "APR", "MAG", "GIU", "LUG", "AGO", "SET", "OTT", "NOV", "DIC", "GENNAIO", "FEBBRAIO", "MARZO", "APRILE", "MAGGIO",
  "GIUGNO", "LUGLIO", "AGOSTO", "SETTEMBRE", "OTTOBRE", "NOVEMBRE", "DICEMBRE", "APPLE", "GOOGLE", "PAY", "EFFETTUATO", "ESEGUITO",
]);
const split = (text: string) => norm(text).split(/[^A-Z0-9&]+/).filter(Boolean);

// Le descrizioni cambiano di rado: esercente e parole si calcolano una volta per testo,
// così ricostruire gli indici dopo ogni modifica costa pochissimo.
const memoText = <T,>(fn: (s: string) => T) => {
  const cache = new Map<string, T>();
  return (s: string): T => {
    let v = cache.get(s);
    if (v === undefined) { if (cache.size > 40_000) cache.clear(); v = fn(s); cache.set(s, v); }
    return v;
  };
};
const merchantKey = memoText(merchantOf);

/** Parole significative di una descrizione: niente numeri, date, codici e parole di servizio. */
export const tokensOf = memoText(tokensOfRaw);
function tokensOfRaw(text: string): string[] {
  const out: string[] = [];
  for (const w of split(text)) {
    if (w.length < 2 || STOP.has(w)) continue;
    const digits = w.replace(/\D/g, "").length;
    if (digits === w.length || digits >= 3) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

// ---------- dizionario ----------
// "PAROLA" = parola intera, "PREF*" = parola che inizia così, "DUE PAROLE" = frase.
// Il terzo valore è la fiducia (predefinita 0,62); le parole ambigue valgono meno.
type KW = readonly [pattern: string, categoryId: string, weight?: number];
const KEYWORDS: readonly KW[] = [
  // ristorazione
  ["BAR", "exp.dining", 0.5], ["CAFFE", "exp.dining"], ["CAFFETTERI*", "exp.dining"], ["PIZZ*", "exp.dining"], ["RISTORANT*", "exp.dining"],
  ["RISTO", "exp.dining"], ["SUSHI", "exp.dining"], ["TRATTORI*", "exp.dining"], ["OSTERI*", "exp.dining"], ["PASTICCERI*", "exp.dining"],
  ["GELATERI*", "exp.dining"], ["ROSTICCERI*", "exp.dining"], ["PANINOTECA", "exp.dining"], ["BRACERIA", "exp.dining"], ["BIRRERIA", "exp.dining"],
  ["PUB", "exp.dining", 0.5], ["KEBAB", "exp.dining"], ["BURGER*", "exp.dining"], ["MCDONALD*", "exp.dining"], ["DELIVEROO", "exp.dining"],
  ["GLOVO", "exp.dining"], ["JUST EAT", "exp.dining"], ["JUSTEAT", "exp.dining"], ["STARBUCKS", "exp.dining"], ["AUTOGRILL", "exp.dining"],
  ["TAVOLA CALDA", "exp.dining"], ["BISTROT", "exp.dining"], ["ENOTECA", "exp.dining", 0.5], ["FOOD", "exp.dining", 0.42], ["PIADINERIA", "exp.dining"],
  // spesa alimentare
  ["SUPERMERCAT*", "exp.groceries"], ["IPERMERCAT*", "exp.groceries"], ["MINIMARKET", "exp.groceries"], ["ALIMENTARI", "exp.groceries"],
  ["CONAD", "exp.groceries"], ["LIDL", "exp.groceries"], ["EUROSPIN", "exp.groceries"], ["ESSELUNGA", "exp.groceries"], ["COOP", "exp.groceries"],
  ["IPERCOOP", "exp.groceries"], ["CARREFOUR", "exp.groceries"], ["MD", "exp.groceries", 0.5], ["PENNY", "exp.groceries"], ["DESPAR", "exp.groceries"],
  ["SPAR", "exp.groceries"], ["EUROSPAR", "exp.groceries"], ["INTERSPAR", "exp.groceries"], ["PAM", "exp.groceries", 0.55], ["PANORAMA", "exp.groceries", 0.5],
  ["IPER", "exp.groceries", 0.55], ["TIGRE", "exp.groceries", 0.55], ["SIGMA", "exp.groceries", 0.55], ["CRAI", "exp.groceries"], ["DECO", "exp.groceries", 0.5],
  ["SISA", "exp.groceries"], ["TODIS", "exp.groceries"], ["ALDI", "exp.groceries"], ["NATURASI", "exp.groceries"], ["BENNET", "exp.groceries"],
  ["FAMILA", "exp.groceries"], ["EMISFERO", "exp.groceries"], ["DIMEGLIO", "exp.groceries"], ["PANIFICIO", "exp.groceries"], ["MACELLERIA", "exp.groceries"],
  ["ORTOFRUTT*", "exp.groceries"], ["FRUTTIVENDOL*", "exp.groceries"], ["PESCHERIA", "exp.groceries"], ["SALUMERIA", "exp.groceries"], ["MARKET", "exp.groceries", 0.45],
  // salute
  ["FARMACI*", "exp.health"], ["PARAFARMACI*", "exp.health"], ["MEDIC*", "exp.health", 0.55], ["DENTIST*", "exp.health"], ["ODONTOIATR*", "exp.health"],
  ["ANALISI", "exp.health", 0.55], ["POLIAMBULATORIO", "exp.health"], ["AMBULATORIO", "exp.health"], ["OTTICA", "exp.health"], ["OTTICO", "exp.health"],
  ["OSPEDAL*", "exp.health"], ["ASL", "exp.health", 0.55], ["CLINICA", "exp.health"], ["FISIOTERAP*", "exp.health"], ["SANITARI*", "exp.health", 0.55],
  ["VETERINARI*", "exp.health", 0.5],
  // mobilità
  ["ENI", "exp.mobility"], ["ENILIVE", "exp.mobility"], ["AGIP", "exp.mobility"], ["Q8", "exp.mobility"], ["IP", "exp.mobility", 0.5],
  ["IPMATIC", "exp.mobility"], ["ESSO", "exp.mobility"], ["TAMOIL", "exp.mobility"], ["SHELL", "exp.mobility"], ["TOTALERG", "exp.mobility"],
  ["CARBURANT*", "exp.mobility"], ["BENZIN*", "exp.mobility"], ["DISTRIBUTORE", "exp.mobility", 0.55], ["AUTOSTRAD*", "exp.mobility"], ["TELEPASS", "exp.mobility"],
  ["PEDAGGI*", "exp.mobility"], ["PARCHEGG*", "exp.mobility"], ["EASYPARK", "exp.mobility"], ["MYCICERO", "exp.mobility"], ["TRENITALIA", "exp.mobility"],
  ["ITALO", "exp.mobility"], ["ITALOTRENO", "exp.mobility"], ["FRECCIAROSSA", "exp.mobility"], ["TRENORD", "exp.mobility"], ["TAXI", "exp.mobility"],
  ["UBER", "exp.mobility"], ["FREENOW", "exp.mobility"], ["FREE NOW", "exp.mobility"], ["ATAC", "exp.mobility"], ["BIGLIETTO BUS", "exp.mobility"],
  // auto
  ["OFFICINA", "exp.vehicle"], ["MECCANIC*", "exp.vehicle"], ["GOMMIST*", "exp.vehicle"], ["CARROZZERI*", "exp.vehicle"], ["AUTORICAMBI", "exp.vehicle"],
  ["RCA", "exp.vehicle"], ["REVISIONE", "exp.vehicle", 0.55], ["AUTOLAVAGGIO", "exp.vehicle"], ["ASSICURAZIONE AUTO", "exp.vehicle"],
  // abbigliamento
  ["ZALANDO", "exp.clothing"], ["ZARA", "exp.clothing"], ["H&M", "exp.clothing"], ["DECATHLON", "exp.clothing"], ["OVS", "exp.clothing"],
  ["BERSHKA", "exp.clothing"], ["PULL&BEAR", "exp.clothing"], ["STRADIVARIUS", "exp.clothing"], ["PRIMARK", "exp.clothing"], ["UNIQLO", "exp.clothing"],
  ["CALZEDONIA", "exp.clothing"], ["INTIMISSIMI", "exp.clothing"], ["TEZENIS", "exp.clothing"], ["FOOTLOCKER", "exp.clothing"], ["FOOT LOCKER", "exp.clothing"],
  ["NIKE", "exp.clothing"], ["ADIDAS", "exp.clothing"], ["PIAZZA ITALIA", "exp.clothing"], ["BENETTON", "exp.clothing"], ["TERRANOVA", "exp.clothing"],
  ["GEOX", "exp.clothing"], ["CALZATUR*", "exp.clothing"], ["ABBIGLIAMENTO", "exp.clothing"], ["BOUTIQUE", "exp.clothing", 0.55], ["SHEIN", "exp.clothing"],
  // svago
  ["NETFLIX", "exp.leisure"], ["SPOTIFY", "exp.leisure"], ["DISNEY", "exp.leisure"], ["DAZN", "exp.leisure"], ["CINEMA", "exp.leisure"],
  ["STEAM", "exp.leisure"], ["PLAYSTATION", "exp.leisure"], ["PSN", "exp.leisure"], ["XBOX", "exp.leisure"], ["NINTENDO", "exp.leisure"],
  ["PRIME VIDEO", "exp.leisure"], ["YOUTUBE", "exp.leisure", 0.55], ["TWITCH", "exp.leisure"], ["TEATRO", "exp.leisure"], ["CONCERT*", "exp.leisure", 0.55],
  ["TICKETONE", "exp.leisure"], ["VIVATICKET", "exp.leisure"], ["MUSEO", "exp.leisure"], ["LIBRERIA", "exp.leisure", 0.55], ["FELTRINELLI", "exp.leisure"],
  ["MONDADORI", "exp.leisure", 0.55], ["GIOCATTOL*", "exp.leisure"],
  // cura della persona
  ["PARRUCCHIER*", "exp.personal_care"], ["BARBIER*", "exp.personal_care"], ["ESTETIC*", "exp.personal_care"], ["PROFUMERI*", "exp.personal_care"],
  ["SEPHORA", "exp.personal_care"], ["DOUGLAS", "exp.personal_care"], ["KIKO", "exp.personal_care"], ["ACQUA E SAPONE", "exp.personal_care"],
  ["TIGOTA", "exp.personal_care"], ["PALESTRA", "exp.personal_care"], ["FITNESS", "exp.personal_care", 0.55], ["MCFIT", "exp.personal_care"],
  // altro
  ["AMAZON", "exp.other", 0.45], ["AMZN", "exp.other", 0.45], ["EBAY", "exp.other", 0.45], ["ALIEXPRESS", "exp.other", 0.45], ["TEMU", "exp.other", 0.45],
  // casa e bollette
  ["ENEL", "exp.utilities"], ["A2A", "exp.utilities"], ["HERA", "exp.utilities"], ["ACEA", "exp.utilities"], ["IREN", "exp.utilities"],
  ["EDISON", "exp.utilities"], ["SORGENIA", "exp.utilities"], ["PLENITUDE", "exp.utilities"], ["ENI PLENITUDE", "exp.utilities"], ["ENI GAS", "exp.utilities"],
  ["TIM", "exp.utilities"], ["TELECOM", "exp.utilities"], ["VODAFONE", "exp.utilities"], ["WIND", "exp.utilities"], ["WINDTRE", "exp.utilities"],
  ["ILIAD", "exp.utilities"], ["FASTWEB", "exp.utilities"], ["POSTEMOBILE", "exp.utilities"], ["HO MOBILE", "exp.utilities"], ["KENA", "exp.utilities"],
  ["VERY MOBILE", "exp.utilities"], ["BOLLETTA", "exp.utilities", 0.55], ["ACQUEDOTTO", "exp.utilities"],
  ["AFFITTO", "exp.housing"], ["CANONE LOCAZIONE", "exp.housing"], ["MUTUO", "exp.housing"], ["RATA MUTUO", "exp.housing"], ["CONDOMINIO", "exp.housing"],
  ["IKEA", "exp.home"], ["LEROY MERLIN", "exp.home"], ["BRICO*", "exp.home"], ["OBI", "exp.home", 0.5], ["MONDO CONVENIENZA", "exp.home"],
  ["MAISONS DU MONDE", "exp.home"], ["FERRAMENTA", "exp.home"], ["JYSK", "exp.home"], ["KASANOVA", "exp.home"], ["TIGER", "exp.home", 0.5],
  // tecnologia e formazione
  ["MEDIAWORLD", "exp.technology"], ["MEDIA WORLD", "exp.technology"], ["UNIEURO", "exp.technology"], ["EURONICS", "exp.technology"], ["TRONY", "exp.technology"],
  ["APPLE STORE", "exp.technology"], ["UNIVERSIT*", "exp.education"], ["UDEMY", "exp.education"], ["COURSERA", "exp.education"], ["TASSE UNIVERSITARIE", "exp.education"],
  // tasse, banca
  ["F24", "exp.taxes"], ["AGENZIA ENTRATE", "exp.taxes"], ["AGENZIA DELLE ENTRATE", "exp.taxes"], ["TARI", "exp.taxes"], ["IMU", "exp.taxes"],
  ["BOLLO", "exp.taxes"], ["PAGOPA", "exp.taxes", 0.55], ["MULTA", "exp.taxes"], ["CONTRAVVENZION*", "exp.taxes"], ["CANONE RAI", "exp.taxes"],
  ["COMMISSION*", "exp.financial_services"], ["CANONE", "exp.financial_services", 0.55], ["COSTO CARTA", "exp.financial_services"],
  ["SPESE TENUTA CONTO", "exp.financial_services"], ["COMPETENZE", "exp.financial_services", 0.55], ["INTERESSI PASSIVI", "exp.financial_services"],
  // viaggi
  ["BOOKING", "exp.travel"], ["RYANAIR", "exp.travel"], ["AIRBNB", "exp.travel"], ["HOTEL", "exp.travel"], ["EASYJET", "exp.travel"],
  ["WIZZ", "exp.travel"], ["WIZZAIR", "exp.travel"], ["VOLOTEA", "exp.travel"], ["ITA AIRWAYS", "exp.travel"], ["VUELING", "exp.travel"],
  ["LUFTHANSA", "exp.travel"], ["EXPEDIA", "exp.travel"], ["EDREAMS", "exp.travel"], ["B&B", "exp.travel"], ["OSTELLO", "exp.travel"],
  ["HOSTEL", "exp.travel"], ["RESORT", "exp.travel"], ["AGRITURISMO", "exp.travel", 0.55], ["TRAGHETT*", "exp.travel"], ["FLIXBUS", "exp.travel"],
  // regali, eventi, scommesse
  ["DONAZIONE", "exp.gifts"], ["BENEFICENZA", "exp.gifts"], ["FIORAIO", "exp.gifts"], ["BOMBONIER*", "exp.events"], ["MATRIMONIO", "exp.events", 0.55],
  ["SNAI", "exp.betting"], ["SISAL", "exp.betting", 0.55], ["BET365", "exp.betting"], ["LOTTOMATICA", "exp.betting", 0.55], ["GOLDBET", "exp.betting"],
  ["EUROBET", "exp.betting"], ["BETFAIR", "exp.betting"], ["PLANETWIN", "exp.betting"], ["BETFLAG", "exp.betting"],
  // entrate
  ["STIPENDIO", "inc.salary", 0.7], ["EMOLUMENTI", "inc.salary", 0.7], ["CEDOLINO", "inc.salary", 0.7], ["RETRIBUZIONE", "inc.salary", 0.66],
  ["BUSTA PAGA", "inc.salary", 0.7], ["INTERESSI", "inc.financial_income", 0.6], ["DIVIDEND*", "inc.financial_income", 0.66], ["CEDOLA", "inc.financial_income", 0.62],
  ["RIMBORSO IRPEF", "inc.tax_refund", 0.7], ["RIMBORSO FISCALE", "inc.tax_refund", 0.7], ["NASPI", "inc.public_support", 0.66], ["ASSEGNO UNICO", "inc.public_support", 0.7],
];
interface Kw { word: string; categoryId: string; weight: number; spec: number }
const KW_EXACT = new Map<string, Kw>();
const KW_PREFIX: Kw[] = [];
const KW_PHRASE: Kw[] = [];
for (const [p, categoryId, weight = 0.62] of KEYWORDS) {
  if (p.includes(" ")) KW_PHRASE.push({ word: p, categoryId, weight, spec: 3 + p.split(" ").length });
  else if (p.endsWith("*")) KW_PREFIX.push({ word: p.slice(0, -1), categoryId, weight, spec: 1 });
  else KW_EXACT.set(p, { word: p, categoryId, weight, spec: 2 });
}
KW_PHRASE.sort((a, b) => b.spec - a.spec);
const isKeyword = (w: string) => KW_EXACT.has(w) || KW_PREFIX.some((p) => w.length > p.word.length && w.startsWith(p.word));

const lower = (s: string) => s.toLowerCase();
/** Nome d'esempio nel motivo: quello scritto dal titolare ("=…") o l'esercente in maiuscole da titolo. */
const shownName = (ex: string) => (ex.startsWith("=") ? ex.slice(1) : prettyName(ex));
const dayNo = (iso: string) => Math.floor(Date.parse((iso || "1970-01-01") + "T00:00:00Z") / 86400000);
const MONTHS_S = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
const short = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS_S[Number(iso.slice(5, 7)) - 1] ?? ""}`;
const cents = (v: number) => Math.round(v * 100);

/** Varianti del nome del titolare: com'è scritto e con nome/cognome invertiti. */
function ownerVariants(names: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of names) {
    const n = norm(raw);
    if (n.length < 3) continue;
    out.add(n);
    const t = n.split(" ");
    if (t.length > 1) { out.add([...t.slice(1), t[0]].join(" ")); out.add([t[t.length - 1], ...t.slice(0, -1)].join(" ")); }
  }
  return [...out];
}

// ---------- motore ----------
type OKey = string; // "type|categoryId|counterparty"
const okey = (type: MovementType, categoryId: string, counterparty: string): OKey => `${type}|${categoryId}|${counterparty}`;
const parse = (k: OKey) => { const [type, categoryId, counterparty] = k.split("|"); return { type: type as MovementType, categoryId, counterparty }; };
interface Cand { o: OKey; conf: number; reason: string; basis: SuggestionBasis; pairId?: string }
interface Agg { w: number; n: number; ex: string }
const bump = (m: Map<OKey, Agg>, o: OKey, w: number, ex: string) => {
  const a = m.get(o);
  if (a) { a.w += w; a.n++; if (!a.ex && ex) a.ex = ex; } else m.set(o, { w, n: 1, ex });
};
/** Peso di un movimento classificato: a mano vale più di una regola o dell'importatore. */
const trust = (m: Movement) => (m.lock ? 1 : m.ruleStatus === "rule" ? 0.9 : m.ruleStatus === "import" || m.ruleStatus === "auto-match" ? 0.75 : 0);

/**
 * Costruisce il suggeritore. `movements` è l'archivio intero: impara da quelli già classificati
 * e risponde (null se non c'è un'idea abbastanza solida) per quelli che ne hanno bisogno.
 */
export function buildSuggester(movements: readonly Movement[], rules: readonly Rule[], categories: readonly Category[], opts: SuggestOptions = {}): (m: Movement) => Suggestion | null {
  const minConf = opts.minConfidence ?? 0.35;
  const validCat = new Map<string, Category>();
  for (const c of categories) if (c.status !== "inactive") validCat.set(c.id, c);

  // indici sui movimenti già classificati
  const byMerchant = new Map<string, Map<OKey, Agg>>(); // segno + esercente
  const byToken = new Map<string, { df: number; out: Map<OKey, Agg> }>(); // segno + parola
  const docs = { "+": 0, "-": 0 } as Record<string, number>;
  const byAmount = new Map<string, { dom: number; month: string; o: OKey }[]>(); // conto + importo in centesimi
  const byAbs = new Map<number, Movement[]>(); // importo assoluto in centesimi (giroconti)
  const accounts = new Set<string>(opts.accounts ?? []);

  for (const m of movements) {
    if (m.deletedAt) continue;
    accounts.add(m.account);
    const a = amountOf(m);
    const abs = Math.abs(cents(a));
    (byAbs.get(abs) ?? byAbs.set(abs, []).get(abs)!).push(m);
    const w = trust(m);
    if (!w || !m.type || m.splits.length || m.excluded) continue;
    if (needsCategory(m.type) && !m.categoryId) continue;
    const o = okey(m.type, needsCategory(m.type) ? m.categoryId : "", needsCategory(m.type) ? "" : m.counterparty || "");
    const sg = a < 0 ? "-" : "+";
    const desc = descOf(m), shown = m.corrected.description?.trim() || "";
    const keys = new Set([merchantKey(desc), merchantKey(m.description)]);
    for (const k of keys) {
      const mk = sg + k;
      bump(byMerchant.get(mk) ?? byMerchant.set(mk, new Map()).get(mk)!, o, w, shown ? "=" + shown : k);
    }
    const toks = new Set([...tokensOf(desc), ...(shown ? tokensOf(m.description) : [])]);
    if (toks.size) docs[sg]++;
    for (const t of toks) {
      const tk = sg + t;
      const e = byToken.get(tk) ?? byToken.set(tk, { df: 0, out: new Map() }).get(tk)!;
      e.df++;
      bump(e.out, o, w, shown ? "=" + shown : merchantKey(desc));
    }
    const d = dateOf(m);
    const ak = m.account + "|" + cents(a);
    (byAmount.get(ak) ?? byAmount.set(ak, []).get(ak)!).push({ dom: Number(d.slice(8, 10)), month: d.slice(0, 7), o });
  }

  const owners = ownerVariants(opts.ownerNames ?? []);
  const accNames = [...accounts].map((x) => ({ id: x, n: norm(x) })).filter((x) => x.n.length >= 4 && !["CASSA", "CONTANTI", "ALTRO CONTO"].includes(x.n))
    .map((x) => ({ ...x, re: new RegExp("(^|[^A-Z0-9])" + x.n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^A-Z0-9])") }));
  const cash = [...accounts].find((x) => /^(CASSA|CONTANTI|PORTAFOGLIO)\b/.test(norm(x)));
  const activeRules = rules.filter((r) => r.active && r.type && norm(r.contains)).map((r) => ({ r, n: norm(r.contains) }));

  /** Tipo e categoria accettabili per questo movimento. */
  const okFor = (m: Movement, o: OKey): boolean => {
    const { type, categoryId } = parse(o);
    if (!type) return false;
    if (m.type && type !== m.type) return false; // tipo già scelto: si suggerisce solo la categoria
    if (needsCategory(type)) {
      const c = validCat.get(categoryId);
      if (!c) return false;
      if (c.direction !== (type === "income" ? "income" : "expense")) return false;
    }
    return true;
  };

  const fromMerchant = (m: Movement, sg: string, out: Cand[]) => {
    const seen = new Set<string>();
    for (const k of [merchantKey(descOf(m)), merchantKey(m.description)]) {
      if (seen.has(k)) continue;
      seen.add(k);
      const agg = byMerchant.get(sg + k);
      if (!agg) continue;
      let tot = 0, best: [OKey, Agg] | null = null;
      for (const [o, x] of agg) { if (!okFor(m, o)) continue; tot += x.w; if (!best || x.w > best[1].w) best = [o, x]; }
      if (!best) continue;
      const share = best[1].w / tot, n = best[1].n;
      if (share <= 0.5) continue; // serve una maggioranza vera
      const conf = Math.min(0.97, share * (1 - 0.3 / n));
      const name = shownName(best[1].ex);
      const reason = n === 1 ? `Come l'altro movimento da «${name}»` : `Come gli altri ${n} movimenti da «${name}»`;
      out.push({ o: best[0], conf, reason, basis: "merchant" });
    }
  };

  const fromTokens = (m: Movement, sg: string, out: Cand[]) => {
    const toks = tokensOf(descOf(m));
    if (!toks.length) return;
    const N = docs[sg] || 0;
    if (!N) return;
    const wunk = 0.5 * Math.log(1 + N); // parola mai vista: incertezza, ma non quanto una parola rara
    let total = 0, known = 0;
    const score = new Map<OKey, number>();
    const why = new Map<OKey, { v: number; ex: string }>();
    for (const t of toks) {
      const e = byToken.get(sg + t);
      // parola mai vista: incertezza; se è una parola del dizionario (es. «farmacia») pesa del tutto
      if (!e) { total += isKeyword(t) ? 2 * wunk : wunk; continue; }
      const w = Math.log(1 + N / e.df);
      total += w;
      known += w;
      let sum = 0;
      for (const x of e.out.values()) sum += x.w;
      for (const [o, x] of e.out) {
        if (!okFor(m, o)) continue;
        const v = (w * x.w) / sum;
        score.set(o, (score.get(o) ?? 0) + v);
        const y = why.get(o);
        if (!y || v > y.v) why.set(o, { v, ex: x.ex });
      }
    }
    if (!known) return;
    let best: OKey | null = null, bs = 0;
    for (const [o, v] of score) if (v > bs) { bs = v; best = o; }
    if (!best) return;
    const purity = bs / known, coverage = known / total;
    if (purity < 0.6 || coverage < 0.3) return;
    out.push({ o: best, conf: Math.min(0.85, 0.88 * purity * Math.sqrt(coverage)), reason: `Simile a «${shownName(why.get(best)!.ex)}»`, basis: "similar" });
  };

  const fromAmount = (m: Movement, out: Cand[]) => {
    const list = byAmount.get(m.account + "|" + cents(amountOf(m)));
    if (!list || list.length < 2) return;
    const d = dateOf(m), dom = Number(d.slice(8, 10)), mon = d.slice(0, 7);
    const months = new Map<OKey, Set<string>>();
    let all = 0;
    for (const x of list) {
      if (x.month === mon) continue;
      const diff = Math.abs(x.dom - dom);
      if (Math.min(diff, 31 - diff) > 3 || !okFor(m, x.o)) continue;
      all++;
      (months.get(x.o) ?? months.set(x.o, new Set()).get(x.o)!).add(x.month);
    }
    let best: [OKey, number] | null = null;
    for (const [o, s] of months) if (!best || s.size > best[1]) best = [o, s.size];
    if (!best || best[1] < 2) return;
    const share = best[1] / Math.max(all, best[1]);
    if (share < 0.75) return;
    out.push({ o: best[0], conf: Math.min(0.86, (0.62 + 0.06 * (best[1] - 2)) * share), reason: `Stesso importo e giorno dei ${best[1]} mesi scorsi`, basis: "recurring" });
  };

  const fromKeywords = (m: Movement, sg: string, out: Cand[]) => {
    const words = split(descOf(m));
    if (!words.length) return;
    const line = " " + words.join(" ") + " ";
    const hits: Kw[] = [];
    for (const k of KW_PHRASE) if (line.includes(" " + k.word + " ")) hits.push(k);
    for (const w of words) {
      const e = KW_EXACT.get(w);
      if (e) hits.push(e);
      for (const p of KW_PREFIX) if (w.length > p.word.length && w.startsWith(p.word)) hits.push({ ...p, word: w });
    }
    const usable = hits.filter((k) => (k.categoryId.startsWith("inc.") ? sg === "+" : sg === "-"));
    if (usable.length) {
      usable.sort((a, b) => b.spec - a.spec || b.weight - a.weight);
      const top = usable[0];
      const rival = usable.some((k) => k.categoryId !== top.categoryId && k.spec === top.spec && k.weight >= top.weight - 0.05);
      const type: MovementType = top.categoryId.startsWith("inc.") ? "income" : "expense";
      const o = okey(type, top.categoryId, "");
      if (okFor(m, o)) out.push({ o, conf: top.weight - (rival ? 0.12 : 0), reason: `Parola chiave «${lower(top.word)}»`, basis: "keyword" });
    }
    // testi delle regole che non si sono applicate (altro conto, regole in conflitto…)
    const nd = norm(descOf(m)), a = amountOf(m);
    for (const { r, n } of activeRules) {
      if (!nd.includes(n)) continue;
      if ((r.sign === "+" && !(a > 0)) || (r.sign === "-" && !(a < 0))) continue;
      const o = okey(r.type, needsCategory(r.type) ? r.categoryId : "", needsCategory(r.type) ? "" : r.counterparty || "");
      if (!okFor(m, o)) continue;
      out.push({ o, conf: r.account && norm(r.account) !== norm(m.account) ? 0.6 : 0.66, reason: `Come la regola «${lower(r.contains)}»`, basis: "keyword" });
    }
  };

  const fromTransfer = (m: Movement, out: Cand[]) => {
    if (m.type) return; // entrata/uscita già scelta: non lo si trasforma in giroconto
    const a = amountOf(m);
    if (!a) return;
    const type: MovementType = a < 0 ? "transfer_out" : "transfer_in";
    const twin: MovementType = a < 0 ? "transfer_in" : "transfer_out";
    const nd = norm(descOf(m));
    const words = /\b(GIROCONTO|GIRO CONTO|GIROFONDI|GIRO FONDI)\b/.test(nd);
    const soft = /\b(RICARICA|TRASFERIMENTO|TOP ?UP|TOPUP|BONIFICO|PAGAMENTO DA|PRELIEVO|VERSAMENTO)\b/.test(nd);
    const owner = owners.some((v) => nd.includes(v));
    const named = accNames.find((x) => x.id !== m.account && x.re.test(nd));
    // gemello: importo opposto su un altro conto entro 4 giorni, non ancora classificato come spesa/entrata vera
    const t = dayNo(dateOf(m));
    let pair: Movement | null = null, pairs = 0, strong = false;
    for (const x of byAbs.get(Math.abs(cents(a))) ?? []) {
      if (x.id === m.id || x.account === m.account || x.deletedAt || x.matchedTo) continue;
      if (Math.abs(amountOf(x) + a) >= 0.005 || Math.abs(dayNo(dateOf(x)) - t) > 4) continue;
      if (needsCategory(x.type) && x.categoryId) continue; // è una spesa o un'entrata vera
      if (x.type && x.type !== twin && !needsCategory(x.type)) continue;
      const s = x.type === twin;
      if (!pair || (s && !strong) || (s === strong && Math.abs(dayNo(dateOf(x)) - t) < Math.abs(dayNo(dateOf(pair)) - t))) { pair = x; strong = s; }
      pairs++;
    }
    if (pair && (!named || named.id === pair.account)) {
      const base = strong ? 0.88 : words || owner || soft ? 0.74 : 0.55;
      const conf = base - (pairs > 1 ? 0.1 : 0);
      const verb = a < 0 ? "Entrata uguale su" : "Uscita uguale da";
      out.push({ o: okey(type, "", pair.account), conf, reason: `${verb} ${pair.account} il ${short(dateOf(pair))}`, basis: "transfer", pairId: pair.id });
      return;
    }
    if (cash && cash !== m.account && a < 0 && /\b(PRELIEVO|PRELEVAMENTO)\b/.test(nd)) {
      out.push({ o: okey(type, "", cash), conf: 0.64, reason: "Prelievo di contanti", basis: "transfer" });
      return;
    }
    if (words || ((soft || owner) && (owner || named))) {
      const conf = words && (owner || named) ? 0.72 : owner && soft ? 0.68 : named && soft ? 0.66 : words ? 0.6 : 0.5;
      const reason = owner ? "Movimento a tuo nome tra i tuoi conti" : named ? `Sembra un giroconto con ${named.id}` : "Parola chiave «giroconto»";
      out.push({ o: okey(type, "", named?.id ?? ""), conf, reason, basis: "transfer" });
    }
  };

  return (m: Movement): Suggestion | null => {
    if (!needsSuggestion(m)) return null;
    const a = amountOf(m);
    if (!Number.isFinite(a) || a === 0) return null;
    const sg = a < 0 ? "-" : "+";
    const cands: Cand[] = [];
    fromMerchant(m, sg, cands);
    fromTokens(m, sg, cands);
    fromAmount(m, cands);
    fromKeywords(m, sg, cands);
    fromTransfer(m, cands);
    if (!cands.length) return null;
    // stessa proposta da più fonti: un po' più di fiducia; si tiene il motivo più forte
    const by = new Map<OKey, { best: Cand; n: number }>();
    for (const c of cands) {
      const x = by.get(c.o);
      if (!x) by.set(c.o, { best: c, n: 1 });
      else { x.n++; if (c.conf > x.best.conf) x.best = c; }
    }
    let win: { best: Cand; n: number; conf: number } | null = null;
    for (const x of by.values()) {
      const conf = Math.min(0.98, x.best.conf + 0.04 * (x.n - 1));
      if (!win || conf > win.conf) win = { ...x, conf };
    }
    if (!win || win.conf < minConf) return null;
    const { type, categoryId, counterparty } = parse(win.best.o);
    const s: Suggestion = { type, categoryId, confidence: Math.round(win.conf * 100) / 100, reason: win.best.reason, basis: win.best.basis };
    if (!needsCategory(type) && counterparty) s.counterparty = counterparty;
    if (win.best.pairId) s.pairId = win.best.pairId;
    return s;
  };
}

/** Testo breve della proposta: «Ristorazione», «Giroconto → Revolut», «Anticipo pagato · Luca». */
export function suggestionLabel(s: Pick<Suggestion, "type" | "categoryId" | "counterparty">, categories: ReadonlyMap<string, Pick<Category, "label">>, typeLabel: Readonly<Record<string, string>>): string {
  if (needsCategory(s.type)) return categories.get(s.categoryId)?.label ?? typeLabel[s.type] ?? s.type;
  if (isTransfer(s.type)) return s.counterparty ? `Giroconto ${s.type === "transfer_out" ? "→" : "←"} ${s.counterparty}` : typeLabel[s.type];
  return s.counterparty ? `${typeLabel[s.type]} · ${s.counterparty}` : typeLabel[s.type];
}
