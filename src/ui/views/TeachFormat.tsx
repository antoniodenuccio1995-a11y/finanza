// Procedura guidata "Insegnami questo estratto conto": per le banche senza importatore
// dedicato il titolare sceglie una volta il conto e le colonne; il formato viene salvato
// (e sincronizzato) e i file successivi della stessa banca si importano da soli.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Account, ImportProfile, ProfileColumns } from "../../domain/types.ts";
import { norm, uid } from "../../domain/movement.ts";
import type { Draft, Table } from "../../import/index.ts";
import { getSnap } from "../../state/store.ts";
import * as A from "../../state/actions.ts";
import { Dialog, Seg, toast } from "../components/common.tsx";
import { Icon } from "../icons.tsx";
import { eur, fullDate, KIND_LABEL } from "../format.ts";

type Mod = typeof import("../../import/index.ts");
const NEW = "__nuovo__";
/** Banche riconoscibili dal nome del file, per proporre il nome del conto nuovo. */
const BANKS = ["BBVA", "Widiba", "Fineco", "ING", "N26", "Mediolanum", "Unicredit", "Intesa Sanpaolo", "BPER", "Credem", "Illimity", "Isybank", "Buddybank", "Satispay", "PayPal", "Banca Generali", "Che Banca", "Webank", "Crédit Agricole", "BNL", "Monte dei Paschi", "Banco BPM", "Deutsche Bank", "Bunq", "Wise", "Vivid"];

