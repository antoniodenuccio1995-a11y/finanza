import { describe, expect, it } from "vitest";
import type { Account, Line, MovementType } from "../src/domain/types.ts";
import { accountBalances, currentBalances, netInvested, netWorthSeries, openAdvances } from "../src/analytics/index.ts";
import { balanceAt, balanceChecks } from "../src/analytics/balances.ts";

let seq = 0;
function mk(account: string, date: string, amount: number, type: MovementType, extra: Partial<Line> = {}): Line {
  const id = "b" + ++seq;
  return {
    id, parentId: id, account, date, month: date.slice(0, 7), amount, type, categoryId: "", counterparty: "", description: "X",
    merchant: "X", isSplit: false, unbalanced: false, deferredWallet: false, ...extra,
  };
}
const acc = (id: string, initialBalance: number, initialDate = "", kind: Account["kind"] = "bank"): Account =>
  ({ id, name: id, kind, initialBalance, initialDate, color: "", archived: false });

const accounts = [acc("Banca", 1000), acc("Revolut", 650, "2026-03-01", "card")];
const lines = [
  mk("Banca", "2026-01-10", 2000, "income"),
  mk("Banca", "2026-01-15", -300, "expense"),
  mk("Banca", "2026-02-01", -500, "transfer_out"),
  mk("Revolut", "2026-02-01", 500, "transfer_in"),
  mk("Revolut", "2026-02-20", -50, "expense"), // prima di initialDate: già compreso nei 650
  mk("Revolut", "2026-03-05", -20, "expense"),
  mk("Banca", "2026-03-10", -1000, "invest_buy"),
  mk("Banca", "2026-04-10", 300, "invest_sell"),
  mk("Cassa", "2026-04-01", -10, "expense", { deferredWallet: true }),
  mk("Banca", "2026-04-12", -80, "expense", { unbalanced: true }),
];

describe("accountBalances", () => {
  it("serie mensile per conto, liquidità, investito e patrimonio", () => {
    const b = accountBalances(lines, accounts, { granularity: "month" });
    expect(b.keys).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
    const [banca, revolut, cassa] = b.accounts;
    expect(banca.series).toEqual([2700, 2200, 1200, 1420]);
    expect(revolut.series).toEqual([200, 650, 630, 630]); // storico ricostruito prima di initialDate
    expect(cassa).toMatchObject({ id: "Cassa", known: false, kind: "other", series: [0, 0, 0, -10] });
    expect(b.liquidity).toEqual([2900, 2850, 1830, 2040]);
    expect(b.invested).toEqual([0, 0, 1000, 700]);
    expect(b.netWorth).toEqual([2900, 2850, 2830, 2740]);
    expect(b.current).toMatchObject({ asOf: "2026-04", liquidity: 2040, invested: 700, netWorth: 2740, byAccount: { Banca: 1420, Revolut: 630, Cassa: -10 } });
  });

  it("i giroconti non cambiano la liquidità totale", () => {
    const only = [mk("Banca", "2026-05-01", -400, "transfer_out"), mk("Revolut", "2026-05-01", 400, "transfer_in")];
    const b = accountBalances(only, [acc("Banca", 1000), acc("Revolut", 0)], { granularity: "day" });
    expect(b.liquidity).toEqual([1000]);
    expect(b.current.byAccount).toEqual({ Banca: 600, Revolut: 400 });
  });

  it("serie giornaliera continua", () => {
    const b = accountBalances(lines, accounts, { granularity: "day" });
    expect(b.keys[0]).toBe("2026-01-10");
    expect(b.keys[b.keys.length - 1]).toBe("2026-04-12");
    const i = b.keys.indexOf("2026-02-25");
    expect(b.accounts[1].series[i]).toBe(650);
    expect(b.accounts[0].series[b.keys.indexOf("2026-01-14")]).toBe(3000);
    const r = accountBalances(lines, accounts, { granularity: "day", from: "2026-03-01", to: "2026-03-31" });
    expect(r.keys).toHaveLength(31);
    expect(r.accounts[0].series[0]).toBe(2200); // apertura che include le righe precedenti
    expect(r.current.byAccount.Banca).toBe(1200);
  });

  it("senza righe: saldi iniziali", () => {
    const b = accountBalances([], [acc("Banca", 500)]);
    expect(b.keys).toEqual([]);
    expect(b.current).toMatchObject({ liquidity: 500, netWorth: 500 });
  });
});

describe("currentBalances e capitale investito", () => {
  it("saldi a una data", () => {
    const c = currentBalances(lines, accounts, "2026-03-31");
    expect(c).toMatchObject({ liquidity: 1830, invested: 1000, investedAtCost: 1000, netWorth: 2830 });
    expect(netInvested(lines)).toBe(700);
    expect(netInvested(lines, "2026-03-31")).toBe(1000);
  });
  it("vendite oltre il versato: capitale al costo mai negativo", () => {
    const l = [mk("Banca", "2026-01-01", -1000, "invest_buy"), mk("Banca", "2026-06-01", 1500, "invest_sell")];
    const c = currentBalances(l, [acc("Banca", 2000)]);
    expect(c).toMatchObject({ liquidity: 2500, invested: -500, investedAtCost: 0, netWorth: 2500 });
    const nw = netWorthSeries(l, [acc("Banca", 2000)]);
    expect(nw.netWorth).toEqual([1000 + 1000, 2000, 2000, 2000, 2000, 2500]);
  });
});

