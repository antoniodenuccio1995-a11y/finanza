// Azioni della pagina Movimenti: suggerimenti (stellina dorata), nome corretto,
// operazioni su più movimenti. Ogni azione restituisce un "annulla" per il toast.
import type { Movement, MovementType } from "../domain/types.ts";
import { descOf, norm } from "../domain/movement.ts";
import { rematchTransfers } from "../domain/classify.ts";
import { isTransfer, needsCategory } from "../domain/categories.ts";
import { buildSuggester, needsSuggestion, type Suggestion } from "../domain/suggest.ts";
import { byId, catById, getSnap, memo, mutate } from "./store.ts";

export interface Done { count: number; undo: () => void }

// ---------- suggerimenti ----------
/** Suggerimenti per tutti i movimenti che ne hanno bisogno, ricalcolati solo quando i dati cambiano. */
export const suggestions = (): Map<string, Suggestion> => memo("mv.suggest", () => {
  const s = getSnap();
  const fn = buildSuggester(s.movements, s.rules, s.categories, { ownerNames: s.settings.ownerNames, accounts: s.accounts.map((a) => a.id) });
  const out = new Map<string, Suggestion>();
  for (const m of s.movements) if (needsSuggestion(m)) { const x = fn(m); if (x) out.set(m.id, x); }
  return out;
});
export const suggestionFor = (id: string): Suggestion | null => suggestions().get(id) ?? null;

/** Testo in cui cercare per ogni movimento (nome corretto e originale, conto, categoria, controparte, nota), una volta per versione. */
export const searchIndex = (): Map<string, string> => memo("mv.search", () => {
  const cats = catById(), out = new Map<string, string>();
  for (const m of getSnap().movements) {
    const d = descOf(m);
    out.set(m.id, norm([d, d === m.description ? "" : m.description, m.account, cats.get(m.categoryId)?.label ?? "", m.counterparty, m.note].join(" ")));
  }
  return out;
});

// campi toccati dalle azioni, salvati per poterle annullare
type Saved = Pick<Movement, "type" | "categoryId" | "counterparty" | "lock" | "ruleStatus" | "ruleId" | "deletedAt" | "corrected" | "matchedTo" | "manualMatch">;
const save = (m: Movement): Saved => ({ type: m.type, categoryId: m.categoryId, counterparty: m.counterparty, lock: m.lock, ruleStatus: m.ruleStatus, ruleId: m.ruleId,
  deletedAt: m.deletedAt, corrected: { ...m.corrected }, matchedTo: m.matchedTo, manualMatch: m.manualMatch });
function track(ids: Iterable<string>): () => void {
  const want = new Set(ids), before = new Map<string, Saved>();
  for (const m of getSnap().movements) if (want.has(m.id)) before.set(m.id, save(m));
  return () => mutate((s) => {
    for (const m of s.movements) { const b = before.get(m.id); if (b) Object.assign(m, b, { corrected: { ...b.corrected } }); }
    rematchTransfers(s.movements);
  });
}
const lockIt = (m: Movement) => { m.lock = true; if (m.ruleStatus === "ambiguous") m.ruleStatus = ""; };

/** Accetta il suggerimento di un movimento. null se non c'è (più) un suggerimento. */
export function acceptSuggestion(id: string): Done | null {
  const r = acceptSuggestions([id]);
  return r.count ? r : null;
}

/** Accetta i suggerimenti di più movimenti in un colpo solo (un solo salvataggio). */
export function acceptSuggestions(ids: readonly string[]): Done {
  const all = suggestions();
  const todo = new Map<string, Suggestion>();
  for (const id of ids) { const x = all.get(id); if (x) todo.set(id, x); }
  // giroconto riconosciuto dal gemello: se il gemello non ha ancora un tipo, lo si classifica insieme (specchiato)
  const ix = byId();
  for (const [id, x] of [...todo]) {
    if (!x.pairId || todo.has(x.pairId) || !isTransfer(x.type)) continue;
    const me = ix.get(id), tw = ix.get(x.pairId);
    if (!me || !tw || tw.type || !needsSuggestion(tw)) continue;
    todo.set(tw.id, { ...x, type: x.type === "transfer_out" ? "transfer_in" : "transfer_out", counterparty: me.account, pairId: id });
  }
  if (!todo.size) return { count: 0, undo: () => {} };
  const undo = track(todo.keys());
  let transfers = false;
  mutate((s) => {
    for (const m of s.movements) {
      const x = todo.get(m.id);
      if (!x) continue;
      m.type = x.type;
      m.categoryId = needsCategory(x.type) ? x.categoryId : "";
      if (!needsCategory(x.type)) m.counterparty = x.counterparty ?? "";
      lockIt(m);
      if (isTransfer(x.type)) transfers = true;
    }
    if (transfers) rematchTransfers(s.movements);
  });
  return { count: [...todo.keys()].filter((id) => ids.includes(id)).length, undo };
}

