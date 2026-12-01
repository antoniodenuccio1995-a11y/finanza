import { useEffect, useRef, useState } from "preact/hooks";
import type { Movement, MovementType, Rule, Split } from "../../domain/types.ts";
import { amountOf, dateOf, descOf, splitTotal } from "../../domain/movement.ts";
import { TYPE_LABEL, TYPES, isTransfer, needsCategory } from "../../domain/categories.ts";
import { titleOf } from "../../domain/naming.ts";
import { depositNameFor, sourceIdOf } from "../../domain/deposits.ts";
import { goMovements } from "../drill.ts";
import { byId, catById, getSnap, statuses } from "../../state/store.ts";
import * as A from "../../state/actions.ts";
import * as MA from "../../state/movementActions.ts";
import { CategoryPicker, Drawer, Money, catColor, toast } from "../components/common.tsx";
import { Icon } from "../icons.tsx";
import { eurExact, fullDate, parseAmount } from "../format.ts";
import { RuleEditor } from "./Rules.tsx";
import { Pencil, Star, money, pctOf, sgIcon, sgLabel } from "./movementsUi.tsx";

const NEW_DEPOSIT = "__nuovo_deposito__";
/** "Tipologia" mostrata al titolare: un giroconto verso/da un conto deposito. */
const VINCOLO = "__vincolo__";
const isDepositAccount = (id: string) => getSnap().accounts.some((x) => x.id === id && x.kind === "deposit");

