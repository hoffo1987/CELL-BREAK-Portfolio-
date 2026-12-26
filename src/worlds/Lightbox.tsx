import { createContext, type PointerEvent, type ReactNode, use, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../capabilities/detectCapabilities';
import { clamp } from '../engine/physics';
import { useBackButton } from '../state/backButton';
import type { ArtifactType, ProjectShot } from '../types/project';

interface Viewing {
  shots: readonly ProjectShot[];
  index: number;
}

const ViewerContext = createContext<((viewing: Viewing) => void) | null>(null);

/** Apre una schermata a tutto schermo, per le gallerie che non usano `ShotImage`. La miniatura porta `data-zoom={shot.src}`. */
export const useShotViewer = (): ((viewing: Viewing) => void) => use(ViewerContext) ?? (() => undefined);

/** Una schermata vera del progetto: si tocca e si guarda da vicino. La didascalia la scrive il mondo, nel modo suo. */
export function ShotImage({ shots, index, className, loading = 'lazy' }: Viewing & { className?: string; loading?: 'lazy' | 'eager' }) {
  const view = useShotViewer();
  const shot = shots[index]!;
  return (
    <img
      className={className}
      src={shot.src}
      width={shot.width}
      height={shot.height}
      alt={`Guarda da vicino la schermata ${index + 1}`}
      loading={loading}
      draggable={false}
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      data-zoom={shot.src}
      onClick={() => view({ shots, index })}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        view({ shots, index });
      }}
    />
  );
}

/** Dà alle schermate del pannello un posto dove aprirsi. L'aspetto lo decide il mondo con le proprietà `--lb-*`. */
export function ShotViewer({ world, children }: { world: ArtifactType; children: ReactNode }) {
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const close = useCallback(() => setViewing(null), []);
  return (
    <ViewerContext value={setViewing}>
      {children}
      {viewing && <Lightbox {...viewing} world={world} onClose={close} />}
    </ViewerContext>
  );
}

const MAX_SCALE = 5;
const CLOSE_UP = 2.4;
/** Pixel oltre i quali un gesto cambia schermata o chiude. */
const REACH = 90;
const OPENING = { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };
const CLOSING = { duration: 240, easing: 'cubic-bezier(0.5, 0, 0.75, 0)' };

type Gesture = 'none' | 'pan' | 'turn' | 'pull' | 'pinch';

