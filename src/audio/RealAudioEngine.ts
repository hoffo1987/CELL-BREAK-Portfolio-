import audioFiles from 'virtual:audio-files';
import { opfsStore } from '../capabilities/opfsStore';
import { savesData, yieldToMain } from '../capabilities/detectCapabilities';
import { BGM, SFX, type SfxId } from '../data/audioManifest';
import type { AudioBands } from '../engine/artifacts/types';
import type { MixerLevels, PortfolioMode, ProjectEntry } from '../types/project';

export interface AudioReport {
  /** Slot con almeno un sample vero sul disco. */
  found: number;
  total: number;
  /** C'è almeno un brano: senza, i comandi della musica non compaiono. */
  hasMusic: boolean;
  /** Falso se i sample ci sono ma questo browser non sa leggerli. */
  isReadable: boolean;
}

export interface TrackInfo {
  title: string;
  playing: boolean;
  /** Falso finché il primo brano si sta ancora scaricando, o aspetta un gesto. */
  sounding: boolean;
}

/** Perché la musica si è spenta da sé: l'ha fermata il sistema (una telefonata), oppure il brano non si è scaricato. */
export type MusicStop = 'system' | 'missing';

export interface PlayOptions {
  gain?: number;
  rate?: number;
  /** Posizione della sorgente: x e y da -1 (sinistra, basso) a 1 (destra, alto). */
  at?: { x: number; y: number };
}

interface Deck {
  path: string;
  source: AudioBufferSourceNode;
  /** Due rubinetti in fila, uno per entrare e uno per uscire: Firefox rifiuta una curva sopra a un'altra ancora in corso. */
  fadeIn: GainNode;
  fadeOut: GainNode;
  /** Punto del brano al momento `since`, per riprenderlo da dove si era fermato. */
  offset: number;
  since: number;
  rate: number;
}

const EXTENSIONS = ['ogg', 'opus', 'mp3', 'wav', 'm4a', 'flac'];
const OPEN_HZ = 20000;
const DUCK_HZ = 750;
const DUCK_GAIN = 10 ** (-4 / 20);
const DUCK_TIME = 0.16;
const CROSSFADE = 0.4;
const BANDS = 16;
const SILENT = 0.0001;
const PRELOAD_LANES = 4;
/** Oltre questo ritardo, in ms, un suono arriva fuori tempo ed è meglio tacere. */
const LATE_SOUND = 180;
/** Se dopo tanti millisecondi l'audio è ancora fermo e non l'ha chiesto il sito, l'ha fermato il sistema. */
const PAUSED_MS = 400;

/** Rampe equal-power: la somma delle due potenze resta costante, nessun buco a metà dissolvenza. */
const curve = (shape: (t: number) => number): Float32Array<ArrayBuffer> => {
  const out = new Float32Array(33);
  for (let i = 0; i < out.length; i++) out[i] = shape(i / (out.length - 1));
  return out;
};
const FADE_IN = curve((t) => Math.sin((t * Math.PI) / 2));
const FADE_OUT = curve((t) => Math.cos((t * Math.PI) / 2));

/** Safari legge l'Ogg solo dalla versione 18.4. Gli altri formati li leggono tutti. */
const TYPES: Readonly<Record<string, string>> = { ogg: 'audio/ogg; codecs=opus', opus: 'audio/ogg; codecs=opus', flac: 'audio/flac' };
const unreadable = new Set(Object.keys(TYPES).filter((ext) => new Audio().canPlayType(TYPES[ext]!) === ''));

/** Conta il nome, non l'estensione: ui_confirm.mp3 vale quanto ui_confirm.ogg. Un formato che il browser non legge è come se mancasse. */
function resolveFile(path: string | undefined): string | null {
  if (!path) return null;
  const stem = path.replace(/\.\w+$/, '');
  return EXTENSIONS.map((ext) => (unreadable.has(ext) ? '' : `${stem}.${ext}`)).find((candidate) => Object.hasOwn(audioFiles, candidate)) ?? null;
}

const publicUrl = (path: string): string => `${import.meta.env.BASE_URL}${path.slice(1)}`;

/**
 * Fissa il valore attuale come punto di partenza della prossima rampa, anche a metà di un'altra.
 * `cancelAndHoldAtTime` non basta: a parametro fermo non lascia nessun punto e la rampa diventa un salto.
 */
