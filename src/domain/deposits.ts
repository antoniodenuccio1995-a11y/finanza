// Conti deposito / vincolati senza estratto conto (es. Tinaba: si scaricano solo i movimenti del
// conto, non del deposito). L'app ricostruisce il conto deposito dai movimenti del conto principale:
//  - la sottoscrizione ("Nuova sottoscrizione" nei Conti deposito) diventa un giroconto verso
//    "<conto> Conto deposito", e il conto viene creato se manca (tipo "deposit");
//  - ogni giroconto (o quota di giroconto, es. il capitale del rientro) verso un conto deposito
//    genera il movimento gemello sul conto deposito, con id fisso "gen:<id>[:<quota>]":
//    è lo stesso su tutti i dispositivi, così la sincronizzazione non crea doppioni;
//  - i gemelli seguono l'originale: se cambia si aggiornano, se sparisce spariscono.
// Funzione pura sull'istantanea (testata in tests/deposits.test.ts).
import type { Account, Movement, MovementType, Snapshot } from "./types.ts";
import { amountOf, dateOf, descOf, norm } from "./movement.ts";
import { isTransfer } from "./categories.ts";

/** Nome del conto deposito collegato a un conto (lo stesso usato dall'importatore Tinaba). */
export const depositNameFor = (account: string) => `${account} Conto deposito`;
const looksDeposit = (name: string) => /CONTO DEPOSITO|CONTI DEPOSITO|VINCOLAT|DEPOSITO VINCOL/.test(norm(name));

/** Sottoscrizione di un conto deposito/vincolo vista dall'estratto del conto principale. */
export function isDepositSubscription(m: Pick<Movement, "description" | "sourceType" | "sourceCategory"> & { amount: number }): boolean {
  if (!(m.amount < 0)) return false;
  const d = norm(m.description), ctx = norm(m.sourceType) + " " + norm(m.sourceCategory) + " " + d;
  return /SOTTOSCRIZIONE|APERTURA VINCOLO|NUOVO VINCOLO|COSTITUZIONE VINCOLO/.test(d) && /DEPOSITO|VINCOL/.test(ctx);
}

const flip = (t: MovementType): MovementType => (t === "transfer_out" ? "transfer_in" : "transfer_out");

interface Want { id: string; from: string; account: string; date: string; amount: number; type: MovementType; counterparty: string; description: string; currency: string; pairWith: string | null }

/**
 * Sistema i conti deposito sull'istantanea (sul posto). Restituisce true se ha cambiato qualcosa.
 * Da chiamare dopo ogni modifica ai movimenti (lo fa lo store).
 */
