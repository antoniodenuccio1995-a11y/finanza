import { describe, expect, it } from "vitest";
import { makeMovement } from "../src/domain/movement.ts";
import { defaultCategories } from "../src/domain/categories.ts";
import { buildSuggester, needsSuggestion, suggestionLabel, tokensOf } from "../src/domain/suggest.ts";
import { cleanTitle, initialsOf, prettyName, titleOf } from "../src/domain/naming.ts";
import type { Movement, MovementType, Rule } from "../src/domain/types.ts";

// Dati inventati: nessun nome, descrizione o importo reale.
const cats = defaultCategories();
const mv = (p: Partial<Movement> & { description: string; amount: number }) =>
  makeMovement({ account: "Banca Test", date: "2026-10-10", ...p });
/** Movimento già classificato dal titolare (a mano). */
const done = (description: string, amount: number, type: MovementType, categoryId = "", extra: Partial<Movement> = {}) =>
  mv({ description, amount, type, categoryId, lock: true, ...extra });
const todo = (description: string, amount: number, extra: Partial<Movement> = {}) => mv({ description, amount, ...extra });
const sugg = (all: Movement[], opts = {}, rules: Rule[] = []) => buildSuggester(all, rules, cats, opts);

describe("chi ha bisogno di un suggerimento", () => {
  it("solo i movimenti da classificare, non bloccati e non nel cestino", () => {
    expect(needsSuggestion(todo("NEGOZIO TEST", -5))).toBe(true);
    expect(needsSuggestion(todo("NEGOZIO TEST", -5, { type: "expense" }))).toBe(true);
    expect(needsSuggestion(done("NEGOZIO TEST", -5, "expense", "exp.other"))).toBe(false);
    // bloccato a mano ma ancora senza categoria: il tipo scelto si rispetta, la categoria si suggerisce
    expect(needsSuggestion(todo("NEGOZIO TEST", -5, { type: "expense", lock: true }))).toBe(true);
    expect(needsSuggestion(todo("NEGOZIO TEST", -5, { deletedAt: "2026-10-11T00:00:00Z" }))).toBe(false);
    expect(needsSuggestion(todo("NEGOZIO TEST", -5, { type: "transfer_out" }))).toBe(false);
    expect(needsSuggestion(todo("NEGOZIO TEST", -5, { type: "expense", deferredWallet: true }))).toBe(false);
  });
  it("non suggerisce mai per un movimento già classificato", () => {
    const a = done("TRATTORIA TEST", -20, "expense", "exp.dining");
    const b = done("TRATTORIA TEST", -22, "expense", "exp.dining");
    expect(sugg([a, b])(a)).toBeNull();
  });
});