function hold(param: AudioParam, now: number): void {
  const { value } = param;
  param.cancelScheduledValues(now);
  param.setValueAtTime(value, now);
}

/**
 * Mixer Web Audio alimentato solo da sample veri.
 *
 *   SFX -> Panner HRTF -> bus effetti -+
 *                                      +-> compressore -> analyser -> volume -> uscita
 *   BGM -> filtro LPF -> bus musica ---+
 *
 * Il volume generale sta dopo l'analyser: a musica bassa o in muto gli spettri 3D seguono ancora il brano.
 * Un file mancante lascia muto il suo slot: nessun suono viene sintetizzato.
 */
export class RealAudioEngine {
  readonly report: AudioReport;
  onTrackChange: ((track: TrackInfo | null) => void) | null = null;
  onMusicStop: ((reason: MusicStop) => void) | null = null;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private bgmBus: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private lpf: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private bins = new Uint8Array(0);

  private readonly bytes = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly ready = new Map<string, AudioBuffer>();
  private readonly turn = new Map<SfxId, number>();
  private readonly lastPlayed = new Map<SfxId, number>();
  private readonly positions = new Map<string, number>();

  private deck: Deck | null = null;
  private ambience: Deck | null = null;
  private idleMusic: string[] = [];
  private wanted: string | null = null;
  private wantedAmbience: string | null = null;
  private project: ProjectEntry | null = null;
  private mode: PortfolioMode = 'main';
  /** La musica si chiede: un sito non si mette a suonare da solo. Una volta accesa vale per tutti i progetti. */
  private isMusicOn = false;
  /** L'audio è fermo perché l'ha chiesto il sito: la pagina non si vede. */
  private isSuspended = false;
  private rate = 1;
  private openness = 1;
  private ducked = false;
  private levels: MixerLevels = { master: 0.9, sfx: 0.9, bgm: 0.7 };
  private muted = false;
  private readonly bandState: AudioBands = { live: false, bass: 0, mid: 0, high: 0, spectrum: new Float32Array(BANDS) };
  private bandTime = -1;

  constructor(projects: readonly ProjectEntry[]) {
    const missing: string[] = [];
    let found = 0;
    let total = 0;
    const check = (label: string, files: readonly string[], expects: string): void => {
      total++;
      const present = files.filter((file) => resolveFile(file) !== null).length;
      if (present > 0) found++;
      if (present < files.length) missing.push(`${label}: ${expects}${present > 0 ? ` (${present} di ${files.length})` : ''}`);
    };
    for (const [id, slot] of Object.entries(SFX)) check(`sfx/${id}`, slot.files, slot.expects);
    const themes = Object.values(BGM);
    for (const theme of themes) check(theme.file.replace('/audio/', '').replace(/\.\w+$/, ''), [theme.file], theme.expects);
    for (const { title, audio } of projects) {
      for (const [file, role] of [[audio.bgmUrl, 'brano'], [audio.ambienceUrl, 'ambiente in loop']] as const) {
        if (!file || themes.some((theme) => theme.file === file)) continue;
        check(file.replace('/audio/', '').replace(/\.\w+$/, ''), [file], `${role} di ${title} (opzionale)`);
      }
    }
    const hasMusic = [...themes.map((theme) => theme.file), ...projects.map(({ audio }) => audio.bgmUrl)].some((file) => resolveFile(file) !== null);
    this.report = { found, total, hasMusic, isReadable: found > 0 || Object.keys(audioFiles).length === 0 };
    if (import.meta.env.DEV && missing.length > 0) {
      console.groupCollapsed(`[cell-break] audio: ${found} slot su ${total} hanno un sample, gli altri restano muti`);
      console.info(`Elenco completo in public/audio/README.md\n\n${missing.join('\n')}`);
      console.groupEnd();
    }
  }

  // ---------------------------------------------------------------- caricamento

