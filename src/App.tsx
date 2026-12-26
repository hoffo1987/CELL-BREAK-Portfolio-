import { SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { type PlayOptions, RealAudioEngine } from './audio/RealAudioEngine';
import { type AskAvailability, builtInAi } from './capabilities/builtInAi';
import { detectCapabilities, runInBackground, savesData } from './capabilities/detectCapabilities';
import { dualsenseHid } from './capabilities/dualsenseHid';
import { createGamepadController, type GamepadController } from './capabilities/gamepadController';
import { multiScreenDeck } from './capabilities/multiScreenDeck';
import { PARTICLE_BUDGET, pressureMonitor } from './capabilities/pressureMonitor';
import { AskTheBuild } from './components/AskTheBuild';
import { type CalloutHandle, CalloutLayer } from './components/CalloutLayer';
import { DeckDevices } from './components/DeckDevices';
import { HeroBackdropTitle } from './components/HeroBackdropTitle';
import { type ImpactHandle, ImpactOverlay } from './components/ImpactOverlay';
import { invokerProps } from './components/invoker';
import { MiniPlayer } from './components/MiniPlayer';
import { ModeSwitch } from './components/ModeSwitch';
import { MusicSwitch } from './components/MusicSwitch';
import { piecesLabel } from './components/pieces';
import { PopOut, usePopOut } from './components/PopOut';
import { ProjectRail } from './components/ProjectRail';
import { StageCanvas, type StageHooks } from './components/StageCanvas';
import { TelemetryDeck } from './components/TelemetryDeck';
import { UltrahandOverlay } from './components/UltrahandOverlay';
import type { SfxId } from './data/audioManifest';
import stills from './data/stills.json';
import { preloadTavola, Tavola, type TavolaHandle, type TavolaHooks } from './tavola/Tavola';
import type { AudioBands, ArtifactControl, ArtifactEvent } from './engine/artifacts/types';
import { cover } from './cover';
import type { CellBreakEngine, CutBlow } from './engine/CellBreakEngine';
import { themeFromHex } from './engine/palette';
import { useBackButton, watchBackButton } from './state/backButton';
import { createDeckHost, snapshotOf, windowId } from './state/deckLink';
import { createPadHandlers } from './state/padHandlers';
import { syncPreferences } from './state/preferences';
import { neighbours, projectById, projectFromUrl, PROJECTS, railProjects, writeProjectUrl } from './state/projects';
import { useShortcuts } from './state/shortcuts';
import { type Command, type Dispatch, store, useApp } from './state/store';
import { PAPER, useThemeVariables } from './state/theme';
import { cutTransition } from './state/transition';
import type { PortfolioMode, ProjectEntry } from './types/project';
import { freeArea } from './worlds/freeArea';
import { preloadPanel } from './worlds/panels';
import { WorldPanel } from './worlds/WorldPanel';

interface CutTarget {
  projectId: string;
  mode: PortfolioMode;
  direction: 1 | -1;
  /** Direzione del gesto, se il taglio l'ha fatto una mano. */
  angle?: number;
}

/** Un impact frame parte solo se l'ultimo taglio è più vecchio di così: tenendo premuta una freccia lampeggia solo il primo (WCAG 2.3.1). */
const FLASH_COOLDOWN = 750;
/** Sfogliando in fretta non si prepara nulla: conta il progetto su cui ci si ferma. */
const SETTLE_MS = 500;
/** Dopo quanto lo schizzo non basta più, e serve scritto che cosa si sta aspettando. */
const LATE_MS = 1200;
/** `?solo` in sviluppo: si lavora su un progetto senza preparare anche i due accanto. */
const IS_SOLO = import.meta.env.DEV && new URLSearchParams(location.search).has('solo');
const NO_CONTROLS: readonly ArtifactControl[] = [];
/** Distingue questa scheda dalle altre aperte sullo stesso sito, così la regia comanda il palco giusto. */
const HOST_ID = windowId();

/** L'immagine ferma di un mondo, orizzontale o verticale: si vede senza 3D e finché quello vero non è pronto. */
const stillOf = ({ artifact }: ProjectEntry, isTall: boolean): string => `${import.meta.env.BASE_URL}worlds/${artifact}${isTall ? '-tall' : ''}.webp`;

/** Il set dipinto della base, fermo: è lo sfondo finché il palco 3D non c'è. */
const setUrl = ({ artifact }: ProjectEntry, kind: '' | '-tall' | '-panel'): string => `${import.meta.env.BASE_URL}stages/${artifact}${kind}.webp`;
const setOf = (project: ProjectEntry): React.CSSProperties =>
  ({ '--set': `url("${setUrl(project, '')}")`, '--set-tall': `url("${setUrl(project, '-tall')}")`, '--set-lines': `url("${setUrl(project, '-panel')}")` }) as React.CSSProperties;

type Panel = 'drawerOpen' | 'overlayOpen' | 'indexOpen';
/** Dopo tanti cambi fatti in un altro modo la nota sul taglio si toglie, fino alla prossima visita: chi guarda sa già girare. */
const DETOURS = 3;
/** Pixel di rotella, in un colpo solo, per arretrare sulla tavola indice o rientrare in una vignetta. */
const WHEEL_REACH = 240;
/** Comandi che cambiano la scena: se la tavola indice sta ancora finendo il suo tuffo, si toglie di mezzo. */
const SCENE_COMMANDS: ReadonlySet<Command['type']> = new Set(['step', 'open', 'mode', 'explode', 'drawer']);

/** Cosa si vede quando nessun mondo in 3D è aperto. */
const sceneNow = (): 'still' | 'hub' => (store.get().drawerOpen ? 'still' : 'hub');

/** Si ridisegna a ogni lettura della telemetria: per questo vive fuori da App. */
function DeckHost({ dispatch }: { dispatch: Dispatch }) {
  const state = useApp((s) => s);
  const snapshot = snapshotOf(state);
  return (
    <UltrahandOverlay open={state.overlayOpen} isModal={state.drawerOpen || state.indexOpen} snapshot={snapshot} dispatch={dispatch}>
      <DeckDevices snapshot={snapshot} dispatch={dispatch} />
    </UltrahandOverlay>
  );
}

function PopOutContent({ dispatch, bands }: { dispatch: Dispatch; bands(): AudioBands }) {
  const state = useApp((s) => s);
  const snapshot = snapshotOf(state);
  if (state.popout === 'player') return <MiniPlayer snapshot={snapshot} dispatch={dispatch} bands={bands} />;
  return <TelemetryDeck snapshot={snapshot} dispatch={dispatch} />;
}

export function App() {
  const projectId = useApp((s) => s.projectId);
  const mode = useApp((s) => s.mode);
  const drawerOpen = useApp((s) => s.drawerOpen);
  const overlayOpen = useApp((s) => s.overlayOpen);
  const indexOpen = useApp((s) => s.indexOpen);
  const exploded = useApp((s) => s.exploded);
  const muted = useApp((s) => s.muted);
  const music = useApp((s) => s.music);
  const hasMusic = useApp((s) => s.audio.hasMusic);
  const isSounding = useApp((s) => s.track?.sounding === true && !s.muted);
  const flat = useApp((s) => s.flat);
  const palette = useApp((s) => s.palette);
  const levels = useApp((s) => s.levels);
  const hotkeys = useApp((s) => s.hotkeys);
  const stage = useApp((s) => s.stage);
  const isPainted = useApp((s) => s.isPainted && s.stage === 'ready' && !s.flat);
  const isAwaiting = useApp((s) => s.isAwaiting && !s.flat);
  const notice = useApp((s) => s.notice);
  const controls = useApp((s) => s.controls);
  const popoutView = useApp((s) => s.popout);
  const regia = useApp((s) => s.regia);
  const scene = useApp((s) => s.scene);
  const hasCut = useApp((s) => s.hasCut);

  const project = projectById(projectId);
  const rail = useMemo(() => railProjects(mode), [mode]);
  const { accentHex } = palette ?? project.theme;

  const engine = useRef<CellBreakEngine | null>(null);
  const impact = useRef<ImpactHandle>(null);
  const tavola = useRef<TavolaHandle>(null);
  const callouts = useRef<CalloutHandle>(null);
  /** Il controllo da cui la tastiera ha aperto ciascun pannello: chiudendolo, il fuoco torna lì. */
  const openers = useRef<Record<Panel, HTMLElement | null>>({ drawerOpen: null, overlayOpen: null, indexOpen: null });
  const pad = useRef<GamepadController | null>(null);
  const deckHost = useRef<ReturnType<typeof createDeckHost> | null>(null);
  const [audio] = useState(() => new RealAudioEngine(PROJECTS));
  const [bands] = useState(() => () => audio.bands());
  const [ask, setAsk] = useState<AskAvailability | null>(null);
  /** L'oggetto si fa attendere. */
  const [isLate, setLate] = useState(false);
  /** Quanti cambi di progetto sono arrivati da menu, tasti o indice. */
  const [detours, setDetours] = useState(0);
  /** Sopra a tutto c'è ancora la copertina: i comandi aspettano fuori dallo schermo. */
  const [isCovered, setCovered] = useState(() => cover !== null);
  const popout = usePopOut();

  // Taglio in arrivo: finché l'impact frame è a schermo conta solo l'ultima richiesta.
  const pending = useRef<(CutTarget & { blow: CutBlow }) | null>(null);
  const lastCut = useRef(-Infinity);
  const lastMain = useRef((project.mode === 'main' ? project : PROJECTS.find((p) => p.mode === 'main'))?.id ?? projectId);
  const pointer = useRef({ x: 0, y: 0 });

  // ---------------------------------------------------------------- suono

  /** Origine dei suoni 3D: il cursore se si usa il mouse, altrimenti il centro dell'oggetto. */
  const soundOrigin = (): { x: number; y: number } =>
    lastInput.current === 'pointer' ? pointer.current : { x: store.get().drawerOpen ? -0.4 : 0.1, y: 0 };
  const sfx = (id: SfxId, options?: PlayOptions): void => audio.play(id, { at: soundOrigin(), ...options });

  // ---------------------------------------------------------------- cambio progetto

  /** Dove cade il taglio: sotto il puntatore se è lui a comandare, altrimenti accanto all'oggetto, dal lato verso cui si va. */
  const blowOf = ({ direction, angle }: CutTarget, power: number): CutBlow => ({
    ...(lastInput.current === 'pointer' ? { x: (pointer.current.x + 1) / 2, y: (1 - pointer.current.y) / 2 } : { x: 0.5 + direction * 0.13, y: 0.44 }),
    angle,
    power,
  });

  /** Pagina e palco passano insieme a un altro progetto. Si risolve quando il suo oggetto è in scena, o quando la sua immagine ne ha preso il posto. */
  const present = async (next: ProjectEntry, { mode, direction, blow }: Omit<CutTarget, 'projectId'> & { blow?: CutBlow }): Promise<void> => {
    if (next.mode === 'main') lastMain.current = next.id;
    if (!store.get().hasCut) setDetours((count) => count + 1);
    // L'avviso di un oggetto non scaricato parla del progetto che si sta lasciando.
    flushSync(() => store.set({ projectId: next.id, mode, exploded: false, ...(store.get().isMissing && { notice: null }) }));
    engine.current?.setExplode(0);
    try {
      await engine.current?.setProject(next, direction, blow === undefined, blow);
      if (store.get().isMissing && store.get().projectId === next.id) leaveFlat();
    } catch (error) {
      onMissingObject(error);
    }
  };

  const applyCut = (): void => {
    const target = pending.current;
    if (!target) return;
    pending.current = null;
    keepFocus();
    void present(projectById(target.projectId), target);
  };

  const cutTo = (target: CutTarget): void => {
    const isModeChange = target.mode !== current().mode;
    const isRunning = pending.current !== null;
    const blow = blowOf(target, isModeChange ? 1.35 : 1);
    pending.current = { ...target, blow };
    sfx(isModeChange ? 'mode_chaos' : 'impact_cut');
    pad.current?.rumble(1, 0.8, 90);
    const now = performance.now();
    const canFlash = !detectCapabilities().reducedMotion && now - lastCut.current > FLASH_COOLDOWN;
    lastCut.current = now;
    if (isRunning) return;
    // Tra due mondi il passaggio lo fa il mondo che arriva: niente lampo e niente taglio di base.
    if (!canFlash || !impact.current || store.get().scene !== 'hub') {
      applyCut();
      return;
    }
    void impact.current.flash(blow).then(() => {
      // Col palco dipinto il fotogramma si rompe da sé; senza, il taglio lo fa la pagina.
      if (store.get().isPainted && !store.get().flat) applyCut();
      else cutTransition(applyCut, target.direction > 0 ? ['impact-cut'] : ['impact-cut', 'cut-back']);
    });
  };

  const current = (): { projectId: string; mode: PortfolioMode } => pending.current ?? store.get();

  const step = (direction: 1 | -1, angle?: number): void => {
    const from = current();
    const list = railProjects(from.mode);
    const index = list.findIndex((p) => p.id === from.projectId);
    const next = list[(index + direction + list.length) % list.length]!;
    cutTo({ projectId: next.id, mode: from.mode, direction, angle });
  };

  const open = (id: string): void => {
    const from = current();
    const next = projectById(id);
    if (next.id === from.projectId) return;
    const list = railProjects(next.mode);
    const isBack = list.indexOf(next) < list.findIndex((p) => p.id === from.projectId);
    cutTo({ projectId: next.id, mode: next.mode, direction: isBack ? -1 : 1 });
  };

  const toggleMode = (): void => {
    const from = current();
    const toChaos = from.mode === 'main';
    if (toChaos && projectById(from.projectId).mode === 'main') lastMain.current = from.projectId;
    const next = toChaos
      ? (PROJECTS.find((p) => p.mode === 'bsides') ?? projectById(from.projectId))
      : projectById(projectById(from.projectId).mode === 'main' ? from.projectId : lastMain.current);
    cutTo({ projectId: next.id, mode: toChaos ? 'bsides' : 'main', direction: toChaos ? 1 : -1 });
  };

  // ---------------------------------------------------------------- comandi

  /** Se il comando appena dato da tastiera nasconde o elimina l'elemento col fuoco, il fuoco passa al punto utile più vicino. */
  const keepFocus = (): void => {
    const active = document.activeElement;
    if (lastInput.current !== 'key' || !active || active === document.body) return;
    requestAnimationFrame(() => {
      if (active.isConnected && active.checkVisibility?.({ visibilityProperty: true }) !== false) return;
      document.querySelector<HTMLElement>(store.get().drawerOpen ? '#scheda [data-scroll]' : '.brief-actions [data-on]')?.focus();
    });
  };

  /** Chi apre un pannello da tastiera ritrova il fuoco dov'era. */
  const rememberOpener = (panel: Panel): void => {
    const active = document.activeElement;
    openers.current[panel] = lastInput.current === 'key' && active instanceof HTMLElement && active !== document.body ? active : null;
  };
  const returnFocus = (panel: Panel): void => {
    if (lastInput.current !== 'key') return;
    const opener = openers.current[panel];
    // Aperto con una scorciatoia: il fuoco torna sulla pagina, così Spazio, Invio e Tab restano scorciatoie.
    if (opener?.isConnected) opener.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const setPanel = (panel: 'drawerOpen' | 'overlayOpen', isOpen: boolean): void => {
    if (store.get()[panel] === isOpen) return;
    if (isOpen) rememberOpener(panel);
    // Il fuoco si sposta solo a DOM aggiornato: prima, il pulsante di partenza è ancora nascosto.
    flushSync(() => store.set(panel === 'drawerOpen' ? { drawerOpen: isOpen, scene: isOpen ? 'still' : 'hub' } : { overlayOpen: isOpen }));
    sfx(isOpen ? 'ui_confirm' : 'ui_back');
    if (panel === 'drawerOpen') engine.current?.setWorld(isOpen);
    if (!isOpen) returnFocus(panel);
  };

  /** Si arretra fino a vedere la tavola con tutti i progetti. Ciò che era aperto si chiude di netto: da qui il palco è una vignetta. */
  const openIndex = (): void => {
    if (store.get().indexOpen) return;
    applyCut();
    rememberOpener('indexOpen');
    if (store.get().overlayOpen) setPanel('overlayOpen', false);
    flushSync(() => store.set({ indexOpen: true, drawerOpen: false, scene: 'hub', exploded: false }));
    engine.current?.setWorld(false, true);
    engine.current?.setExplode(0);
    engine.current?.setIndexed(true);
    sfx('paper_slide');
    tavola.current?.open(store.get().projectId);
  };

  const tavolaHooks: TavolaHooks = {
    onBrowse: () => sfx('ui_hover', { gain: 0.7 }),
    prepare: async (next) => void (await engine.current?.prepareHub(next)),
    async perform(next, direction) {
      await present(next, { mode: next.mode, direction });
      await engine.current?.drawn();
    },
    onAlive: () => engine.current?.greet(),
    onScale: (k) => engine.current?.setStageScale(k),
    onDive: () => sfx('ui_confirm'),
    onLanding(next) {
      flushSync(() => store.set({ projectId: next.id, mode: next.mode, indexOpen: false }));
      returnFocus('indexOpen');
    },
    onArrival: () => engine.current?.setIndexed(false),
  };

  /** Con la tavola aperta gli stessi comandi scelgono una vignetta. Falso se il comando non la riguarda. */
  const browse = (command: Command): boolean => {
    const { current: index } = tavola;
    if (!index) return false;
    switch (command.type) {
      case 'step':
        index.move(command.direction, 0);
        return true;
      case 'browse':
        index.move(command.dx, command.dy);
        return true;
      case 'mode':
        index.flip();
        return true;
      case 'open':
        index.enter(command.id);
        return true;
      case 'drawer':
        index.choose();
        return true;
      case 'index':
        // A metà del tuffo si può ancora cambiare idea.
        if (!index.isOpen) index.open(store.get().projectId);
        else if (command.open !== true) index.enter();
        return true;
      case 'escape':
        if (store.get().overlayOpen) return false;
        index.enter();
        return true;
      case 'explode':
      case 'control':
        // L'oggetto qui è dentro una vignetta: non si smonta e non si comanda.
        return true;
      default:
        return false;
    }
  };

  const setExploded = (isOpen: boolean, amount = isOpen ? 1 : 0): void => {
    // Mentre l'oggetto si scarica in scena c'è il suo schizzo: non ha pezzi da aprire.
    if (isOpen && store.get().isAwaiting && !store.get().flat) return;
    engine.current?.setExplode(amount);
    if (store.get().exploded === isOpen) return;
    keepFocus();
    store.set({ exploded: isOpen });
    sfx(isOpen ? 'explode_open' : 'explode_close');
  };

  /** Il 3D riparte. L'oggetto è già arrivato, oppure è quello di prima. */
  const leaveFlat = (): void => {
    store.set({ flat: false, isMissing: false, scene: sceneNow() });
    engine.current?.setPaused(false);
  };

  const openRegia = async (): Promise<void> => {
    if (await multiScreenDeck.open(HOST_ID)) return;
    store.set({ notice: 'Il browser ha bloccato la finestra della regia. Premi di nuovo il pulsante.' });
  };

  const toggleDualsense = async (): Promise<void> => {
    if (store.get().dualsense === 'linked') {
      await dualsenseHid.unlink();
      store.set({ dualsense: 'off' });
      return;
    }
    const status = await dualsenseHid.link(accentHex, (dualsense) => store.set({ dualsense }));
    store.set({ dualsense: status });
  };

  /** La tavola indice può star finendo il suo tuffo mentre la base ha già i suoi comandi: chi ne usa uno la toglie di mezzo. Se la vignetta scelta si stava ancora preparando, il palco ci passa da qui. */
  const uncover = (): void => {
    if (store.get().indexOpen || !tavola.current?.isCovering) return;
    tavola.current.dismiss();
    void engine.current?.setProject(projectById(store.get().projectId)).catch(onMissingObject);
  };

  const dispatch: Dispatch = (command: Command): void => {
    const state = store.get();
    if (state.indexOpen && browse(command)) return;
    if (SCENE_COMMANDS.has(command.type)) uncover();
    switch (command.type) {
      case 'step':
        step(command.direction);
        break;
      case 'index':
        if (command.open !== false) openIndex();
        break;
      case 'browse':
        break;
      case 'open':
        open(command.id);
        break;
      case 'mode':
        toggleMode();
        break;
      case 'explode':
        setExploded(command.open ?? !state.exploded, command.amount);
        break;
      case 'drawer':
        setPanel('drawerOpen', command.open ?? !state.drawerOpen);
        break;
      case 'overlay':
        setPanel('overlayOpen', command.open ?? !state.overlayOpen);
        break;
      case 'control':
        engine.current?.triggerControl(command.id, command.phase);
        break;
      case 'mute':
        store.set({ muted: !state.muted });
        audio.setLevels(state.levels, !state.muted);
        sfx('ui_click');
        break;
      case 'level':
        store.set({ levels: { ...state.levels, [command.bus]: command.value } });
        break;
      case 'hotkeys':
        store.set({ hotkeys: !state.hotkeys });
        sfx('ui_click');
        break;
      case 'flat':
        if (state.stage === 'failed') break;
        sfx('ui_click');
        if (!state.flat) {
          store.set({ flat: true, scene: sceneNow() });
          engine.current?.setPaused(true);
        } else if (state.isMissing) {
          // Il download si riprova; finché non riesce resta l'immagine.
          void engine.current?.setProject(projectById(state.projectId)).then(leaveFlat, onMissingObject);
        } else leaveFlat();
        break;
      case 'quality':
        store.set({ quality: command.value });
        engine.current?.setQuality(command.value);
        break;
      case 'palette':
        store.set({ palette: command.hex ? themeFromHex(command.hex) : null });
        sfx(command.hex ? 'ui_confirm' : 'ui_back');
        break;
      case 'playback':
        if (!state.audio.hasMusic) break;
        // Chi accende la musica vuole sentirla: il muto si toglie da sé.
        store.set({ music: !state.music, muted: state.muted && state.music });
        sfx('ui_click');
        break;
      case 'popout':
        void popout.toggle(command.view);
        break;
      case 'regia':
        if (state.regia) deckHost.current?.dismiss();
        else void openRegia();
        break;
      case 'dualsense':
        void toggleDualsense();
        break;
      case 'escape':
        if (state.overlayOpen) setPanel('overlayOpen', false);
        else if (state.drawerOpen) setPanel('drawerOpen', false);
        else if (state.exploded) setExploded(false);
        break;
    }
  };
  const send = useRef(dispatch);
  useLayoutEffect(() => {
    send.current = dispatch;
  });
  const stableDispatch = useRef<Dispatch>((command) => send.current(command)).current;

  useLayoutEffect(() => watchBackButton(() => send.current({ type: 'drawer', open: true })), []);
  useBackButton(indexOpen, () => stableDispatch({ type: 'escape' }));
  useBackButton(drawerOpen, () => stableDispatch({ type: 'drawer', open: false }));
  useBackButton(overlayOpen, () => stableDispatch({ type: 'overlay', open: false }));

  // ---------------------------------------------------------------- motore

  const onArtifactEvent = (event: ArtifactEvent): void => {
    switch (event.type) {
      case 'sfx':
        sfx(event.id, { gain: event.gain, rate: event.rate });
        break;
      case 'tap':
        pad.current?.rumble(0, event.strength * 0.5, 45);
        break;
      case 'music-filter':
        audio.setMusicFilter(event.openness);
        break;
      case 'music-rate':
        audio.setMusicRate(event.rate);
        break;
      default:
        // Colpi, rotazioni e rim-light li ha già gestiti il motore 3D.
        break;
    }
  };

  /** L'oggetto 3D non si è scaricato: la sua immagine e i testi ci sono comunque. */
  const onMissingObject = (error: unknown): void => {
    console.warn('[cell-break] oggetto 3D non scaricato', error);
    const { flat, isMissing } = store.get();
    // Chi ha scelto Flat Mode sta già guardando l'immagine.
    if (flat && !isMissing) {
      store.set({ stage: 'ready' });
      return;
    }
    engine.current?.setPaused(true);
    store.set({
      stage: 'ready',
      flat: true,
      isMissing: true,
      scene: sceneNow(),
      notice: 'Non riesco a scaricare questo oggetto 3D. Intanto ecco la sua immagine.',
    });
  };

  /** La copertina avanza coi passi veri del palco: motore acceso, oggetto in scena, set costruito, primo fotogramma. */
  const followCover = async (instance: CellBreakEngine, isShown: Promise<void>): Promise<void> => {
    cover?.reach('engine');
    try {
      await isShown;
    } catch {
      cover?.leave();
      return;
    }
    cover?.reach('object');
    await instance.prepareHub(projectById(store.get().projectId));
    cover?.reach('set');
    await instance.drawn();
    cover?.arm();
  };

  const stageHooks: StageHooks = {
    onArtifactEvent,
    onCallouts: (points, progress, bounds) => callouts.current?.update(points, progress, bounds),
    // La vibrazione dura quanto il fermo immagine più il rilascio.
    onHitstop: (ms) => pad.current?.rumble(0.7, 0.5, ms + 50),
    onHoverChange(info) {
      if (info?.control) sfx('ui_hover');
    },
    onControls: (next) => store.set({ controls: next }),
    onPainted: (painted) => store.set({ isPainted: painted }),
    onAwait: (awaiting) => store.set({ isAwaiting: awaiting }),
    onWorld: (isLive) => store.set({ scene: isLive ? 'live' : sceneNow() }),
    freeArea,
    onWorldSignal: (name, value) => document.getElementById('scheda')?.style.setProperty(name, value.toFixed(3)),
    onSlash(direction, angle) {
      if (!store.get().hasCut) store.set({ hasCut: true });
      uncover();
      step(direction, angle);
    },
    onReady(instance) {
      const state = store.get();
      engine.current = instance;
      instance.setAudioSource(bands);
      instance.setQuality(state.quality);
      instance.setThemeOverride(state.palette);
      if (state.pressure) instance.setParticleBudget(PARTICLE_BUDGET[state.pressure]);
      const isShown = instance.setProject(projectById(state.projectId), 1, true);
      instance.setWorld(state.drawerOpen);
      instance.setIndexed(state.indexOpen);
      instance.setExplode(state.exploded ? 1 : 0);
      if (state.flat) instance.setPaused(true);
      else instance.start();
      // L'illustrazione 2D resta finché il primo fotogramma vero non è sullo schermo.
      const reveal = (): void => {
        if (engine.current === instance) store.set({ stage: 'ready', isPainted: instance.telemetry.outline === 'mrt' });
      };
      isShown.then(() => requestAnimationFrame(() => requestAnimationFrame(reveal)), onMissingObject);
      if (cover) void followCover(instance, isShown);
    },
    onRestart(error) {
      console.warn('[cell-break] il palco 3D si è fermato e riparte', error);
      engine.current = null;
      store.set({ stage: 'loading', isAwaiting: false, scene: sceneNow(), controls: [] });
    },
    onFailure(error) {
      const wasRunning = store.get().stage === 'ready';
      console.warn('[cell-break] motore 3D non disponibile, il sito prosegue in 2D', error);
      engine.current = null;
      store.set({
        stage: 'failed',
        isAwaiting: false,
        flat: true,
        scene: sceneNow(),
        controls: [],
        notice: wasRunning
          ? 'La scheda grafica si è fermata. Il sito continua in 2D: ricarica la pagina per riavere il 3D.'
          : 'Questo browser non può disegnare il 3D. Il sito continua in 2D.',
      });
      cover?.leave();
    },
  };

  useEffect(() => {
    cover?.board({
      dress() {
        const { theme, artifact } = projectById(store.get().projectId);
        const poster = document.querySelector('.stage-poster')?.getBoundingClientRect();
        const { x = 0, y = 0, width = 0, height = 0 } = poster ?? {};
        return { accent: theme.accentHex, figure: poster ? { url: new URL(`${import.meta.env.BASE_URL}posters/${artifact}.webp`, location.href).href, x, y, width, height } : null };
      },
      shatter: (sheet, blow) => (store.get().flat || store.get().indexOpen ? null : (engine.current?.breakCover(sheet, blow) ?? null)),
      onOpen: () => setCovered(false),
    });
  }, []);

  useEffect(() => {
    if (!isAwaiting) return;
    const timer = setTimeout(() => setLate(true), LATE_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [isAwaiting, projectId]);

  useEffect(() => {
    if (indexOpen) return;
    // La scheda pesa poco e serve appena si preme «Entra», anche se il palco sta ancora arrivando.
    const timer = setTimeout(() => runInBackground(() => preloadPanel(project.artifact)), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [project, indexOpen]);

  useEffect(() => {
    // Sulla tavola indice si passa in fretta da una vignetta all'altra: lì si prepara solo quella su cui ci si ferma.
    if (stage === 'loading' || indexOpen) return;
    // Fermandosi su un progetto, il suo mondo e i due accanto si preparano: aprirli è immediato.
    let isStale = false;
    const timer = setTimeout(
      () =>
        runInBackground(async () => {
          // Prima gli schizzi, che pesano poco: da qui in poi anche chi va più svelto della rete vede subito dove sta andando.
          if (!flat) await engine.current?.sharpen();
          const { previous, next } = neighbours(project);
          for (const entry of new Set(IS_SOLO || savesData() ? [project] : [project, next, previous])) {
            if (isStale) return;
            await preloadPanel(entry.artifact);
            const isTall = innerWidth <= innerHeight;
            new Image().src = stillOf(entry, isTall);
            if (flat) new Image().src = setUrl(entry, isTall ? '-tall' : '');
            if (!isStale && !flat) await engine.current?.prepareWorld(entry);
          }
        }),
      SETTLE_MS,
    );
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [project, stage, flat, indexOpen]);

  useEffect(() => {
    if (stage === 'loading' || IS_SOLO) return;
    // Le stampe della tavola si scaricano a palco acceso, con calma: quando la si apre ci sono già.
    const timer = setTimeout(() => runInBackground(preloadTavola), 3000);
    return () => clearTimeout(timer);
  }, [stage]);

  // ---------------------------------------------------------------- tema, URL, avvisi

  useThemeVariables(project, palette, isCovered || indexOpen ? PAPER : scene === 'hub' ? undefined : stills[project.artifact].sky);

  useEffect(() => {
    engine.current?.setThemeOverride(palette);
  }, [palette]);

  useEffect(() => {
    document.title = `${project.title} | CELL-BREAK`;
    if (projectFromUrl()?.id !== project.id) writeProjectUrl(project);
  }, [project]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => store.set({ notice: null }), 4200);
    return () => clearTimeout(timer);
  }, [notice]);

  // La telemetria si legge quattro volte al secondo, e solo se qualcuno la guarda.
  const isWatched = overlayOpen || regia || popoutView === 'deck';
  useEffect(() => {
    if (!isWatched) return;
    const read = (): void => {
      if (engine.current) store.set({ telemetry: { ...engine.current.telemetry } });
    };
    read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [isWatched]);

  // ---------------------------------------------------------------- audio

  useEffect(() => {
    store.set({ audio: audio.report });
    audio.onTrackChange = (track) => store.set({ track });
    audio.onMusicStop = (reason) => store.set({ music: false, ...(reason === 'missing' && { notice: 'Non riesco a scaricare la musica. Riprova tra poco.' }) });
    const unlock = (): void => audio.unlock();
    const onPointerMove = (event: PointerEvent): void => {
      pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = 1 - (event.clientY / window.innerHeight) * 2;
    };
    // Col tocco vale come gesto solo il rilascio, col mouse già la pressione.
    const gestures = ['pointerdown', 'pointerup', 'keydown'] as const;
    for (const type of gestures) window.addEventListener(type, unlock, { capture: true, passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      for (const type of gestures) window.removeEventListener(type, unlock, { capture: true });
      window.removeEventListener('pointermove', onPointerMove);
      audio.dispose();
    };
  }, [audio]);

  useEffect(() => {
    audio.setScene(project, mode);
  }, [audio, project, mode]);
  useEffect(() => {
    audio.setLevels(levels, muted);
  }, [audio, levels, muted]);
  useEffect(() => {
    audio.setMusic(music);
  }, [audio, music]);
  useEffect(() => {
    audio.setDuck(drawerOpen || exploded);
  }, [audio, drawerOpen, exploded]);
  useEffect(() => {
    // I sample si scaricano quando il palco è già in piedi: prima viene ciò che si vede.
    if (stage !== 'loading') runInBackground(() => void audio.preload());
  }, [audio, stage]);

  // Scheda in secondo piano: la musica si ferma, a meno che non sia proprio il mini-player a tenerla viva.
  const keepsPlaying = popoutView !== null || regia;
  useEffect(() => {
    const onVisibility = (): void => audio.setSuspended(document.hidden && !keepsPlaying);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [audio, keepsPlaying]);

  // ---------------------------------------------------------------- preferenze, dispositivi, altre finestre

  useEffect(
    () =>
      syncPreferences((patch) => {
        // Senza 3D Flat Mode è l'unica vista possibile, qualunque cosa dicano le preferenze.
        if (store.get().stage === 'failed') delete patch.flat;
        store.set(patch);
        if (patch.quality) engine.current?.setQuality(patch.quality);
        if (patch.flat) engine.current?.setPaused(true);
      }),
    [],
  );

  useEffect(() => {
    const controller = createGamepadController(createPadHandlers(stableDispatch, () => engine.current, () => audio.unlock()));
    pad.current = controller;
    controller.start();
    return () => controller.stop();
  }, [stableDispatch, audio]);

  useEffect(
    () =>
      pressureMonitor.watch((pressure) => {
        engine.current?.setParticleBudget(PARTICLE_BUDGET[pressure]);
        if (store.get().pressure !== pressure) store.set({ pressure });
      }),
    [],
  );

  useEffect(() => {
    dualsenseHid.setColor(accentHex);
  }, [accentHex]);

  useEffect(() => {
    const host = createDeckHost({
      id: HOST_ID,
      snapshot: () => snapshotOf(store.get()),
      onCommand: stableDispatch,
      onPresence: (isConnected) => store.set({ regia: isConnected }),
    });
    deckHost.current = host;
    const unsubscribe = store.subscribe(host.publish);
    return () => {
      unsubscribe();
      host.close();
    };
  }, [stableDispatch]);

  useEffect(() => {
    // Il modello locale si cerca solo quando qualcuno apre davvero una scheda.
    if (drawerOpen && ask === null) void builtInAi.availability().then(setAsk);
  }, [drawerOpen, ask]);

  const lastInput = useShortcuts(stableDispatch, { isStage: true, mode, isExploded: exploded, hotkeys });

  useEffect(() => {
    let pulled = 0;
    let last = 0;
    const onWheel = (event: WheelEvent): void => {
      const { indexOpen: isIndex, drawerOpen: isInside, overlayOpen: isCovered } = store.get();
      if (event.ctrlKey || isInside || isCovered) return;
      const pixels = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? innerHeight : 1);
      pulled = event.timeStamp - last > 300 || pulled * pixels < 0 ? pixels : pulled + pixels;
      last = event.timeStamp;
      // Come su una mappa: rotella verso di sé per allontanarsi e vedere tutto, in avanti per entrare nella vignetta scelta.
      if (isIndex ? pulled > -WHEEL_REACH : pulled < WHEEL_REACH) return;
      pulled = 0;
      stableDispatch(isIndex ? { type: 'drawer', open: true } : { type: 'index', open: true });
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => window.removeEventListener('wheel', onWheel);
  }, [stableDispatch]);

  // ---------------------------------------------------------------- composizione

  const hover = (): void => sfx('ui_hover');
  /** Con i tasti rapidi spenti la lettera non va promessa. */
  const withKey = (name: string, key: string): string => (hotkeys ? `${name} (${key})` : name);

  const isAtRest = stage !== 'loading' && scene === 'hub' && !isCovered && !isAwaiting && !indexOpen && !overlayOpen && !exploded && !regia;

  /** Per chi ascolta la pagina: il progetto appena arrivato. Sulla tavola indice lo dice già la vignetta col fuoco. */
  const arrival = indexOpen ? '' : isLate ? `${project.title}. Scarico l’oggetto 3D.` : project.title;

  return (
    <main
      className="app"
      data-artifact={project.artifact}
      data-mode={mode}
      data-drawer={drawerOpen ? 'open' : 'closed'}
      data-overlay={overlayOpen ? 'open' : 'closed'}
      data-index={indexOpen ? 'open' : 'closed'}
      data-covered={isCovered}
      data-exploded={exploded}
      data-flat={flat}
      data-regia={regia}
      data-scene={scene}
      data-painted={isPainted}
    >
      <div className="layer-bg backdrop" style={setOf(project)}>
        <div className="set-lines" />
        <div className="slab" />
        <div className="slab-dots" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <HeroBackdropTitle project={project} isPainted={isPainted} />
        {/* Il mondo senza 3D: la sua immagine ferma, in Flat Mode o finché la scena vera non è pronta. */}
        {scene === 'still' && (
          <div
            className="world-still"
            style={
              {
                '--still': `url("${stillOf(project, false)}")`,
                '--still-tall': `url("${stillOf(project, true)}")`,
                '--still-x': `${stills[project.artifact].x}%`,
                '--still-y': `${stills[project.artifact].y}%`,
              } as React.CSSProperties
            }
          />
        )}
      </div>

      <StageCanvas project={project} flat={flat} ready={stage === 'ready'} isVacant={isAwaiting && !isPainted} isTeaching={isAtRest && !hasCut && detours < DETOURS} hooks={stageHooks} />
      {(!flat || exploded) && <CalloutLayer key={project.id} ref={callouts} project={project} isStill={flat} isMute={overlayOpen} />}
      <Tavola ref={tavola} open={indexOpen && !overlayOpen} projectId={project.id} canLive={isPainted} hooks={tavolaHooks} />

      <div className="layer-hud">
        <header className="hud-top">
          <button
            type="button"
            className="brand"
            inert={overlayOpen}
            aria-label={indexOpen ? 'CELL-BREAK: chiudi l’indice dei progetti' : 'CELL-BREAK: apri l’indice dei progetti'}
            aria-expanded={indexOpen}
            aria-controls="tavola"
            title={withKey('Indice', 'T')}
            onClick={() => dispatch({ type: 'index' })}
          >
            <span>CELL-BREAK</span>
            <span className="brand-index">
              <svg viewBox="0 0 24 20" aria-hidden="true">
                <path d="M3.200 1h9.600l-1.900 7.600H1.300Z" />
                <path d="M15.400 1h7.300l-1.900 7.600h-7.300Z" />
                <path d="M3.200 11.200h4.600l1.900 7.800H5.100Z" />
                <path d="M10.400 11.200h10.400l1.900 7.800H12.300Z" />
              </svg>
              <em>{indexOpen ? 'Torna' : 'Indice'}</em>
            </span>
          </button>
          <div>
            <ModeSwitch mode={mode} hasKey={hotkeys} onToggle={() => dispatch({ type: 'mode' })} />
            {hasMusic && <MusicSwitch hasKey={hotkeys} isOn={music} isSounding={isSounding} onToggle={() => dispatch({ type: 'playback' })} />}
            <button
              type="button"
              className="btn btn-icon mute-switch"
              aria-label="Muto"
              aria-pressed={muted}
              title={withKey('Muto', 'M')}
              onClick={() => dispatch({ type: 'mute' })}
            >
              {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Impostazioni"
              aria-expanded={overlayOpen}
              title="Impostazioni (Tab)"
              {...invokerProps('plancia', '--toggle', () => dispatch({ type: 'overlay' }))}
            >
              <SlidersHorizontal aria-hidden="true" />
            </button>
          </div>
        </header>
        {/* Le regioni che parlano ci sono sempre: una che nasce insieme al suo testo molti lettori di schermo non la leggono. */}
        <p className="visually-hidden" role="status">
          {arrival}
        </p>
        <p className="visually-hidden" role="status">
          {notice}
        </p>
        <div className="brief">
          <p className="arriving" aria-hidden="true">
            {isLate && 'Scarico l’oggetto 3D'}
          </p>
          <h2 key={`tipo:${project.id}`}>{project.kind}</h2>
          <p key={`frase:${project.id}`}>{project.tagline}</p>
          <div className="brief-actions">
            <button type="button" className="btn is-accent" {...invokerProps('scheda', '--toggle', () => dispatch({ type: 'drawer' }))}>
              Entra <kbd>Invio</kbd>
            </button>
            {/* A cambiare è il nome: dire anche «premuto» lo contraddirebbe. */}
            <button type="button" className="btn" data-on={exploded} aria-disabled={isAwaiting} onClick={() => dispatch({ type: 'explode' })}>
              {piecesLabel(flat, exploded)} <kbd>Spazio</kbd>
            </button>
          </div>
        </div>
        <ProjectRail
          projects={rail}
          activeId={project.id}
          isMute={overlayOpen}
          onSelect={(id) => dispatch(id === projectId ? { type: 'drawer', open: true } : { type: 'open', id })}
          onHover={hover}
          onIntent={(id) => engine.current?.fetch(projectById(id))}
        />
        <p key={project.id} className="state">
          <b>{project.status}</b> <span>{project.period}</span>
        </p>

        <WorldPanel
          open={drawerOpen}
          isMute={overlayOpen}
          project={project}
          controls={flat ? NO_CONTROLS : controls}
          isFlat={flat}
          isExploded={exploded}
          dispatch={stableDispatch}
          onLayout={() => engine.current?.layoutChanged()}
          onRead={(marks, progress) => engine.current?.read(marks, progress)}
          onCue={(name) => engine.current?.point(name)}
          ask={ask !== null && ask !== 'none' && <AskTheBuild key={`${project.id}-${mode}`} project={project} mode={mode} availability={ask} onReady={() => setAsk('ready')} />}
        />

        <DeckHost dispatch={stableDispatch} />
        <p className="toast" aria-hidden="true" hidden={!notice}>
          {notice}
        </p>
      </div>

      <ImpactOverlay ref={impact} />
      {popout.window && (
        <PopOut target={popout.window} project={project} palette={palette}>
          <PopOutContent dispatch={stableDispatch} bands={bands} />
        </PopOut>
      )}
    </main>
  );
}
