import { type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../capabilities/detectCapabilities';
import { type CalloutBounds, type CalloutPoint, CellBreakEngine, type HoverInfo } from '../engine/CellBreakEngine';
import type { ArtifactControl, ArtifactEvent } from '../engine/artifacts/types';
import { type FreeArea, squareOf } from '../engine/rest';
import type { ProjectEntry } from '../types/project';
import { hubGap } from '../worlds/freeArea';
import { CutHint } from './CutHint';
import { InkSlash } from './inkSlash';
import { restOn, titleBox, watchSpace } from './titlePlace';

export interface StageHooks {
  /** Si è entrati nel mondo di un progetto (true) o se ne sta uscendo (false). */
  onWorld(isLive: boolean): void;
  freeArea(): FreeArea;
  onWorldSignal(name: string, value: number): void;
  onArtifactEvent(event: ArtifactEvent): void;
  onCallouts(points: readonly CalloutPoint[], progress: number, bounds: Readonly<CalloutBounds>): void;
  onHitstop(ms: number): void;
  /** Il puntatore è entrato su un pezzo o un comando dell'oggetto. */
  onHoverChange(info: HoverInfo | null): void;
  /** L'oggetto in scena è cambiato: questi sono i suoi comandi. */
  onControls(controls: readonly ArtifactControl[]): void;
  /** Taglio abbastanza lungo e veloce sullo sfondo vuoto. `angle` è la sua direzione in radianti, con y verso il basso. */
  onSlash(direction: 1 | -1, angle: number): void;
  /** Il palco dipinge da sé sfondo e titolo: quelli in HTML si fanno da parte. */
  onPainted(isPainted: boolean): void;
  /** L'oggetto scelto si sta ancora scaricando (true), o l'attesa è finita (false). */
  onAwait(isAwaiting: boolean): void;
  onReady(engine: CellBreakEngine): void;
  /** WebGPU è caduto: il palco sta ripartendo con WebGL2. */
  onRestart(error: unknown): void;
  onFailure(error: unknown): void;
}

interface StageCanvasProps {
  project: ProjectEntry;
  /** Flat Mode o motore non disponibile: resta l'illustrazione 2D. */
  flat: boolean;
  ready: boolean;
  /** Il palco è vuoto e non sa disegnare lo schizzo di chi arriva: intanto si vede la sua immagine. */
  isVacant: boolean;
  /** Chi guarda non ha ancora mai tagliato, e la base è ferma: la nota gli insegna il gesto. */
  isTeaching: boolean;
  hooks: StageHooks;
}

interface PointerSession {
  id: number;
  target: 'control' | 'artifact' | 'empty';
  startX: number;
  startY: number;
  startTime: number;
  x: number;
  y: number;
  time: number;
  vx: number;
  vy: number;
  moved: boolean;
  cut: boolean;
}

const CURSOR = { press: 'pointer', hold: 'pointer', 'drag-y': 'ns-resize' } as const;
/** Pixel al millisecondo oltre i quali un gesto sullo sfondo diventa un taglio. */
const SLASH_SPEED = 0.7;
/** Per quanto la nota dice che il gesto era giusto ma lento. */
const SLOW_MS = 2600;
/** Se il palco si è visto almeno per questo tempo, la grafica gliel'ha tolta il sistema. */
const SETTLED_MS = 10_000;
/** L'avviso che il sistema si è ripreso la grafica può arrivare quando la pagina è già tornata davanti: entro tanti millisecondi vale lo stesso. */
const AWAY_MS = 3000;
/** Tante ripartenze in così poco tempo: la scheda grafica non ce la fa davvero, si resta in 2D. */
const MAX_RESTARTS = 3;
const RESTARTS_MS = 180_000;

/** Con che tecnologia parte il motore, e che numero ha questo tentativo: ognuno vuole un canvas nuovo. */
interface Attempt {
  turn: number;
  forceWebGL: boolean;
}

/** Una pagina nascosta non si riprende la grafica: si aspetta che torni davanti. Restituisce come smettere di aspettare. */
function whenSeen(done: () => void): () => void {
  const onChange = (): void => {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', onChange);
    done();
  };
  document.addEventListener('visibilitychange', onChange);
  onChange();
  return () => document.removeEventListener('visibilitychange', onChange);
}

/** Il gesto è abbastanza lungo, e più orizzontale che verticale. */
function isSwipe({ startX, startY }: PointerSession, x: number, y: number, width: number): boolean {
  const reach = Math.min(320, Math.max(90, width * 0.14));
  return Math.abs(x - startX) > Math.max(reach, Math.abs(y - startY) * 1.1);
}

export function StageCanvas({ project, flat, ready, isVacant, isTeaching, hooks }: StageCanvasProps) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const inkCanvas = useRef<HTMLCanvasElement>(null);
  const poster = useRef<HTMLImageElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  /** L'ultimo punto del puntatore sul palco. */
  const pointer = useRef<readonly [number, number]>([0, 0]);
  const engine = useRef<CellBreakEngine | null>(null);
  const ink = useRef<InkSlash | null>(null);
  const session = useRef<PointerSession | null>(null);
  const latest = useRef(hooks);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [dragging, setDragging] = useState(false);
  const [isSlow, setSlow] = useState(false);
  /** Da quando il palco si vede. */
  const seenSince = useRef(Infinity);
  /** L'ultima volta che la pagina è andata in secondo piano o ne è tornata. */
  const awayAt = useRef(-Infinity);
  /** Quando il palco è ripartito, nelle ultime volte. */
  const restarts = useRef<number[]>([]);
  /** `?gl` è un interruttore di diagnosi. */
  const [attempt, setAttempt] = useState<Attempt>(() => ({ turn: 0, forceWebGL: new URLSearchParams(location.search).has('gl') }));

  useLayoutEffect(() => {
    latest.current = hooks;
  });

  useEffect(() => {
    seenSince.current = ready ? performance.now() : Infinity;
  }, [ready]);

  useEffect(() => {
    const onChange = (): void => {
      awayAt.current = performance.now();
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  /** Il punto sul palco, anche quando la tavola indice lo ha rimpicciolito in una vignetta. */
  const point = (event: { clientX: number; clientY: number }): [number, number] => {
    const host = stage.current!;
    const box = host.getBoundingClientRect();
    return [((event.clientX - box.left) / box.width) * host.clientWidth, ((event.clientY - box.top) / box.height) * host.clientHeight];
  };

  /** Vicino al bordo destro o a quello basso il nome passa dall'altra parte del puntatore. */
  const placeTip = (): void => {
    const label = tip.current;
    const [x, y] = pointer.current;
    if (!label || label.hidden) return;
    const { clientWidth, clientHeight } = stage.current!;
    const left = x + 28 + label.offsetWidth < clientWidth ? x + 20 : Math.max(8, x - 12 - label.offsetWidth);
    const top = y + 30 + label.offsetHeight < clientHeight ? y + 22 : y - 12 - label.offsetHeight;
    label.style.transform = `translate(${left}px, ${top}px)`;
  };

  useEffect(() => {
    const host = stage.current!;
    const params = new URLSearchParams(location.search);
    const slash = new InkSlash(inkCanvas.current!);
    ink.current = slash;
    const { turn, forceWebGL } = attempt;
    let instance: CellBreakEngine | null = null;
    let disposed = false;
    let hasFailed = false;
    let stopWaiting: (() => void) | null = null;

    const fail = (error: unknown): void => {
      if (disposed || hasFailed) return;
      hasFailed = true;
      const wasWebGpu = instance?.telemetry.backend === 'webgpu';
      instance?.dispose();
      instance = null;
      engine.current = null;
      // Un canvas senza più contesto diventa un rettangolo bianco sopra a tutto.
      canvas.current!.hidden = true;
      setHover(null);
      const now = performance.now();
      // Il palco aveva retto, o la pagina era in secondo piano: la grafica gliel'ha tolta il sistema.
      const wasTaken = now - seenSince.current > SETTLED_MS || document.hidden || now - awayAt.current < AWAY_MS;
      restarts.current = restarts.current.filter((at) => now - at < RESTARTS_MS);
      if (restarts.current.length < MAX_RESTARTS && (wasWebGpu || wasTaken)) {
        restarts.current.push(now);
        latest.current.onRestart(error);
        // Chi è caduto subito con WebGPU riprova con WebGL2, gli altri ripartono com'erano.
        stopWaiting = whenSeen(() => setAttempt({ turn: turn + 1, forceWebGL: forceWebGL || !wasTaken }));
      } else latest.current.onFailure(error);
    };

    try {
      instance = new CellBreakEngine(
        canvas.current!,
        {
          onWorld: (isLive) => {
            // Cambia il posto: il nome del comando torna quando il puntatore si muove di nuovo su un pezzo.
            setHover(null);
            latest.current.onWorld(isLive);
          },
          freeArea: () => latest.current.freeArea(),
          hubGap,
          titleBox,
          onPainted: (isPainted) => latest.current.onPainted(isPainted),
          onAwait: (isAwaiting) => latest.current.onAwait(isAwaiting),
          onWorldSignal: (name, value) => latest.current.onWorldSignal(name, value),
          onArtifactEvent: (event) => latest.current.onArtifactEvent(event),
          onCallouts: (points, progress, bounds) => latest.current.onCallouts(points, progress, bounds),
          onControls: (controls) => latest.current.onControls(controls),
          onHitstop: (ms) => latest.current.onHitstop(ms),
          onLost: fail,
          onHover: (info) => {
            setHover(info);
            latest.current.onHoverChange(info);
          },
        },
        project,
        // Interruttore di diagnosi: ?outline=hull forza il contorno di riserva.
        { forceWebGL, forceHull: params.get('outline') === 'hull' },
      );
    } catch (error) {
      queueMicrotask(() => fail(error));
    }

    const resize = (): void => {
      instance?.resize(host.clientWidth, host.clientHeight);
      slash.resize(host.clientWidth, host.clientHeight);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    // Passando a un monitor di densità diversa le dimensioni CSS non cambiano: l'observer non se ne accorge.
    let density: MediaQueryList | null = null;
    const onDensity = (): void => {
      density?.removeEventListener('change', onDensity);
      density = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      density.addEventListener('change', onDensity);
      resize();
    };
    onDensity();

    // Lo sguardo segue il puntatore su tutta la pagina, comandi compresi. Col dito no: sul telefono si inclina il telefono.
    const onGaze = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
      instance?.gaze(...point(event));
    };
    const onAway = (): void => instance?.gazeAway();
    window.addEventListener('pointermove', onGaze, { passive: true });
    document.documentElement.addEventListener('pointerleave', onAway);

    instance
      ?.init()
      .then(() => {
        if (disposed || !instance) return;
        engine.current = instance;
        // In sviluppo il motore si può interrogare dalla console.
        if (import.meta.env.DEV) Object.assign(window, { cellBreak: instance });
        latest.current.onReady(instance);
      })
      .catch(fail);

    return () => {
      disposed = true;
      stopWaiting?.();
      observer.disconnect();
      window.removeEventListener('pointermove', onGaze);
      document.documentElement.removeEventListener('pointerleave', onAway);
      density?.removeEventListener('change', onDensity);
      slash.clear();
      instance?.dispose();
      engine.current = null;
    };
    // Il motore rinasce solo a un nuovo tentativo: i progetti successivi arrivano da setProject().
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const onPointerDown = (event: ReactPointerEvent): void => {
    if (event.button !== 0 || session.current) return;
    const [x, y] = point(event);
    const target = flat || !engine.current ? 'empty' : engine.current.pointerDown(x, y);
    session.current = {
      id: event.pointerId,
      target,
      startX: x,
      startY: y,
      startTime: event.timeStamp,
      x,
      y,
      time: event.timeStamp,
      vx: 0,
      vy: 0,
      moved: false,
      cut: false,
    };
    stage.current!.setPointerCapture(event.pointerId);
    if (target === 'empty') ink.current?.begin(x, y, performance.now());
    else setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent): void => {
    const [x, y] = point(event);
    pointer.current = [x, y];
    placeTip();
    const s = session.current;
    if (!s) {
      if (!flat) engine.current?.pointerMove(x, y, 0, 0);
      return;
    }
    if (event.pointerId !== s.id) return;
    const elapsed = Math.max(1, event.timeStamp - s.time);
    s.vx += ((x - s.x) / elapsed - s.vx) * 0.5;
    s.vy += ((y - s.y) / elapsed - s.vy) * 0.5;
    if (Math.hypot(x - s.startX, y - s.startY) > 6) s.moved = true;

    if (s.target === 'empty') {
      // Col dito non c'è un puntatore che gira: il pennello e lo sguardo seguono il gesto.
      if (event.pointerType === 'touch') engine.current?.gaze(x, y);
      // Tutti i campioni che il mouse ha prodotto dall'ultimo frame, non solo l'ultimo.
      const samples = detectCapabilities().coalescedEvents ? event.nativeEvent.getCoalescedEvents() : [];
      const offset = performance.now() - event.timeStamp;
      for (const sample of samples.length > 0 ? samples : [event.nativeEvent]) {
        const [sx, sy] = point(sample);
        ink.current?.add(sx, sy, sample.timeStamp + offset);
      }
      const dx = x - s.startX;
      // Conta la punta di velocità oppure la media: con pochi campioni al secondo la prima da sola mente.
      const average = Math.abs(dx) / Math.max(1, event.timeStamp - s.startTime);
      if (!s.cut && isSwipe(s, x, y, stage.current!.clientWidth) && Math.max(Math.abs(s.vx), average) > SLASH_SPEED) {
        s.cut = true;
        hooks.onSlash(dx < 0 ? 1 : -1, Math.atan2(y - s.startY, dx));
      }
    } else engine.current?.pointerMove(x, y, x - s.x, y - s.y);

    s.x = x;
    s.y = y;
    s.time = event.timeStamp;
  };

  const onPointerEnd = (event: ReactPointerEvent): void => {
    const s = session.current;
    if (!s || event.pointerId !== s.id) return;
    session.current = null;
    setDragging(false);
    if (s.target === 'empty') {
      if (!s.moved && !flat && event.type !== 'pointercancel') engine.current?.tap(s.startX, s.startY);
      if (isTeaching && !s.cut) setSlow(isSwipe(s, s.x, s.y, stage.current!.clientWidth));
      if (event.pointerType === 'touch') engine.current?.gazeAway();
      return;
    }
    // Se la mano si è fermata prima di lasciare, non c'è nessuna spinta da trasmettere.
    const idle = event.timeStamp - s.time > 60;
    // Un tocco interrotto dal browser (per esempio dallo zoom a due dita) non è mai un clic.
    const isTap = !s.moved && event.type !== 'pointercancel';
    engine.current?.pointerUp(idle ? 0 : s.vx * 1000, idle ? 0 : s.vy * 1000, !isTap);
    if (event.pointerType !== 'mouse') engine.current?.pointerLeave();
  };

  useEffect(() => {
    if (!isSlow) return;
    const timer = setTimeout(() => setSlow(false), SLOW_MS);
    return () => clearTimeout(timer);
  }, [isSlow]);

  // Stessa inquadratura della camera 3D: la scena vera prende il posto dell'immagine senza salti.
  const showPoster = flat || !ready || isVacant;
  useLayoutEffect(() => {
    const image = poster.current;
    if (!showPoster || !image) return;
    return watchSpace(image, () => {
      const { screen, framing } = restOn(image, project.artifact);
      const { left, top, side } = squareOf(screen, framing);
      Object.assign(image.style, { left: `${left}px`, top: `${top}px`, width: `${side}px`, height: `${side}px` });
    });
  }, [showPoster, project]);

  const control = hover?.control ?? null;
  const cursor = flat || !hover ? 'crosshair' : control ? CURSOR[control.kind] : 'grab';
  // Il nome arriva dopo il movimento del puntatore, e può cambiare anche mentre sta fermo: solo adesso si sa quanto è largo.
  useLayoutEffect(placeTip, [control?.label, dragging]);

  return (
    <>
      <div
        ref={stage}
        className="layer-stage stage"
        data-cursor={cursor}
        data-dragging={dragging && !control}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={() => {
          if (!session.current) engine.current?.pointerLeave();
        }}
      >
        {showPoster && (
          <img
            key={project.id}
            ref={poster}
            className="stage-poster"
            src={`${import.meta.env.BASE_URL}posters/${project.artifact}.webp`}
            alt=""
            draggable={false}
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        )}
        {/* Un canvas che ha perso la grafica non la riprende, e non può cambiare tecnologia: con la chiave ne nasce uno nuovo. */}
        <canvas key={attempt.turn} ref={canvas} aria-hidden="true" />
        <canvas ref={inkCanvas} className="slash-canvas" aria-hidden="true" />
      </div>
      {isTeaching && <CutHint isSlow={isSlow} ink={() => ink.current} isBusy={() => session.current !== null} />}
      {/* Fuori dal palco: il nome di quello che si tocca resta leggibile anche sopra i comandi. */}
      <div ref={tip} className="stage-tip" hidden={flat || !control || dragging} aria-hidden="true">
        {control?.label}
      </div>
    </>
  );
}
