# CELL-BREAK

Portfolio di quattordici progetti veri. Ognuno sta su un palco dipinto a mano libera: un oggetto 3D in cel shading da toccare, smontare e ascoltare, un set tutto suo e il titolo in rilievo. A colori si vede solo dentro il taglio diagonale; fuori è disegno a gesso, e il puntatore è il pennello che lo colora. Cambiando progetto il fotogramma si rompe in cocci di cartone. Aprendolo, il sito diventa il suo mondo: altra luce, altra materia, altra impaginazione, ricostruite dai materiali originali di quel progetto.

React 19 disegna l'interfaccia, Three.js puro (WebGPU con ripiego su WebGL2) disegna la scena.

## Avvio

```bash
npm install
npm run dev      # sviluppo
npm run gate     # controllo dei tipi e build: deve passare prima di ogni consegna
npm run preview  # prova la build in dist/
```

## Comandi

| Azione | Tastiera | Gamepad |
| :-- | :-- | :-- |
| Progetto precedente o successivo | `←` `→` oppure `A` `D` | L1, R1, D-pad |
| Progetto per numero | da `1` a `9` | |
| Tutti i progetti, sulla tavola indice | `↓`, `S` oppure `T` | Grilletto sinistro |
| Entra nel mondo del progetto | `Invio` | □ / X |
| Smonta l'oggetto | `Spazio` o `E`; tenendo premuto `Spazio` si sbircia soltanto | Grilletto destro |
| Comando principale dell'oggetto | | ✕ / A |
| Gira l'oggetto | | Stick destro |
| MAIN // B-SIDES | `C` | △ / Y |
| Musica | `P` | |
| Muto | `M` | Options / Menu |
| Impostazioni | `Tab` | Create / View |
| Chiudi | `Esc`, o Indietro del browser | ○ / B |

Con il mouse: trascina l'oggetto per girarlo, usa i suoi tasti, tocca i pezzi del set che dicono il loro nome, oppure taglia lo sfondo con un gesto veloce per cambiare progetto: la prima volta una nota sul palco fa vedere come, e al primo taglio riuscito sparisce. La rotella allontana la camera fino alla tavola indice e, in avanti, rientra nella vignetta scelta. Sul telefono valgono gli stessi gesti col dito, e il gesto Indietro chiude ciò che è aperto invece di uscire dal sito.

Nei mondi alcune parole del testo sono pulsanti: passandoci sopra, toccandole o arrivandoci col `Tab`, la scena mostra ciò di cui parlano. Smontando l'oggetto la scheda corre ai nomi dei suoi pezzi, e ricomponendolo torna al punto di prima.

`Tab` apre le impostazioni solo se il fuoco non è già su un pulsante; lì dentro torna un `Tab` normale. `Esc` le chiude e il `Tab` dopo entra nei comandi del sito, così la navigazione da tastiera resta completa. L'elenco di gesti e tasti è in cima alle impostazioni, alla voce «Comandi». Lettere e numeri si spengono da lì, «Tasti rapidi»: serve a chi detta a voce. Sulle tastiere francesi, greche o cirilliche contano i tasti nella stessa posizione.

## Indirizzi utili

- `/#voxshow` apre direttamente un progetto. Ricaricando la pagina da dentro un mondo ci si ritrova lì.
- `/?view=deck` è la regia: impostazioni e comandi del palco in un'altra finestra o su un secondo schermo.
- `/?cover` rivede la copertina, che di solito compare una volta per visita.
- `/?gl` forza WebGL2, `/?outline=hull` forza il contorno di riserva. Servono solo per la diagnosi.

## Cosa modificare

- **Testi, colori e dati dei progetti:** solo `src/data/projects.json`. Da lì li prendono il sito, l'elenco per chi non ha JavaScript e l'anteprima dei link.
- **Suoni:** registrazioni vere in `public/audio/`, con autori e fonti in [`CREDITI.md`](public/audio/CREDITI.md). Le due musiche sono montate con quelle stesse registrazioni; partono solo se qualcuno le accende. Formati, nomi e istruzioni in [`public/audio/README.md`](public/audio/README.md).
- **Indirizzo pubblico:** l'anteprima di chi condivide il link ha bisogno dell'indirizzo completo. Su Vercel si trova da sé; altrove: `SITE_URL=https://… npm run build`. In una sottocartella: `SITE_URL=https://…/cartella npm run build -- --base=/cartella/`.

### Un progetto nuovo

