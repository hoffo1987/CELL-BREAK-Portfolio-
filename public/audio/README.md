# Sample audio di CELL-BREAK

Il motore audio usa solo file veri. Metti qui i sample con i nomi indicati sotto e ricarica la pagina (in `npm run dev` la ricarica è automatica). Finché un file manca, il suo slot resta muto: nessun beep, nessun errore, solo un riepilogo nella console di sviluppo.

## Formato

| | Consigliato | Livello |
| :-- | :-- | :-- |
| Musica (`bgm/`) | OGG Opus 48 kHz, oppure MP3 192 kbps | `-14 LUFS` integrati |
| Effetti (`sfx/`) | OGG Opus 48 kHz, oppure MP3 192 kbps, mono | picco a `-6 dBFS` |

Conta il nome, non l'estensione: `ui_confirm.mp3` vale quanto `ui_confirm.ogg`. Sono accettati `.ogg`, `.opus`, `.mp3`, `.wav`, `.m4a` e `.flac`. Se due file hanno lo stesso nome, vince quello più in alto in questo elenco.

## Obbligatori

- [ ] `sfx/ui_hover_01.ogg`, `sfx/ui_hover_02.ogg`, `sfx/ui_hover_03.ogg`: micro-switch o tastiera tattile, sotto i 60 ms
- [ ] `sfx/ui_confirm.ogg`: click console deciso
- [ ] `sfx/ui_back.ogg`: ritorno, più grave del confirm
- [ ] `sfx/impact_cut.ogg`: taglio anime con sub-hit secco, per il cambio progetto
- [ ] `sfx/explode_open.ogg`: servomotore o pneumatico in apertura
- [ ] `sfx/explode_close.ogg`: lo stesso, in chiusura
- [ ] `sfx/mode_chaos.ogg`: leva pesante o tape glitch, per MAIN // B-SIDES
- [ ] `sfx/mic_switch.ogg`: interruttore ON AIR (VOXSHOW)
- [ ] `sfx/crt_switch.ogg`: tasto canale (NIGHTSHIFT)
- [ ] `sfx/crt_hit.ogg`: colpo su lamiera (NIGHTSHIFT)
- [ ] `sfx/deck_eject.ogg`: espulsione a molla (ROSTER DECK)
- [ ] `sfx/pcb_relay.ogg`: scatto di relè (SILICON LAB)
- [ ] `sfx/tape_clunk.ogg`: tasto del mangianastri (B-SIDES)
- [ ] `bgm/main_theme.ogg`: loop strumentale stylish/arcade, tagliato a battuta
- [ ] `bgm/bsides_theme.ogg`: loop B-Sides / Chaos, tagliato a battuta

## Opzionali

Se mancano, il motore usa lo slot indicato tra parentesi oppure tace.

- [ ] `sfx/ui_click_01.ogg`, `sfx/ui_click_02.ogg` (`ui_confirm`)
- [ ] `sfx/part_tap_01.ogg`, `sfx/part_tap_02.ogg`, `sfx/part_tap_03.ogg` (`ui_confirm`)
- [ ] `sfx/mic_fader.ogg`: scatto del fader (muto)
- [ ] `sfx/deck_insert.ogg`: inserimento della cartuccia (`deck_eject`)
- [ ] `sfx/crt_hum_loop.ogg`: ronzio del CRT in loop (muto)
- [ ] `bgm/roster_preview.ogg`: traccia avviata dal tasto PLAY di ROSTER DECK (resta la musica principale)

## Consigli

- Taglia il silenzio in testa agli effetti: 5 ms di ritardo si sentono sotto il dito.
- I loop devono essere tagliati allo zero-crossing. L'MP3 aggiunge un vuoto all'inizio, quindi per i loop preferisci l'OGG.
- Safari decodifica l'OGG Opus solo nelle versioni recenti. Se ti serve compatibilità ampia, usa l'MP3.
- Controlla la licenza prima di pubblicare. Kenney.nl (CC0) e Freesound (filtro CC0) sono buoni punti di partenza.

Conversione rapida con ffmpeg:

```bash
# effetto: mono, picco vicino a -6 dBFS
ffmpeg -i in.wav -ac 1 -ar 48000 -af "silenceremove=start_periods=1:start_threshold=-50dB,alimiter=limit=0.5" -c:a libopus -b:a 96k sfx/ui_confirm.ogg

# musica: -14 LUFS
ffmpeg -i in.wav -ar 48000 -af "loudnorm=I=-14:TP=-1:LRA=11" -c:a libopus -b:a 160k bgm/main_theme.ogg
```
