// Elenco virtualizzato dei movimenti: scorre con la pagina (niente scorrimento annidato),
// disegna solo le righe visibili e tiene in alto il giorno corrente.
// La posizione di scorrimento non viene mai toccata quando cambiano i dati: solo la pagina
// (Movements.tsx) la riporta su, e solo quando cambiano i filtri.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Movement } from "../../domain/types.ts";
import type { Suggestion } from "../../domain/suggest.ts";
import { amountOf, dateOf } from "../../domain/movement.ts";
import { TYPE_ICON, TYPE_LABEL, isTransfer, needsCategory } from "../../domain/categories.ts";
import { initialsOf, titleOf } from "../../domain/naming.ts";
import { accById, catById, statuses } from "../../state/store.ts";
import { catColor } from "../components/common.tsx";
import { Icon } from "../icons.tsx";
import { cap, dayLabel } from "../format.ts";
import { Check, Pencil, Star, badgeOf, money, pctOf, sgLabel, toneOf } from "./movementsUi.tsx";

export interface ListApi { reveal: (id: string) => void }
export interface ListProps {
  items: Movement[];
  sugg: Map<string, Suggestion>;
  /** Firma dei filtri: se cambia, le righe non scivolano (è un elenco nuovo, non un aggiornamento). */
  sig: string;
  open: string | null;
  cursor: string | null;
  sel: Set<string>;
  editing: string | null;
  api: { current: ListApi };
  /** Altezza della barra di ricerca fissa in alto (px): sotto di lei si ferma il giorno corrente. */
  stick: number;
  onRow: (id: string, e: MouseEvent) => void;
  onToggle: (id: string, e: MouseEvent) => void;
  onCat: (id: string, rect: DOMRect) => void;
  onAccept: (id: string) => void;
  onRename: (id: string) => void;
  onRenameDone: (id: string, text: string | null) => void;
}

export const DAY_H = 40, ROW_H = 66;
const STICKY_H = 38;
const BLOCK = 8, OVERSCAN = 480;
const THIS_YEAR = new Date().getFullYear().toString();

interface RowL { day: boolean; y: number; d: string; m?: Movement; total: number; dayIdx: number }

/** Suggerimenti già "brillati" una volta: la scintilla non si ripete a ogni scorrimento. */
const shone = new Set<string>();

function firstAtOrAfter(rows: RowL[], y: number): number {
  let lo = 0, hi = rows.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid].y < y) lo = mid + 1; else hi = mid; }
  return lo;
}