describe("stesso esercente", () => {
  it("propone la categoria della maggioranza con il numero di movimenti", () => {
    const hist = [1, 2, 3].map((i) => done(`POS ${1000 + i} TRATTORIA TEST 0${i}/10`, -20 - i, "expense", "exp.dining"));
    const q = todo("POS 4471 TRATTORIA TEST 05/11", -18);
    const s = sugg([...hist, q])(q)!;
    expect(s).toMatchObject({ type: "expense", categoryId: "exp.dining", basis: "merchant" });
    expect(s.reason).toContain("altri 3 movimenti");
    expect(s.confidence).toBeGreaterThan(0.8);
  });
  it("con una storia mista la fiducia scende; senza maggioranza non sceglie l'esercente", () => {
    const mixed = [done("NEGOZIO TEST", -10, "expense", "exp.home"), done("NEGOZIO TEST", -11, "expense", "exp.home"), done("NEGOZIO TEST", -12, "expense", "exp.gifts")];
    const q = todo("NEGOZIO TEST", -9);
    const s = sugg([...mixed, q])(q)!;
    expect(s.categoryId).toBe("exp.home");
    expect(s.confidence).toBeLessThan(0.7);
    const tie = [done("NEGOZIO PROVA", -10, "expense", "exp.home"), done("NEGOZIO PROVA", -12, "expense", "exp.gifts")];
    const q2 = todo("NEGOZIO PROVA", -9);
    expect(sugg([...tie, q2])(q2)?.basis).not.toBe("merchant");
  });
  it("conta il segno: un accredito non eredita la categoria delle uscite", () => {
    const hist = [done("NEGOZIO TEST", -10, "expense", "exp.home"), done("NEGOZIO TEST", -12, "expense", "exp.home")];
    const q = todo("NEGOZIO TEST", 10);
    expect(sugg([...hist, q])(q)?.categoryId ?? "").not.toBe("exp.home");
  });
  it("rispetta il tipo già scelto (solo categorie compatibili)", () => {
    const hist = [done("SERVIZIO TEST", 30, "refund_in", "", { counterparty: "MARIO ROSSI" }), done("SERVIZIO TEST", 31, "refund_in", "", { counterparty: "MARIO ROSSI" })];
    const q = todo("SERVIZIO TEST", 30, { type: "income" });
    const s = sugg([...hist, q])(q);
    expect(s === null || s.type === "income").toBe(true);
  });
  it("impara anche dal nome corretto a mano e lo usa nel motivo", () => {
    const h = [done("SUMUP *XK29 4471", -15, "expense", "exp.dining", { corrected: { description: "Chiosco Test" } }), done("SUMUP *XK29 4471", -12, "expense", "exp.dining", { corrected: { description: "Chiosco Test" } })];
    const q = todo("SUMUP *XK29 4471", -10);
    const s = sugg([...h, q])(q)!;
    expect(s.categoryId).toBe("exp.dining");
    expect(s.reason).toContain("Chiosco Test");
  });
  it("include controparte per anticipi e rimborsi", () => {
    const h = [done("CENA ANTICIPATA TEST", -30, "advance_out", "", { counterparty: "MARIO ROSSI" }), done("CENA ANTICIPATA TEST", -40, "advance_out", "", { counterparty: "MARIO ROSSI" })];
    const q = todo("CENA ANTICIPATA TEST", -35);
    expect(sugg([...h, q])(q)).toMatchObject({ type: "advance_out", counterparty: "MARIO ROSSI" });
  });
});

describe("parole in comune", () => {
  it("ignora numeri, date e parole di servizio della banca", () => {
    expect(tokensOf("PAGAMENTO POS 12/03/2026 ORE 12:30 CARTA 4471 NEGOZIO TEST SRL")).toEqual(["NEGOZIO", "TEST"]);
  });
  it("trova la categoria di descrizioni simili anche se l'esercente non coincide", () => {
    const h = [
      done("ALFAMARKET QUARTIERE NORD", -20, "expense", "exp.groceries"), done("ALFAMARKET QUARTIERE SUD", -22, "expense", "exp.groceries"),
      done("ALFAMARKET STAZIONE", -25, "expense", "exp.groceries"), done("OFFICINA BETA RIPARAZIONI", -200, "expense", "exp.vehicle"),
    ];
    const q = todo("SUMUP *ALFAMARKET CENTRO", -19);
    const s = sugg([...h, q])(q)!;
    expect(s).toMatchObject({ categoryId: "exp.groceries", basis: "similar" });
    expect(s.reason).toMatch(/^Simile a «/);
  });
});

