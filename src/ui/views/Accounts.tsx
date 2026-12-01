import { useState } from "preact/hooks";
import type { Account } from "../../domain/types.ts";
import { accountBalances } from "../../analytics/balances.ts";
import { openAdvances } from "../../analytics/advances.ts";
import { getSnap, lines, memo } from "../../state/store.ts";
import * as A from "../../state/actions.ts";
import { Dialog, Empty, Seg, toast } from "../components/common.tsx";
import { Icon } from "../icons.tsx";
import { goMovements } from "../drill.ts";
import { LineChart } from "../charts/LineChart.tsx";
import { CountUp } from "../charts/base.tsx";
import { Spark } from "../charts/Shapes.tsx";
import { cap, eur, eurShort, fullDate, KIND_LABEL, monthLabel, parseAmount } from "../format.ts";

const KIND = KIND_LABEL;

export function Accounts() {
  const s = getSnap();
  const [range, setRange] = useState<"12" | "24" | "all">("12");
  const [edit, setEdit] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const b = memo("balances.m", () => accountBalances(lines(), s.accounts, { granularity: "month", monthStartDay: 1 }));
  const adv = memo("advances", () => openAdvances(lines()));
  if (!s.movements.length) return <>
    <Empty icon="🏦" title="Nessun conto con movimenti"><div class="row wrap" style={{ gap: "8px", justifyContent: "center" }}><a class="btn primary" href="#importa">Importa un estratto conto</a><button class="btn" onClick={() => setAdding(true)}><Icon name="plus" />Nuovo conto</button></div></Empty>
    {adding && <NewAccount onClose={() => setAdding(false)} />}
  </>;
  const n = range === "all" ? b.keys.length : Math.min(b.keys.length, Number(range));
  const k0 = b.keys.length - n;
  const keys = b.keys.slice(k0);
  const last = (arr: number[]) => arr[arr.length - 1] ?? 0;
  const prev12 = b.netWorth[Math.max(0, b.keys.length - 13)] ?? 0;
  const lastDate = new Map<string, string>();
  for (const m of s.movements) if (!m.deletedAt && (lastDate.get(m.account) ?? "") < m.date) lastDate.set(m.account, m.date);
  const visible = b.accounts.filter((a) => !a.archived || Math.abs(a.current) > 0.005);
  const color = (id: string) => s.accounts.find((a) => a.id === id)?.color ?? "var(--s0)";
  const learned = new Set((s.settings.importProfiles ?? []).map((p) => p.account));

  return (
    <div class="stack enter">
      <div class="grid g-hero">
        <div class="card hero">
          <div class="eyebrow">Patrimonio netto</div>
          <div class="big"><CountUp value={b.current.netWorth} format={eur} /></div>
          <div class="row wrap" style={{ gap: "8px" }}>
            <span class={"delta " + (b.current.netWorth >= prev12 ? "up" : "down")}>{b.current.netWorth >= prev12 ? "▲" : "▼"} {eur(Math.abs(b.current.netWorth - prev12))} in 12 mesi</span>
            <span class="faint" style={{ fontSize: "12.5px" }}>Liquidità {eur(b.current.liquidity)} · Investito (al costo) {eur(b.current.investedAtCost)}</span>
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
        <h2 style={{ margin: 0, fontSize: "16px" }}>I tuoi conti <span class="faint" style={{ fontWeight: 500 }}>· {visible.length}</span></h2>
        <button class="btn primary" onClick={() => setAdding(true)}><Icon name="plus" />Nuovo conto</button>
      </div>
      <div class="grid g-3">
        {visible.map((a) => {
          const acc = s.accounts.find((x) => x.id === a.id);
          return (
            <div class="card" key={a.id}>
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
              {edit === a.id && acc ? <AccountEditor a={acc} onDone={() => setEdit(null)} /> : <button class="btn sm ghost" style={{ marginTop: "8px", paddingLeft: 0 }} onClick={() => setEdit(a.id)}>Saldo iniziale e colore</button>}
            </div>
          );
        })}
      </div>
      {adding && <NewAccount onClose={() => setAdding(false)} />}
      <p class="faint" style={{ fontSize: "12px" }}>Saldo = saldo iniziale + tutti i movimenti del conto (giroconti compresi). Se un saldo non torna con la banca, controlla il saldo iniziale e la data a cui si riferisce. Ultimo aggiornamento: {last(b.liquidity) ? "ora" : "—"}.</p>
    </div>
  );
}