export function MovementList(p: ListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => {
    const rows: RowL[] = [];
    const pos = new Map<string, number>();
    let y = 0, cur = "", di = -1;
    for (const m of p.items) {
      const d = dateOf(m);
      if (d !== cur) { cur = d; di = rows.length; rows.push({ day: true, y, d, total: 0, dayIdx: di }); y += DAY_H; }
      rows[di].total += amountOf(m);
      pos.set(m.id, y);
      rows.push({ day: false, y, d, m, total: 0, dayIdx: di });
      y += ROW_H;
    }
    // per ogni riga-giorno, l'indice della riga-giorno successiva (-1 = ultima)
    const nextDay: number[] = new Array(rows.length).fill(-1);
    let prevDay = -1;
    rows.forEach((r, i) => { if (r.day) { if (prevDay >= 0) nextDay[prevDay] = i; prevDay = i; } });
    return { rows, pos, h: y, nextDay };
  }, [p.items]);

  const L = useRef(layout); L.current = layout;
  const stickyRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(p.stick); stickRef.current = p.stick;
  const [win, setWin] = useState({ a: 0, b: 48, day: -1 });
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const top = -el.getBoundingClientRect().top;
    const { rows } = L.current;
    let a = firstAtOrAfter(rows, top - OVERSCAN - ROW_H);
    let b = firstAtOrAfter(rows, top + innerHeight + OVERSCAN);
    a = Math.max(0, Math.floor(a / BLOCK) * BLOCK);
    b = Math.min(rows.length, Math.ceil(b / BLOCK) * BLOCK);
    const line = top + stickRef.current;
    let day = -1;
    if (line > 4 && rows.length) day = rows[Math.max(0, firstAtOrAfter(rows, line + 1) - 1)].dayIdx;
    // il giorno successivo, arrivando, spinge su quello fisso (direttamente sul nodo: nessun nuovo render)
    const sticky = stickyRef.current;
    if (sticky) {
      let push = 0;
      if (day >= 0) {
        const next = L.current.nextDay[day];
        if (next >= 0) push = Math.min(0, rows[next].y - line - STICKY_H);
      }
      sticky.style.transform = push ? `translateY(${push}px)` : "";
    }
    setWin((w) => (w.a === a && w.b === b && w.day === day ? w : { a, b, day }));
  };
  useEffect(() => {
    let raf = 0;
    const on = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; measure(); }); };
    addEventListener("scroll", on, { passive: true });
    addEventListener("resize", on);
    return () => { removeEventListener("scroll", on); removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, []);
  useEffect(measure, [layout]);

  // Quando cambiano i dati (non i filtri) le righe che si spostano scivolano al loro posto.
  const [shift, setShift] = useState(false);
  const prev = useRef({ sig: p.sig, layout });
  useEffect(() => {
    const was = prev.current;
    prev.current = { sig: p.sig, layout };
    if (was.layout === layout || was.sig !== p.sig) return;
    setShift(true);
    const t = setTimeout(() => setShift(false), 320);
    return () => clearTimeout(t);
  }, [layout, p.sig]);

  p.api.current = {
    reveal(id) {
      const y = L.current.pos.get(id), el = ref.current;
      if (y == null || !el) return;
      const top = el.getBoundingClientRect().top + y;
      const minY = stickRef.current + DAY_H + 6, maxY = innerHeight - ROW_H - (innerWidth <= 860 ? 104 : 24);
      if (top < minY) scrollBy({ top: top - minY });
      else if (top > maxY) scrollBy({ top: top - maxY });
    },
  };

  const { rows } = layout;
  const vis = rows.slice(win.a, win.b);
  const sticky = win.day >= 0 ? rows[win.day] : null;
  const st = statuses(), cats = catById(), accs = accById();
  return (
    <div class={"mov-list" + (shift ? " shift" : "")} ref={ref} style={{ height: layout.h + "px" }} role="list" aria-label="Movimenti">
      <div ref={stickyRef} class={"mov-sticky" + (sticky ? " on" : "")} aria-hidden="true">{sticky && <DayText d={sticky.d} total={sticky.total} />}</div>
      {vis.map((r) => r.day ? (
        <div key={"d" + r.d} class="mov-day" style={{ transform: `translateY(${r.y}px)` }}><DayText d={r.d} total={r.total} /></div>
      ) : (
        <Row key={r.m!.id} m={r.m!} y={r.y} p={p} st={st.get(r.m!.id)} accColor={accs.get(r.m!.account)?.color} c={cats.get(r.m!.categoryId)} />
      ))}
    </div>
  );
}

function DayText({ d, total }: { d: string; total: number }) {
  return (
    <>
      <span class="dl">{cap(dayLabel(d))}{d.slice(0, 4) !== THIS_YEAR ? " " + d.slice(0, 4) : ""}</span>
      <span class="dt money">{money(Math.round(total * 100) / 100)}</span>
    </>
  );
}

const QUIET = new Set(["ok", "category", "type"]);

