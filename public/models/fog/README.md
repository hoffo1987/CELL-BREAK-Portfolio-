# Modelli e disegni di Beyond the Fog

Sono fatti per la mod, non presi altrove: la Luna nasce da formule ed è scolpita in Blender, i blocchi del Reame sono costruiti e dipinti in Blockbench, libro e interfaccia sono in pixel art con la tavolozza a 16 colori della mod. Non c'è nessuna texture di Minecraft e nessun modello di Mojang.

| File | Dentro |
| --- | --- |
| `luna.glb` | la Luna Pallida, già divisa lungo il taglio: due metà con la bocca che si apre, i denti, le due sezioni e i sette anelli di vertebre. 46.600 triangoli |
| `luna-rilievo.webp`, `luna-pelle.webp`, `luna-vene.webp`, `luna-grana.webp` | la sua pelle: rilievo, colore, vene e grana. Il rilievo viene dalla scultura, il resto lo genera il codice della mod: niente foto |
| `reame.glb` | 28 blocchi del Reame, un nodo per blocco: lastre, mattoni, colonne, archi, altare, steli, braciere, catena. 2.150 triangoli |
| `reame.png` | le loro texture, 16 x 16 pixel l'una, in un foglio 8 x 8 |
| `pergamena.png`, `carta.png`, `capolettera.png`, `fregio.png`, `disegni.png` | le pagine del libro in gioco, con sette delle sue illustrazioni |
| `occhio.png`, `barra*.png`, `nodo*.png` | i pezzi dell'interfaccia: l'occhio, la barra e i nodi degli anelli |

## Come sono stati alleggeriti

- `meshoptimizer` riduce i triangoli della Luna, poi quantizza e comprime i vertici (`EXT_meshopt_compression`). Il taglio è fatto qui: nella mod lo calcola la scheda grafica.
- I due modelli portano dati in più per vertice (`_DATO`, e `_APRE` per la bocca): li legge `src/worlds/fog/assets.ts`.
- I disegni in pixel art sono quelli originali, al massimo ritagliati. Solo la pergamena è ritoccata: capovolta e senza pieghe, così si può allungare.

Minecraft è un marchio di Mojang e Microsoft. La mod è un progetto personale, senza legami con loro.
