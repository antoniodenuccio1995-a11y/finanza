import { beforeEach, describe, expect, it } from "vitest";
import { makeMovement } from "../src/domain/movement.ts";
import { emptySnapshot } from "../src/state/defaults.ts";
import { getSnap, replace } from "../src/state/store.ts";
import {
  acceptSuggestion, acceptSuggestions, bulkSetCategory, bulkSetType, bulkTrash, renameMovement, sameDescriptionCount, suggestions,
} from "../src/state/movementActions.ts";
import type { Movement } from "../src/domain/types.ts";

// Dati inventati.
const mk = (id: string, p: Partial<Movement>) => makeMovement({ id, account: "Banca Test", date: "2026-10-10", description: "NEGOZIO TEST", amount: -10, ...p });
const get = (id: string) => getSnap().movements.find((m) => m.id === id)!;

beforeEach(() => {
  const s = emptySnapshot();
  s.rules = [];
  s.movements = [
    mk("h1", { description: "TRATTORIA TEST", type: "expense", categoryId: "exp.dining", lock: true }),
    mk("h2", { description: "TRATTORIA TEST", type: "expense", categoryId: "exp.dining", lock: true }),
    mk("q1", { description: "TRATTORIA TEST", amount: -18 }),
    mk("q2", { description: "FARMACIA TEST", amount: -7 }),
    mk("q3", { description: "XK 4471", amount: -3 }),
    mk("d1", { description: "POS 991 NEGOZIO ERRATO" }),
    mk("d2", { description: "POS 991 NEGOZIO ERRATO" }),
    mk("d3", { description: "POS 991 NEGOZIO ERRATO", deletedAt: "2026-10-11T00:00:00Z" }),
  ];
  replace(s);
});

describe("suggerimenti", () => {
  it("si calcolano solo per chi ne ha bisogno", () => {
    const s = suggestions();
    expect(s.get("q1")?.categoryId).toBe("exp.dining");
    expect(s.get("q2")?.categoryId).toBe("exp.health");
    expect(s.has("h1")).toBe(false);
  });
  it("accettare uno blocca il movimento e si può annullare", () => {
    const r = acceptSuggestion("q1")!;
    expect(get("q1")).toMatchObject({ type: "expense", categoryId: "exp.dining", lock: true });
    expect(suggestions().has("q1")).toBe(false);
    r.undo();
    expect(get("q1")).toMatchObject({ type: "", categoryId: "", lock: false });
    expect(acceptSuggestion("h1")).toBeNull();
  });
  it("accettarli tutti in un colpo", () => {
    const r = acceptSuggestions(["q1", "q2", "q3"]);
    expect(r.count).toBe(2);
    expect(get("q2").categoryId).toBe("exp.health");
    r.undo();
    expect(get("q2").categoryId).toBe("");
  });
});

describe("rinomina", () => {
  it("scrive il nome corretto e lascia intatta la descrizione della banca", () => {
    expect(sameDescriptionCount("d1")).toBe(1);
    const r = renameMovement("d1", "  Negozio   Giusto ", false);
    expect(r.count).toBe(1);
    expect(get("d1").corrected.description).toBe("Negozio Giusto");
    expect(get("d1").description).toBe("POS 991 NEGOZIO ERRATO");
    expect(get("d2").corrected.description).toBeUndefined();
    r.undo();
    expect(get("d1").corrected.description).toBeUndefined();
  });
  it("anche agli altri con la stessa descrizione (non a quelli nel cestino); vuoto = nome della banca", () => {
    expect(renameMovement("d1", "Negozio Giusto", true).count).toBe(2);
    expect(get("d2").corrected.description).toBe("Negozio Giusto");
    expect(get("d3").corrected.description).toBeUndefined();
    renameMovement("d2", "", false);
    expect(get("d2").corrected.description).toBeUndefined();
  });
});

describe("operazioni su più movimenti", () => {
  it("categoria: il tipo segue la categoria", () => {
    const r = bulkSetCategory(["q1", "q3"], "inc.other");
    expect(get("q3")).toMatchObject({ type: "income", categoryId: "inc.other", lock: true });
    r.undo();
    expect(get("q3")).toMatchObject({ type: "", categoryId: "" });
  });
  it("tipo: la categoria non compatibile si toglie", () => {
    bulkSetCategory(["q1"], "exp.dining");
    bulkSetType(["q1"], "transfer_out");
    expect(get("q1")).toMatchObject({ type: "transfer_out", categoryId: "" });
  });
  it("cestino e ripristino", () => {
    const r = bulkTrash(["q1", "q2"]);
    expect(get("q1").deletedAt).toBeTruthy();
    r.undo();
    expect(get("q1").deletedAt).toBeNull();
  });
});