export function MovementDrawer({ id, onClose, onNext, onPrev, position, startRename }: {
  id: string; onClose: () => void; onNext: () => void; onPrev?: () => void; position?: string; startRename?: boolean;
}) {
  const m = byId().get(id);
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const [rule, setRule] = useState<Rule | null>(null);
  const [splitting, setSplitting] = useState(false);
  // "Successivo"/"Precedente" cambiano movimento senza richiudere il cassetto: si azzera lo stato locale
  useEffect(() => { setPicker(null); setRule(null); setSplitting(false); }, [id]);
  if (!m) return null;
  const s = getSnap(), st = statuses().get(m.id)!, c = catById().get(m.categoryId), a = amountOf(m);
  const pair = m.matchedTo ? byId().get(m.matchedTo) : null;
  const tr = isTransfer(m.type);
  const sg = MA.suggestionFor(m.id);
  const use = (withRule: boolean) => {
    const r = MA.acceptSuggestion(m.id);
    if (!r) return;
    toast(`★ ${sg ? sgLabel(sg) : "Classificato"}`, { label: "Annulla", run: r.undo });
    if (withRule) setRule(A.ruleFromMovement(m.id));
  };
  return (
    <Drawer onClose={onClose} label="Dettaglio movimento">
      <div class="mov-dhead">
        <span class={"tag " + (st.kind === "warn" ? "warn" : st.kind === "ok" ? "good" : "")}>{st.label}</span>
        <div class="row" style={{ gap: "4px" }}>
          {position && <span class="mov-dpos">{position}</span>}
          {onPrev && <button class="icon-btn" onClick={onPrev} aria-label="Movimento precedente" title="Precedente (↑)"><Icon name="left" /></button>}
          <button class="btn sm ghost mov-dnext" onClick={onNext} title="Movimento successivo (↓)">Successivo <Icon name="right" /></button>
          <button class="icon-btn" onClick={onClose} aria-label="Chiudi" title="Chiudi (Esc)"><Icon name="x" /></button>
        </div>
      </div>
      <div class="eyebrow">{m.account} · {fullDate(dateOf(m))}{m.corrected.date ? " (corretta)" : ""}</div>
      <TitleEditor key={m.id} m={m} autoEdit={!!startRename} />
      <div class={"mov-damt money" + (a > 0 ? " in" : "") + (tr ? " tr" : "")}>{money(a)}</div>
      {m.generatedFrom && (() => {
        const src = byId().get(sourceIdOf(m));
        return (
          <div class="mov-gen" role="note">
            <b>Creato dall'app</b> sul conto deposito: è il gemello {src ? <>del movimento di <b>{src.account}</b> del {fullDate(dateOf(src))}</> : "di un giroconto"}. Si aggiorna da solo: per cambiarlo modifica l'originale.
            {src && <button class="linklike" style={{ marginLeft: "6px" }} onClick={() => { onClose(); goMovements({ ids: [src.id], label: "Movimento originale del conto deposito" }); }}>Vedi l'originale</button>}
          </div>
        );
      })()}

      {sg && (
        <div class="mov-sg" role="region" aria-label="Suggerimento">
          <div class="mov-sg-top"><span class="mov-sg-eye"><Star size={13} />Suggerimento</span><span class="mov-sg-pct">{pctOf(sg.confidence)}% sicuro</span></div>
          <div class="mov-sg-main"><span class="mov-sg-ico" aria-hidden="true">{sgIcon(sg)}</span>{sgLabel(sg)}</div>
          <div class="mov-sg-why">{sg.reason}</div>
          <div class="mov-sg-bar" aria-hidden="true"><span style={{ transform: `scaleX(${sg.confidence})` }} /></div>
          <div class="row wrap" style={{ gap: "8px" }}>
            <button class="btn sm mov-gold-btn" onClick={() => use(false)}><Icon name="check" />Usa</button>
            <button class="btn sm" onClick={() => use(true)}><Icon name="bolt" />Usa e crea regola</button>
          </div>
        </div>
      )}

      <div class="stack" style={{ gap: "12px" }}>
        <label class="field">Tipo
          <select class="input" value={tr && isDepositAccount(m.counterparty) ? VINCOLO : m.type} disabled={!!m.generatedFrom} onChange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            if (v === VINCOLO) {
              // versamento su un vincolo (o rientro): giroconto verso il conto deposito della stessa banca, creato se manca
              const dep = A.createAccount({ name: depositNameFor(m.account), kind: "deposit" });
              A.updateMovement(m.id, { type: a < 0 ? "transfer_out" : "transfer_in", categoryId: "", counterparty: dep });
              toast(a < 0 ? `Versamento sul vincolo: lo trovi in ${dep}` : `Rientro dal vincolo ${dep}`, { label: "Insegnalo (crea regola)", run: () => setRule(A.ruleFromMovement(m.id)) });
              return;
            }
            const t = v as MovementType;
            A.updateMovement(m.id, { type: t, ...(needsCategory(t) ? {} : { categoryId: "" }) });
          }}>
            <option value="">{TYPE_LABEL[""]}</option>
            {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            <option value={VINCOLO}>🔒 Vincolo / conto deposito</option>
          </select>
          {tr && isDepositAccount(m.counterparty) && !m.generatedFrom && <span class="faint" style={{ fontSize: "11.5px", fontWeight: 450 }}>{a < 0 ? "Versamento su un vincolo: i soldi restano tuoi, non è una spesa." : "Rientro da un vincolo. Se comprende gli interessi, dividilo in quote: capitale (vincolo) + interessi (entrata)."}</span>}
        </label>
        {needsCategory(m.type) || !m.type ? (
          <div class="field" style={{ display: "grid", gap: "5px", fontSize: "12px", color: "var(--text-2)", fontWeight: 550 }}>Categoria
            <button class="input" style={{ textAlign: "left", display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }} onClick={(e) => setPicker((e.currentTarget as HTMLElement).getBoundingClientRect())}>
              {c ? <><i class="swatch" style={{ background: catColor(c.id) }} />{c.icon} {c.label}</> : <span class="warn">Scegli una categoria…</span>}
              <span style={{ marginLeft: "auto" }}><Icon name="down" size={15} /></span>
            </button>
          </div>
        ) : null}
        {tr ? (
          <label class="field">{a < 0 ? "Verso il conto" : "Dal conto"}
            <select class="input" value={m.counterparty} disabled={!!m.generatedFrom} onChange={(e) => {
              const v = (e.target as HTMLSelectElement).value;
              // conto deposito senza estratto: lo crea l'app, con il movimento gemello
              const to = v === NEW_DEPOSIT ? A.createAccount({ name: depositNameFor(m.account), kind: "deposit" }) : v;
              A.updateMovement(m.id, { counterparty: to });
            }}>
              <option value="">— da riconoscere —</option>
              {s.accounts.filter((x) => x.id !== m.account && (!x.archived || x.id === m.counterparty)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.kind === "deposit" ? " (deposito)" : ""}</option>)}
              {a < 0 && !s.accounts.some((x) => x.id === depositNameFor(m.account)) && <option value={NEW_DEPOSIT}>＋ Nuovo conto deposito / vincolato…</option>}
            </select>
            {isDepositAccount(m.counterparty) && !m.generatedFrom && <span class="faint" style={{ fontSize: "11.5px", fontWeight: 450 }}>Il movimento sul conto deposito lo crea l'app.</span>}
          </label>
        ) : (m.type === "advance_out" || m.type === "refund_in") && (
          <label class="field">Persona<input class="input" value={m.counterparty} placeholder="Per chi / da chi" onChange={(e) => A.updateMovement(m.id, { counterparty: (e.target as HTMLInputElement).value })} /></label>
        )}
        <label class="field">Nota<input class="input" value={m.note} placeholder="Facoltativa" onChange={(e) => A.updateMovement(m.id, { note: (e.target as HTMLInputElement).value }, false)} /></label>
        {m.type === "expense" && (
          <label class="row" style={{ gap: "8px", fontSize: "13px" }}>
            <input type="checkbox" checked={m.deferredWallet} onChange={(e) => A.updateMovement(m.id, { deferredWallet: (e.target as HTMLInputElement).checked })} />
            Deposito su wallet (scommesse/trading): non contarlo come spesa
          </label>
        )}

        {tr && (
          <div class="card flat" style={{ padding: "12px" }}>
            <div class="card-title"><Icon name="link" size={16} />Gemello del giroconto</div>
            {pair ? (
              <div class="row between" style={{ marginTop: "8px" }}>
                <span>{pair.account} · {fullDate(dateOf(pair))} · <Money v={amountOf(pair)} sign /></span>
                <button class="btn sm" onClick={() => A.unlinkTransfer(m.id)}>Scollega</button>
              </div>
            ) : (
              <TransferCandidates id={m.id} />
            )}
          </div>
        )}

        {splitting || m.splits.length ? <SplitEditor key={m.id} id={m.id} onDone={() => setSplitting(false)} /> : null}

        <div class="row wrap" style={{ gap: "8px", marginTop: "6px" }}>
          {!splitting && !m.splits.length && <button class="btn sm" onClick={() => setSplitting(true)}><Icon name="split" />Dividi in quote</button>}
          <button class="btn sm" onClick={() => setRule(A.ruleFromMovement(m.id))}><Icon name="bolt" />Crea regola</button>
          {m.lock && <button class="btn sm" onClick={() => { A.unlock(m.id); toast("Classificazione affidata di nuovo alle regole"); }}>Torna alle regole</button>}
          {m.deletedAt
            ? <button class="btn sm" onClick={() => A.trash(m.id, false)}>Ripristina dal cestino</button>
            : <button class="btn sm danger" onClick={() => { A.trash(m.id); toast("Spostato nel cestino", { label: "Annulla", run: () => A.trash(m.id, false) }); onClose(); }}><Icon name="trash" />Cestina</button>}
        </div>

        <details class="card flat" style={{ padding: "10px 12px" }}>
          <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: "13px" }}>Correggi dati e dettagli originali</summary>
          <div class="stack" style={{ gap: "10px", marginTop: "10px" }}>
            <div class="row" style={{ gap: "8px" }}>
              <label class="field" style={{ flex: 1 }}>Data corretta<input class="input" type="date" value={m.corrected.date ?? ""} onChange={(e) => A.updateMovement(m.id, { corrected: { ...m.corrected, date: (e.target as HTMLInputElement).value || undefined } }, false)} /></label>
              <label class="field" style={{ flex: 1 }}>Importo corretto<input class="input" inputMode="decimal" placeholder={String(m.amount).replace(".", ",")} value={m.corrected.amount != null ? String(m.corrected.amount).replace(".", ",") : ""}
                onChange={(e) => { const v = parseAmount((e.target as HTMLInputElement).value); A.updateMovement(m.id, { corrected: { ...m.corrected, amount: Number.isFinite(v) ? v : undefined } }, false); }} /></label>
            </div>
            <p class="faint" style={{ margin: 0, fontSize: "12px" }}>Il nome si cambia dalla matita accanto al titolo.</p>
            <div class="faint" style={{ fontSize: "12px", display: "grid", gap: "3px" }}>
              <span>Originale: {m.date} · {eurExact(m.amount)} · {m.description}</span>
              {m.sourceType && <span>Tipo banca: {m.sourceType}</span>}
              {m.externalId && <span>Codice banca: {m.externalId}</span>}
              <span>Classificazione: {m.lock ? "manuale" : m.ruleStatus === "rule" ? "da regola" : m.ruleStatus === "import" ? "dall'importazione" : m.ruleStatus === "auto-match" ? "abbinamento automatico" : "nessuna"}</span>
              {Object.keys(m.raw ?? {}).length > 0 && <pre style={{ whiteSpace: "pre-wrap", fontSize: "11px", margin: "6px 0 0", fontFamily: "var(--mono)" }}>{JSON.stringify(m.raw, null, 1)}</pre>}
            </div>
          </div>
        </details>
      </div>
      {picker && <CategoryPicker anchor={picker} value={m.categoryId} direction={m.type === "income" ? "income" : m.type === "expense" ? "expense" : ""}
        onClose={() => setPicker(null)} onPick={(cid) => { A.setCategory(m.id, cid); setPicker(null); }} />}
      {rule && <RuleEditor rule={rule} onClose={() => setRule(null)} />}
    </Drawer>
  );
}

