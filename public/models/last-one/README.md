# Stampe di Last One Standing

Le dieci stampe delle arene sono scene del gioco, non disegni fatti per questo sito. Vengono dalle arene 3D scritte in codice nel repo pubblico [last-one-standing](https://github.com/hoffo1987/last-one-standing), cartella `src/mondo/arene/`.

| File | Dentro | Misure |
| --- | --- | --- |
| `arena-1.webp` … `arena-10.webp` | le arene in toni di grigio, con il cielo trasparente, nell'ordine di `ARENE` in `src/worlds/last-one/arene.ts` | 560 × 448 |
| `grana.webp` | un canale a testa per fibra della carta, punti d'inchiostro e macchie larghe, usati nella scena 3D | 256 × 256 |
| `inchiostro.webp` | la maschera dei punti scoperti su titoli e campi pieni | 512 × 512 |
| `carta.webp` | la fibra del foglio dietro il testo | 320 × 320 |

## Come sono fatte

1. Ogni arena è costruita e fotografata dal gioco stesso, con la funzione che usa per i suoi ritratti (`ritratto` in `src/mondo/00-nucleo.js`): di giorno, in grigi, senza cielo.
2. Il fondo diventa trasparente, l'inquadratura si stringe sull'isola e l'immagine si riduce per il web. Della decima resta solo la sagoma nera.
3. Il colore non è nei file: la tinta la dà il sito, con la formula e i valori delle arene del gioco.

Grana, inchiostro e carta sono rumore generato in codice per questo sito. Si ripetono senza giunte.