1. Aggiungi il tipo in `src/types/project.ts` e la sua scheda in `projects.json`. TypeScript segnala il resto.
2. L'oggetto in `src/engine/artifacts/`, registrato in `artifacts/index.ts`.
3. Il set in `src/engine/sets/<tipo>.ts`: si carica da solo, basta che esporti `create`. Gli attrezzi sono in `sets/kit.ts`.
4. Il mondo in `src/worlds/<tipo>/`, registrato in `worlds/scenes.ts` e `worlds/panels.ts`. VoxShow è il riferimento completo. Le parole che accendono qualcosa nella scena passano da `worlds/cues.tsx`; l'elenco dei pezzi porta `data-pieces`, così «Smonta» sa dove andare.
5. Le immagini ferme, qui sotto.

## Immagini e file ricavati

Questi file si rigenerano, non si ritoccano a mano. Gli script con Playwright vogliono `npm run dev` acceso.

| File | Come si rifà | Quando |
| :-- | :-- | :-- |
| `public/stages/`, `src/tavola/tones.json`, `src/data/anchors.json` | `node scripts/build-stills.mjs [tipo…]` | cambia un set o un oggetto |
| `public/worlds/`, `src/data/stills.json` | `node scripts/build-worlds.mjs [tipo…]` | cambia un mondo |
| `src/engine/silhouettes.json`, `src/engine/sketch/sketches.json` | `node scripts/build-sketches.mjs` | cambia un oggetto |
| `public/social.jpg`, `public/icons/` | `node scripts/build-social.mjs` | cambia la tavola indice o il segno |
| `src/engine/title/glyphs.json` | `python3 scripts/export-glyphs.py` | un titolo usa una lettera nuova |
| `src/styles/cursors.css` | `node scripts/build-cursors.mjs` | cambia un cursore |
| `public/audio/bgm/` | `python3 scripts/build-music.py` | cambia la musica |

## Struttura

```
src/
  cover/         la copertina che si apre all'arrivo, disegnata mentre il resto si scarica
  data/          projects.json e l'elenco dei suoni
  engine/        scena 3D, materiali cel, fisica a molle
    artifacts/   un oggetto per progetto
    sets/        un set dipinto per progetto, e gli attrezzi per costruirli
    title/       i titoli in rilievo, ricavati dal carattere variabile
    break/       il fotogramma che si rompe
    sketch/      lo schizzo a matita di chi si sta ancora scaricando
  tavola/        l'indice: una pagina di manga con una vignetta per progetto
  worlds/        un mondo per progetto: scena, scheda, caratteri e stile suoi
  audio/         mixer Web Audio, solo registrazioni vere
  capabilities/  un adattatore per ogni API sperimentale: se manca, il sito prosegue senza
  components/    HUD in React
  state/         stato, comandi, scorciatoie, collegamento con la regia
  styles/        base in CSS stabile, movimento in motion.css, novità 2025-2026 in cutting-edge.css
```

## Titolo e oggetto

L'oggetto sta davanti al titolo, e il titolo si compone attorno a lui. Ogni riga può restare intera o aprirsi in due pezzi ai suoi lati, ciascuno con la sua larghezza di carattere: tra le composizioni possibili vince quella di cui si leggono più lettere, e poi la più grande. Le regole sono in `src/engine/title/fit.ts`, le sagome degli oggetti in `src/engine/silhouettes.json`.

Dove sta l'oggetto a riposo lo dice una funzione sola, `frameInHub` in `src/engine/rest.ts`. La usano la camera, il titolo in 3D, quello in HTML, l'immagine ferma e le vignette dell'indice: per spostare l'oggetto si cambia lì, e il resto lo segue.

## Quando qualcosa manca

Con la rete lenta il progetto scelto si annuncia subito: titolo, testi e uno schizzo a matita dell'oggetto, tracciato sul modello vero. Quando l'oggetto arriva, ci cade sopra. Chi ha acceso il risparmio dati del browser scarica solo i progetti che apre.

Senza WebGPU, o se WebGPU si ferma, il sito usa WebGL2. Se il sistema si riprende la scheda grafica, come fanno i telefoni con le pagine in secondo piano, il palco riparte da solo dov'era quando la pagina torna davanti; se cade di continuo si passa al 2D. Senza 3D restano le stesse schede con un'immagine ferma di ogni set e di ogni mondo; lo stesso succede scegliendo «Senza 3D» nelle impostazioni, o per un solo progetto se il suo oggetto non si scarica. Senza JavaScript resta l'elenco dei progetti. Stampando la pagina esce su carta la scheda del progetto, con tutto il testo e gli indirizzi per esteso. Chi chiede meno movimento al sistema operativo non vede né copertina né cocci: i progetti si alternano di netto. Nei mondi la camera non viaggia: passa da un'inquadratura all'altra con uno stacco, quando ci si ferma a leggere una parte. Contagocce, vibrazione, finestra in primo piano e modello AI locale compaiono solo nei browser che li hanno.