export function syncDeposits(s: Snapshot): boolean {
  let changed = false;
  const accounts = new Map(s.accounts.map((a) => [norm(a.id), a]));
  const addAccount = (name: string): Account => {
    const a: Account = { id: name, name, kind: "deposit", color: "#2e9e4f", initialBalance: 0, initialDate: "", archived: false };
    s.accounts.push(a); accounts.set(norm(name), a); changed = true;
    return a;
  };

  // 1. sottoscrizioni → giroconto verso il conto deposito. Non si toccano quelle classificate a mano
  //    (bloccate) o da una regola del titolare; quelle classificate dall'app sì.
  for (const m of s.movements) {
    if (m.generatedFrom || m.deletedAt || m.lock || m.splits.length || m.ruleStatus === "rule") continue;
    if (m.type === "transfer_out" && m.counterparty) continue;
    if (!isDepositSubscription({ ...m, amount: amountOf(m) })) continue;
    m.type = "transfer_out"; m.counterparty = depositNameFor(m.account); m.categoryId = ""; m.ruleStatus = "import";
    changed = true;
  }

  // 2. giroconti verso conti deposito: conto creato se manca, gemello voluto
  const depositOf = (name: string): Account | null => {
    if (!name) return null;
    const a = accounts.get(norm(name));
    if (a) return a.kind === "deposit" ? a : null;
    return looksDeposit(name) ? addAccount(name.trim()) : null;
  };
  const want = new Map<string, Want>();
  for (const m of s.movements) {
    if (m.generatedFrom || m.deletedAt || m.excluded) continue;
    const date = dateOf(m), desc = descOf(m);
    if (m.splits.length) {
      for (const q of m.splits) {
        if (!isTransfer(q.type)) continue;
        const dep = depositOf(q.counterparty);
        if (!dep || norm(dep.id) === norm(m.account)) continue;
        const id = `gen:${m.id}:${q.id}`;
        want.set(id, { id, from: `${m.id}:${q.id}`, account: dep.id, date, amount: -Number(q.amount), type: flip(q.type), counterparty: m.account, description: twinText(q.type, m.account, q.description || desc), currency: m.currency, pairWith: null });
      }
    } else if (isTransfer(m.type)) {
      const dep = depositOf(m.counterparty);
      if (!dep || norm(dep.id) === norm(m.account)) continue;
      const id = `gen:${m.id}`;
      want.set(id, { id, from: m.id, account: dep.id, date, amount: -amountOf(m), type: flip(m.type), counterparty: m.account, description: twinText(m.type, m.account, desc), currency: m.currency, pairWith: m.id });
    }
  }

  // 3. gemelli: aggiorna, crea, togli quelli che non servono più
  const have = new Map<string, Movement>();
  const keep: Movement[] = [];
  for (const m of s.movements) {
    if (m.generatedFrom && !want.has(m.id)) { changed = true; continue; }
    if (m.generatedFrom) have.set(m.id, m);
    keep.push(m);
  }
  if (keep.length !== s.movements.length) s.movements = keep;
  const byId = new Map(s.movements.map((m) => [m.id, m]));
  for (const w of want.values()) {
    let t = have.get(w.id);
    if (!t) {
      t = {
        id: w.id, account: w.account, date: w.date, dateTime: "", valueDate: "", description: w.description, amount: w.amount, currency: w.currency,
        externalId: "", sourceType: "Creato dall'app", sourceCategory: "", raw: {}, type: w.type, categoryId: "", counterparty: w.counterparty,
        note: "", tags: [], project: "", lock: true, ruleStatus: "import", ruleId: "", matchedTo: w.pairWith, manualMatch: !!w.pairWith,
        splits: [], corrected: {}, inputIssue: "", importId: "auto", signature: w.id, deletedAt: null, excluded: false, deferredWallet: false, generatedFrom: w.from,
      };
      s.movements.push(t); byId.set(t.id, t); changed = true;
    } else {
      const patch: Partial<Movement> = { account: w.account, date: w.date, description: w.description, amount: w.amount, currency: w.currency, type: w.type, counterparty: w.counterparty, matchedTo: w.pairWith, manualMatch: !!w.pairWith, deletedAt: null, lock: true, generatedFrom: w.from };
      for (const [k, v] of Object.entries(patch) as [keyof Movement, unknown][]) {
        if (t[k] !== v) { (t as unknown as Record<string, unknown>)[k] = v; changed = true; }
      }
      if (Object.keys(t.corrected).length || t.splits.length) { t.corrected = {}; t.splits = []; changed = true; }
    }
    // l'originale (giroconto intero) resta collegato al suo gemello
    if (w.pairWith) {
      const src = byId.get(w.pairWith);
      if (src && (src.matchedTo !== w.id || !src.manualMatch)) { src.matchedTo = w.id; src.manualMatch = true; changed = true; }
    }
  }
  // originali che puntavano a un gemello che non c'è più: si sganciano
  for (const m of s.movements) {
    if (m.matchedTo?.startsWith("gen:") && !m.generatedFrom && !want.has(m.matchedTo)) { m.matchedTo = null; m.manualMatch = false; changed = true; }
  }
  return changed;
}

function twinText(type: MovementType, account: string, desc: string): string {
  const what = type === "transfer_out" ? `Versamento da ${account}` : `Rientro verso ${account}`;
  return `${what} · ${desc}`.slice(0, 160);
}

/** Vero se il movimento è un gemello creato dall'app. */
export const isGenerated = (m: Pick<Movement, "generatedFrom">) => !!m.generatedFrom;
/** Id del movimento originale di un gemello. */
export const sourceIdOf = (m: Pick<Movement, "generatedFrom">) => (m.generatedFrom ?? "").split(":")[0];
