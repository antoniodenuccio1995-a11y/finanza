import "./movements.css";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Movement, MovementType } from "../../domain/types.ts";
import { amountOf, dateOf, merchantOf, monthKey, norm } from "../../domain/movement.ts";
import { GROUPS, TYPE_ICON, TYPE_LABEL, TYPES, groupOf, isTransfer } from "../../domain/categories.ts";
import { prettyName, titleOf } from "../../domain/naming.ts";
import { takePendingFilter, type MovementFilter } from "../drill.ts";
import { byId, catById, getSnap, months, statuses } from "../../state/store.ts";
import * as MA from "../../state/movementActions.ts";
import { CategoryPicker, Seg, toast } from "../components/common.tsx";
import { Icon } from "../icons.tsx";
import { cap, fullDate, monthLabel, parseAmount, shortDate } from "../format.ts";
import { MovementDrawer } from "./MovementDrawer.tsx";
import { MovementList, type ListApi } from "./MovementList.tsx";
import { SelectIcon, Star, money, sgLabel } from "./movementsUi.tsx";

type Status = "all" | "review" | "uncat" | "transfer" | "split" | "manual" | "trash";
interface F {
  q: string; account: string; month: string; type: string; cat: string; status: Status; sign: "" | "+" | "-"; min: string; max: string;
  // filtri che arrivano da un clic su grafici ed elenchi (non ricordati tra una visita e l'altra)
  from: string; to: string; group: string; weekday: number; merchant: string; ids: string[] | null; label: string;
}
const F0: F = { q: "", account: "", month: "", type: "", cat: "", status: "all", sign: "", min: "", max: "", from: "", to: "", group: "", weekday: -1, merchant: "", ids: null, label: "" };
const DRILL0 = { from: "", to: "", group: "", weekday: -1, merchant: "", ids: null, label: "" };
const KEY = "fp4.movfilters";
const loadF = (): F => { try { return { ...F0, ...JSON.parse(localStorage.getItem(KEY) || "{}"), q: "", ...DRILL0 }; } catch { return F0; } };
const fromDrill = (d: MovementFilter): F => ({ ...F0, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)), weekday: d.weekday ?? -1, ids: d.ids ?? null, label: d.label ?? "" } as F);
const weekdayOf = (iso: string) => (new Date(iso + "T12:00:00Z").getUTCDay() + 6) % 7;
const WEEKDAYS = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const TABS: [Status, string][] = [["all", "Tutti"], ["review", "Da controllare"], ["uncat", "Senza categoria"], ["transfer", "Giroconti da abbinare"], ["split", "Divisi"], ["manual", "Modificati a mano"], ["trash", "Cestino"]];
/** Altezza della barra di ricerca fissa (deve coincidere con --mov-stick in movements.css). */
const STICK = 64;
const r2 = (v: number) => Math.round(v * 100) / 100;

