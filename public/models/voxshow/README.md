# Modelli di VoxShow

Sono i modelli del gioco, non copie: escono dagli script Blender di [voxshow-3d](https://github.com/hoffo1987/voxshow-3d) (cartella `Modelli/`), alleggeriti per il web.

| File | Dentro | Triangoli |
| --- | --- | --- |
| `postazione.glb` | leggio, copione, braccio a molle, microfono, capsula, griglia, sospensione, antipop, spia ON AIR | 84.500 |
| `sala.glb` | poltrona (vicina e lontana), tenda, boccascena, cornice dello schermo, pannelli, applique, diffusori, cielo | 53.800 |

## Come sono fatti

1. Ogni script Blender costruisce il pezzo e lo esporta in glTF, un nodo per pezzo e un materiale per finitura (`MI_Cromo`, `MI_Tela`…).
2. `meshoptimizer` riduce i triangoli entro un errore massimo, poi quantizza e comprime i vertici (`EXT_meshopt_compression`).
3. `src/engine/models.ts` li legge e li restituisce per nodo e materiale, in metri. Colori e superfici li decide il sito: a china nella base, con le finiture del gioco dentro il mondo.

Le posizioni di poltrone, pannelli e telo in `src/worlds/voxshow/hall.ts` sono quelle di `VoxAuditorium.cpp`.