/** Titolo modificabile: matita → campo, Invio salva, Esc annulla. Il testo della banca resta sotto, intatto. */
function TitleEditor({ m, autoEdit }: { m: Movement; autoEdit: boolean }) {
  const [edit, setEdit] = useState(autoEdit);
  const [text, setText] = useState(() => titleOf(m));
  const [all, setAll] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const title = titleOf(m);
  useEffect(() => { if (!edit) setText(title); }, [title, edit]);
  useEffect(() => { if (edit) { ref.current?.focus(); ref.current?.select(); } }, [edit]);
  const others = edit ? MA.sameDescriptionCount(m.id) : 0;
  const save = (value = text) => {
    setEdit(false);
    if (value.trim() === title && !all) return;
    const r = MA.renameMovement(m.id, value, all);
    setAll(false);
    toast(r.count > 1 ? `Nome aggiornato su ${r.count} movimenti` : value.trim() ? "Nome aggiornato" : "Torna il nome della banca", { label: "Annulla", run: r.undo });
  };
  const cancel = () => { setEdit(false); setText(title); setAll(false); };
  return (
    <div class="mov-dtitle-wrap">
      {edit ? (
        <div class="mov-dtitle-edit">
          <input ref={ref} class="input mov-dtitle-input" value={text} aria-label="Nome del movimento" placeholder={titleOf({ description: m.description, corrected: {} })}
            onInput={(e) => setText((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); save(); }
              else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
            }} />
          {others > 0 && (
            <label class="mov-dcheck"><input type="checkbox" checked={all} onChange={(e) => setAll((e.target as HTMLInputElement).checked)} />
              Applica anche agli altri {others} {others === 1 ? "movimento" : "movimenti"} con la stessa descrizione</label>
          )}
          <div class="row wrap" style={{ gap: "6px" }}>
            <button class="btn sm primary" onClick={() => save()}>Salva</button>
            <button class="btn sm ghost" onClick={cancel}>Annulla</button>
            {m.corrected.description && <button class="btn sm ghost" onClick={() => save("")}>Ripristina il nome della banca</button>}
          </div>
        </div>
      ) : (
        <button class="mov-dtitle" onClick={() => setEdit(true)} title="Rinomina">
          <span>{title}</span><span class="mov-dpen" aria-hidden="true"><Pencil size={16} /></span>
        </button>
      )}
      <div class="mov-dorig">Nome originale della banca: <span>{m.description || "—"}</span></div>
    </div>
  );
}