export function Movements({ initialStatus }: { initialStatus?: Status }) {
  const [f, setF] = useState<F>(() => { const d = takePendingFilter(); return d ? fromDrill(d) : { ...loadF(), ...(initialStatus ? { status: initialStatus } : {}) }; });
  useEffect(() => {
    const h = () => { const d = takePendingFilter(); if (d) setF(fromDrill(d)); };
    addEventListener("hashchange", h);
    return () => removeEventListener("hashchange", h);
  }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ ...f, q: "", ...DRILL0 })); } catch { /* archivio del browser non disponibile */ } }, [f]);
  /** Cambiare un filtro "vero" toglie l'etichetta del clic di provenienza (non sarebbe più esatta); ricerca e schede no. */
  const set = (p: Partial<F>) => setF((x) => ({ ...x, ...p, ...(Object.keys(p).every((k) => k === "q" || k === "status") ? {} : { label: "" }) }));

  const [open, setOpen] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ ids: string[]; rect: DOMRect; dir: "income" | "expense" | ""; value: string; bulk?: boolean } | null>(null);
  const [typeMenu, setTypeMenu] = useState<DOMRect | null>(null);
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const [selecting, setSelecting] = useState(false);
  const [panel, setPanel] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const api = useRef<ListApi>({ reveal: () => {} });
  const topRef = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const s = getSnap(), st = statuses(), cats = catById(), sugg = MA.suggestions(), hay = MA.searchIndex();

  const base = useMemo(() => {
    const q = norm(f.q), min = parseAmount(f.min), max = parseAmount(f.max);
    const qNum = parseAmount(f.q);
    const sd = s.settings.monthStartDay || 1;
    const ids = f.ids ? new Set(f.ids) : null;
    const catsOf = (m: Movement) => (m.splits.length ? m.splits.map((x) => x.categoryId) : [m.categoryId]);
    return s.movements.filter((m) => {
      if (f.status !== "trash" && m.deletedAt) return false;
      if (ids && !ids.has(m.id)) return false;
      if (f.account && m.account !== f.account) return false;
      const d = dateOf(m);
      if (f.month && monthKey(d, sd) !== f.month) return false;
      if (f.from && d < f.from) return false;
      if (f.to && d > f.to) return false;
      if (f.weekday >= 0 && weekdayOf(d) !== f.weekday) return false;
      if (f.type && m.type !== f.type && !m.splits.some((x) => x.type === f.type)) return false;
      if (f.cat === "none") { if (m.categoryId || !(m.type === "expense" || m.type === "income" || !m.type)) return false; }
      else if (f.cat && !catsOf(m).includes(f.cat)) return false;
      if (f.group && !catsOf(m).some((c) => c.startsWith("exp.") && groupOf(c).id === f.group)) return false;
      if (f.merchant && merchantOf(m.corrected.description ?? m.description) !== f.merchant) return false;
      const a = amountOf(m);
      if (f.sign === "+" && !(a > 0)) return false;
      if (f.sign === "-" && !(a < 0)) return false;
      if (Number.isFinite(min) && Math.abs(a) < min) return false;
      if (Number.isFinite(max) && Math.abs(a) > max) return false;
      if (q && !(hay.get(m.id) ?? "").includes(q) && !(Number.isFinite(qNum) && Math.abs(Math.abs(a) - Math.abs(qNum)) < 0.005)) return false;
      return true;
    });
  }, [s.movements, f.q, f.account, f.month, f.type, f.cat, f.sign, f.min, f.max, f.from, f.to, f.group, f.weekday, f.merchant, f.ids, f.status === "trash", st, hay]);

  const counts = useMemo(() => {
    const c = { all: 0, review: 0, uncat: 0, transfer: 0, split: 0, manual: 0, trash: 0, sReview: 0, sUncat: 0 };
    for (const m of base) {
      if (m.deletedAt) { c.trash++; continue; }
      c.all++;
      const x = st.get(m.id), hasS = sugg.has(m.id);
      if (x?.kind === "warn") { c.review++; if (hasS) c.sReview++; }
      if (x?.code === "category" || !m.type) { c.uncat++; if (hasS) c.sUncat++; }
      if (x?.code === "transfer") c.transfer++;
      if (m.splits.length) c.split++;
      if (m.lock) c.manual++;
    }
    return c;
  }, [base, st, sugg]);

  const list = useMemo(() => base.filter((m) => {
    const x = st.get(m.id);
    switch (f.status) {
      case "trash": return !!m.deletedAt;
      case "review": return x?.kind === "warn";
      case "uncat": return x?.code === "category" || !m.type;
      case "transfer": return x?.code === "transfer";
      case "split": return m.splits.length > 0;
      case "manual": return m.lock;
      default: return !m.deletedAt;
    }
  }).sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || b.amount - a.amount || (a.id < b.id ? -1 : 1)), [base, f.status, st]);

  // ---------- scorrimento: si torna su solo quando cambiano i filtri, mai quando cambiano i dati ----------
  const sig = [f.q, f.account, f.month, f.type, f.cat, f.status, f.sign, f.min, f.max, f.from, f.to, f.group, f.weekday, f.merchant, f.ids ? f.ids.length + ":" + f.ids[0] : ""].join("|");
  const firstSig = useRef(true);
  useEffect(() => {
    if (firstSig.current) { firstSig.current = false; return; }
    // il riepilogo è uscito dallo schermo: si risale fino a mostrare l'inizio dell'elenco sotto la ricerca
    const y = topRef.current?.getBoundingClientRect().bottom ?? 0;
    if (y < 0) scrollTo({ top: scrollY + y });
    setSel(new Set()); anchor.current = null;
  }, [sig]);
  // la selezione segue l'elenco: i movimenti che escono dall'elenco escono anche dalla selezione
  useEffect(() => {
    if (!sel.size) return;
    const ids = new Set(list.map((m) => m.id));
    const next = new Set([...sel].filter((id) => ids.has(id)));
    if (next.size !== sel.size) setSel(next);
  }, [list]);

  // ---------- posizione stabile per "Successivo" e per le frecce ----------
  const last = useRef({ id: "", i: -1 });
  const curId = open ?? cursor;
  const curIdx = curId ? list.findIndex((m) => m.id === curId) : -1;
  if (curId && curIdx >= 0) last.current = { id: curId, i: curIdx };
  const neighbor = (d: 1 | -1): Movement | undefined => {
    if (!curId) return d > 0 ? list[0] : undefined;
    if (curIdx >= 0) return list[curIdx + d];
    // il movimento aperto è uscito dall'elenco (es. appena classificato): il suo posto ora è del successivo
    if (last.current.id === curId) return list[d > 0 ? last.current.i : last.current.i - 1];
    return d > 0 ? list[0] : undefined;
  };
  const step = (d: 1 | -1, openIt: boolean) => {
    const n = neighbor(d);
    if (!n) { if (openIt && d > 0) toast("Era l'ultimo movimento dell'elenco"); return; }
    setCursor(n.id);
    if (openIt) setOpen(n.id);
    api.current.reveal(n.id);
  };

  // ---------- selezione ----------
  const selMode = selecting || sel.size > 0;
  const toggle = (id: string, shift: boolean) => {
    setSel((prev) => {
      const next = new Set(prev);
      if (shift && anchor.current && anchor.current !== id) {
        const i = list.findIndex((m) => m.id === anchor.current), j = list.findIndex((m) => m.id === id);
        if (i >= 0 && j >= 0) { for (let k = Math.min(i, j); k <= Math.max(i, j); k++) next.add(list[k].id); return next; }
      }
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    anchor.current = id;
  };
  const clearSel = () => { setSel(new Set()); setSelecting(false); anchor.current = null; };
  useEffect(() => {
    document.body.classList.toggle("mov-selbar-on", selMode);
    return () => document.body.classList.remove("mov-selbar-on");
  }, [selMode]);

  // ---------- azioni ----------
  const accept = (id: string) => {
    const sg = sugg.get(id);
    const r = MA.acceptSuggestion(id);
    if (r && sg) toast(`★ ${sgLabel(sg)}`, { label: "Annulla", run: r.undo });
  };
  const acceptMany = (ids: string[]) => {
    const r = MA.acceptSuggestions(ids);
    clearSel();
    if (r.count) toast(`★ ${r.count} ${r.count === 1 ? "movimento classificato" : "movimenti classificati"}`, { label: "Annulla", run: r.undo });
  };
  const pickCategory = (ids: string[], c: string, bulk: boolean) => {
    const r = MA.bulkSetCategory(ids, c);
    if (bulk) clearSel();
    const label = c ? cats.get(c)?.label ?? c : "nessuna categoria";
    if (r.count) toast(r.count === 1 ? `Categoria: ${label}` : `${r.count} movimenti → ${label}`, { label: "Annulla", run: r.undo });
    if (r.skipped) toast(`${r.skipped} divisi in quote lasciati com'erano`);
  };
  const saveRename = (id: string, text: string | null) => {
    setEditing(null);
    const m = byId().get(id);
    if (!m || text == null || text.trim() === titleOf(m)) return;
    const r = MA.renameMovement(id, text, false);
    const others = MA.sameDescriptionCount(id);
    if (others > 0 && text.trim()) toast(`Nome aggiornato. Anche per gli altri ${others} con la stessa descrizione?`, { label: "Applica a tutti", run: () => { const x = MA.renameMovement(id, text, true); toast(`Nome aggiornato su ${x.count} movimenti`, { label: "Annulla", run: x.undo }); } });
    else toast("Nome aggiornato", { label: "Annulla", run: r.undo });
  };

  // ---------- tastiera: ↑/↓ scorrono, Invio apre, Esc chiude o annulla la selezione, / cerca ----------
  const live = useRef({ step, open, cursor, selMode, clearSel, toggle });
  live.current = { step, open, cursor, selMode, clearSel, toggle };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable='true'], .picker, .mov-menu, .mov-panel, .dialog")) return;
      if (document.querySelector(".picker, .mov-menu, .dialog")) return;
      const x = live.current;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); x.step(e.key === "ArrowDown" ? 1 : -1, !!x.open); }
      else if (e.key === "Enter" && !x.open && x.cursor && !t?.closest?.("button, a")) { e.preventDefault(); setOpen(x.cursor); }
      else if (e.key === "Escape" && !x.open) { if (x.selMode) x.clearSel(); else setCursor(null); }
      else if (e.key === "/" && !x.open) { e.preventDefault(); searchRef.current?.focus(); }
      else if ((e.key === "x" || e.key === "X") && !x.open && x.cursor) { e.preventDefault(); x.toggle(x.cursor, e.shiftKey); }
    };
    addEventListener("keydown", h);
    return () => removeEventListener("keydown", h);
  }, []);

  const onRow = (id: string, e: MouseEvent) => {
    if (e.shiftKey && anchor.current) { toggle(id, true); return; }
    if (selMode || e.metaKey || e.ctrlKey) { toggle(id, false); return; }
    setCursor(id); setOpen(id);
  };

  const chips = activeChips(f, cats);
  const sugIds = (f.status === "review" || f.status === "uncat") ? list.filter((m) => sugg.has(m.id)).map((m) => m.id) : [];
  const selSug = sel.size ? [...sel].filter((id) => sugg.has(id)) : [];
  const ms = months();
  const describe = () => f.label || "Selezione";

  return (
    <>
      <div class={"stack enter mov-page" + (selMode ? " selecting" : "")}>
        <Summary rootRef={topRef} list={list} f={f} label={f.label ? describe() : ""} onRange={(from, to) => set(f.from === from && f.to === to ? { from: "", to: "" } : { from, to })}
          onBack={() => { history.length > 1 ? history.back() : setF({ ...F0 }); }} onAll={() => setF({ ...F0 })} />

        <div class="mov-tools">
          <label class="mov-search">
            <Icon name="search" size={17} />
            <input ref={searchRef} type="search" placeholder="Cerca nome, categoria, nota o importo…" value={f.q}
              onInput={(e) => set({ q: (e.target as HTMLInputElement).value })} aria-label="Cerca movimenti"
              onKeyDown={(e) => { if (e.key === "Escape" && f.q) { e.stopPropagation(); set({ q: "" }); } }} />
            {f.q ? <button class="mov-clear" onClick={() => { set({ q: "" }); searchRef.current?.focus(); }} aria-label="Cancella ricerca"><Icon name="x" size={14} /></button> : <kbd class="mov-kbd" aria-hidden="true">/</kbd>}
          </label>
          <div class="mov-fwrap">
            <button class="mov-tbtn mov-fbtn" aria-expanded={panel} aria-haspopup="dialog" onClick={() => setPanel((x) => !x)}>
              <Icon name="filter" size={16} /><span class="lbl">Filtri</span>{chips.length > 0 && <span class="mov-badge">{chips.length}</span>}
            </button>
            {panel && <FilterPanel f={f} set={set} n={list.length} months={ms} onReset={() => setF({ ...F0, q: f.q, status: f.status })} onClose={() => setPanel(false)} />}
          </div>
          <button class="mov-tbtn" aria-pressed={selMode} onClick={() => (selMode ? clearSel() : setSelecting(true))} title="Seleziona più movimenti">
            <SelectIcon /><span class="lbl">{selMode ? "Fine" : "Seleziona"}</span>
          </button>
        </div>

        <div class="mov-under">
          <div class="chips mov-tabs" role="group" aria-label="Stato dei movimenti">
            {TABS.map(([k, l]) => {
              const sc = k === "review" ? counts.sReview : k === "uncat" ? counts.sUncat : 0;
              return (
                <button key={k} class="chip" aria-pressed={f.status === k} onClick={() => set({ status: k })}>
                  {l} <span class="n">{counts[k]}</span>{sc > 0 && <span class="mov-tabstar" title={`${sc} con suggerimento`}><Star size={10} />{sc}</span>}
                </button>
              );
            })}
          </div>
          {chips.length > 0 && (
            <div class="mov-fchips">
              {chips.map((c) => (
                <span class="mov-fchip" key={c.k}>{c.label}<button onClick={() => set(c.clear)} aria-label={`Togli il filtro ${c.label}`}><Icon name="x" size={12} /></button></span>
              ))}
              {chips.length > 1 && <button class="mov-fclear" onClick={() => setF({ ...F0, q: f.q, status: f.status })}>Azzera tutto</button>}
            </div>
          )}
        </div>

        {sugIds.length > 0 && (
          <div class="mov-sbanner">
            <span class="mov-sbadge" aria-hidden="true"><Star size={18} /></span>
            <div class="mov-sbtext">
              <b>{sugIds.length} {sugIds.length === 1 ? "suggerimento pronto" : "suggerimenti pronti"}</b>
              <span>Tocca una stellina per accettarla, oppure accettali tutti insieme. Puoi sempre annullare.</span>
            </div>
            <button class="btn sm mov-gold-btn" onClick={() => acceptMany(sugIds)}><Star size={14} />Accetta tutti</button>
          </div>
        )}

        <div class="card mov-card">
          {list.length === 0 ? (
            <EmptyState kind={!s.movements.length ? "none" : f.status === "trash" ? "trash" : (f.status === "review" || f.status === "uncat") && !chips.length && !f.q ? "clear" : "filtered"}
              onReset={() => setF({ ...F0 })} onAll={() => set({ status: "all" })} />
          ) : (
            <MovementList items={list} sugg={sugg} sig={sig} open={open} cursor={cursor} sel={sel} editing={editing} api={api} stick={STICK}
              onRow={onRow} onToggle={(id, e) => toggle(id, e.shiftKey)} onAccept={accept}
              onCat={(id, rect) => { const m = byId().get(id); setPicker({ ids: [id], rect, value: m?.categoryId ?? "", dir: m?.type === "income" ? "income" : m?.type === "expense" ? "expense" : "" }); }}
              onRename={(id) => { setCursor(id); setEditing(id); }} onRenameDone={saveRename} />
          )}
        </div>
        {list.length > 0 && <p class="mov-foot faint">↑ ↓ per scorrere · Invio per aprire · X per selezionare · / per cercare</p>}
      </div>

      {selMode && (
        <div class="mov-selbar" role="toolbar" aria-label="Azioni sui movimenti selezionati">
          <span class="mov-selcount"><b>{sel.size}</b><span class="lbl">{sel.size === 1 ? "selezionato" : "selezionati"}</span></span>
          {sel.size < list.length && <button class="mov-sbtn ghost" onClick={() => setSel(new Set(list.map((m) => m.id)))}>Tutti<span class="lbl"> ({list.length})</span></button>}
          <span class="mov-sdiv" />
          {selSug.length > 0 && <button class="mov-sbtn gold" onClick={() => acceptMany(selSug)}><Star size={15} /><span>Accetta {selSug.length}</span></button>}
          <button class="mov-sbtn" disabled={!sel.size} onClick={(e) => setPicker({ ids: [...sel], rect: (e.currentTarget as HTMLElement).getBoundingClientRect(), dir: "", value: "", bulk: true })}><Icon name="tag" /><span class="lbl">Categoria…</span></button>
          <button class="mov-sbtn" disabled={!sel.size} onClick={(e) => setTypeMenu((e.currentTarget as HTMLElement).getBoundingClientRect())}><Icon name="repeat" /><span class="lbl">Tipo…</span></button>
          <button class="mov-sbtn danger" disabled={!sel.size} onClick={() => {
            const on = f.status !== "trash", r = MA.bulkTrash([...sel], on);
            toast(on ? `${r.count} nel cestino` : `${r.count} ripristinati`, { label: "Annulla", run: r.undo });
            clearSel();
          }}><Icon name="trash" /><span class="lbl">{f.status === "trash" ? "Ripristina" : "Cestina"}</span></button>
          <button class="mov-sbtn icon" onClick={clearSel} aria-label="Annulla selezione" title="Annulla selezione"><Icon name="x" /></button>
        </div>
      )}
      {typeMenu && <TypeMenu anchor={typeMenu} onClose={() => setTypeMenu(null)} onPick={(t) => {
        setTypeMenu(null);
        const r = MA.bulkSetType([...sel], t);
        clearSel();
        toast(`${r.count} → ${TYPE_LABEL[t]}`, { label: "Annulla", run: r.undo });
      }} />}
      {picker && <CategoryPicker anchor={picker.rect} direction={picker.dir} value={picker.value}
        onClose={() => setPicker(null)} onPick={(c) => { const { ids, bulk } = picker; setPicker(null); pickCategory(ids, c, !!bulk); }} />}
      {open && <MovementDrawer id={open} onClose={() => setOpen(null)} onNext={() => step(1, true)} onPrev={() => step(-1, true)}
        position={curIdx >= 0 ? `${curIdx + 1} di ${list.length}` : ""} />}
    </>
  );
}