const show = (v: unknown) => (v instanceof Date ? v.toLocaleDateString("it-IT") : String(v ?? "").trim());
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function TeachFormat({ file, onClose, onDone }: { file: File; onClose: () => void; onDone: (r: A.FileReport[]) => void }) {
  const s = getSnap();
  const [mod, setMod] = useState<Mod | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const accounts = s.accounts.filter((a) => !a.archived);
  const fromName = norm(file.name.replace(/[_.-]+/g, " "));
  const knownAcc = accounts.find((a) => norm(a.id).length > 2 && fromName.includes(norm(a.id)));
  const bankName = BANKS.find((b) => new RegExp(`\\b${norm(b)}\\b`).test(fromName)) ?? "";
  const [account, setAccount] = useState(knownAcc?.id ?? NEW);
  const [newName, setNewName] = useState(bankName);
  const [newKind, setNewKind] = useState<Account["kind"]>("bank");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const excel = /\.xlsx?$/i.test(file.name);
        const [m, xlsx] = await Promise.all([import("../../import/index.ts"), excel ? A.loadXlsx() : Promise.resolve(undefined)]);
        const t = m.readTable(file.name, await file.arrayBuffer(), xlsx);
        if (!alive) return;
        setMod(m); setTable(t); setDraft(m.guessDraft(t));
      } catch (e) { if (alive) setError((e as Error).message); }
    })();
    return () => { alive = false; };
  }, [file]);

  const accName = account === NEW ? newName.trim() : account;
  const preview = useMemo(() => {
    if (!mod || !table || !draft) return null;
    try { return mod.parseWithProfile(table, draft.headerRow, { ...draft, account: accName || "Conto nuovo", label: accName || "nuovo formato" }, { file: file.name, ownerNames: [] }); }
    catch { return null; }
  }, [mod, table, draft, accName]);

  if (error) return (
    <Dialog onClose={onClose} label="Insegna il formato">
      <h2 style={{ marginTop: 0, fontSize: "17px" }}>Non riesco a leggere il file</h2>
      <p class="bad">{error}</p>
      <div class="row" style={{ justifyContent: "flex-end" }}><button class="btn" onClick={onClose}>Chiudi</button></div>
    </Dialog>
  );
  if (!mod || !table || !draft) return (
    <Dialog onClose={onClose} label="Insegna il formato"><div class="row" style={{ gap: "10px", padding: "20px 4px" }}><span class="spin" />Leggo {file.name}…</div></Dialog>
  );

  const head = table.matrix[draft.headerRow] ?? [];
  const keys = mod.headerKeys(head), labels = mod.headerLabels(head);
  const sample = (k: string) => show(mod.sampleColumn(table.matrix, draft.headerRow, k, 1)[0]);
  const opts = keys.map((k, i) => ({ k, text: `${labels[i]}${sample(k) ? " — " + clip(sample(k), 26) : ""}` }));
  const setCol = (patch: Partial<ProfileColumns>) => setDraft({ ...draft, columns: { ...draft.columns, ...patch } });
  // funzione, non componente: così i menu non vengono ricreati a ogni modifica
  const col = ({ label, value, onChange, optional = true, hint }: { label: string; value: string; onChange: (k: string) => void; optional?: boolean; hint?: string }) => (
    <label class="field"><span>{label}{!optional && <b class="req">*</b>}</span>
      <select class="input" value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)}>
        <option value="">{optional ? "— nessuna —" : "Scegli la colonna…"}</option>
        {opts.map((o) => <option key={o.k} value={o.k}>{o.text}</option>)}
      </select>
      {hint && <span class="faint" style={{ fontSize: "11.5px", fontWeight: 450 }}>{hint}</span>}
    </label>
  );
  const rows = preview?.rows ?? [];
  const dates = rows.map((r) => r.date).sort();
  const inSum = rows.reduce((n, r) => n + (r.amount > 0 ? r.amount : 0), 0), outSum = rows.reduce((n, r) => n + (r.amount < 0 ? -r.amount : 0), 0);
  const c = draft.columns;
  const missing = !c.date ? "la colonna della data" : !c.description.filter(Boolean).length ? "la colonna della descrizione"
    : draft.amountMode === "split" ? (!c.debit || !c.credit ? "le colonne delle uscite e delle entrate" : "") : !c.amount ? "la colonna dell'importo" : "";
  const dupName = account === NEW && accName && accounts.some((a) => norm(a.id) === norm(accName));
  const canSave = !missing && !!accName && rows.length > 0 && !busy;
  const allPositive = draft.amountMode === "signed" && !c.sign && !draft.invert && rows.length >= 3 && rows.every((r) => r.amount >= 0);

  const save = async () => {
    setBusy(true);
    try {
      const acc = account === NEW ? A.createAccount({ name: accName, kind: newKind }) : account;
      const p: ImportProfile = mod.profileFrom(table, draft, acc, file.name, uid());
      A.saveImportProfile(p);
      const r = await A.importBankFiles([file]);
      toast(`Formato di ${acc} imparato: ${r[0]?.added ?? 0} movimenti importati`);
      onDone(r);
    } catch (e) { toast((e as Error).message); setBusy(false); }
  };

  return (
    <Dialog onClose={onClose} label="Insegna il formato dell'estratto conto" wide>
      <div class="teach">
        <div class="row between" style={{ alignItems: "flex-start" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: "18px" }}>Insegnami questo estratto conto</h2>
            <div class="faint" style={{ fontSize: "12.5px", marginTop: "2px" }}>{file.name} · {table.format === "csv" ? `CSV (separatore ${table.delimiter === "\t" ? "tabulazione" : `“${table.delimiter}”`})` : "Excel"}</div>
          </div>
          <button class="icon-btn" onClick={onClose} aria-label="Chiudi"><Icon name="x" /></button>
        </div>
        <p class="hint" style={{ margin: "10px 0 4px" }}>Lo fai una volta sola: dalla prossima volta riconosco da solo i file di questa banca e li metto nel conto giusto.</p>

        <section class="t-step">
          <h3><i>1</i>Conto</h3>
          <div class="t-fields">
            <label class="field">In quale conto vanno i movimenti?
              <select class="input" value={account} onChange={(e) => setAccount((e.target as HTMLSelectElement).value)}>
                <option value={NEW}>＋ Nuovo conto…</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            {account === NEW && <>
              <label class="field"><span>Nome del conto nuovo<b class="req">*</b></span>
                <input class="input" value={newName} placeholder="es. BBVA, Widiba" autoFocus onInput={(e) => setNewName((e.target as HTMLInputElement).value)} />
                {dupName && <span class="faint" style={{ fontSize: "11.5px", fontWeight: 450 }}>Esiste già: userò il conto {accName}.</span>}
              </label>
              <label class="field">Tipo
                <select class="input" value={newKind} onChange={(e) => setNewKind((e.target as HTMLSelectElement).value as Account["kind"])}>
                  {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            </>}
          </div>
        </section>

        <section class="t-step">
          <h3><i>2</i>Colonne</h3>
          <div class="t-fields">
            <label class="field">Le intestazioni sono alla riga
              <select class="input" value={draft.headerRow} onChange={(e) => setDraft(mod.guessDraft(table, Number((e.target as HTMLSelectElement).value)))}>
                {table.matrix.slice(0, 30).map((r, i) => ({ r, i })).filter(({ r }) => r.some((x) => show(x))).map(({ r, i }) => <option key={i} value={i}>{i + 1}: {clip(r.map(show).filter(Boolean).join(" · "), 60)}</option>)}
              </select>
            </label>
            {col({ label: "Data", value: c.date, optional: false, onChange: (k) => setCol({ date: k }) })}
            {col({ label: "Descrizione", value: c.description[0] ?? "", optional: false, onChange: (k) => setCol({ description: [k, ...c.description.slice(1)].filter(Boolean) }) })}
            {col({ label: "Aggiungi alla descrizione", value: c.description[1] ?? "", onChange: (k) => setCol({ description: [c.description[0] ?? "", k].filter(Boolean) }), hint: "es. beneficiario o dettagli, se la banca li separa" })}
          </div>
          <div class="t-amount">
            <span class="t-lab">Importo</span>
            <Seg value={draft.amountMode} onChange={(m) => setDraft({ ...draft, amountMode: m })} options={[["signed", "Una colonna con il segno"], ["split", "Uscite ed entrate separate"]]} />
          </div>
          <div class="t-fields">
            {draft.amountMode === "signed" ? <>
              {col({ label: "Importo", value: c.amount, optional: false, onChange: (k) => setCol({ amount: k }) })}
              {col({ label: "Colonna del segno (D/A, +/−)", value: c.sign, onChange: (k) => setCol({ sign: k }), hint: "solo se l'importo è sempre positivo" })}
              <label class="row t-check"><input type="checkbox" checked={draft.invert} onChange={(e) => setDraft({ ...draft, invert: (e.target as HTMLInputElement).checked })} />Le uscite risultano positive: inverti il segno</label>
            </> : <>
              {col({ label: "Uscite", value: c.debit, optional: false, onChange: (k) => setCol({ debit: k }) })}
              {col({ label: "Entrate", value: c.credit, optional: false, onChange: (k) => setCol({ credit: k }) })}
            </>}
          </div>
          <details class="t-more">
            <summary>Altre colonne (facoltative) e formato delle date</summary>
            <div class="t-fields">
              {col({ label: "Data valuta", value: c.valueDate, onChange: (k) => setCol({ valueDate: k }) })}
              {col({ label: "Tipo operazione della banca", value: c.sourceType, onChange: (k) => setCol({ sourceType: k }), hint: "es. Causale: «Pagamento POS», «Bonifico»" })}
              {col({ label: "Codice operazione", value: c.externalId, onChange: (k) => setCol({ externalId: k }), hint: "aiuta a riconoscere i movimenti già importati" })}
              {col({ label: "Valuta", value: c.currency, onChange: (k) => setCol({ currency: k }), hint: "se manca: euro" })}
              <label class="field">Date scritte come
                <select class="input" value={draft.dateOrder} onChange={(e) => setDraft({ ...draft, dateOrder: (e.target as HTMLSelectElement).value as Draft["dateOrder"] })}>
                  <option value="dmy">giorno/mese/anno (15/01/2026)</option>
                  <option value="mdy">mese/giorno/anno (01/15/2026)</option>
                  <option value="ymd">anno-mese-giorno (2026-01-15)</option>
                </select>
              </label>
            </div>
          </details>
        </section>

        <section class="t-step">
          <h3><i>3</i>Anteprima</h3>
          {missing ? <p class="warn" style={{ margin: 0 }}>Manca {missing}.</p> : rows.length === 0 ? <p class="warn" style={{ margin: 0 }}>Nessun movimento letto: controlla le colonne della data e dell'importo, o la riga delle intestazioni.</p> : <>
            <div class="row wrap" style={{ gap: "6px", marginBottom: "10px" }}>
              <span class="tag good">{rows.length} movimenti</span>
              {dates.length > 0 && <span class="tag">{fullDate(dates[0])} → {fullDate(dates[dates.length - 1])}</span>}
              <span class="tag">entrate <b class="money in">{eur(inSum)}</b></span>
              <span class="tag">uscite <b class="money">{eur(outSum)}</b></span>
              {(preview?.skipped ?? 0) > 0 && <span class="tag" title="Righe senza data o importo: intestazioni, saldi, totali">{preview!.skipped} righe ignorate</span>}
            </div>
            {allPositive && <p class="warn" style={{ fontSize: "12.5px", margin: "0 0 8px" }}>Tutti gli importi sono positivi: se tra questi ci sono uscite, attiva «inverti il segno» o scegli la colonna del segno.</p>}
            <div class="scroll-x"><table class="tbl t-prev"><thead><tr><th>Data</th><th>Descrizione</th><th class="r">Importo</th></tr></thead>
              <tbody>{rows.slice(0, 8).map((r, i) => <tr key={i}><td class="muted nowrap">{fullDate(r.date)}</td><td>{clip(r.description, 70)}{r.sourceType && <span class="faint"> · {r.sourceType}</span>}</td><td class={"r num money nowrap " + (r.amount > 0 ? "in" : "")}>{r.amount > 0 ? "+" : ""}{eur(r.amount)}</td></tr>)}</tbody></table></div>
            {rows.length > 8 && <p class="faint" style={{ fontSize: "12px", margin: "6px 0 0" }}>…e altri {rows.length - 8}.</p>}
          </>}
        </section>

        <div class="row t-foot">
          <button class="btn ghost" onClick={onClose}>Annulla</button>
          <button class="btn primary" disabled={!canSave} onClick={() => void save()}>{busy ? "Importo…" : <><Icon name="check" />Salva il formato e importa{rows.length ? ` ${rows.length} movimenti` : ""}</>}</button>
        </div>
      </div>
    </Dialog>
  );
}