function Row({ m, y, p, st, accColor, c }: { m: Movement; y: number; p: ListProps; st?: { kind: string; label: string; code: string }; accColor?: string; c?: { id: string; label: string; icon: string } }) {
  const a = amountOf(m), title = titleOf(m), tr = isTransfer(m.type), sg = p.sugg.get(m.id), sel = p.sel.has(m.id);
  const stop = (e: Event) => e.stopPropagation();
  let shine = false;
  if (sg && !shone.has(m.id)) { shone.add(m.id); shine = true; }
  const catCell = (() => {
    if (sg) {
      const label = sgLabel(sg);
      return (
        <>
          <button class={"mov-gold" + (shine ? " shine" : "")} onClick={(e) => { stop(e); p.onAccept(m.id); }}
            title={`Suggerimento (${pctOf(sg.confidence)}%): ${sg.reason}. Clic per accettare.`} aria-label={`Accetta il suggerimento ${label}`}>
            <Star size={13} /><span>{label}</span>
          </button>
          {(needsCategory(m.type) || !m.type) && (
            <button class="mov-pick" onClick={(e) => { stop(e); p.onCat(m.id, (e.currentTarget as HTMLElement).getBoundingClientRect()); }} aria-label="Scegli un'altra categoria" title="Scegli un'altra categoria"><Icon name="down" size={14} /></button>
          )}
        </>
      );
    }
    if (m.splits.length) return <span class="mov-pill"><span aria-hidden="true">✂️</span>{m.splits.length} quote</span>;
    if (needsCategory(m.type) || !m.type) {
      return (
        <button class={"mov-pill click" + (c ? "" : " warn")} onClick={(e) => { stop(e); p.onCat(m.id, (e.currentTarget as HTMLElement).getBoundingClientRect()); }}>
          {c ? <><i class="sw" style={{ background: catColor(c.id) }} /><span>{c.label}</span></> : <><Icon name="plus" size={13} /><span>{m.type ? "Scegli categoria" : "Classifica"}</span></>}
        </button>
      );
    }
    return <span class="mov-pill type"><span aria-hidden="true">{TYPE_ICON[m.type]}</span><span>{tr && m.counterparty ? `${a < 0 ? "→" : "←"} ${m.counterparty}` : TYPE_LABEL[m.type]}</span></span>;
  })();
  return (
    <div class="mov-row" role="listitem" style={{ transform: `translateY(${y}px)` }}
      data-open={p.open === m.id || undefined} data-cursor={p.cursor === m.id || undefined} data-sel={sel || undefined}
      onClick={(e) => p.onRow(m.id, e as unknown as MouseEvent)}>
      <button class="mov-av" style={{ "--tone": toneOf(m) }} tabIndex={-1} aria-pressed={sel} aria-label={sel ? "Deseleziona" : "Seleziona"}
        onClick={(e) => { stop(e); p.onToggle(m.id, e as unknown as MouseEvent); }}>
        <span class="ini">{initialsOf(title)}</span>
        {sg ? <span class="emo star" aria-hidden="true"><Star size={12} /></span> : <span class="emo" aria-hidden="true">{badgeOf(m)}</span>}
        <span class="ck" aria-hidden="true"><Check size={15} /></span>
      </button>
      <div class="mov-main">
        {p.editing === m.id
          ? <RenameInput value={title} onDone={(v) => p.onRenameDone(m.id, v)} />
          : <div class="t" title={title}>{title}</div>}
        <div class="s">
          <i class="dot" style={{ background: accColor ?? "var(--s0)" }} /><span class="acc">{m.account}</span>
          {st && !QUIET.has(st.code) && st.kind === "warn" && <span class="tag warn">{st.label}</span>}
          {m.note && <span class="note" title={m.note}>“{m.note}”</span>}
          <span class="orig" title={m.description}>{m.description}</span>
        </div>
        {p.editing !== m.id && (
          <div class="mov-acts">
            <button onClick={(e) => { stop(e); p.onRename(m.id); }} title="Rinomina" aria-label="Rinomina"><Pencil size={14} /><span>Rinomina</span></button>
          </div>
        )}
      </div>
      <div class="mov-cat">{catCell}</div>
      <div class={"mov-amt money" + (a > 0 ? " in" : "") + (tr ? " tr" : "")}>{money(a)}</div>
    </div>
  );
}

function RenameInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { const el = ref.current; if (el) { el.value = value; el.focus(); el.select(); } }, []);
  const finish = (v: string | null) => { if (done.current) return; done.current = true; onDone(v); };
  return (
    <input ref={ref} class="mov-rename" aria-label="Nuovo nome del movimento" onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); finish((e.currentTarget as HTMLInputElement).value); }
        else if (e.key === "Escape") { e.preventDefault(); finish(null); }
      }}
      onBlur={(e) => finish((e.currentTarget as HTMLInputElement).value)} />
  );
}
