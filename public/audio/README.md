# Sample audio di CELL-BREAK

Il motore audio usa solo file veri. Metti qui i sample con i nomi indicati sotto e ricarica la pagina (in `npm run dev` la ricarica è automatica). Finché un file manca, il suo slot resta muto: nessun beep, nessun errore, solo un riepilogo nella console di sviluppo.

## Formato

| | Consigliato | Livello |
| :-- | :-- | :-- |
| Musica (`bgm/`) | OGG Opus 48 kHz, oppure MP3 192 kbps | `-14 LUFS` integrati |
| Effetti (`sfx/`) | OGG Opus 48 kHz, oppure MP3 192 kbps, mono | picco a `-6 dBFS` |

Conta il nome, non l'estensione: `ui_confirm.mp3` vale quanto `ui_confirm.ogg`. Sono accettati `.ogg`, `.opus`, `.mp3`, `.wav`, `.m4a` e `.flac`. Se due file hanno lo stesso nome, vince quello più in alto in questo elenco.

## Effetti

Gli effetti ci sono tutti: sono registrazioni vere in pubblico dominio, elencate con autore e fonte in [CREDITI.md](CREDITI.md). Per cambiarne una basta sostituire il file tenendo lo stesso nome.

Ogni progetto ha il suo suono, scelto da `audio.interactSfxId` in `src/data/projects.json`: `mic_switch`, `dial_click`, `crystal_break`, `mask_swap`, `wire_spark`, `bone_crack`, `lantern_door`, `plate_slide`, `medal_ring`, `bronze_bell`, `wind_gust`, `wood_block`, `glass_clink`, `press_stamp`. MOTIVO ne ha altri due per la corona e per la luna: `crown_tick` e `moon_fall`. L'elenco completo degli slot è in `src/data/audioManifest.ts`.

## Musica

Due loop, uno per lato: `bgm/main_theme.ogg` (100 bpm, 32 battute) e `bgm/bsides_theme.ogg` (134 bpm, 32 battute). Li monta `scripts/build-music.py` usando solo le registrazioni di `sfx/`: la campanella rallentata fa da piano e da basso, il tonfo di legno da cassa, i tasti della cassetta da piatti.

```bash
pip install numpy scipy
python3 scripts/build-music.py          # tutti e due, circa un minuto l'uno
python3 scripts/build-music.py bsides   # uno solo
```

Per usare un brano tuo basta sostituire il file tenendo lo stesso nome. Se togli i due file il sito resta senza musica e il tasto con la cassetta sparisce.

La musica è spenta finché qualcuno non la chiede, con la cassetta in testata, il tasto `P` o la riga in Impostazioni: un sito non si mette a suonare da solo, e chi non l'accende non scarica i brani. La scelta resta per le visite dopo. Per averla accesa dall'inizio metti `music: true` in `src/state/store.ts`.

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