function Lightbox({ shots, index: start, world, onClose }: Viewing & { world: ArtifactType; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(start);
  const [isNear, setNear] = useState(false);
  const isLeaving = useRef(false);
  const view = useRef({ scale: 1, x: 0, y: 0 });
  const hand = useRef({ gesture: 'none' as Gesture, points: new Map<number, { x: number; y: number }>(), startX: 0, startY: 0, vx: 0, vy: 0, time: 0, moved: false, lastTap: 0 });
  const glide = useRef(0);
  const shot = shots[index]!;

  const picture = (): HTMLImageElement => stage.current!.querySelectorAll('img')[index]!;

  /** Scrive la vista sull'immagine senza passare da React: qui si muove tutto col dito. */
  const show = (): void => {
    const { style, offsetWidth, offsetHeight } = picture();
    const { clientWidth, clientHeight } = stage.current!;
    const v = view.current;
    const [roomX, roomY] = [Math.max(0, (offsetWidth * v.scale - clientWidth) / 2), Math.max(0, (offsetHeight * v.scale - clientHeight) / 2)];
    v.x = clamp(v.x, -roomX, roomX);
    v.y = clamp(v.y, -roomY, roomY);
    style.setProperty('transform', v.scale === 1 ? '' : `translate(${v.x}px, ${v.y}px) scale(${v.scale})`);
    if (isNear !== v.scale > 1) setNear(v.scale > 1);
  };

  /** Ingrandisce tenendo fermo il punto sotto la mano. */
  const zoom = (scale: number, clientX = innerWidth / 2, clientY = innerHeight / 2): void => {
    // Il posto della schermata, non la fila: quella si sposta di una larghezza a ogni schermata.
    const box = picture().parentElement!.getBoundingClientRect();
    const v = view.current;
    const next = clamp(scale, 1, MAX_SCALE);
    const [px, py] = [clientX - box.left - box.width / 2, clientY - box.top - box.height / 2];
    v.x = px - ((px - v.x) * next) / v.scale;
    v.y = py - ((py - v.y) * next) / v.scale;
    v.scale = next;
    show();
  };

  const settle = (): void => {
    const { style } = stage.current!;
    style.removeProperty('--turn');
    style.removeProperty('--pull');
  };

  const turn = (step: number): void => {
    const next = clamp(index + step, 0, shots.length - 1);
    settle();
    if (next === index) return;
    cancelAnimationFrame(glide.current);
    view.current = { scale: 1, x: 0, y: 0 };
    show();
    setIndex(next);
  };

  /** Il posto della schermata nella scheda: da lì è partita e lì ritorna. Null se ora non si vede. */
  const home = (): Keyframe | null => {
    const thumb = document.querySelector<HTMLImageElement>(`#scheda [data-zoom="${shot.src}"]`);
    const box = thumb?.getBoundingClientRect();
    if (!thumb || !box || box.width === 0 || box.bottom < 0 || box.top > innerHeight) return null;
    const image = picture();
    const full = image.getBoundingClientRect();
    // La miniatura può mostrare solo una parte dell'immagine: si parte dallo stesso ritaglio.
    const fit = getComputedStyle(thumb).objectFit === 'cover' ? Math.max(box.width / shot.width, box.height / shot.height) : Math.min(box.width / shot.width, box.height / shot.height);
    const [w, h] = [shot.width * fit, shot.height * fit];
    const inset = `inset(${Math.max(0, (1 - box.height / h) * 50)}% ${Math.max(0, (1 - box.width / w) * 50)}%)`;
    const dx = box.left + box.width / 2 - (full.left + full.width / 2);
    const dy = box.top + box.height / 2 - (full.top + full.height / 2);
    return { transform: `translate(${dx}px, ${dy}px) scale(${w / image.offsetWidth})`, clipPath: inset };
  };

  const close = (): void => {
    if (isLeaving.current) return;
    isLeaving.current = true;
    cancelAnimationFrame(glide.current);
    const element = dialog.current!;
    if (detectCapabilities().reducedMotion) {
      element.close();
      return;
    }
    element.dataset.leaving = '';
    const image = picture();
    const from: Keyframe = { transform: getComputedStyle(image).transform, clipPath: 'inset(0%)' };
    const pulled = stage.current!.style.getPropertyValue('--pull');
    settle();
    view.current = { scale: 1, x: 0, y: 0 };
    image.style.transform = '';
    if (pulled) from.transform = `translateY(${pulled})`;
    const to = home() ?? { transform: `translateY(${innerHeight}px)`, clipPath: 'inset(0%)' };
    void image.animate([from, to], { ...CLOSING, fill: 'forwards' }).finished.then(
      () => element.close(),
      () => element.close(),
    );
  };

  useBackButton(true, close);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // La barra può essere ancora fuori dallo schermo: il fuoco non deve spostare la pagina.
    element.querySelector<HTMLElement>('.lb-close')?.focus({ preventScroll: true });
    const from = detectCapabilities().reducedMotion ? null : home();
    if (from) picture().animate([from, { transform: 'none', clipPath: 'inset(0%)' }], OPENING);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowLeft') turn(-1);
    else if (event.key === 'ArrowRight') turn(1);
    else if (event.key === '+' || event.key === '=') zoom(view.current.scale * 1.5);
    else if (event.key === '-') zoom(view.current.scale / 1.5);
    else return;
    event.preventDefault();
  };

  const latest = useRef({ zoom, onKey });
  useLayoutEffect(() => {
    latest.current = { zoom, onKey };
  });
  useEffect(() => {
    const element = stage.current!;
    // Con `passive` il browser farebbe zoom su tutta la pagina.
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 32 : 1);
      latest.current.zoom(view.current.scale * Math.exp(-pixels * (event.ctrlKey ? 0.012 : 0.0024)), event.clientX, event.clientY);
    };
    // Con la schermata aperta le scorciatoie del sito dormono, anche quando il Tab oltre l'ultimo pulsante ha portato il fuoco fuori.
    const onKeyEvent = (event: KeyboardEvent): void => {
      event.stopPropagation();
      if (event.type === 'keydown') latest.current.onKey(event);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyEvent, true);
    window.addEventListener('keyup', onKeyEvent, true);
    return () => {
      element.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyEvent, true);
      window.removeEventListener('keyup', onKeyEvent, true);
      cancelAnimationFrame(glide.current);
    };
  }, []);

  // ---------------------------------------------------------------- dita e mouse

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || isLeaving.current) return;
    cancelAnimationFrame(glide.current);
    stage.current!.setPointerCapture(event.pointerId);
    const h = hand.current;
    h.points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (h.points.size === 1) Object.assign(h, { gesture: view.current.scale > 1 ? 'pan' : 'none', startX: event.clientX, startY: event.clientY, vx: 0, vy: 0, time: event.timeStamp, moved: false });
    else {
      h.gesture = 'pinch';
      h.moved = true;
      settle();
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    const h = hand.current;
    const last = h.points.get(event.pointerId);
    if (!last) return;
    const [dx, dy] = [event.clientX - last.x, event.clientY - last.y];
    if (h.gesture === 'pinch') {
      const [other] = [...h.points].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
      if (other) {
        const [before, now] = [Math.hypot(last.x - other.x, last.y - other.y), Math.hypot(event.clientX - other.x, event.clientY - other.y)];
        view.current.x += dx / 2;
        view.current.y += dy / 2;
        zoom((view.current.scale * now) / Math.max(1, before), (event.clientX + other.x) / 2, (event.clientY + other.y) / 2);
      }
    }
    last.x = event.clientX;
    last.y = event.clientY;
    if (h.gesture === 'pinch') return;
    const elapsed = Math.max(1, event.timeStamp - h.time);
    h.vx += (dx / elapsed - h.vx) * 0.5;
    h.vy += (dy / elapsed - h.vy) * 0.5;
    h.time = event.timeStamp;
    const [fromX, fromY] = [event.clientX - h.startX, event.clientY - h.startY];
    if (!h.moved && Math.hypot(fromX, fromY) > 6) {
      h.moved = true;
      if (h.gesture === 'none') h.gesture = Math.abs(fromX) > Math.abs(fromY) ? 'turn' : 'pull';
    }
    if (h.gesture === 'pan') {
      view.current.x += dx;
      view.current.y += dy;
      show();
    } else if (h.gesture === 'turn') {
      const isEnd = fromX > 0 ? index === 0 : index === shots.length - 1;
      stage.current!.style.setProperty('--turn', `${isEnd ? fromX * 0.25 : fromX}px`);
    } else if (h.gesture === 'pull') stage.current!.style.setProperty('--pull', `${fromY}px`);
  };

  const onPointerEnd = (event: PointerEvent): void => {
    const h = hand.current;
    if (!h.points.delete(event.pointerId)) return;
    if (h.points.size > 0) {
      // Tolto un dito, l'altro continua a trascinare.
      h.gesture = view.current.scale > 1 ? 'pan' : 'none';
      return;
    }
    const { gesture } = h;
    h.gesture = 'none';
    if (event.type === 'pointercancel') {
      settle();
      return;
    }
    const [fromX, fromY] = [event.clientX - h.startX, event.clientY - h.startY];
    if (gesture === 'turn') {
      const isFar = Math.abs(fromX) > REACH || Math.abs(h.vx) > 0.5;
      turn(isFar ? -Math.sign(fromX) : 0);
    } else if (gesture === 'pull') {
      if (Math.abs(fromY) > REACH || Math.abs(h.vy) > 0.6) close();
      else settle();
    } else if (gesture === 'pan' && h.moved) slide(h.vx, h.vy);
    else if (!h.moved) touch(event);
  };

  /** Un clic avvicina o allontana; col dito serve un doppio tocco. Sulla schermata accanto, se si vede, ci si va. Fuori da tutte si chiude. */
  const touch = (event: PointerEvent): void => {
    const isUnder = (image: Element): boolean => {
      const { left, right, top, bottom } = image.getBoundingClientRect();
      return event.clientX > left && event.clientX < right && event.clientY > top && event.clientY < bottom;
    };
    if (!isUnder(picture())) {
      const beside = [...stage.current!.querySelectorAll('img')].findIndex(isUnder);
      if (beside < 0) close();
      else turn(beside - index);
      return;
    }
    const isDouble = event.timeStamp - hand.current.lastTap < 320;
    hand.current.lastTap = isDouble ? 0 : event.timeStamp;
    if (event.pointerType === 'mouse' || isDouble) zoom(view.current.scale > 1 ? 1 : CLOSE_UP, event.clientX, event.clientY);
  };

  /** Lasciata in corsa, l'immagine scivola ancora un po'. */
  const slide = (vx: number, vy: number): void => {
    if (detectCapabilities().reducedMotion) return;
    let last = performance.now();
    const step = (now: number): void => {
      const dt = Math.min(40, now - last);
      last = now;
      view.current.x += vx * dt;
      view.current.y += vy * dt;
      const drag = Math.exp(-dt / 160);
      vx *= drag;
      vy *= drag;
      show();
      if (Math.hypot(vx, vy) > 0.02) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  };

  return (
    <dialog
      ref={dialog}
      className="lightbox"
      data-world={world}
      // Un clic sull'immagine non deve portare il fuoco fuori: i tasti servono qui.
      tabIndex={-1}
      aria-label="Schermata ingrandita"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClose={onClose}
    >
      <div
        ref={stage}
        className="lb-stage"
        data-near={isNear}
        style={{ '--at': index } as React.CSSProperties}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {shots.map(({ src, width, height }, i) => (
          <div key={src} className="lb-slide" aria-hidden={i !== index}>
            <img src={src} width={width} height={height} alt="" draggable={false} style={{ '--ratio': width / height, '--w': `${width}px` } as React.CSSProperties} />
          </div>
        ))}
      </div>
      <footer className="lb-bar">
        <p aria-live="polite">{shot.alt}</p>
        <div>
          {shots.length > 1 && (
            <>
              <button type="button" disabled={index === 0} onClick={() => turn(-1)}>
                Prima
              </button>
              <span>
                {index + 1} di {shots.length}
              </span>
              <button type="button" disabled={index === shots.length - 1} onClick={() => turn(1)}>
                Dopo
              </button>
            </>
          )}
          <button type="button" aria-pressed={isNear} onClick={() => zoom(isNear ? 1 : CLOSE_UP)}>
            {isNear ? 'Intera' : 'Da vicino'}
          </button>
          <button type="button" className="lb-close" onClick={close}>
            Chiudi
          </button>
        </div>
      </footer>
    </dialog>
  );
}
