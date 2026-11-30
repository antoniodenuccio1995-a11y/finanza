// Pezzi grafici condivisi dalla pagina Movimenti e dal suo cassetto di dettaglio.
import type { Movement } from "../../domain/types.ts";
import type { Suggestion } from "../../domain/suggest.ts";
import { suggestionLabel } from "../../domain/suggest.ts";
import { TYPE_ICON, TYPE_LABEL, isTransfer, needsCategory } from "../../domain/categories.ts";
import { hueOf } from "../../domain/naming.ts";
import { merchantOf } from "../../domain/movement.ts";
import { catById } from "../../state/store.ts";
import { catColor } from "../components/common.tsx";
import { eurExact } from "../format.ts";

/** Importo con segno, sempre con i centesimi (mai arrotondato). */
export const money = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + eurExact(Math.abs(v));

export function Star({ size = 14 }: { size?: number }) {
  return (
    <svg class="mov-star-ico" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path fill="currentColor" d="M12 2.8l2.75 5.7 6.25.85-4.55 4.33 1.12 6.2L12 16.9l-5.57 2.98 1.12-6.2L3 9.35l6.25-.85z" />
    </svg>
  );
}
export function Pencil({ size = 15 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-4-4L4 16v4zM14 6l4 4" />
    </svg>
  );
}
export function Check({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
export function SelectIcon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" /><path d="M8 12.2l2.8 2.8L16.5 9" />
    </svg>
  );
}

/** Colore dell'avatar: quello della categoria, neutro per giroconti e investimenti, una tinta stabile per chi non ha categoria. */
export function toneOf(m: Movement): string {
  if (m.categoryId && catById().has(m.categoryId)) return catColor(m.categoryId);
  if (m.type && !needsCategory(m.type)) return isTransfer(m.type) ? "var(--accent-2)" : "var(--s0)";
  return `hsl(${hueOf(merchantOf(m.description))} 58% 52%)`;
}
/** Emoji del badge: categoria, altrimenti il simbolo del tipo. */
export function badgeOf(m: Movement): string {
  const c = catById().get(m.categoryId);
  if (c) return c.icon;
  if (m.splits.length) return "✂️";
  return TYPE_ICON[m.type] ?? "❔";
}
export const sgLabel = (s: Suggestion) => suggestionLabel(s, catById(), TYPE_LABEL);
export const sgIcon = (s: Suggestion) => catById().get(s.categoryId)?.icon ?? TYPE_ICON[s.type];
export const pctOf = (v: number) => Math.round(v * 100);
