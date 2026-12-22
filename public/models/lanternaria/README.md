# Modelli di LANTERNARIA

`borgo.glb` è Borgo Brace, il villaggio della campagna demo: lo hanno disegnato i generatori del progetto (terreno, case, alberi, arredi, miniature), non un programma di modellazione. 61.900 triangoli, 946 KB.

| Pezzi | Dentro |
| --- | --- |
| `terra`, `case`, `tetto0..3`, `vetri0..3`, `focolari`, `oggetti` | il borgo: terreno, case arredate, tetti che si alzano, luci delle finestre e dei focolari, pozzo e bancarella |
| `pinoA..C`, `quercia`, `querciaRossa`, `erba0..1`, `fiori0..1` | piante da ripetere: le posizioni stanno in `src/worlds/lanternaria/borgo.ts` |
| `pinoLontano`, `querciaLontana`, `fungo`, `fungoLuce` | il bosco attorno, nelle versioni leggere che il gioco usa in lontananza |
| `guerriera`, `mago`, `chierica`, `ladro` (e `…Luce`) | le quattro miniature d'esempio |

- Le misure sono già quelle della scena: l'origine è il centro del disco, una cella vale 0,128.
- Il colore sta nei vertici, a 24 bit, scritto nelle uv (rosso e verde in `u`, blu in `v`): `src/engine/models.ts` conserva solo posizione, normale e uv.
- Il crinale dietro al borgo, i pini attorno e l'erba diradata sono aggiunti qui; case, strade e arredi sono dove li mette il gioco.
- Tre case su quattro (tutte tranne quella davanti a destra) hanno due finestre in più sul lato nord, uno dei due che si vedono da qui: nel gioco non ci sono. Le aggiunge `addFrontWindows` in `src/engine/artifacts/createLanternaria.ts`.