function AccountEditor({ a, onDone }: { a: Account; onDone: () => void }) {
  const [v, setV] = useState(String(a.initialBalance).replace(".", ","));
  const [d, setD] = useState(a.initialDate);
  const [c, setC] = useState(a.color);
  return (
    <div class="stack" style={{ gap: "8px", marginTop: "10px" }}>
      <div class="row" style={{ gap: "8px" }}>
        <label class="field" style={{ flex: 1 }}>Saldo iniziale €<input class="input" inputMode="decimal" value={v} onInput={(e) => setV((e.target as HTMLInputElement).value)} /></label>
        <label class="field" style={{ flex: 1 }}>Alla data<input class="input" type="date" value={d} onInput={(e) => setD((e.target as HTMLInputElement).value)} /></label>
        <label class="field">Colore<input type="color" value={c.startsWith("#") ? c : "#6c7988"} onInput={(e) => setC((e.target as HTMLInputElement).value)} style={{ width: "40px", height: "36px", border: 0, background: "none" }} /></label>
      </div>
      <div class="row" style={{ gap: "8px" }}>
        <button class="btn sm primary" onClick={() => { const n = parseAmount(v); A.updateAccount(a.id, { initialBalance: Number.isFinite(n) ? n : 0, initialDate: d, color: c }); toast("Conto aggiornato"); onDone(); }}>Salva</button>
        <button class="btn sm ghost" onClick={onDone}>Annulla</button>
        <label class="row" style={{ gap: "6px", marginLeft: "auto", fontSize: "12.5px" }}><input type="checkbox" checked={a.archived} onChange={(e) => A.updateAccount(a.id, { archived: (e.target as HTMLInputElement).checked })} />Archiviato</label>
      </div>
      <span class="faint" style={{ fontSize: "11.5px" }}>Senza data, il saldo iniziale vale prima del primo movimento. Con una data, i movimenti precedenti sono considerati già inclusi.</span>
    </div>
  );
}

/** Nuovo conto (es. BBVA, Widiba): nome, tipo, colore e, se serve, saldo iniziale. */
function NewAccount({ onClose }: { onClose: () => void }) {
  const s = getSnap();
  const [p, setP] = useState({ name: "", kind: "bank" as Account["kind"], color: A.nextAccountColor(s.accounts), balance: "", date: "" });
  const name = p.name.trim();
  const dup = name ? s.accounts.find((a) => a.id.toLowerCase().replace(/\s+/g, " ") === name.toLowerCase().replace(/\s+/g, " ")) : undefined;
  const save = () => {
    const n = parseAmount(p.balance);
    const id = A.createAccount({ name, kind: p.kind, color: p.color, initialBalance: Number.isFinite(n) ? n : 0, initialDate: p.date });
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
          <label class="field" style={{ flex: 1 }}>Saldo iniziale € <span class="faint" style={{ fontWeight: 450 }}>(facoltativo)</span><input class="input" inputMode="decimal" placeholder="0,00" value={p.balance} onInput={(e) => setP({ ...p, balance: (e.target as HTMLInputElement).value })} /></label>
          <label class="field" style={{ flex: 1 }}>Alla data<input class="input" type="date" value={p.date} onInput={(e) => setP({ ...p, date: (e.target as HTMLInputElement).value })} /></label>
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