  /** Scarica in sottofondo i file compressi: al primo gesto resta solo da decodificare. */
  async preload(): Promise<void> {
    if (savesData()) return;
    const effects = Object.values(SFX).flatMap((slot) => slot.files);
    // I due brani pesano più di tutti gli effetti insieme: si scaricano solo per chi li ha accesi.
    const files = this.isMusicOn ? [BGM[this.mode].file, ...effects, ...Object.values(BGM).map((theme) => theme.file)] : effects;
    const queue = [...new Set(files.map(resolveFile))].filter((path) => path !== null);
    // Poche alla volta: abbastanza da finire presto, senza rubare la rete al resto.
    const worker = async (): Promise<void> => {
      for (let path = queue.shift(); path; path = queue.shift()) {
        await this.fetchBytes(path);
        await yieldToMain();
      }
    };
    await Promise.all(Array.from({ length: PRELOAD_LANES }, worker));
    if (Object.keys(audioFiles).length > 0) await opfsStore.pruneAudio(audioFiles);
  }

  private fetchBytes(path: string): Promise<ArrayBuffer | null> {
    let pending = this.bytes.get(path);
    if (!pending) {
      const hash = audioFiles[path]!;
      pending = (async () => {
        const cached = await opfsStore.readAudio(path, hash);
        if (cached) return cached;
        try {
          const response = await fetch(publicUrl(path));
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const bytes = await response.arrayBuffer();
          // decodeAudioData svuota il buffer che riceve: in cache va una copia.
          void opfsStore.writeAudio(path, hash, bytes.slice(0));
          return bytes;
        } catch (error) {
          console.warn(`[cell-break] sample non scaricabile: ${path}`, error);
          // La rete può tornare: al prossimo uso si riprova.
          this.bytes.delete(path);
          return null;
        }
      })();
      this.bytes.set(path, pending);
    }
    return pending;
  }

  private load(path: string): Promise<AudioBuffer | null> {
    let pending = this.buffers.get(path);
    if (!pending) {
      pending = (async () => {
        const bytes = await this.fetchBytes(path);
        if (!bytes || !this.ctx) {
          this.buffers.delete(path);
          return null;
        }
        // La decodifica svuota il buffer: nessun altro deve più riceverlo.
        this.bytes.delete(path);
        try {
          const buffer = await this.ctx.decodeAudioData(bytes);
          this.ready.set(path, buffer);
          return buffer;
        } catch (error) {
          console.warn(`[cell-break] formato non leggibile da questo browser: ${path}`, error);
          void opfsStore.dropAudio(path, audioFiles[path]!);
          return null;
        }
      })();
      this.buffers.set(path, pending);
    }
    return pending;
  }

  // ---------------------------------------------------------------- avvio

  /** Da chiamare dentro un gesto: prima di quello il browser non lascia suonare nessuno. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state !== 'running' && document.visibilityState === 'visible') void this.ctx.resume().catch(() => undefined);
      return;
    }
    // Senza nemmeno un sample non serve aprire la scheda audio.
    if (this.report.found === 0 || typeof AudioContext !== 'function') return;
    // Un tasto del gamepad non sempre vale come gesto: si riprova al prossimo clic.
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    try {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 8;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.14;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      analyser.minDecibels = -78;
      analyser.maxDecibels = -14;
      const master = ctx.createGain();
      const sfxBus = ctx.createGain();
      const bgmBus = ctx.createGain();
      const duckGain = ctx.createGain();
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.Q.value = 0.7;
      lpf.frequency.value = this.cutoff;
      duckGain.gain.value = this.ducked ? DUCK_GAIN : 1;

      sfxBus.connect(compressor);
      lpf.connect(duckGain).connect(bgmBus).connect(compressor);
      compressor.connect(analyser).connect(master).connect(ctx.destination);

      ctx.onstatechange = this.onStateChange;
      Object.assign(this, { ctx, analyser, master, sfxBus, bgmBus, duckGain, lpf });
      this.bins = new Uint8Array(analyser.frequencyBinCount);
      this.applyLevels(0);
      void ctx.resume().catch(() => undefined);
      void this.decodeEffects();
      this.syncMusic();
    } catch (error) {
      console.warn('[cell-break] Web Audio non disponibile', error);
      this.ctx = null;
    }
  }

  private async decodeEffects(): Promise<void> {
    for (const slot of Object.values(SFX)) {
      await Promise.all(slot.files.map((file) => resolveFile(file)).map((path) => (path ? this.load(path) : null)));
      await yieldToMain();
    }
  }

  /** Una telefonata o le cuffie staccate fermano l'audio senza chiedere: la musica si spegne del tutto, così non riparte da sola dall'altoparlante al prossimo tocco. */
  private readonly onStateChange = (): void => {
    this.onTrackChange?.(this.trackInfo);
    const isPaused = (): boolean => this.isMusicOn && !this.isSuspended && this.ctx !== null && this.ctx.state !== 'running';
    if (!isPaused()) return;
    setTimeout(() => {
      if (isPaused()) this.onMusicStop?.('system');
    }, PAUSED_MS);
  };

