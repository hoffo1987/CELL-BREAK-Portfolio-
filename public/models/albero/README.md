# L'ulivo dell'Albero al tramonto

Escono dal codice del progetto originale, non da modelli scaricati: il suo generatore e la sua formula del terreno girano una volta sola in Node e il risultato viene salvato qui, già in unità del sito (0,42 per metro).

| File | Dentro |
| --- | --- |
| `ulivo.glb` | tronco e rami, in versione piena (45.700 triangoli) per il mondo e leggera (6.800) per la base |
| `foglie.bin` | 10.000 coppie di foglie: posizione, asse, piano, lunghezza, luce del sole e del cielo già calcolate |
| `terreno.bin` | quote del pendio su una griglia polare 288 × 84, fitta verso l'albero, con la distanza vera per la foschia |

`src/worlds/albero/chioma.ts` e `prato.ts` descrivono come si leggono i due file binari.