// ---------- riepilogo del filtro: totali e barre delle uscite ----------
interface Bucket { from: string; to: string; out: number; n: number }
const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const tOf = (d: string) => Date.parse(d + "T00:00:00Z");

function Summary({ rootRef, list, f, label, onRange, onBack, onAll }: { rootRef: { current: HTMLElement | null }; list: Movement[]; f: F; label: string; onRange: (from: string, to: string) => void; onBack: () => void; onAll: () => void }) {
  const sum = useMemo(() => {
    let onlyTr = list.length > 0;
    for (const m of list) if (!isTransfer(m.type)) { onlyTr = false; break; }
    let inn = 0, out = 0, trN = 0, trNet = 0, min = "", max = "";
    const daily = new Map<string, { out: number; n: number }>();
    for (const m of list) {
      const d = dateOf(m), a = amountOf(m);
      if (!min || d < min) min = d;
      if (!max || d > max) max = d;
      if (!onlyTr && isTransfer(m.type)) { trN++; trNet += a; continue; }
      if (a > 0) inn += a;
      else if (a < 0) { out -= a; const x = daily.get(d) ?? { out: 0, n: 0 }; x.out -= a; x.n++; daily.set(d, x); }
    }
    // secchi: giorni fino a 3 mesi, settimane fino a 2 anni, poi mesi
    const span = min ? Math.round((tOf(max) - tOf(min)) / DAY) + 1 : 0;
    const unit: "giorno" | "settimana" | "mese" = span <= 92 ? "giorno" : span <= 730 ? "settimana" : "mese";
    const buckets: Bucket[] = [];
    if (min) {
      let t = tOf(min);
      if (unit === "settimana") t -= ((new Date(t).getUTCDay() + 6) % 7) * DAY;
      if (unit === "mese") t = Date.UTC(Number(min.slice(0, 4)), Number(min.slice(5, 7)) - 1, 1);
      const end = tOf(max);
      while (t <= end && buckets.length < 400) {
        let next: number;
        if (unit === "giorno") next = t + DAY;
        else if (unit === "settimana") next = t + 7 * DAY;
        else { const d = new Date(t); next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); }
        buckets.push({ from: iso(t), to: iso(next - DAY), out: 0, n: 0 });
        t = next;
      }
      let i = 0;
      for (const [d, x] of [...daily].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        while (i < buckets.length - 1 && d > buckets[i].to) i++;
        buckets[i].out += x.out; buckets[i].n += x.n;
      }
    }
    return { inn: r2(inn), out: r2(out), net: r2(inn - out), trN, trNet: r2(trNet), min, max, unit, buckets };
  }, [list]);
  const n = list.length;
  if (!n && !label) return null;
  const range = sum.min ? (sum.min === sum.max ? fullDate(sum.min) : `${fullDate(sum.min)} – ${fullDate(sum.max)}`) : "";
  return (
    <section ref={rootRef as { current: HTMLElement | null }} class={"card mov-sum" + (label ? " drill" : "")} aria-label="Riepilogo dei movimenti filtrati">
      {label && (
        <div class="mov-sum-drill">
          <span class="drill-ico"><Icon name="filter" size={16} /></span>
          <div class="mov-sum-dtext"><span class="eyebrow">Stai guardando</span><b>{label}</b></div>
          <div class="row" style={{ gap: "6px" }}>
            <button class="btn sm" onClick={onBack}><Icon name="left" />Indietro</button>
            <button class="btn sm ghost" onClick={onAll}>Mostra tutti</button>
          </div>
        </div>
      )}
      <div class="mov-sum-body">
        <div class="mov-kpis">
          <div class="mov-kpi-main">
            <span class="eyebrow">{n === 1 ? "1 movimento" : `${n.toLocaleString("it-IT")} movimenti`}{range && <span class="mov-range">{range}</span>}</span>
            <span class={"mov-net money" + (sum.net > 0 ? " pos" : "")}>{money(sum.net)}</span>
            <span class="mov-net-l">Entrate meno uscite{f.status === "trash" ? " nel cestino" : ""}</span>
          </div>
          <div class="mov-kpi-pair">
            <div class="mov-kpi"><span><i style={{ background: "var(--in)" }} />Entrate</span><b class="money in">{money(sum.inn)}</b></div>
            <div class="mov-kpi"><span><i style={{ background: "var(--out)" }} />Uscite</span><b class="money">{money(-sum.out)}</b></div>
          </div>
          {sum.trN > 0 && <span class="mov-note">
            {sum.trN} {sum.trN === 1 ? "giroconto escluso" : "giroconti esclusi"} dai totali: <b class="money">{money(sum.trNet)}</b> {sum.trNet < 0 ? "spostati verso altri tuoi conti" : "arrivati da altri tuoi conti"}.
            {f.account && <> Con i giroconti il conto cambia di <b class="money">{money(r2(sum.net + sum.trNet))}</b>{f.status !== "trash" && <>: il saldo è nella pagina <a href="#conti">Conti</a></>}.</>}
          </span>}
        </div>
        <Bars buckets={sum.buckets} unit={sum.unit} active={f.from && f.to ? f.from + f.to : ""} onPick={onRange} />
      </div>
    </section>
  );
}