  /** Scheda nascosta: il contesto si ferma, il brano riprende dallo stesso punto. */
  setSuspended(suspended: boolean): void {
    this.isSuspended = suspended;
    if (!this.ctx) return;
    void (suspended ? this.ctx.suspend() : this.ctx.resume()).catch(() => undefined);
  }

  // ---------------------------------------------------------------- effetti

  play(id: SfxId, options: PlayOptions = {}): void {
    const { ctx, sfxBus } = this;
    if (!ctx || !sfxBus || this.muted) return;
    const now = performance.now();
    const own = SFX[id];
    if (now - (this.lastPlayed.get(id) ?? -Infinity) < own.cooldownMs) return;

    const buffers = (slotId: SfxId): AudioBuffer[] =>
      SFX[slotId].files.flatMap((file) => {
        const path = resolveFile(file);
        const buffer = path ? this.ready.get(path) : undefined;
        return buffer ? [buffer] : [];
      });
    let source = id;
    let variants = buffers(id);
    if (variants.length === 0 && own.fallback) {
      source = own.fallback;
      variants = buffers(source);
    }
    if (variants.length === 0) {
      // Primo clic della visita: il sample si sta ancora decodificando. Se arriva subito, suona lo stesso.
      const path = [id, own.fallback].flatMap((slot) => (slot ? SFX[slot].files : [])).map(resolveFile).find((file) => file !== null);
      if (path && !this.ready.has(path)) {
        void this.load(path).then((buffer) => {
          if (buffer && performance.now() - now < LATE_SOUND) this.play(id, options);
        });
      }
      return;
    }
    this.lastPlayed.set(id, now);

    // Round-robin: con due o più varianti la stessa non suona mai due volte di fila.
    const turn = ((this.turn.get(source) ?? -1) + 1) % variants.length;
    this.turn.set(source, turn);

    const spread = (amount: number): number => (Math.random() * 2 - 1) * amount;
    const node = ctx.createBufferSource();
    node.buffer = variants[turn]!;
    node.playbackRate.value = options.rate ?? 1;
    node.detune.value = spread(own.detune);
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, own.gain * (options.gain ?? 1) * (1 + spread(own.gainJitter)));
    node.connect(gain);

