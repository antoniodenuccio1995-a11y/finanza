import { useState } from "preact/hooks";
import type { Account } from "../../domain/types.ts";
import { accountBalances, balanceAt, balanceChecks, type CheckResult } from "../../analytics/balances.ts";
import { addDays } from "../../analytics/dates.ts";
import { openAdvances } from "../../analytics/advances.ts";
import { getSnap, lines, memo } from "../../state/store.ts";
import * as A from "../../state/actions.ts";
import { Dialog, Empty, Seg, toast } from "../components/common.tsx";
import { Icon } from "../icons.tsx";
import { goMovements } from "../drill.ts";
import { LineChart } from "../charts/LineChart.tsx";
import { CountUp } from "../charts/base.tsx";
import { Spark } from "../charts/Shapes.tsx";
import { cap, eur, eurShort, fullDate, KIND_LABEL, monthLabel, parseAmount, todayIso } from "../format.ts";

const KIND = KIND_LABEL;

export function Accounts() {
  const s = getSnap();
  const [range, setRange] = useState<"12" | "24" | "all">("12");
  const [edit, setEdit] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const b = memo("balances.m", () => accountBalances(lines(), s.accounts, { granularity: "month", monthStartDay: 1 }));
  const adv = memo("advances", () => openAdvances(lines()));
  if (!s.movements.length) return <>
    <Empty icon="🏦" title="Nessun conto con movimenti"><div class="row wrap" style={{ gap: "8px", justifyContent: "center" }}><a class="btn primary" href="#importa">Importa un estratto conto</a><button class="btn" onClick={() => setAdding(true)}><Icon name="plus" />Nuovo conto</button></div></Empty>
    {adding && <NewAccount onClose={() => setAdding(false)} />}
  </>;
  const n = range === "all" ? b.keys.length : Math.min(b.keys.length, Number(range));
  const k0 = b.keys.length - n;
  const keys = b.keys.slice(k0);
  const prev12 = b.netWorth[Math.max(0, b.keys.length - 13)] ?? 0;
  const lastDate = new Map<string, string>();
  for (const m of s.movements) if (!m.deletedAt && (lastDate.get(m.account) ?? "") < m.date) lastDate.set(m.account, m.date);
  const visible = b.accounts.filter((a) => !a.archived);
  const closed = b.accounts.filter((a) => a.archived && (lastDate.has(a.id) || s.accounts.find((x) => x.id === a.id)?.closedAt));
  const kindOf = (id: string) => s.accounts.find((x) => x.id === id)?.kind;
  const locked = visible.filter((a) => kindOf(a.id) === "deposit").reduce((n, a) => n + a.current, 0);
  const color = (id: string) => s.accounts.find((a) => a.id === id)?.color ?? "var(--s0)";
  const learned = new Set((s.settings.importProfiles ?? []).map((p) => p.account));
  const checks = memo("checks", () => new Map(s.accounts.map((a) => [a.id, balanceChecks(lines(), s.accounts, a.id)])));
  const status = (id: string) => accountStatus(s.accounts.find((x) => x.id === id), checks.get(id) ?? [], lastDate.has(id));
  const withMov = visible.filter((a) => lastDate.has(a.id));
  const verified = withMov.filter((a) => status(a.id).tone === "ok").length;
  const [closing, setClosing] = useState<string | null>(null);

  return (
    <div class="stack enter">
      <div class="grid g-hero">
        <div class="card hero">
          <div class="eyebrow">Patrimonio netto</div>
          <div class="big"><CountUp value={b.current.netWorth} format={eur} /></div>
          <div class="row wrap" style={{ gap: "8px" }}>
            <span class={"delta " + (b.current.netWorth >= prev12 ? "up" : "down")}>{b.current.netWorth >= prev12 ? "▲" : "▼"} {eur(Math.abs(b.current.netWorth - prev12))} in 12 mesi</span>
            <span class="faint" style={{ fontSize: "12.5px" }}>Liquidità {eur(b.current.liquidity - locked)}{Math.abs(locked) > 0.005 && <> · Vincolato {eur(locked)}</>} · Investito (al costo) {eur(b.current.investedAtCost)}</span>
          </div>
          <div style={{ marginTop: "14px" }}>
            <div class="row between" style={{ marginBottom: "4px" }}><span class="faint" style={{ fontSize: "12px" }}>Andamento</span>
              <Seg value={range} onChange={setRange} options={[["12", "12 mesi"], ["24", "24 mesi"], ["all", "Tutto"]]} /></div>
            <LineChart onPick={(i) => goMovements({ month: keys[i], label: `Movimenti di ${monthLabel(keys[i])}` })} xLabels={keys.map((k) => cap(monthLabel(k)))} axisLabel={(i) => monthLabel(keys[i], true)} tickEvery={Math.max(1, Math.ceil(keys.length / 6))}
              yFormat={eur} yTick={eurShort} zero={false} height={230}
              series={[
                { id: "nw", label: "Patrimonio", color: "var(--accent)", values: b.netWorth.slice(k0), area: true, width: 2.5 },
                { id: "liq", label: "Liquidità", color: "var(--s1)", values: b.liquidity.slice(k0) },
                { id: "inv", label: "Investito", color: "var(--s2)", values: b.invested.slice(k0), dashed: true },
              ]} />
          </div>
        </div>
        <div class="card">
          <h2>Crediti verso altri</h2>
          <p class="hint">Anticipi pagati per altre persone e rimborsi ricevuti.</p>
          {adv.items.length === 0 ? <p class="faint">Nessun anticipo registrato.</p> : (
            <>
              <div class="mid money" style={{ marginBottom: "10px" }}>{eur(adv.totals.outstanding)} <span class="faint" style={{ fontSize: "13px", fontWeight: 500 }}>da recuperare</span></div>
              <div class="list">
                {adv.items.slice(0, 8).map((x) => (
                  <div class="li clickable" key={x.key} onClick={() => goMovements({ ids: [...new Set(x.lineIds.map((id) => id.split("::")[0]))], label: `Anticipi e rimborsi · ${x.counterparty || "senza nome"}` })}>
                    <div class="avatar">🤝</div>
                    <div><div class="t">{x.counterparty || "Senza nome"}</div><div class="s">{x.count} movimenti · ultimo {fullDate(x.lastDate)}</div></div>
                    <div style={{ textAlign: "right" }}><div class={"money " + (x.outstanding > 0.005 ? "warn" : "in")} style={{ fontWeight: 650 }}>{x.outstanding > 0.005 ? eur(x.outstanding) : "Saldato"}</div><div class="faint" style={{ fontSize: "11.5px" }}>anticipati {eur(x.advanced)}</div></div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div class="row between wrap" style={{ gap: "8px" }}>
        <div class="row" style={{ gap: "10px", flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: "16px" }}>I tuoi conti <span class="faint" style={{ fontWeight: 500 }}>· {visible.length}</span></h2>
          {withMov.length > 0 && <span class={"tag " + (verified === withMov.length ? "good" : "warn")} title="Conti con movimenti il cui saldo torna con quello della banca">{verified === withMov.length ? "✓ " : ""}Saldi verificati {verified} su {withMov.length}</span>}
        </div>
        <button class="btn primary" onClick={() => setAdding(true)}><Icon name="plus" />Nuovo conto</button>
      </div>
      <div class="grid g-3">
        {visible.map((a) => {
          const acc = s.accounts.find((x) => x.id === a.id);
          const st = status(a.id);
          return (
            <div class="card acc-card" key={a.id}>
              <div class="row between">
                <div class="row" style={{ gap: "9px" }}><i class="swatch" style={{ background: color(a.id), width: "11px", height: "11px", borderRadius: "50%" }} /><b>{a.name}</b></div>
                <span class="faint" style={{ fontSize: "11.5px" }}>{learned.has(a.id) && <span class="tag good" title="Gli estratti conto di questo conto si importano da soli" style={{ marginRight: "6px" }}>🧠 formato imparato</span>}{KIND[a.kind]}</span>
              </div>
              <div class="row between clickable pad" style={{ alignItems: "flex-end", marginTop: "10px" }} title="Vedi i movimenti del conto" onClick={() => goMovements({ account: a.id, label: `Conto ${a.name}` })}>
                <div>
                  <div class={"mid money " + (a.current < 0 ? "bad" : "")}>{eur(a.current)}</div>
                  <div class="faint" style={{ fontSize: "11.5px" }}>{lastDate.get(a.id) ? "ultimo movimento " + fullDate(lastDate.get(a.id)!) : "nessun movimento"}</div>
                </div>
                <Spark values={a.series.slice(-12)} color={color(a.id)} width={110} height={40} />
              </div>
              {st.text && <button class={"acc-st " + st.tone} onClick={() => setChecking(a.id)} title="Saldo reale e controlli">{st.icon} {st.text}</button>}
              {edit === a.id && acc ? <AccountEditor a={acc} onDone={() => setEdit(null)} onCloseAccount={() => { setEdit(null); setClosing(a.id); }} /> : (
                <div class="row" style={{ gap: "6px", marginTop: "8px" }}>
                  <button class={"btn sm" + (st.tone === "todo" || st.tone === "warn" ? " primary" : "")} onClick={() => setChecking(a.id)}>Saldo a data</button>
                  <button class="btn sm ghost" onClick={() => setEdit(a.id)}>Colore e altro</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {adding && <NewAccount onClose={() => setAdding(false)} />}
      {closed.length > 0 && (
        <details class="card closed-acc">
          <summary><b>Conti chiusi</b> <span class="faint">· {closed.length}</span></summary>
          <div class="list" style={{ marginTop: "8px" }}>
            {closed.map((a) => {
              const acc = s.accounts.find((x) => x.id === a.id);
              return (
                <div class="li" key={a.id} style={{ gridTemplateColumns: "auto minmax(0,1fr) auto" }}>
                  <i class="swatch" style={{ background: color(a.id), width: "10px", height: "10px", borderRadius: "50%" }} />
                  <div class="clickable" onClick={() => goMovements({ account: a.id, label: `Conto ${a.name} (chiuso)` })}><div class="t">{a.name} <span class="faint">· {KIND[a.kind]}</span></div>
                    <div class="s">{acc?.closedAt ? "chiuso il " + fullDate(acc.closedAt) : "archiviato"} · saldo <span class={"money " + (Math.abs(a.current) > 0.005 ? "warn" : "")}>{eur(a.current)}</span>{Math.abs(a.current) > 0.005 && " (non è a zero)"}</div></div>
                  <button class="btn sm ghost" onClick={() => { A.reopenAccount(a.id); toast(`${a.name} riaperto`); }}>Riapri</button>
                </div>
              );
            })}
          </div>
        </details>
      )}
      {checking && s.accounts.some((a) => a.id === checking) && <BalanceDialog id={checking} lastDate={lastDate.get(checking) ?? ""} onClose={() => setChecking(null)} />}
      {closing && s.accounts.some((a) => a.id === closing) && <CloseDialog id={closing} lastDate={lastDate.get(closing) ?? ""} onClose={() => setClosing(null)} />}
      <p class="faint" style={{ fontSize: "12px" }}>Saldo del conto = saldo reale più recente che hai inserito + i movimenti successivi, <b>giroconti compresi</b> (in Movimenti, invece, «entrate meno uscite» li esclude). Senza un saldo reale il conto parte da zero e può risultare negativo: inserisci il saldo che vedi nell'app della banca con «Saldo a data».</p>
    </div>
  );
}

/** Stato del saldo di un conto, per la scheda: verificato, non torna, da verificare. */
function accountStatus(acc: Account | undefined, checks: readonly CheckResult[], hasMov: boolean): { tone: "ok" | "warn" | "todo" | ""; icon: string; text: string } {
  if (!acc) return { tone: "", icon: "", text: "" };
  const bad = checks.find((c) => !c.anchor && c.diff !== 0);
  if (bad) return { tone: "warn", icon: "⚠", text: `Non torna con il saldo del ${fullDate(bad.date)}: differenza ${eur(Math.abs(bad.diff))}` };
  const anchor = checks.find((c) => c.anchor);
  if (anchor) return { tone: "ok", icon: "✓", text: `Saldo verificato al ${fullDate(anchor.date)}` };
  if (acc.kind === "deposit") return { tone: "", icon: "🔒", text: "Si aggiorna da solo con sottoscrizioni e rientri" };
  if (!hasMov) return { tone: "", icon: "", text: "" };
  if (acc.initialBalance || acc.initialDate) return { tone: "", icon: "ⓘ", text: `Saldo di partenza ${eur(acc.initialBalance)}${acc.initialDate ? " al " + fullDate(acc.initialDate) : ""}: non verificato` };
  return { tone: "todo", icon: "!", text: "Calcolato da zero: manca il saldo reale" };
}

/**
 * Saldo più vecchio che non torna: diff = saldo della banca − saldo calcolato = (movimenti dell'app − movimenti reali)
 * nel periodo fino al punto di partenza. Positivo: nell'app il periodo vale di più (manca un'uscita o c'è un'entrata doppia).
 */
const gapText = (diff: number, from: string, to: string) =>
  `Dal ${fullDate(from)} al ${fullDate(to)} i movimenti nell'app valgono ${eur(Math.abs(diff))} ${diff > 0 ? "in più" : "in meno"} di quelli della banca: forse ${diff > 0 ? "manca un'uscita o c'è un'entrata doppia" : "manca un'entrata o c'è un'uscita doppia"} (un estratto conto non importato?).`;

/** Saldo reale a una data: diventa il punto di partenza del conto; i saldi più vecchi fanno da controllo. */
function BalanceDialog({ id, lastDate, onClose }: { id: string; lastDate: string; onClose: () => void }) {
  const s = getSnap();
  const acc = s.accounts.find((a) => a.id === id)!;
  const [date, setDate] = useState(todayIso());
  const [v, setV] = useState("");
  const all = lines();
  const list = balanceChecks(all, s.accounts, id);
  const anchor = list.find((c) => c.anchor);
  const computed = date ? balanceAt(all, s.accounts, id, date) : 0;
  const n = parseAmount(v);
  const ok = Number.isFinite(n) && !!date;
  const diff = ok ? Math.round((n - computed) * 100) / 100 : 0;
  const willAnchor = !anchor || date >= anchor.date;
  const save = () => { A.addBalanceCheck(id, date, n); toast(willAnchor ? `Saldo di ${acc.name} aggiornato` : "Saldo salvato come controllo"); setV(""); };
  // movimenti tra il saldo che non torna (escluso: è a fine giornata) e il punto di partenza (incluso)
  const period = (c: CheckResult) => {
    const to = anchor?.date ?? c.date, from = addDays(c.date, 1);
    goMovements({ account: id, from, to, label: `${acc.name} dal ${fullDate(from)} al ${fullDate(to)}` });
  };
  return (
    <Dialog onClose={onClose} label={"Saldo reale di " + acc.name}>
      <div class="row between"><h2 style={{ margin: 0, fontSize: "17px" }}>Saldo reale · {acc.name}</h2><button class="icon-btn" onClick={onClose} aria-label="Chiudi"><Icon name="x" /></button></div>
      <p class="hint" style={{ margin: "8px 0 12px" }}>Guarda il saldo nell'app della banca (o in fondo all'estratto conto) e scrivilo qui con la sua data: vale a fine giornata, con i movimenti di quel giorno compresi. Da lì l'app calcola il saldo giusto, anche all'indietro.</p>
      <div class="row" style={{ gap: "8px", alignItems: "flex-start" }}>
        <label class="field" style={{ flex: 1 }}>Data<input class="input" type="date" value={date} max="2100-12-31" onInput={(e) => setDate((e.target as HTMLInputElement).value)} />
          {lastDate && lastDate !== date && <button class="chip" style={{ justifySelf: "start", marginTop: "2px" }} onClick={() => setDate(lastDate)}>ultimo movimento: {fullDate(lastDate)}</button>}</label>
        <label class="field" style={{ flex: 1 }}>Saldo €<input class="input" inputMode="decimal" placeholder="es. 2.345,67" value={v} autoFocus onInput={(e) => setV((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === "Enter" && ok) save(); }} /></label>
      </div>
      <div class="bal-box">
        <div class="row between"><span class="muted">Secondo l'app, a fine giornata del {date ? fullDate(date) : "…"}</span><b class={"money " + (computed < 0 ? "bad" : "")}>{eur(computed)}</b></div>
        {ok && <>
          <div class="row between"><span class="muted">Saldo della banca</span><b class="money">{eur(n)}</b></div>
          <div class={"bal-res " + (diff === 0 ? "ok" : "warn")}>
            {diff === 0 ? "✓ Torna al centesimo."
              : willAnchor ? <>La banca ha {eur(Math.abs(diff))} {diff > 0 ? "in più" : "in meno"} di quanto calcola l'app{!anchor && !acc.initialBalance ? " (mancava il saldo di partenza)" : ""}. Salvando, il saldo del conto diventa quello della banca e anche lo storico si ricalcola.</>
              : <>{gapText(diff, date, anchor!.date)} Il punto di partenza resta il {fullDate(anchor!.date)}.</>}
          </div>
        </>}
        <div class="row" style={{ justifyContent: "flex-end", marginTop: "10px" }}><button class="btn primary" disabled={!ok} onClick={save}><Icon name="check" />{willAnchor ? "Salva il saldo" : "Salva come controllo"}</button></div>
      </div>
      {list.length > 0 && <>
        <h3 style={{ fontSize: "13.5px", margin: "16px 0 6px" }}>Saldi inseriti</h3>
        <div class="list">
          {list.map((c) => (
            <div class="li" key={c.date} style={{ gridTemplateColumns: "auto minmax(0,1fr) auto" }}>
              <div class={"avatar bal-av " + (c.anchor ? "anchor" : c.diff === 0 ? "ok" : "warn")}>{c.anchor ? "📍" : c.diff === 0 ? "✓" : "⚠"}</div>
              <div>
                <div class="t">{fullDate(c.date)} · <span class="money">{eur(c.balance)}</span></div>
                <div class="s" style={{ whiteSpace: "normal" }}>{c.anchor ? "Punto di partenza del saldo" : c.diff === 0 ? "Torna con i movimenti importati" : <>{gapText(c.diff, c.date, anchor?.date ?? c.date)} <button class="linklike" onClick={() => period(c)}>Vedi i movimenti del periodo</button></>}</div>
              </div>
              <button class="icon-btn" aria-label={"Togli il saldo del " + fullDate(c.date)} title="Togli" onClick={() => A.removeBalanceCheck(id, c.date)}><Icon name="trash" size={15} /></button>
            </div>
          ))}
        </div>
      </>}
      {!list.length && (acc.initialBalance !== 0 || acc.initialDate) && <p class="faint" style={{ fontSize: "12px", marginTop: "12px" }}>Ora il conto parte dal saldo di partenza {eur(acc.initialBalance)}{acc.initialDate ? ` al ${fullDate(acc.initialDate)}` : ""} (dalla versione precedente): il primo saldo reale che inserisci lo sostituisce.</p>}
    </Dialog>
  );
}

function AccountEditor({ a, onDone, onCloseAccount }: { a: Account; onDone: () => void; onCloseAccount: () => void }) {
  const [c, setC] = useState(a.color);
  const [k, setK] = useState(a.kind);
  return (
    <div class="stack" style={{ gap: "8px", marginTop: "10px" }}>
      <div class="row" style={{ gap: "8px", alignItems: "flex-end" }}>
        <label class="field" style={{ flex: 1 }}>Tipo<select class="input" value={k} onChange={(e) => setK((e.target as HTMLSelectElement).value as Account["kind"])}>{Object.entries(KIND).map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select></label>
        <label class="field">Colore<input type="color" value={c.startsWith("#") ? c : "#6c7988"} onInput={(e) => setC((e.target as HTMLInputElement).value)} style={{ width: "40px", height: "36px", border: 0, background: "none" }} /></label>
      </div>
      <div class="row" style={{ gap: "8px" }}>
        <button class="btn sm primary" onClick={() => { A.updateAccount(a.id, { color: c, kind: k }); toast("Conto aggiornato"); onDone(); }}>Salva</button>
        <button class="btn sm ghost" onClick={onDone}>Annulla</button>
        <button class="btn sm ghost" style={{ marginLeft: "auto", color: "var(--bad-ink)" }} onClick={onCloseAccount}>Chiudi il conto…</button>
      </div>
    </div>
  );
}

/** Nuovo conto (es. BBVA, Widiba): nome, tipo, colore e, se serve, saldo iniziale. */
function NewAccount({ onClose }: { onClose: () => void }) {
  const s = getSnap();
  const [p, setP] = useState({ name: "", kind: "bank" as Account["kind"], color: A.nextAccountColor(s.accounts), balance: "", date: todayIso() });
  const name = p.name.trim();
  const dup = name ? s.accounts.find((a) => a.id.toLowerCase().replace(/\s+/g, " ") === name.toLowerCase().replace(/\s+/g, " ")) : undefined;
  const save = () => {
    const n = parseAmount(p.balance);
    const id = A.createAccount({ name, kind: p.kind, color: p.color, check: Number.isFinite(n) && p.date ? { date: p.date, balance: n } : undefined });
    toast(`Conto ${id} creato`, { label: "Importa l'estratto conto", run: () => { location.hash = "#importa"; } });
    onClose();
  };
  return (
    <Dialog onClose={onClose} label="Nuovo conto">
      <div class="row between"><h2 style={{ margin: 0, fontSize: "17px" }}>Nuovo conto</h2><button class="icon-btn" onClick={onClose} aria-label="Chiudi"><Icon name="x" /></button></div>
      <div class="stack" style={{ gap: "12px", marginTop: "14px" }}>
        <label class="field">Nome<input class="input" value={p.name} autoFocus placeholder="es. BBVA, Widiba, Fineco" onInput={(e) => setP({ ...p, name: (e.target as HTMLInputElement).value })}
          onKeyDown={(e) => { if (e.key === "Enter" && name && !dup) save(); }} />
          {dup && <span class="warn" style={{ fontSize: "12px", fontWeight: 500 }}>Esiste già un conto «{dup.name}»{dup.archived ? " (archiviato: lo riattivo)" : ""}.</span>}</label>
        <div class="row" style={{ gap: "8px" }}>
          <label class="field" style={{ flex: 1 }}>Tipo<select class="input" value={p.kind} onChange={(e) => setP({ ...p, kind: (e.target as HTMLSelectElement).value as Account["kind"] })}>
            {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <div class="field" style={{ flex: 1 }}>Colore
            <div class="row" style={{ gap: "6px", flexWrap: "wrap", paddingTop: "4px" }}>
              {A.ACCOUNT_COLORS.map((c) => <button key={c} type="button" aria-label={"Colore " + c} aria-pressed={p.color === c} onClick={() => setP({ ...p, color: c })}
                style={{ width: "24px", height: "24px", borderRadius: "50%", background: c, border: p.color === c ? "2px solid var(--text)" : "2px solid transparent", cursor: "pointer", transition: "transform 150ms ease", transform: p.color === c ? "scale(1.12)" : "none" }} />)}
            </div>
          </div>
        </div>
        <div class="row" style={{ gap: "8px" }}>
          <label class="field" style={{ flex: 1 }}><span>Saldo reale € <span class="faint" style={{ fontWeight: 450 }}>(facoltativo)</span></span><input class="input" inputMode="decimal" placeholder="es. 1.250,00" value={p.balance} onInput={(e) => setP({ ...p, balance: (e.target as HTMLInputElement).value })} /></label>
          <label class="field" style={{ flex: 1 }}>Al giorno<input class="input" type="date" value={p.date} onInput={(e) => setP({ ...p, date: (e.target as HTMLInputElement).value })} /></label>
        </div>
        <p class="faint" style={{ fontSize: "12px", margin: 0 }}>Poi carica un estratto conto di questa banca da <b>Importa</b>: la prima volta mi indichi le colonne e da lì in poi lo riconosco da solo.</p>
        <div class="row" style={{ gap: "8px", justifyContent: "flex-end" }}>
          <button class="btn ghost" onClick={onClose}>Annulla</button>
          <button class="btn primary" disabled={!name || !!(dup && !dup.archived)} onClick={save}>Crea conto</button>
        </div>
      </div>
    </Dialog>
  );
}

/** Chiusura del conto: data e, se serve, saldo a zero a quella data. Il conto resta nello storico. */
function CloseDialog({ id, lastDate, onClose }: { id: string; lastDate: string; onClose: () => void }) {
  const s = getSnap();
  const acc = s.accounts.find((a) => a.id === id)!;
  const [date, setDate] = useState(lastDate || todayIso());
  const bal = date ? balanceAt(lines(), s.accounts, id, date) : 0;
  const after = lines().filter((l) => l.account === id && l.date > date).length;
  const notZero = Math.abs(bal) > 0.005;
  const [zero, setZero] = useState(true);
  const done = () => {
    const added = notZero && zero && !(acc.checks ?? []).some((c) => c.date === date);
    A.closeAccount(id, date, notZero && zero);
    toast(`${acc.name} chiuso`, { label: "Annulla", run: () => { A.reopenAccount(id); if (added) A.removeBalanceCheck(id, date); } });
    onClose();
  };
  return (
    <Dialog onClose={onClose} label={"Chiudi il conto " + acc.name}>
      <div class="row between"><h2 style={{ margin: 0, fontSize: "17px" }}>Chiudere {acc.name}?</h2><button class="icon-btn" onClick={onClose} aria-label="Chiudi"><Icon name="x" /></button></div>
      <p class="hint" style={{ margin: "8px 0 12px" }}>Il conto sparisce dagli elenchi e dalle scelte, ma i suoi movimenti restano: analisi, grafici e patrimonio del passato non cambiano. Puoi riaprirlo quando vuoi da «Conti chiusi».</p>
      <label class="field">Chiuso il<input class="input" type="date" value={date} onInput={(e) => setDate((e.target as HTMLInputElement).value)} /></label>
      <div class="bal-box">
        <div class="row between"><span class="muted">Saldo calcolato a fine giornata del {date ? fullDate(date) : "…"}</span><b class={"money " + (notZero ? "warn" : "")}>{eur(bal)}</b></div>
        {notZero
          ? <label class="row" style={{ gap: "8px", fontSize: "12.5px", alignItems: "flex-start" }}><input type="checkbox" checked={zero} onChange={(e) => setZero((e.target as HTMLInputElement).checked)} style={{ marginTop: "2px" }} />
              <span>La banca l'ha chiuso a zero: aggiungi un saldo reale di 0,00 € al {fullDate(date)} (la differenza di {eur(Math.abs(bal))} viene dal saldo di partenza mancante o da movimenti non importati).</span></label>
          : <div class="bal-res ok">✓ Il conto è a zero.</div>}
        {after > 0 && <div class="bal-res warn">Ci sono {after} movimenti dopo questa data: restano, ma controlla la data di chiusura.</div>}
      </div>
      <div class="row" style={{ gap: "8px", justifyContent: "flex-end", marginTop: "14px" }}>
        <button class="btn ghost" onClick={onClose}>Annulla</button>
        <button class="btn primary" disabled={!date} onClick={done}>Chiudi il conto</button>
      </div>
    </Dialog>
  );
}
