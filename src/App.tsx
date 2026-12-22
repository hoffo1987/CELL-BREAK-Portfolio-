import { SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { detectCapabilities, runInBackground } from './capabilities/detectCapabilities';
import { AiSquadBar } from './components/AiSquadBar';
import { type CalloutHandle, CalloutLayer } from './components/CalloutLayer';
import { HeroBackdropTitle } from './components/HeroBackdropTitle';
import { type ImpactHandle, ImpactOverlay } from './components/ImpactOverlay';
import { invokerProps } from './components/invoker';
import { ModeSwitch } from './components/ModeSwitch';
import { BuildNotes, ProjectDrawer } from './components/ProjectDrawer';
import { ProjectRail } from './components/ProjectRail';
import { StageCanvas, type StageHooks } from './components/StageCanvas';
import type { DeckSnapshot } from './components/TelemetryDeck';
import { UltrahandOverlay } from './components/UltrahandOverlay';
import type { ArtifactControl, ArtifactEvent } from './engine/artifacts/types';
import type { CellBreakEngine } from './engine/CellBreakEngine';
import { projectById, projectFromUrl, PROJECTS, railProjects, writeProjectUrl } from './state/projects';
import { type AppState, type Command, type Dispatch, store, useApp } from './state/store';
import { cutTransition } from './state/transition';
import type { PortfolioMode } from './types/project';

interface CutTarget {
  projectId: string;
  mode: PortfolioMode;
  direction: 1 | -1;
}

/** Pausa tra due impact frame: anche tenendo premuta una freccia si resta sotto la soglia dei 3 lampi al secondo (WCAG 2.3.1). */
const FLASH_COOLDOWN = 750;
const KEY_REPEAT = 170;
const NO_CONTROLS: readonly ArtifactControl[] = [];

/** Frazione di schermo coperta dalla scheda: in larghezza sul desktop, in altezza sul telefono. */
function drawerCoverage(): number {
  const panel = document.getElementById('scheda');
  if (!panel) return 0.5;
  const isSheet = panel.offsetWidth >= window.innerWidth;
  return isSheet ? panel.offsetHeight / window.innerHeight : (panel.offsetWidth * 0.95) / window.innerWidth;
}

const snapshotOf = (state: AppState): DeckSnapshot => ({
  projectId: state.projectId,
  mode: state.mode,
  filter: state.filter,
  muted: state.muted,
  levels: state.levels,
  flat: state.flat,
  quality: state.quality,
  exploded: state.exploded,
  drawerOpen: state.drawerOpen,
  stage: state.stage,
  telemetry: state.telemetry,
  hasCustomPalette: state.palette !== null,
});

function OverlayHost({ dispatch }: { dispatch: Dispatch }) {
  const state = useApp((s) => s);
  return <UltrahandOverlay open={state.overlayOpen} snapshot={snapshotOf(state)} dispatch={dispatch} />;
}

export function App() {
  const projectId = useApp((s) => s.projectId);
  const mode = useApp((s) => s.mode);
  const filter = useApp((s) => s.filter);
  const drawerOpen = useApp((s) => s.drawerOpen);
  const overlayOpen = useApp((s) => s.overlayOpen);
  const exploded = useApp((s) => s.exploded);
  const muted = useApp((s) => s.muted);
  const flat = useApp((s) => s.flat);
  const palette = useApp((s) => s.palette);
  const stage = useApp((s) => s.stage);
  const notice = useApp((s) => s.notice);

  const project = projectById(projectId);
  const rail = useMemo(() => railProjects(mode), [mode]);
  const theme = palette ?? project.theme;

  const engine = useRef<CellBreakEngine | null>(null);
  const impact = useRef<ImpactHandle>(null);
  const callouts = useRef<CalloutHandle>(null);
  const drawerButton = useRef<HTMLButtonElement>(null);
  const overlayButton = useRef<HTMLButtonElement>(null);
  const [controls, setControls] = useState<readonly ArtifactControl[]>(NO_CONTROLS);

  // Taglio in arrivo: finché l'impact frame è a schermo conta solo l'ultima richiesta.
  const pending = useRef<CutTarget | null>(null);
  const lastFlash = useRef(-Infinity);
  const lastMain = useRef(PROJECTS.find((p) => p.mode === 'main')?.id ?? projectId);
  const lastInput = useRef<'key' | 'pointer'>('pointer');

  // ---------------------------------------------------------------- cambio progetto

  const applyCut = (): void => {
    const target = pending.current;
    if (!target) return;
    pending.current = null;
    const next = projectById(target.projectId);
    if (next.mode === 'main') lastMain.current = next.id;
    flushSync(() => store.set({ projectId: next.id, mode: target.mode, exploded: false }));
    engine.current?.setExplode(0);
    engine.current?.setProject(next, target.direction);
  };

  const cutTo = (target: CutTarget): void => {
    const isRunning = pending.current !== null;
    pending.current = target;
    if (isRunning) return;
    const now = performance.now();
    const canFlash = !detectCapabilities().reducedMotion && now - lastFlash.current > FLASH_COOLDOWN;
    if (!canFlash || !impact.current) {
      applyCut();
      return;
    }
    lastFlash.current = now;
    void impact.current
      .flash()
      .then(() => cutTransition(applyCut, target.direction > 0 ? ['impact-cut'] : ['impact-cut', 'cut-back']));
  };

  const current = (): { projectId: string; mode: PortfolioMode } => pending.current ?? store.get();

  const step = (direction: 1 | -1): void => {
    const from = current();
    const list = railProjects(from.mode);
    const index = list.findIndex((p) => p.id === from.projectId);
    const next = list[(index + direction + list.length) % list.length]!;
    cutTo({ projectId: next.id, mode: from.mode, direction });
  };

  const open = (id: string): void => {
    const from = current();
    const next = projectById(id);
    const nextMode = next.mode === 'bsides' ? 'bsides' : from.mode;
    if (next.id === from.projectId && nextMode === from.mode) return;
    const list = railProjects(nextMode);
    const isBack = list.indexOf(next) < list.findIndex((p) => p.id === from.projectId);
    cutTo({ projectId: next.id, mode: nextMode, direction: isBack ? -1 : 1 });
  };

  const toggleMode = (): void => {
    const from = current();
    const toChaos = from.mode === 'main';
    const next = toChaos
      ? (PROJECTS.find((p) => p.mode === 'bsides') ?? projectById(from.projectId))
      : projectById(projectById(from.projectId).mode === 'main' ? from.projectId : lastMain.current);
    cutTo({ projectId: next.id, mode: toChaos ? 'bsides' : 'main', direction: toChaos ? 1 : -1 });
  };

  // ---------------------------------------------------------------- comandi

  const setPanel = (panel: 'drawerOpen' | 'overlayOpen', isOpen: boolean): void => {
    if (store.get()[panel] === isOpen) return;
    store.set({ [panel]: isOpen });
    if (panel === 'drawerOpen') engine.current?.setDrawerOpen(isOpen, drawerCoverage());
    // Chi naviga da tastiera torna sul pulsante da cui era partito.
    if (!isOpen && lastInput.current === 'key') (panel === 'drawerOpen' ? drawerButton : overlayButton).current?.focus();
  };

  const setExploded = (isOpen: boolean): void => {
    const state = store.get();
    if (state.exploded === isOpen) return;
    store.set({ exploded: isOpen });
    engine.current?.setExplode(isOpen ? 1 : 0);
  };

  const dispatch: Dispatch = (command: Command): void => {
    const state = store.get();
    switch (command.type) {
      case 'step':
        step(command.direction);
        break;
      case 'open':
        open(command.id);
        break;
      case 'mode':
        toggleMode();
        break;
      case 'filter':
        store.set({ filter: command.model });
        engine.current?.setFilter(command.model);
        break;
      case 'explode':
        setExploded(command.open ?? !state.exploded);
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
        break;
      case 'level':
        store.set({ levels: { ...state.levels, [command.bus]: command.value } });
        break;
      case 'flat':
        if (state.stage === 'failed') break;
        store.set({ flat: !state.flat });
        engine.current?.setPaused(!state.flat);
        break;
      case 'quality':
        store.set({ quality: command.value });
        engine.current?.setQuality(command.value);
        break;
      case 'palette-reset':
        store.set({ palette: null });
        break;
      case 'escape':
        if (state.overlayOpen) setPanel('overlayOpen', false);
        else if (state.drawerOpen) setPanel('drawerOpen', false);
        else if (state.exploded) setExploded(false);
        else if (state.filter) dispatch({ type: 'filter', model: null });
        break;
    }
  };
  const send = useRef(dispatch);
  useLayoutEffect(() => {
    send.current = dispatch;
  });
  const stableDispatch = useRef<Dispatch>((command) => send.current(command)).current;

  // ---------------------------------------------------------------- motore

  const onArtifactEvent = (event: ArtifactEvent): void => {
    if (event.type === 'filter') dispatch({ type: 'filter', model: event.model });
  };

  const stageHooks: StageHooks = {
    onArtifactEvent,
    onCallouts: (points, progress) => callouts.current?.update(points, progress),
    onHitstop: () => undefined,
    onHoverChange: () => undefined,
    onControls: setControls,
    onSlash: (direction) => dispatch({ type: 'step', direction }),
    onReady(instance) {
      const state = store.get();
      engine.current = instance;
      instance.setQuality(state.quality);
      instance.setThemeOverride(state.palette);
      instance.setFilter(state.filter);
      instance.setProject(projectById(state.projectId), 1, true);
      instance.setDrawerOpen(state.drawerOpen, drawerCoverage());
      instance.setExplode(state.exploded ? 1 : 0);
      if (state.flat) instance.setPaused(true);
      else instance.start();
      // L'illustrazione 2D resta finché il primo fotogramma vero non è sullo schermo.
      requestAnimationFrame(() => requestAnimationFrame(() => store.set({ stage: 'ready' })));
      runInBackground(() => void instance.prewarm(PROJECTS));
    },
    onFailure(error) {
      console.warn('[cell-break] motore 3D non disponibile, il sito prosegue in 2D', error);
      engine.current = null;
      store.set({ stage: 'failed', flat: true, notice: 'Questo browser non può disegnare il 3D. Il sito continua in 2D.' });
    },
  };

  // ---------------------------------------------------------------- tema, URL, avvisi

  useLayoutEffect(() => {
    const { style } = document.documentElement;
    style.setProperty('--accent', theme.accentOklch);
    style.setProperty('--secondary', theme.secondaryOklch);
    style.setProperty('--bg', theme.bgOklch);
    style.setProperty('--ink', project.theme.inkHex);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.bgOklch);
  }, [theme, project]);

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
  useEffect(() => {
    if (!overlayOpen) return;
    const read = (): void => {
      if (engine.current) store.set({ telemetry: { ...engine.current.telemetry } });
    };
    read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [overlayOpen]);

  // ---------------------------------------------------------------- tastiera

  useEffect(() => {
    let isHolding = false;
    let lastStep = 0;
    const run = stableDispatch;

    const onKeyDown = (event: KeyboardEvent): void => {
      lastInput.current = 'key';
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : document.body;
      if (event.key === 'Escape') {
        run({ type: 'escape' });
        return;
      }
      if (target.closest('input, select, textarea, video')) return;
      const isOnControl = target.closest('button, a') !== null;
      const key = event.key.toLowerCase();

      switch (key) {
        case 'tab':
          // Tab apre la plancia solo quando il fuoco non è su nessun elemento: la navigazione da tastiera resta intatta.
          if (event.shiftKey || (target !== document.body && target.id !== 'plancia')) return;
          run({ type: 'overlay' });
          break;
        case 'arrowleft':
        case 'a':
        case 'arrowright':
        case 'd':
          if (event.repeat && event.timeStamp - lastStep < KEY_REPEAT) return;
          lastStep = event.timeStamp;
          run({ type: 'step', direction: key === 'arrowleft' || key === 'a' ? -1 : 1 });
          break;
        case ' ':
          if (isOnControl) return;
          if (!event.repeat) {
            isHolding = true;
            run({ type: 'explode', open: true });
          }
          break;
        case 'enter':
          if (isOnControl) return;
          if (!event.repeat) run({ type: 'drawer' });
          break;
        case 'e':
          if (!event.repeat) run({ type: 'explode' });
          break;
        case 'c':
          if (!event.repeat) run({ type: 'mode' });
          break;
        case 'm':
          if (!event.repeat) run({ type: 'mute' });
          break;
        case '0':
          run({ type: 'filter', model: null });
          break;
        case '1':
        case '2':
        case '3':
          run({ type: 'filter', model: (['claude', 'gemini', 'gpt'] as const)[Number(key) - 1]! });
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    const release = (): void => {
      if (!isHolding) return;
      isHolding = false;
      run({ type: 'explode', open: false });
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === ' ') release();
    };
    const onPointerDown = (): void => {
      lastInput.current = 'pointer';
    };
    const onClick = (event: MouseEvent): void => {
      // Dopo un click col mouse il pulsante non trattiene il fuoco: Spazio e Invio tornano scorciatoie.
      const active = document.activeElement;
      if (event.detail > 0 && active instanceof HTMLButtonElement) active.blur();
    };
    const onHashChange = (): void => {
      const linked = projectFromUrl();
      if (linked) run({ type: 'open', id: linked.id });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('click', onClick);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [stableDispatch]);

  // ---------------------------------------------------------------- composizione

  const hover = (): void => undefined;
  const brief = mode === 'bsides' && project.mode === 'main' ? project.chaosComment : project.interactiveHint;

  return (
    <main
      className="app"
      data-artifact={project.artifact}
      data-mode={mode}
      data-drawer={drawerOpen ? 'open' : 'closed'}
      data-overlay={overlayOpen ? 'open' : 'closed'}
      data-exploded={exploded}
      data-flat={flat}
    >
      <div className="layer-bg backdrop">
        <div className="slab" />
        <div className="slab-dots" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <HeroBackdropTitle project={project} mode={mode} />
      </div>

      <StageCanvas project={project} flat={flat} ready={stage === 'ready'} hooks={stageHooks} />
      {(!flat || exploded) && <CalloutLayer ref={callouts} project={project} filter={filter} asGrid={flat} />}

      <div className="layer-hud">
        <header className="hud-top">
          <div className="brand">CELL-BREAK</div>
          <div>
            <ModeSwitch mode={mode} onToggle={() => dispatch({ type: 'mode' })} />
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Muto"
              aria-pressed={muted}
              title="Muto (M)"
              onClick={() => dispatch({ type: 'mute' })}
            >
              {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
            </button>
            <button
              ref={overlayButton}
              type="button"
              className="btn btn-icon"
              aria-label="Telemetria e impostazioni"
              aria-expanded={overlayOpen}
              title="Telemetria e impostazioni (Tab)"
              {...invokerProps('plancia', '--toggle', () => dispatch({ type: 'overlay' }))}
            >
              <SlidersHorizontal aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="brief">
          <h2 lang="en">{project.subtitle}</h2>
          <p>{brief}</p>
          <div className="brief-actions">
            <button ref={drawerButton} type="button" className="btn is-accent" {...invokerProps('scheda', '--toggle', () => dispatch({ type: 'drawer' }))}>
              Apri scheda <kbd>Invio</kbd>
            </button>
            <button type="button" className="btn" aria-pressed={exploded} onClick={() => dispatch({ type: 'explode' })}>
              {exploded ? 'Ricomponi' : 'Esplodi'} <kbd>Spazio</kbd>
            </button>
          </div>
        </div>
        <ProjectRail
          projects={rail}
          activeId={project.id}
          filter={filter}
          onSelect={(id) => dispatch(id === projectId ? { type: 'drawer', open: true } : { type: 'open', id })}
          onHover={hover}
        />
        <AiSquadBar project={project} filter={filter} onFilter={(model) => dispatch({ type: 'filter', model })} onHover={hover} />

        <ProjectDrawer open={drawerOpen} project={project} mode={mode} filter={filter} controls={flat ? NO_CONTROLS : controls} dispatch={stableDispatch}>
          <BuildNotes project={project} />
        </ProjectDrawer>

        <OverlayHost dispatch={stableDispatch} />
        <p className="toast" role="status" hidden={!notice}>
          {notice}
        </p>
      </div>

      <ImpactOverlay ref={impact} />
    </main>
  );
}
