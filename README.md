# CELL-BREAK

Portfolio interattivo in cel shading: ogni progetto è un oggetto 3D da toccare, smontare e ascoltare. React 19 disegna il HUD, Three.js puro (WebGPU con ripiego su WebGL2) disegna la scena.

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
| Exploded view | `Spazio` tenuto premuto, oppure `E` | Grilletto destro |
| Scheda del progetto | `Invio` | □ / X |
| MAIN // B-SIDES | `C` | △ / Y |
| Telemetria e impostazioni | `Tab` | Create / View |
| Filtro per AI | `1` `2` `3`, `0` per toglierlo | |
| Muto | `M` | Options / Menu |
| Chiudi | `Esc` | ○ / B |

Con il mouse: trascina l'oggetto per ruotarlo, usa i suoi tasti, oppure taglia lo sfondo con un gesto veloce per cambiare progetto.

`Tab` apre la telemetria solo se il fuoco non è già su un pulsante. Premuto tre volte entra nei comandi del sito, così la navigazione da tastiera resta completa.

## Indirizzi utili

- `/#voxshow` apre direttamente un progetto.
- `/?view=deck` è la regia: telemetria, mixer e comandi in un'altra finestra o su un secondo schermo.
- `/?gl` forza WebGL2, `/?outline=hull` forza il contorno di riserva. Servono solo per la diagnosi.

## Cosa modificare

- **Progetti, testi, colori, squadra AI:** solo `src/data/projects.json`. Il resto del sito si aggiorna da lì.
- **Suoni:** copia i file in `public/audio/`. L'elenco completo, con nomi e livelli, è in [`public/audio/README.md`](public/audio/README.md). Finché un file manca, il suo suono resta muto.
- **Video di un progetto:** aggiungi `"media": { "videoUrl": "..." }` alla sua voce. Compare nella scheda; con l'oggetto `crt-monitor` anche sui suoi schermi in 3D.

## Struttura

```
src/
  data/          projects.json e l'elenco dei suoni
  engine/        scena 3D, materiali cel, fisica a molle, un file per ogni oggetto
  audio/         mixer Web Audio, solo sample veri
  capabilities/  un adattatore per ogni API sperimentale: se manca, il sito prosegue senza
  components/    HUD in React
  state/         stato, comandi, scorciatoie, collegamento con la regia
  styles/        base in CSS stabile, novità 2025-2026 in cutting-edge.css
```

## Quando qualcosa manca

Senza WebGPU, o se WebGPU si ferma, il sito usa WebGL2. Senza 3D passa a Flat Mode, con le stesse informazioni in 2D. Contagocce, vibrazione, finestra in primo piano e modello AI locale compaiono solo nei browser che li hanno.