describe("dizionario di parole chiave", () => {
  const one = (d: string, a = -12) => { const q = todo(d, a); return sugg([q])(q); };
  it("riconosce categorie comuni", () => {
    expect(one("FARMACIA COMUNALE TEST")).toMatchObject({ categoryId: "exp.health", basis: "keyword", reason: "Parola chiave «farmacia»" });
    expect(one("PIZZERIA TEST")).toMatchObject({ categoryId: "exp.dining" });
    expect(one("CONAD TEST")).toMatchObject({ categoryId: "exp.groceries" });
    expect(one("PAGAMENTO F24 AGENZIA ENTRATE")).toMatchObject({ categoryId: "exp.taxes" });
    expect(one("ENI STATION TEST")).toMatchObject({ categoryId: "exp.mobility" });
    expect(one("ENI PLENITUDE BOLLETTA")).toMatchObject({ categoryId: "exp.utilities" });
    expect(one("COSTO CARTA MENSILE")).toMatchObject({ categoryId: "exp.financial_services" });
    expect(one("LEROY MERLIN TEST")).toMatchObject({ categoryId: "exp.home" });
    expect(one("RYANAIR TEST")).toMatchObject({ categoryId: "exp.travel" });
    expect(one("STIPENDIO ACME TEST", 1500)).toMatchObject({ type: "income", categoryId: "inc.salary" });
  });
  it("le parole intere non scattano dentro altre parole", () => {
    expect(one("BARBIERE TEST")?.categoryId).toBe("exp.personal_care");
    expect(one("CARENI TEST")).toBeNull();
  });
  it("una parola di spesa su un accredito non diventa una spesa", () => {
    expect(one("FARMACIA TEST", 12)).toBeNull();
  });
  it("le categorie nascoste non si propongono", () => {
    const hidden = cats.map((c) => (c.id === "exp.health" ? { ...c, status: "inactive" as const } : c));
    const q = todo("FARMACIA TEST", -12);
    expect(buildSuggester([q], [], hidden)(q)).toBeNull();
  });
  it("usa il testo delle regole che non si sono applicate (es. su un altro conto)", () => {
    const r: Rule = { id: "r1", account: "Carta Test", contains: "NEGOZIO ZETA", sign: "-", type: "expense", categoryId: "exp.clothing", counterparty: "", priority: 50, active: true };
    const q = todo("NEGOZIO ZETA", -40);
    expect(sugg([q], {}, [r])(q)).toMatchObject({ categoryId: "exp.clothing", reason: "Come la regola «negozio zeta»" });
  });
});

describe("stesso importo ricorrente", () => {
  it("riconosce un addebito mensile anche se la descrizione cambia", () => {
    const h = [
      done("ALFA UNO", -19.9, "expense", "exp.utilities", { date: "2026-07-05" }),
      done("BETA DUE", -19.9, "expense", "exp.utilities", { date: "2026-08-06" }),
      done("GAMMA TRE", -19.9, "expense", "exp.utilities", { date: "2026-09-04" }),
    ];
    const q = todo("DELTA QUATTRO", -19.9, { date: "2026-10-05" });
    expect(sugg([...h, q])(q)).toMatchObject({ categoryId: "exp.utilities", basis: "recurring", reason: "Stesso importo e giorno dei 3 mesi scorsi" });
  });
});

describe("giroconti tra i propri conti", () => {
  it("importo opposto su un altro conto entro pochi giorni", () => {
    const out = todo("OPERAZIONE TEST 991", -250, { account: "Banca Test", date: "2026-10-10" });
    const inn = mv({ description: "ACCREDITO TEST", amount: 250, account: "Carta Test", date: "2026-10-11", type: "transfer_in" });
    const far = mv({ description: "ACCREDITO TEST", amount: 250, account: "Carta Test", date: "2026-10-30", type: "transfer_in" });
    const s = sugg([out, inn, far])(out)!;
    expect(s).toMatchObject({ type: "transfer_out", counterparty: "Carta Test", basis: "transfer", pairId: inn.id });
    expect(s.confidence).toBeGreaterThan(0.8);
  });
  it("non abbina a una spesa vera già classificata", () => {
    const out = todo("OPERAZIONE TEST", -40, { account: "Banca Test" });
    const real = done("RIMBORSO NEGOZIO", 40, "income", "inc.other", { account: "Carta Test" });
    expect(sugg([out, real])(out)?.basis ?? "").not.toBe("transfer");
  });
  it("bonifico a nome del titolare o verso un conto nominato", () => {
    const a = todo("BONIFICO A FAVORE DI ROSSI MARIO", -300);
    expect(sugg([a], { ownerNames: ["Mario Rossi"] })(a)).toMatchObject({ type: "transfer_out", basis: "transfer" });
    const b = todo("RICARICA CARTA TEST", -100, { account: "Banca Test" });
    const other = mv({ description: "X", amount: -1, account: "Carta Test", type: "expense", categoryId: "exp.other", lock: true });
    expect(sugg([b, other])(b)).toMatchObject({ type: "transfer_out", counterparty: "Carta Test" });
  });
  it("un'uscita già marcata come spesa non diventa giroconto", () => {
    const out = todo("OPERAZIONE TEST", -250, { type: "expense" });
    const inn = mv({ description: "ACCREDITO", amount: 250, account: "Carta Test", date: "2026-10-11", type: "transfer_in" });
    expect(sugg([out, inn])(out)?.basis ?? "").not.toBe("transfer");
  });
});

