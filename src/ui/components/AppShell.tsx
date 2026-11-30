// L'app come applicazione: installazione (Chrome/Edge/Android con il pulsante, iPhone/Mac con i passaggi)
// e avviso "nuova versione" quando ne pubblichiamo una mentre l'app è aperta. Stesso schema di Trading Analytics.
import { useEffect, useState } from "preact/hooks";
import { Dialog } from "./common.tsx";
import { Icon } from "../icons.tsx";

interface PromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }
let deferred: PromptEvent | null = null;
let installed = false;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
if (typeof window !== "undefined") {
  // l'evento può arrivare prima che l'interfaccia sia pronta: lo teniamo da parte
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as PromptEvent; notify(); });
  addEventListener("appinstalled", () => { deferred = null; installed = true; notify(); });
}

export type InstallMode = "prompt" | "ios" | "mac" | "installed" | null;
const standalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
function detect(): InstallMode {
  if (installed || standalone()) return "installed";
  if (deferred) return "prompt";
  if (location.protocol === "file:" || !isSecureContext) return null; // il file unico non si installa: serve l'indirizzo web
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox|OPR/.test(ua)) return "mac";
  return null;
}

export function useInstall() {
  const [mode, setMode] = useState<InstallMode>(detect);
  useEffect(() => { const f = () => setMode(detect()); subs.add(f); f(); return () => { subs.delete(f); }; }, []);
  const install = async () => {
    if (!deferred) return false;
    const e = deferred; deferred = null;
    await e.prompt();
    if ((await e.userChoice).outcome === "accepted") installed = true;
    notify();
    return true;
  };
  return { mode, install };
}

/** Riquadro per le Impostazioni: pulsante "Installa l'app" o i passaggi per iPhone e Mac. */
export function InstallCard() {
  const { mode, install } = useInstall();
  const [steps, setSteps] = useState(false);
  const web = location.protocol !== "file:";
  return (
    <div class="card">
      <h2><Icon name="download" size={17} />App sul telefono e sul computer</h2>
      <p class="hint">Installata, si apre a tutto schermo come un'app e si aggiorna da sola a ogni nuova versione: niente da scaricare o reinstallare.</p>
      {mode === "installed" ? <p class="in" style={{ margin: 0, fontWeight: 650 }}>✓ Stai usando l'app installata.</p>
        : mode === "prompt" ? <button class="btn primary" onClick={() => void install()}><Icon name="download" />Installa l'app</button>
        : mode === "ios" || mode === "mac" ? <button class="btn primary" onClick={() => setSteps(true)}><Icon name="download" />Come installarla</button>
        : web ? <p class="faint" style={{ margin: 0, fontSize: "13px" }}>Apri questa pagina con Chrome, Edge o Safari e usa «Installa app» / «Aggiungi alla schermata Home» dal menu del browser.</p>
        : <p class="faint" style={{ margin: 0, fontSize: "13px" }}>Stai usando il file sul computer. Per l'app che si aggiorna da sola apri <b>antoniodenuccio1995-a11y.github.io/Trading-sport/finanza/</b> e installala da lì; con l'accesso ritrovi i tuoi dati.</p>}
      {steps && (mode === "ios" || mode === "mac") && (
        <Dialog onClose={() => setSteps(false)} label="Installa l'app">
          <h2 style={{ marginTop: 0, fontSize: "17px" }}>Installa Finanza</h2>
          {mode === "ios" ? (
            <ol style={{ lineHeight: 1.8, paddingLeft: "20px" }}>
              <li>In Safari tocca <b>Condividi</b> (il quadrato con la freccia).</li>
              <li>Scegli <b>Aggiungi alla schermata Home</b>.</li>
              <li>Tocca <b>Aggiungi</b>: l'icona compare tra le tue app.</li>
            </ol>
          ) : (
            <ol style={{ lineHeight: 1.8, paddingLeft: "20px" }}>
              <li>Nella barra dei menu di Safari apri <b>File</b>.</li>
              <li>Scegli <b>Aggiungi al Dock</b> e conferma.</li>
            </ol>
          )}
          <div class="row" style={{ justifyContent: "flex-end" }}><button class="btn" onClick={() => setSteps(false)}>Fatto</button></div>
        </Dialog>
      )}
    </div>
  );
}

// ---------- nuova versione ----------
const SCRIPT = /assets\/index-[\w-]+\.js/;
const current = () => document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/index-"]')?.src.match(SCRIPT)?.[0] ?? null;
async function published(): Promise<string | null> {
  try {
    const res = await fetch("./index.html", { cache: "no-store" });
    return res.ok ? (await res.text()).match(SCRIPT)?.[0] ?? null : null;
  } catch { return null; }
}
const RESUME = "fp4.resume";

/** Dopo un aggiornamento riporta pagina e posizione dove le avevi lasciate. */
export function resumeAfterUpdate() {
  try {
    const r = JSON.parse(sessionStorage.getItem(RESUME) || "null") as { hash: string; y: number; list: number } | null;
    if (!r) return;
    sessionStorage.removeItem(RESUME);
    if (r.hash && location.hash !== r.hash) location.hash = r.hash;
    setTimeout(() => {
      scrollTo({ top: r.y });
      const list = document.querySelector<HTMLElement>(".mv-scroll");
      if (list && r.list) list.scrollTop = r.list;
    }, 350);
  } catch { /* archivio di sessione non disponibile */ }
}

export function UpdateNotice({ every = 20 * 60000 }: { every?: number }) {
  const [fresh, setFresh] = useState<string | null>(null);
  const [later, setLater] = useState<string | null>(null);
  useEffect(() => {
    const mine = current();
    if (!mine || location.protocol === "file:") return;
    let last = 0;
    const check = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < every / 2) return;
      last = Date.now();
      const pub = await published();
      if (pub && pub !== mine) setFresh(pub);
    };
    const first = setTimeout(check, 15000);
    const timer = setInterval(check, every);
    document.addEventListener("visibilitychange", check);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, []);
  if (!fresh || later === fresh) return null;
  return (
    <div class="upd-toast" role="status">
      <span class="upd-ico"><Icon name="sparkles" size={18} /></span>
      <span><b>Nuova versione pronta.</b> <span class="faint">Aggiorni quando vuoi: resti sulla stessa pagina e i dati non cambiano.</span></span>
      <div class="row" style={{ gap: "6px" }}>
        <button class="btn sm primary" onClick={async () => {
          try { sessionStorage.setItem(RESUME, JSON.stringify({ hash: location.hash, y: scrollY, list: document.querySelector<HTMLElement>(".mv-scroll")?.scrollTop ?? 0 })); } catch { /* ignora */ }
          await fetch("./", { cache: "reload" }).catch(() => null);
          location.reload();
        }}>Aggiorna</button>
        <button class="btn sm ghost" onClick={() => setLater(fresh)}>Più tardi</button>
      </div>
    </div>
  );
}