function TransferCandidates({ id }: { id: string }) {
  const cands = A.transferCandidates(id);
  if (!cands.length) return <p class="faint" style={{ margin: "8px 0 0", fontSize: "12.5px" }}>Nessun movimento di importo opposto su un altro conto entro 12 giorni.</p>;
  return (
    <div class="list" style={{ marginTop: "6px" }}>
      {cands.map((x) => (
        <div class="li" key={x.id} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
          <div><div class="t">{x.account} · {fullDate(dateOf(x))}</div><div class="s">{descOf(x)} · {TYPE_LABEL[x.type]}</div></div>
          <button class="btn sm" onClick={() => { A.linkTransfer(id, x.id); toast("Giroconto collegato"); }}>Collega</button>
        </div>
      ))}
    </div>
  );
}

function SplitEditor({ id, onDone }: { id: string; onDone: () => void }) {
  const m = byId().get(id)!;
  const total = amountOf(m);
  const s = getSnap();
  const defType = (v: number): MovementType => (v < 0 ? "expense" : "income");
  const [rows, setRows] = useState<Split[]>(() => m.splits.length ? m.splits.map((x) => ({ ...x })) : [A.newSplit(total, m.categoryId, m.type || defType(total))]);
  const [picker, setPicker] = useState<{ i: number; r: DOMRect } | null>(null);
  const sum = splitTotal({ ...m, splits: rows });
  const diff = Math.round((total - sum) * 100) / 100;
  const cats = catById();
  const up = (i: number, p: Partial<Split>) => setRows((x) => x.map((y, j) => (j === i ? { ...y, ...p } : y)));
  const accounts = s.accounts.filter((x) => x.id !== m.account && !x.archived);
  return (
    <div class="card flat" style={{ padding: "12px" }}>
      <div class="card-title"><Icon name="split" size={16} />Quote</div>
      <p class="hint">La somma delle quote deve essere uguale all'importo ({eurExact(total)}). Le analisi usano le quote al posto del movimento.</p>
      <div class="stack" style={{ gap: "10px" }}>
        {rows.map((r, i) => {
          const c = cats.get(r.categoryId);
          return (
            <div key={r.id} class="split-row">
              <input class="input" inputMode="decimal" value={String(r.amount).replace(".", ",")} onChange={(e) => { const v = parseAmount((e.target as HTMLInputElement).value); if (Number.isFinite(v)) up(i, { amount: v }); }} aria-label="Importo quota" />
              <select class="input" value={r.type} onChange={(e) => { const t = (e.target as HTMLSelectElement).value as MovementType; up(i, { type: t, ...(needsCategory(t) ? {} : { categoryId: "" }), ...(isTransfer(t) || t === "advance_out" || t === "refund_in" ? {} : { counterparty: "" }) }); }} aria-label="Tipo quota">
                {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
              </select>
              <button class="icon-btn" aria-label="Elimina quota" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><Icon name="x" /></button>
              <div class="split-field">
                {needsCategory(r.type)
                  ? <button class="input" style={{ width: "100%", textAlign: "left", cursor: "pointer", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }} onClick={(e) => setPicker({ i, r: (e.currentTarget as HTMLElement).getBoundingClientRect() })}>{c ? `${c.icon} ${c.label}` : "Categoria…"}</button>
                  : isTransfer(r.type)
                    ? <select class="input" value={r.counterparty} onChange={(e) => { const v = (e.target as HTMLSelectElement).value; up(i, { counterparty: v === NEW_DEPOSIT ? A.createAccount({ name: depositNameFor(m.account), kind: "deposit" }) : v }); }} aria-label="Conto collegato">
                        <option value="">{r.amount < 0 ? "Verso il conto…" : "Dal conto…"}</option>
                        {accounts.map((x) => <option key={x.id} value={x.id}>{x.name}{x.kind === "deposit" ? " (deposito)" : ""}</option>)}
                        {!s.accounts.some((x) => x.id === depositNameFor(m.account)) && <option value={NEW_DEPOSIT}>＋ Nuovo conto deposito / vincolato…</option>}
                      </select>
                    : r.type === "advance_out" || r.type === "refund_in"
                      ? <input class="input" style={{ width: "100%" }} placeholder="Persona" value={r.counterparty} onChange={(e) => up(i, { counterparty: (e.target as HTMLInputElement).value })} />
                      : <span class="faint" style={{ fontSize: "12px" }}>{r.type ? "Nessuna categoria per questo tipo" : "Scegli il tipo"}</span>}
                {r.type === "expense" && r.amount > 0 && c && <span class="faint split-note">Rimborso: riduce la spesa di «{c.label}».</span>}
                {isTransfer(r.type) && isDepositAccount(r.counterparty) && <span class="faint split-note">Vincolo: il movimento sul conto deposito lo crea l'app.</span>}
              </div>
            </div>
          );
        })}
      </div>
      <div class="row between" style={{ marginTop: "10px" }}>
        <button class="btn sm" onClick={() => setRows((x) => [...x, A.newSplit(diff, "", defType(diff || total))])}><Icon name="plus" />Quota</button>
        <span class={diff === 0 ? "in" : "warn"} style={{ fontSize: "12.5px", fontWeight: 600 }}>{diff === 0 ? "Quadra ✓" : `Mancano ${eurExact(diff)}`}</span>
      </div>
      <div class="row" style={{ gap: "8px", marginTop: "10px" }}>
        <button class="btn sm primary" disabled={diff !== 0} onClick={() => { A.setSplits(id, rows); onDone(); toast("Quote salvate"); }}>Salva quote</button>
        {m.splits.length > 0 && <button class="btn sm" onClick={() => { A.setSplits(id, []); onDone(); }}>Rimuovi quote</button>}
        <button class="btn sm ghost" onClick={onDone}>Annulla</button>
      </div>
      {/* tutte le categorie: scegliendone una di entrata o di spesa, il tipo della quota si adegua */}
      {picker && <CategoryPicker anchor={picker.r} value={rows[picker.i].categoryId} direction="" onClose={() => setPicker(null)} onPick={(cid) => {
        const d = cats.get(cid)?.direction;
        up(picker.i, { categoryId: cid, ...(d ? { type: d as MovementType } : {}) });
        setPicker(null);
      }} />}
    </div>
  );
}