describe("etichette e nomi", () => {
  it("etichetta leggibile della proposta", () => {
    const m = new Map(cats.map((c) => [c.id, c]));
    const L = { transfer_out: "Giroconto in uscita", advance_out: "Anticipo pagato" } as Record<string, string>;
    expect(suggestionLabel({ type: "expense", categoryId: "exp.dining" }, m, L)).toBe("Ristorazione");
    expect(suggestionLabel({ type: "transfer_out", categoryId: "", counterparty: "Carta Test" }, m, L)).toBe("Giroconto → Carta Test");
  });
  it("nome ripulito, nome corretto e iniziali", () => {
    expect(cleanTitle("POS 4471 PIZZERIA DA GINO 05/11")).toBe("Pizzeria da Gino");
    expect(cleanTitle("BONIFICO DA SIG. VERDI")).toBe("Sig. Verdi");
    expect(cleanTitle("ADDEBITO SDD WIND TRE MOBILE")).toBe("Wind Tre Mobile");
    expect(cleanTitle("BONIFICO IN ENTRATA")).toBe("Bonifico in Entrata");
    expect(cleanTitle("NEGOZIO")).toBe("Negozio");
    expect(cleanTitle("PAGAMENTO POS CONAD")).toBe("Conad");
    expect(cleanTitle("PAGAMENTO POS 12/03 CARTA *1234")).not.toBe("");
    expect(prettyName("NEGOZIO H&M TEST SRL")).toBe("Negozio H&M Test SRL");
    expect(titleOf({ description: "XK 99812 POS", corrected: { description: "Negozio Test" } })).toBe("Negozio Test");
    expect(initialsOf("Pizzeria da Gino")).toBe("PG");
    expect(initialsOf("Netflix")).toBe("N");
  });
});

describe("prestazioni", () => {
  it("10.000 movimenti: indici e suggerimenti per tutti in poco tempo", () => {
    let seed = 7;
    const r = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const shops = Array.from({ length: 400 }, (_, i) => `NEGOZIO ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26) % 26)} TEST`);
    const catsExp = ["exp.dining", "exp.groceries", "exp.home", "exp.leisure", "exp.clothing"];
    const all: Movement[] = [];
    for (let i = 0; i < 10_000; i++) {
      const k = Math.floor(r() * shops.length);
      const d = `2026-${String(1 + Math.floor(r() * 10)).padStart(2, "0")}-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}`;
      const amount = -Math.round((3 + r() * 90) * 100) / 100;
      const classified = r() < 0.85;
      all.push(makeMovement({ account: r() < 0.5 ? "Banca Test" : "Carta Test", date: d, description: `POS ${i} ${shops[k]}`, amount,
        ...(classified ? { type: "expense" as const, categoryId: catsExp[k % catsExp.length], lock: true } : {}) }));
    }
    const t0 = performance.now();
    const fn = buildSuggester(all, [], cats, { ownerNames: ["MARIO ROSSI"] });
    let n = 0, right = 0;
    for (const m of all) {
      if (!needsSuggestion(m)) continue;
      const s = fn(m);
      if (s) { n++; if (s.categoryId === catsExp[shops.indexOf(m.description.split(" ").slice(2).join(" ")) % catsExp.length]) right++; }
    }
    const ms = performance.now() - t0;
    expect(n).toBeGreaterThan(1000);
    expect(right / n).toBeGreaterThan(0.95);
    expect(ms).toBeLessThan(2000);
  });
});