    if (own.spatial) {
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1;
      panner.positionX.value = (options.at?.x ?? 0) * 1.6;
      panner.positionY.value = (options.at?.y ?? 0) * 0.8;
      panner.positionZ.value = -1;
      gain.connect(panner).connect(sfxBus);
      node.onended = () => panner.disconnect();
    } else {
      gain.connect(sfxBus);
      node.onended = () => gain.disconnect();
    }
    node.start();
  }

  // ---------------------------------------------------------------- musica

  setScene(project: ProjectEntry, mode: PortfolioMode): void {
    if (this.project !== project) {
      this.rate = 1;
      this.openness = 1;
      this.applyRate();
      this.applyFilter();
    }
    this.project = project;
    this.mode = mode;
    this.syncMusic();
  }

  /** Il tasto con la cassetta, le impostazioni e il mini-player accendono e spengono tutti la stessa musica. */
  setMusic(isOn: boolean): void {
    if (this.isMusicOn === isOn) return;
    this.isMusicOn = isOn;
    // Su iPhone la levetta del silenzioso zittisce i siti: chi accende la musica la vuole sentire, come in un'app.
    const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
    if (audioSession) audioSession.type = isOn ? 'playback' : 'auto';
    this.syncMusic();
  }

  setMusicRate(rate: number): void {
    this.rate = rate;
    this.applyRate();
  }

  /** 0 = ovattata, 1 = aperta: la muovono i fader del mixer 3D. */
  setMusicFilter(openness: number): void {
    this.openness = Math.min(1, Math.max(0, openness));
    this.applyFilter();
  }

  /** Scheda o exploded view aperti: la musica passa sotto una coperta, come in pausa su console. */
  setDuck(ducked: boolean): void {
    if (this.ducked === ducked) return;
    this.ducked = ducked;
    this.applyFilter();
    if (!this.ctx || !this.duckGain) return;
    const now = this.ctx.currentTime;
    hold(this.duckGain.gain, now);
    this.duckGain.gain.linearRampToValueAtTime(ducked ? DUCK_GAIN : 1, now + DUCK_TIME);
  }

  setLevels(levels: MixerLevels, muted: boolean): void {
    this.levels = levels;
    this.muted = muted;
    this.applyLevels(0.05);
  }

  get trackInfo(): TrackInfo | null {
    if (!this.project) return null;
    const ownFile = resolveFile(this.project.audio.bgmUrl);
    const isOwn = ownFile !== null && (this.wanted === ownFile || this.wanted === null);
    const theme = this.mode === 'main' ? 'Tema MAIN' : 'Tema B-SIDES';
    const playing = this.wanted !== null;
    return { title: isOwn ? this.project.title : theme, playing, sounding: playing && this.deck !== null && this.ctx?.state === 'running' };
  }

  private get cutoff(): number {
    const manual = 280 * (OPEN_HZ / 280) ** this.openness;
    return this.ducked ? Math.min(DUCK_HZ, manual) : manual;
  }

  /** Decide quale brano deve suonare adesso, in base a progetto, modalità e tasto della musica. */
  private syncMusic(): void {
    const { project } = this;
    if (!project) return;
    const theme = resolveFile(BGM[this.mode].file);
    const own = resolveFile(project.audio.bgmUrl);
    let next: string | null = null;
    if (this.isMusicOn) next = own ?? theme;

    const ambience = resolveFile(project.audio.ambienceUrl);
    if (ambience !== this.wantedAmbience) {
      this.wantedAmbience = ambience;
      void this.swap('ambience', ambience);
    }
    if (next !== this.wanted) {
      this.wanted = next;
      void this.swap('deck', next);
    }
    this.onTrackChange?.(this.trackInfo);
  }

  private async swap(slot: 'deck' | 'ambience', path: string | null): Promise<void> {
    if (!this.ctx) {
      // Ancora nessun gesto: unlock() ripeterà la scelta quando si potrà suonare.
      if (slot === 'deck') this.wanted = null;
      else this.wantedAmbience = null;
      return;
    }
    const buffer = path ? await this.load(path) : null;
    // Mentre il file si decodificava la scelta può essere cambiata.
    if (!this.ctx || path !== (slot === 'deck' ? this.wanted : this.wantedAmbience)) return;
    const previous = this[slot];
    if (previous?.path === path) return;
    if (previous) this.stopDeck(previous);
    this[slot] = path && buffer ? this.startDeck(path, buffer, slot) : null;
    if (slot === 'ambience') return;
    // Solo adesso si sente davvero: fino a qui il tasto diceva «arriva».
    this.onTrackChange?.(this.trackInfo);
    if (!path || buffer) return;
    // Il brano non è arrivato. Chi lo riaccende lo fa riscaricare.
    this.buffers.delete(path);
    this.onMusicStop?.('missing');
  }

  private startDeck(path: string, buffer: AudioBuffer, slot: 'deck' | 'ambience'): Deck {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const rate = slot === 'deck' ? this.rate : 1;
    source.playbackRate.value = rate;
    const fadeIn = ctx.createGain();
    const fadeOut = ctx.createGain();
    fadeIn.gain.value = 0;
    const theme = Object.values(BGM).find((entry) => resolveFile(entry.file) === path);
    const level = slot === 'deck' ? (theme?.gain ?? 0.8) : 0.35;
    fadeIn.gain.setValueCurveAtTime(
      FADE_IN.map((v) => v * level),
      now,
      CROSSFADE,
    );
    source.connect(fadeIn).connect(fadeOut).connect(this.lpf!);
    const offset = (this.positions.get(path) ?? 0) % buffer.duration;
    source.start(now, offset);
    return { path, source, fadeIn, fadeOut, offset, since: now, rate };
  }

  private stopDeck(deck: Deck): void {
    const now = this.ctx!.currentTime;
    this.positions.set(deck.path, deck.offset + (now - deck.since) * deck.rate);
    // Ad audio fermo niente dissolvenza: la coda uscirebbe al prossimo tocco, magari dall'altoparlante.
    if (this.ctx!.state === 'running') deck.fadeOut.gain.setValueCurveAtTime(FADE_OUT, now, CROSSFADE);
    else deck.fadeOut.disconnect();
    deck.source.stop(now + CROSSFADE + 0.02);
    deck.source.onended = () => {
      deck.fadeOut.disconnect();
      this.trimMusic(deck.path);
    };
  }

  /** Un brano decodificato pesa decine di MB: restano in memoria solo gli ultimi due, gli altri sono in cache su disco. */
  private trimMusic(path: string): void {
    this.idleMusic = [...this.idleMusic.filter((other) => other !== path), path];
    if (this.idleMusic.length < 2) return;
    const oldest = this.idleMusic.shift()!;
    if (oldest === this.deck?.path || oldest === this.ambience?.path) return;
    this.buffers.delete(oldest);
    this.ready.delete(oldest);
  }

  private applyRate(): void {
    const { deck, ctx } = this;
    if (!deck || !ctx || deck.rate === this.rate) return;
    const now = ctx.currentTime;
    deck.offset += (now - deck.since) * deck.rate;
    deck.since = now;
    deck.rate = this.rate;
    hold(deck.source.playbackRate, now);
    deck.source.playbackRate.linearRampToValueAtTime(this.rate, now + 0.12);
  }

  private applyFilter(): void {
    if (!this.ctx || !this.lpf) return;
    const now = this.ctx.currentTime;
    hold(this.lpf.frequency, now);
    this.lpf.frequency.exponentialRampToValueAtTime(this.cutoff, now + DUCK_TIME);
  }

  private applyLevels(time: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const { master, sfx, bgm } = this.levels;
    for (const [node, value] of [
      [this.master, this.muted ? 0 : master],
      [this.sfxBus, sfx],
      [this.bgmBus, bgm],
    ] as const) {
      hold(node!.gain, now);
      node!.gain.linearRampToValueAtTime(Math.max(value, value === 0 ? 0 : SILENT), now + time);
    }
  }

  // ---------------------------------------------------------------- analisi

  /** Energia reale delle bande, letta al massimo una volta per fotogramma. */
  bands(): AudioBands {
    const { analyser, ctx, bandState } = this;
    if (!analyser || !ctx || ctx.state !== 'running' || !this.deck) {
      bandState.live = false;
      bandState.bass = bandState.mid = bandState.high = 0;
      bandState.spectrum.fill(0);
      return bandState;
    }
    if (ctx.currentTime === this.bandTime) return bandState;
    this.bandTime = ctx.currentTime;
    analyser.getByteFrequencyData(this.bins);
    const hz = ctx.sampleRate / analyser.fftSize;

    /** Media tra due frequenze, con interpolazione: a 187 Hz per bin i bassi cadono tra un bin e l'altro. */
    const energy = (from: number, to: number): number => {
      const steps = Math.max(2, Math.ceil((to - from) / hz) + 1);
      let sum = 0;
      for (let i = 0; i < steps; i++) {
        const position = Math.min(this.bins.length - 1.001, (from + ((to - from) * i) / (steps - 1)) / hz);
        const low = Math.floor(position);
        const mix = position - low;
        sum += this.bins[low]! * (1 - mix) + this.bins[low + 1]! * mix;
      }
      return sum / steps / 255;
    };
    bandState.bass = energy(20, 160) ** 1.8;
    bandState.mid = energy(300, 2000) ** 1.5;
    bandState.high = energy(3000, 12000) ** 1.3;
    for (let i = 0; i < BANDS; i++) {
      const from = 50 * 260 ** (i / BANDS);
      bandState.spectrum[i] = Math.min(1, energy(from, 50 * 260 ** ((i + 1) / BANDS)) ** 1.5 * (1 + i * 0.05));
    }
    bandState.live = bandState.bass + bandState.mid + bandState.high > 0.01;
    return bandState;
  }

  dispose(): void {
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.deck = null;
    this.ambience = null;
  }
}
