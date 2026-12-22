# CELL-BREAK

Portfolio di progetti veri. La base è in cel shading: ogni progetto è un oggetto 3D da toccare, smontare e ascoltare. Quando lo apri, il sito diventa il suo mondo: altra luce, altra materia, altra impaginazione, ricostruite dall'identità e dai materiali originali di quel progetto.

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
| Smonta l'oggetto | `Spazio` tenuto premuto, oppure `E` | Grilletto destro |
| Entra nel mondo del progetto | `Invio` | □ / X |
| MAIN // B-SIDES | `C` | △ / Y |
| Impostazioni | `Tab` | Create / View |
| Muto | `M` | Options / Menu |
| Chiudi | `Esc` | ○ / B |

Con il mouse: trascina l'oggetto per ruotarlo, usa i suoi tasti, oppure taglia lo sfondo con un gesto veloce per cambiare progetto.

`Tab` apre le impostazioni solo se il fuoco non è già su un pulsante. Premuto tre volte entra nei comandi del sito, così la navigazione da tastiera resta completa.

## Indirizzi utili

- `/#voxshow` apre direttamente un progetto.
- `/?view=deck` è la regia: impostazioni e comandi del palco in un'altra finestra o su un secondo schermo.
- `/?gl` forza WebGL2, `/?outline=hull` forza il contorno di riserva. Servono solo per la diagnosi.

## Cosa modificare

- **Testi, colori e dati dei progetti:** solo `src/data/projects.json`. Il resto del sito si aggiorna da lì.
- **Suoni:** registrazioni vere in `public/audio/`, con autori e fonti in [`CREDITI.md`](public/audio/CREDITI.md). Mancano le due musiche: vedi [`public/audio/README.md`](public/audio/README.md).
- **Un progetto nuovo:** aggiungi il tipo in `src/types/project.ts`, poi l'oggetto in `src/engine/artifacts/`, il mondo in `src/worlds/<tipo>/`, e registrali in `artifacts/index.ts`, `worlds/scenes.ts` e `worlds/panels.ts`. TypeScript segnala quello che manca. VoxShow è il riferimento completo. Servono anche tre immagini ferme: `public/posters/<tipo>.webp` (l'oggetto della base, sfondo trasparente), `public/worlds/<tipo>.webp` e `<tipo>-tall.webp` (il mondo in orizzontale e in verticale).

## Struttura

```
src/
  data/          projects.json e l'elenco dei suoni
  engine/        scena 3D, materiali cel, fisica a molle, un file per ogni oggetto
  worlds/        un mondo per progetto: scena, scheda, caratteri e stile suoi
  audio/         mixer Web Audio, solo sample veri
  capabilities/  un adattatore per ogni API sperimentale: se manca, il sito prosegue senza
  components/    HUD in React
  state/         stato, comandi, scorciatoie, collegamento con la regia
  styles/        base in CSS stabile, novità 2025-2026 in cutting-edge.css
```

## Quando qualcosa manca

Senza WebGPU, o se WebGPU si ferma, il sito usa WebGL2. Senza 3D restano le stesse schede con un'immagine ferma di ogni mondo; lo stesso succede scegliendo «Senza 3D» nelle impostazioni, o per un solo progetto se il suo oggetto non si scarica. Contagocce, vibrazione, finestra in primo piano e modello AI locale compaiono solo nei browser che li hanno.