describe("openAdvances", () => {
  it("anticipi, rimborsi e residuo per controparte", () => {
    const l = [
      mk("Banca", "2026-01-10", -100, "advance_out", { counterparty: "Marco" }),
      mk("Banca", "2026-02-05", 40, "refund_in", { counterparty: "marco " }),
      mk("Banca", "2026-03-01", -50, "advance_out", { counterparty: "Giulia" }),
      mk("Banca", "2026-03-09", 50, "refund_in", { counterparty: "Giulia" }),
      mk("Banca", "2026-04-01", 30, "refund_in", { counterparty: "Luca" }),
      mk("Banca", "2026-04-02", -200, "advance_out", { counterparty: "Anna" }),
      mk("Banca", "2026-04-03", -999, "expense"),
    ];
    const a = openAdvances(l);
    expect(a.items.map((i) => [i.counterparty, i.status, i.outstanding])).toEqual([
      ["Anna", "aperto", 200], ["marco", "aperto", 60], ["Luca", "eccedenza", -30], ["Giulia", "chiuso", 0],
    ]);
    expect(a.items[1]).toMatchObject({ advanced: 100, refunded: 40, firstDate: "2026-01-10", lastDate: "2026-02-05", count: 2 });
    expect(a.totals).toEqual({ advanced: 350, refunded: 120, outstanding: 260 });
    expect(a.openCount).toBe(2);
    expect(openAdvances([])).toEqual({ items: [], totals: { advanced: 0, refunded: 0, outstanding: 0 }, openCount: 0 });
  });
});

describe("saldo reale a una data (checks)", () => {
  // conto calcolato da zero: +2000 −300 −500 (giroconto) = 1200 a fine gennaio-febbraio
  const own = [
    mk("Sella", "2026-01-10", 2000, "income"),
    mk("Sella", "2026-01-15", -300, "expense"),
    mk("Sella", "2026-02-01", -500, "transfer_out"),
    mk("Sella", "2026-02-10", -100, "expense"),
  ];
  const withChecks = (checks: { date: string; balance: number; at?: string }[], base = acc("Sella", 0)): Account[] =>
    [{ ...base, checks: checks.map((c) => ({ at: "2026-03-01T10:00:00Z", ...c })) }];

  it("il saldo reale più recente è il punto di partenza: il conto torna con la banca e lo storico si ricostruisce", () => {
    const a = withChecks([{ date: "2026-02-05", balance: 5200 }]);
    const b = accountBalances(own, a, { granularity: "month" });
    // a fine 5 febbraio la banca dice 5200: prima del 10/1 c'erano 5200 − 1200 = 4000
    expect(b.accounts[0].series).toEqual([5700, 5100]);
    expect(balanceAt(own, a, "Sella", "2026-02-05")).toBe(5200);
    expect(balanceAt(own, a, "Sella", "2026-01-09")).toBe(4000);
    expect(b.current.byAccount.Sella).toBe(5100);
  });

  it("vale il giorno intero (movimenti di quel giorno compresi) e sostituisce il vecchio saldo iniziale", () => {
    const a = withChecks([{ date: "2026-02-10", balance: 900 }], acc("Sella", 7777, "2026-01-01"));
    expect(currentBalances(own, a).byAccount.Sella).toBe(900);
    expect(balanceAt(own, a, "Sella", "2026-02-09")).toBe(1000);
  });

  it("importare dopo movimenti più vecchi non sposta il saldo verificato", () => {
    const a = withChecks([{ date: "2026-02-28", balance: 1500 }]);
    const before = balanceAt(own, a, "Sella", "2026-02-28");
    const more = [...own, mk("Sella", "2025-12-20", -40, "expense"), mk("Sella", "2026-02-27", 60, "income")];
    expect(balanceAt(more, a, "Sella", "2026-02-28")).toBe(before);
    expect(before).toBe(1500);
  });

  it("controllo: i saldi più vecchi tornano o no rispetto al punto di partenza", () => {
    const a = withChecks([
      { date: "2026-02-28", balance: 1500 },
      { date: "2026-01-31", balance: 2200 }, // calcolato: 1500 − (−500 −100) = 2100 → diff +100: nell'app il periodo vale 100 in più
      { date: "2026-01-12", balance: 2000 }, // calcolato: 2100 − (−300) = 2400 → diff −400: nell'app il periodo vale 400 in meno
    ]);
    const r = balanceChecks(own, a, "Sella");
    expect(r.map((x) => [x.date, x.computed, x.diff, x.anchor])).toEqual([
      ["2026-02-28", 1500, 0, true],
      ["2026-01-31", 2100, 100, false],
      ["2026-01-12", 2400, -400, false],
    ]);
    const ok = balanceChecks(own, withChecks([{ date: "2026-02-28", balance: 1500 }, { date: "2026-01-31", balance: 2100 }]), "Sella");
    expect(ok[1].diff).toBe(0);
  });

  it("a parità di data vale l'ultimo inserito; la serie arriva fino alla data del saldo reale", () => {
    const a = withChecks([{ date: "2026-04-15", balance: 10, at: "2026-04-15T08:00:00Z" }, { date: "2026-04-15", balance: 20, at: "2026-04-15T09:00:00Z" }]);
    const b = accountBalances(own, a, { granularity: "month" });
    expect(b.keys).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
    expect(b.current.byAccount.Sella).toBe(20);
  });
});