function Bars({ buckets, unit, active, onPick }: { buckets: Bucket[]; unit: string; active: string; onPick: (from: string, to: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [hot, setHot] = useState(-1);
  useEffect(() => {
    const el = ref.current!;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 72, n = buckets.length;
  const max = Math.max(1, ...buckets.map((b) => b.out));
  const gap = n > 160 ? 1 : n > 60 ? 2 : 3;
  const step = n ? w / n : 0, bw = Math.max(1, Math.min(step - gap, 28));
  const empty = !buckets.some((b) => b.out > 0);
  const label = (b: Bucket) => unit === "giorno" ? cap(fullDate(b.from)) : unit === "settimana" ? `${shortDate(b.from)} – ${shortDate(b.to)}` : cap(monthLabel(b.from.slice(0, 7)));
  const h = hot >= 0 ? buckets[hot] : null;
  return (
    <div class="mov-bars">
      <div class="mov-bars-plot chart-wrap" ref={ref} onPointerLeave={() => setHot(-1)}>
        {w > 0 && n > 0 && (
          <svg class="chart" width={w} height={H} role="img" aria-label={`Uscite per ${unit}`}>
            <defs>
              <linearGradient id="mov-bar-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style={{ stopColor: "var(--out)", stopOpacity: 0.85 }} />
                <stop offset="1" style={{ stopColor: "var(--out)", stopOpacity: 0.4 }} />
              </linearGradient>
            </defs>
            <line x1="0" x2={w} y1={H - 0.5} y2={H - 0.5} class="mov-base" />
            {buckets.map((b, i) => {
              const bh = b.out ? Math.max(3, (b.out / max) * (H - 8)) : 0;
              const on = active === b.from + b.to;
              return bh ? <rect key={b.from} class={"mov-bar" + (on ? " on" : "") + (hot === i ? " hot" : "")} x={i * step + (step - bw) / 2} y={H - bh} width={bw} height={bh} rx={Math.min(3, bw / 2)}
                style={{ animationDelay: Math.min(i * 3, 220) + "ms" }} /> : null;
            })}
            {buckets.map((b, i) => (
              <rect key={"h" + b.from} class="mov-hit" x={i * step} y="0" width={step} height={H} onPointerEnter={() => setHot(i)} onClick={() => onPick(b.from, b.to)} />
            ))}
          </svg>
        )}
        {empty && w > 0 && <div class="mov-bars-empty">Nessuna uscita in questo periodo</div>}
        {h && (
          <div class={"tip mov-tip" + (hot * step + step / 2 > w / 2 ? " left" : "")} style={{ left: (hot * step + step / 2 > w / 2 ? hot * step + (step - bw) / 2 - 8 : hot * step + (step + bw) / 2 + 8) + "px", top: H / 2 + "px" }}>
            <b>{label(h)}</b>
            <div class="r"><span>Uscite</span><span class="money">{money(-r2(h.out))}</span></div>
            <div class="r"><span>Movimenti</span><span>{h.n}</span></div>
            <div class="tip-hint">{active === h.from + h.to ? "Clic per togliere il filtro" : "Clic per filtrare"}</div>
          </div>
        )}
      </div>
      <div class="mov-bars-axis">
        <span>{buckets[0] ? shortDate(buckets[0].from) : ""}</span>
        <span>Uscite per {unit}</span>
        <span>{buckets.length ? shortDate(buckets[buckets.length - 1].to) : ""}</span>
      </div>
    </div>
  );
}

// ---------- filtri ----------
function activeChips(f: F, cats: Map<string, { label: string }>): { k: string; label: string; clear: Partial<F> }[] {
  const out: { k: string; label: string; clear: Partial<F> }[] = [];
  const s = getSnap();
  if (f.account) out.push({ k: "account", label: `Conto · ${s.accounts.find((a) => a.id === f.account)?.name ?? f.account}`, clear: { account: "" } });
  if (f.month) out.push({ k: "month", label: cap(monthLabel(f.month)), clear: { month: "" } });
  if (f.from || f.to) out.push({ k: "range", label: f.from === f.to ? fullDate(f.from) : `${f.from ? fullDate(f.from) : "…"} → ${f.to ? fullDate(f.to) : "…"}`, clear: { from: "", to: "" } });
  if (f.type) out.push({ k: "type", label: TYPE_LABEL[f.type as MovementType] ?? f.type, clear: { type: "" } });
  if (f.cat) out.push({ k: "cat", label: f.cat === "none" ? "Senza categoria" : cats.get(f.cat)?.label ?? f.cat, clear: { cat: "" } });
  if (f.group) out.push({ k: "group", label: GROUPS.find((g) => g.id === f.group)?.label ?? f.group, clear: { group: "" } });
  if (f.weekday >= 0) out.push({ k: "wd", label: `Di ${WEEKDAYS[f.weekday]}`, clear: { weekday: -1 } });
  if (f.merchant) out.push({ k: "merchant", label: prettyName(f.merchant), clear: { merchant: "" } });
  if (f.sign) out.push({ k: "sign", label: f.sign === "-" ? "Solo uscite" : "Solo entrate", clear: { sign: "" } });
  if (f.min || f.max) out.push({ k: "amt", label: f.min && f.max ? `Da ${f.min} a ${f.max} €` : f.min ? `Almeno ${f.min} €` : `Fino a ${f.max} €`, clear: { min: "", max: "" } });
  if (f.ids) out.push({ k: "ids", label: `${f.ids.length} movimenti scelti`, clear: { ids: null } });
  return out;
}

function usePopover(onClose: () => void, ignore?: string) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(t) && !(ignore && t.closest?.(ignore)) && !t.closest?.(".picker")) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const t = setTimeout(() => addEventListener("pointerdown", down), 0);
    addEventListener("keydown", key);
    return () => { clearTimeout(t); removeEventListener("pointerdown", down); removeEventListener("keydown", key); };
  }, []);
  return ref;
}