// ---------- nome ----------
/** Quanti movimenti hanno ogni descrizione originale della banca (normalizzata). */
const descCounts = () => memo("mv.desccount", () => {
  const out = new Map<string, number>();
  for (const m of getSnap().movements) if (!m.deletedAt) { const k = norm(m.description); out.set(k, (out.get(k) ?? 0) + 1); }
  return out;
});
/** Altri movimenti (non nel cestino) con la stessa descrizione originale di questo. */
export function sameDescriptionCount(id: string): number {
  const m = byId().get(id);
  if (!m) return 0;
  const n = descCounts().get(norm(m.description)) ?? 0;
  return Math.max(0, n - (m.deletedAt ? 0 : 1));
}

/**
 * Rinomina: il testo scritto va in corrected.description, la descrizione della banca resta intatta.
 * Testo vuoto (o uguale all'originale) = torna al nome della banca. Con `alsoSameDescription`
 * vale anche per gli altri movimenti con la stessa descrizione originale.
 */
export function renameMovement(id: string, title: string, alsoSameDescription = false): Done {
  const s0 = getSnap(), m0 = s0.movements.find((x) => x.id === id);
  if (!m0) return { count: 0, undo: () => {} };
  const t = title.trim().replace(/\s+/g, " ");
  const key = norm(m0.description);
  const ids = alsoSameDescription ? s0.movements.filter((x) => x.id === id || (!x.deletedAt && norm(x.description) === key)).map((x) => x.id) : [id];
  const want = new Set(ids);
  const undo = track(ids);
  mutate((s) => {
    for (const m of s.movements) {
      if (!want.has(m.id)) continue;
      const c = { ...m.corrected };
      if (!t || t === m.description) delete c.description; else c.description = t;
      m.corrected = c;
    }
  });
  return { count: ids.length, undo };
}

// ---------- operazioni su più movimenti ----------
/** Categoria a più movimenti. Il tipo segue la categoria se mancava o non era compatibile. Salta i movimenti divisi in quote. */
export function bulkSetCategory(ids: readonly string[], categoryId: string): Done & { skipped: number } {
  const want = new Set(ids);
  const s0 = getSnap();
  const ok = s0.movements.filter((m) => want.has(m.id) && !m.splits.length).map((m) => m.id);
  const skipped = want.size - ok.length;
  if (!ok.length) return { count: 0, skipped, undo: () => {} };
  const set = new Set(ok), undo = track(ok);
  const dir: MovementType = categoryId.startsWith("inc.") ? "income" : "expense";
  mutate((s) => {
    let tr = false;
    for (const m of s.movements) {
      if (!set.has(m.id)) continue;
      if (categoryId && (!needsCategory(m.type) || m.type !== dir)) { if (isTransfer(m.type)) tr = true; m.type = dir; m.counterparty = ""; }
      m.categoryId = categoryId;
      lockIt(m);
    }
    if (tr) rematchTransfers(s.movements);
  });
  return { count: ok.length, skipped, undo };
}

/** Tipo a più movimenti: la categoria resta solo se è ancora compatibile. */
export function bulkSetType(ids: readonly string[], type: MovementType): Done {
  const set = new Set(ids);
  const undo = track(ids);
  let n = 0;
  mutate((s) => {
    for (const m of s.movements) {
      if (!set.has(m.id)) continue;
      n++;
      m.type = type;
      if (!needsCategory(type) || (m.categoryId && m.categoryId.startsWith("inc.") !== (type === "income"))) m.categoryId = "";
      if (needsCategory(type)) m.counterparty = "";
      // "Da classificare": si torna al giro automatico (regole e suggerimenti), non si blocca
      if (type) lockIt(m); else { m.lock = false; m.ruleStatus = ""; m.ruleId = ""; }
    }
    rematchTransfers(s.movements);
  });
  return { count: n, undo };
}

/** Sposta nel cestino (o ripristina con on = false) più movimenti. */
export function bulkTrash(ids: readonly string[], on = true): Done {
  const set = new Set(ids);
  const undo = track(ids);
  const at = new Date().toISOString();
  let n = 0;
  mutate((s) => {
    for (const m of s.movements) if (set.has(m.id)) { m.deletedAt = on ? at : null; n++; }
    rematchTransfers(s.movements);
  });
  return { count: n, undo };
}
