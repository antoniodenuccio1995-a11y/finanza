// Conti deposito ricostruiti dai movimenti del conto principale (dati inventati).
import { describe, expect, it } from "vitest";
import type { Snapshot } from "../src/domain/types.ts";
import { makeMovement } from "../src/domain/movement.ts";
import { rematchTransfers, statusOf } from "../src/domain/classify.ts";
import { isDepositSubscription, syncDeposits } from "../src/domain/deposits.ts";
import { emptySnapshot } from "../src/state/defaults.ts";
import { currentBalances } from "../src/analytics/balances.ts";
import { stable } from "../src/sync/records.ts";
import { toLines } from "../src/domain/movement.ts";

function snap(): Snapshot {
  const s = emptySnapshot();
  s.movements = [
    makeMovement({ id: "sub", account: "Tinaba", date: "2026-03-02", description: "Nuova sottoscrizione Conto Deposito 12 mesi", amount: -5000, sourceType: "Conti deposito" }),
    makeMovement({
      id: "back", account: "Tinaba", date: "2027-03-02", description: "Accredito capitale investito e interessi", amount: 5120, sourceType: "Conti deposito",
      splits: [
        { id: "q1", amount: 5000, type: "transfer_in", categoryId: "", counterparty: "Tinaba Conto deposito", description: "Rientro capitale Conto deposito" },
        { id: "q2", amount: 120, type: "income", categoryId: "inc.financial_income", counterparty: "", description: "Interessi netti" },
      ],
    }),
    makeMovement({ id: "spesa", account: "Tinaba", date: "2026-03-05", description: "NEGOZIO TEST", amount: -20, type: "expense", categoryId: "exp.groceries" }),
  ];
  return s;
}
const bal = (s: Snapshot, asOf?: string) => currentBalances(toLines(s), s.accounts, asOf).byAccount;

describe("conti deposito senza estratto conto", () => {
  it("riconosce la sottoscrizione (anche di altre banche) ma non un pagamento qualunque", () => {
    expect(isDepositSubscription({ description: "Nuova sottoscrizione", sourceType: "Conti deposito", sourceCategory: "", amount: -100 })).toBe(true);
    expect(isDepositSubscription({ description: "APERTURA VINCOLO 6 MESI", sourceType: "", sourceCategory: "", amount: -100 })).toBe(true);
    expect(isDepositSubscription({ description: "Nuova sottoscrizione", sourceType: "Conti deposito", sourceCategory: "", amount: 100 })).toBe(false);
    expect(isDepositSubscription({ description: "SOTTOSCRIZIONE ABBONAMENTO PALESTRA TEST", sourceType: "", sourceCategory: "", amount: -30 })).toBe(false);
  });

  it("sottoscrizione → giroconto, conto deposito creato e movimento gemello", () => {
    const s = snap();
    expect(syncDeposits(s)).toBe(true);
    const sub = s.movements.find((m) => m.id === "sub")!;
    expect(sub).toMatchObject({ type: "transfer_out", counterparty: "Tinaba Conto deposito", matchedTo: "gen:sub", manualMatch: true });
    expect(s.accounts.find((a) => a.id === "Tinaba Conto deposito")).toMatchObject({ kind: "deposit", archived: false });
    const twin = s.movements.find((m) => m.id === "gen:sub")!;
    expect(twin).toMatchObject({ account: "Tinaba Conto deposito", amount: 5000, type: "transfer_in", counterparty: "Tinaba", date: "2026-03-02", generatedFrom: "sub", matchedTo: "sub", lock: true });
    expect(statusOf(sub, new Map(s.movements.map((m) => [m.id, m]))).code).toBe("ok");
    expect(statusOf(twin).label).toMatch(/Creato dall'app/);
  });

  it("rientro: il capitale esce dal conto deposito, gli interessi restano un'entrata; saldi giusti", () => {
    const s = snap();
    syncDeposits(s);
    const out = s.movements.find((m) => m.id === "gen:back:q1")!;
    expect(out).toMatchObject({ account: "Tinaba Conto deposito", amount: -5000, type: "transfer_out", generatedFrom: "back:q1" });
    expect(bal(s, "2026-12-31")).toMatchObject({ Tinaba: -5020, "Tinaba Conto deposito": 5000 });
    expect(bal(s)).toMatchObject({ Tinaba: 100, "Tinaba Conto deposito": 0 });
  });

  it("stabile e uguale su ogni dispositivo: la seconda volta non cambia niente", () => {
    const a = snap(), b = snap();
    syncDeposits(a); syncDeposits(b);
    expect(syncDeposits(a)).toBe(false);
    const gen = (s: Snapshot) => stable(s.movements.filter((m) => m.generatedFrom));
    expect(gen(a)).toBe(gen(b));
  });

  it("i gemelli seguono l'originale: importo corretto, cestino, abbinamenti", () => {
    const s = snap();
    syncDeposits(s);
    const sub = s.movements.find((m) => m.id === "sub")!;
    sub.corrected = { amount: -4000 };
    syncDeposits(s);
    expect(s.movements.find((m) => m.id === "gen:sub")!.amount).toBe(4000);
    rematchTransfers(s.movements); // il ricalcolo degli abbinamenti non rompe la coppia
    expect(sub.matchedTo).toBe("gen:sub");
    sub.deletedAt = "2026-04-01T00:00:00Z";
    syncDeposits(s);
    expect(s.movements.some((m) => m.id === "gen:sub")).toBe(false);
    expect(sub.matchedTo).toBeNull();
  });

  it("a mano: un giroconto verso un conto deposito creato dall'utente genera il gemello; verso un conto normale no", () => {
    const s = snap();
    s.accounts.push({ id: "BBVA Vincolo", name: "BBVA Vincolo", kind: "deposit", color: "#000", initialBalance: 0, initialDate: "", archived: false });
    s.movements.push(makeMovement({ id: "v", account: "BBVA", date: "2026-05-01", description: "GIROCONTO", amount: -1000, type: "transfer_out", counterparty: "BBVA Vincolo", lock: true }));
    s.movements.push(makeMovement({ id: "r", account: "BBVA", date: "2026-05-02", description: "GIROCONTO", amount: -50, type: "transfer_out", counterparty: "Revolut", lock: true }));
    syncDeposits(s);
    expect(s.movements.find((m) => m.id === "gen:v")).toMatchObject({ account: "BBVA Vincolo", amount: 1000 });
    expect(s.movements.some((m) => m.id === "gen:r")).toBe(false);
  });

  it("una sottoscrizione classificata dall'app come altro diventa giroconto; con una regola del titolare no", () => {
    const s = snap();
    const sub = s.movements.find((m) => m.id === "sub")!;
    Object.assign(sub, { type: "expense", categoryId: "exp.other", ruleStatus: "import" });
    syncDeposits(s);
    expect(sub).toMatchObject({ type: "transfer_out", categoryId: "", counterparty: "Tinaba Conto deposito" });
    const t = snap();
    const sub2 = t.movements.find((m) => m.id === "sub")!;
    Object.assign(sub2, { type: "invest_buy", ruleStatus: "rule", ruleId: "r1" });
    syncDeposits(t);
    expect(sub2.type).toBe("invest_buy");
  });

  it("una sottoscrizione classificata a mano (bloccata) non viene toccata", () => {
    const s = snap();
    const sub = s.movements.find((m) => m.id === "sub")!;
    Object.assign(sub, { type: "expense", categoryId: "exp.other", lock: true });
    syncDeposits(s);
    expect(sub.type).toBe("expense");
    expect(s.movements.some((m) => m.id === "gen:sub")).toBe(false);
  });
});
