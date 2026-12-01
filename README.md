# Finanza Personale v4

Gestionale della finanza personale: estratti conto di più banche, contanti, regole di classificazione, budget e analisi. Tutto gira nel browser e i dati restano sul dispositivo (IndexedDB); con l'accesso (codice via email) si sincronizzano tra i dispositivi tramite Supabase.

Sostituisce il file unico v3.10 (`finanza_personale_v3_10_3B…html`), che resta utilizzabile e non viene modificato.

## Come si usa

- **Online:** **https://antoniodenuccio1995-a11y.github.io/finanza/**: si installa sul telefono e sul computer come app e si aggiorna da sola a ogni pubblicazione.
  Ha un indirizzo suo, separato da Trading Analytics (`/Trading-sport/`): così il telefono non le confonde. Il vecchio indirizzo `/Trading-sport/finanza/` rimanda qui.
- **File unico:** `npm run build:file` crea `dist-file/FinanzaPersonale.html`, da aprire con doppio clic anche offline, come la v3.10.
- **Dalla v3.10:** nella vecchia app *Backup → Esporta JSON*, poi nella v4 *Importa → Carica backup JSON*. Vengono convertiti movimenti, categorie, regole, giroconti, quote, cestino, saldi iniziali e piano budget; i campi senza equivalente restano conservati nel movimento (`legacy`).
- **Il tuo nome** (Importa o Impostazioni): serve a riconoscere i giroconti verso te stesso («ricarica da …»). Non è scritto nel codice.
- **Saldo reale** (*Conti → Saldo a data*): scrivi il saldo che vedi nell'app della banca con la sua data. Diventa il punto di partenza del conto (anche lo storico si ricalcola); i saldi più vecchi che inserisci fanno da controllo e l'app dice se tornano o quanto manca. Il saldo del conto comprende i giroconti; in Movimenti «entrate meno uscite» li esclude.
- **Vincoli e conti deposito** (es. Tinaba, che fa scaricare solo il conto): la sottoscrizione diventa un giroconto verso «<banca> Conto deposito», il conto e il movimento gemello li crea l'app; al rientro il capitale torna indietro e gli interessi sono un'entrata. Per le altre banche: nel dettaglio del movimento scegli il tipo «🔒 Vincolo / conto deposito» e «Insegnalo (crea regola)».
- **Chiudere un conto**: *Conti → Colore e altro → Chiudi il conto* (data e saldo a zero); i movimenti restano nello storico, il conto passa in «Conti chiusi» e si può riaprire.
- **Altre banche** (BBVA, Widiba, Fineco…): crea il conto da *Conti → Nuovo conto* (o direttamente dalla procedura) e carica l'estratto conto Excel o CSV: la prima volta indichi le colonne, poi l'app riconosce da sola i file di quella banca. Dettagli in [docs/IMPORTATORI.md](docs/IMPORTATORI.md).
- **Prova senza dati:** «Esplora con dati dimostrativi» (inventati, si rimuovono con un clic).

## Pagine

| Pagina | Cosa mostra |
|---|---|
| Panoramica | patrimonio netto, mese corrente con previsione di fine mese, ritmo di spesa rispetto al mese prima e alla media, dove vanno i soldi, budget, ricorrenti, note automatiche, conti |
| Analisi | periodo a scelta: flusso di cassa (Sankey), entrate/uscite per mese, categorie con confronti, dettaglio categoria, esercenti, calendario della spesa, giorni della settimana, abbonamenti con variazioni di prezzo, spese fuori dal solito |
| Movimenti | elenco virtualizzato raggruppato per giorno, ricerca (anche per importo), filtri, stati («da controllare», senza categoria, giroconti da abbinare, divisi, modificati, cestino), dettaglio con categoria, tipo, quote, collegamento giroconti, regola dal movimento, correzioni |
| Budget | budget per categoria (predefinito o del singolo mese), ritmo atteso a oggi, proiezione a fine mese |
| Conti | saldi, patrimonio nel tempo (liquidità + investito al costo), saldi iniziali, crediti verso altri (anticipi/rimborsi) |
| Importa | estratti conto Banca Sella, Revolut, Tinaba, Poste Italiane, Hype, Trade Republic, Easy Bank; inserimento manuale (contanti); backup JSON/CSV |
| Regole | «se la descrizione contiene… allora…», con priorità, anteprima dei movimenti coinvolti e ricalcolo |

## Struttura

```
src/domain     modello dati, regole, giroconti, stato dei movimenti
src/import     importatori bancari (caricati solo quando si importa) → docs/IMPORTATORI.md
src/analytics  analisi pure su righe effettive (quote espanse), con test
src/storage    IndexedDB (revisione anti-sovrascrittura tra finestre) e migrazione v3.x
src/state      stato, azioni, calcoli memorizzati per versione dei dati, dati dimostrativi
src/ui         interfaccia Preact, grafici SVG scritti a mano, pagine
```

Scelte per la velocità: solo la Panoramica è nel pacchetto iniziale, le altre pagine si scaricano quando il browser è libero; SheetJS (lettura Excel) si carica solo all'import; i calcoli si rifanno solo quando cambiano i dati; l'elenco movimenti disegna solo le righe visibili; nessun font da scaricare; grafici SVG senza librerie.

### Velocità (Chromium, file unico aperto da disco)

| | v3.10 | v4 |
|---|---|---|
| Apertura con 3.000 movimenti | 7,4 s | 0,12 s |
| Apertura con 10.000 movimenti | 36 s | 0,20 s |
| Ricerca nei movimenti (10.000) | 8,3 s | 0,02 s |
| Cambio pagina (10.000) | 0,4–3,3 s | 30–75 ms |
| Elementi nella pagina Movimenti (10.000) | 305.000 | ~400 |
| JavaScript all'avvio | 713 KB + 882 KB di SheetJS bloccante | 45 KB compressi (sito) |

Specifica e misure della v3.10: [docs/SPEC_v3.10.md](docs/SPEC_v3.10.md).

## Sviluppo

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build:file
```

## Pubblicazione

Ogni modifica su `main` passa da [`.github/workflows/pubblica.yml`](.github/workflows/pubblica.yml): test, controllo dei tipi, build e pubblicazione su GitHub Pages (impostazione *Settings → Pages → Source: GitHub Actions*). Sugli altri rami e nelle pull request girano solo test e build.

Prezzi di azioni ed ETF: funzione Supabase `fp-prices` in [`supabase/functions/fp-prices/`](supabase/functions/fp-prices/) (si pubblica con la CLI o il connettore Supabase, non con questo workflow).
Il database (tabella `fp_records`) sta nel progetto Supabase condiviso con Trading Analytics: le migrazioni sono nel repository `Trading-sport`, cartella `supabase/migrations/`.