function FilterPanel({ f, set, n, months: ms, onReset, onClose }: { f: F; set: (p: Partial<F>) => void; n: number; months: string[]; onReset: () => void; onClose: () => void }) {
  const ref = usePopover(onClose, ".mov-fbtn");
  const s = getSnap();
  const val = (e: Event) => (e.target as HTMLInputElement).value;
  return (
    <div class="mov-panel" ref={ref} role="dialog" aria-label="Filtri">
      <div class="mov-panel-grid">
        <label class="field">Conto
          <select class="input" value={f.account} onChange={(e) => set({ account: val(e) })}>
            <option value="">Tutti i conti</option>
            {s.accounts.filter((a) => !a.archived || s.movements.some((m) => m.account === a.id)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label class="field">Mese
          <select class="input" value={f.month} onChange={(e) => set({ month: val(e) })}>
            <option value="">Tutti i mesi</option>
            {[...ms].reverse().map((m) => <option key={m} value={m}>{cap(monthLabel(m))}</option>)}
          </select>
        </label>
        <label class="field">Tipo
          <select class="input" value={f.type} onChange={(e) => set({ type: val(e) })}>
            <option value="">Tutti i tipi</option>
            {TYPES.map((t) => <option key={t} value={t}>{TYPE_ICON[t]} {TYPE_LABEL[t]}</option>)}
          </select>
        </label>
        <label class="field">Categoria
          <select class="input" value={f.cat} onChange={(e) => set({ cat: val(e) })}>
            <option value="">Tutte le categorie</option>
            <option value="none">— Senza categoria</option>
            {s.categories.filter((c) => c.status !== "inactive" || c.id === f.cat).map((c) => <option key={c.id} value={c.id}>{c.icon} {c.label}</option>)}
          </select>
        </label>
        <div class="field mov-span">Entrate o uscite
          <Seg value={f.sign} onChange={(v) => set({ sign: v })} label="Segno" options={[["", "Tutte"], ["-", "Solo uscite"], ["+", "Solo entrate"]]} />
        </div>
        <label class="field">Importo minimo €<input class="input" inputMode="decimal" placeholder="0,00" value={f.min} onInput={(e) => set({ min: val(e) })} /></label>
        <label class="field">Importo massimo €<input class="input" inputMode="decimal" placeholder="nessun limite" value={f.max} onInput={(e) => set({ max: val(e) })} /></label>
        <label class="field">Dal<input class="input" type="date" value={f.from} onChange={(e) => set({ from: val(e) })} /></label>
        <label class="field">Al<input class="input" type="date" value={f.to} onChange={(e) => set({ to: val(e) })} /></label>
      </div>
      <div class="mov-panel-foot">
        <button class="btn sm ghost" onClick={onReset}>Azzera filtri</button>
        <button class="btn sm primary" onClick={onClose}>Mostra {n.toLocaleString("it-IT")} {n === 1 ? "movimento" : "movimenti"}</button>
      </div>
    </div>
  );
}

function TypeMenu({ anchor, onPick, onClose }: { anchor: DOMRect; onPick: (t: MovementType) => void; onClose: () => void }) {
  const ref = usePopover(onClose);
  const left = Math.max(8, Math.min(anchor.left, innerWidth - 268));
  return (
    <div class="mov-menu" ref={ref} role="menu" style={{ left: left + "px", bottom: Math.max(8, innerHeight - anchor.top + 8) + "px" }}>
      <div class="grp">Cambia il tipo in</div>
      {TYPES.map((t) => <button key={t} role="menuitem" onClick={() => onPick(t)}><span class="ti" aria-hidden="true">{TYPE_ICON[t]}</span>{TYPE_LABEL[t]}</button>)}
      <button role="menuitem" onClick={() => onPick("")}><span class="ti" aria-hidden="true">{TYPE_ICON[""]}</span>{TYPE_LABEL[""]}</button>
    </div>
  );
}

function EmptyState({ kind, onReset, onAll }: { kind: "none" | "filtered" | "clear" | "trash"; onReset: () => void; onAll: () => void }) {
  if (kind === "clear") return (
    <div class="mov-empty good">
      <div class="mov-empty-art"><svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><path class="mov-draw" d="M12 25l8 8 16-17" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" pathLength={1} /></svg></div>
      <b>Tutto in ordine</b>
      <span>Nessun movimento aspetta una classificazione. Ottimo lavoro.</span>
      <button class="btn sm" onClick={onAll}>Vedi tutti i movimenti</button>
    </div>
  );
  if (kind === "trash") return (
    <div class="mov-empty"><div class="mov-empty-art"><Icon name="trash" size={30} /></div><b>Il cestino è vuoto</b><span>I movimenti cestinati restano qui finché non li ripristini.</span><button class="btn sm" onClick={onAll}>Torna ai movimenti</button></div>
  );
  if (kind === "none") return (
    <div class="mov-empty"><div class="mov-empty-art"><Icon name="upload" size={30} /></div><b>Ancora nessun movimento</b><span>Importa l'estratto conto della tua banca: i movimenti arrivano qui, già classificati dove possibile.</span><a class="btn primary" href="#importa">Importa un estratto conto</a></div>
  );
  return (
    <div class="mov-empty"><div class="mov-empty-art"><Icon name="search" size={30} /></div><b>Nessun movimento con questi filtri</b><span>Prova a togliere qualche filtro o a cercare un'altra parola.</span><button class="btn sm" onClick={onReset}>Azzera filtri e ricerca</button></div>
  );
}
