import { useEffect, useRef } from 'react';
import { detectCapabilities } from '../../capabilities/detectCapabilities';
import { COLUMNS, misure } from './misure';
import { inMetres, useOnScreen, usePresa } from './presa';

/** Gli strumenti del monitor: dicono quello che si sta vedendo, letto dalla scena mentre la si gira. */

/** Focale, diaframma e fuoco dell'inquadratura di adesso. */
export function Readings() {
  const list = useRef<HTMLDListElement>(null);
  usePresa(({ focale, diaframma, metri }) => {
    const dl = list.current;
    if (!dl) return;
    // Senza la scena 3D non c'è niente da leggere.
    dl.hidden = focale === 0;
    const [length, stop, focus] = dl.querySelectorAll('dd');
    length!.textContent = `${focale.toFixed(0)} mm`;
    stop!.textContent = `T ${diaframma.toFixed(1)}`;
    focus!.textContent = `${inMetres(metri)} m`;
  });
  return (
    <dl ref={list} className="al-live" hidden>
      <div>
        <dt>Focale</dt>
        <dd />
      </div>
      <div>
        <dt>Diaframma</dt>
        <dd />
      </div>
      <div>
        <dt>Fuoco</dt>
        <dd />
      </div>
    </dl>
  );
}

const BAR = 3;
const TALL = 40;

/** L'istogramma vero dell'immagine: ombre a sinistra, luci a destra. Le colonne scivolano da una misura all'altra. */
export function Histogram() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const isSeen = useRef(false);
  const stop = useRef<(() => void) | null>(null);

  const watch = (): void => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;
    const ratio = Math.min(2, devicePixelRatio);
    element.width = COLUMNS * BAR * ratio;
    element.height = TALL * ratio;
    const drawn = new Float32Array(COLUMNS);
    const isCalm = detectCapabilities().reducedMotion;
    let frame = 0;
    const draw = (): void => {
      let far = 0;
      ctx.clearRect(0, 0, element.width, element.height);
      for (let i = 0; i < COLUMNS; i++) {
        const gap = misure.bins[i]! - drawn[i]!;
        drawn[i]! += isCalm ? gap : gap * 0.2;
        far = Math.max(far, Math.abs(gap));
        const high = Math.max(1, Math.round(drawn[i]! * (TALL - 2) * ratio));
        // Le ultime colonne sono il bianco pieno: su un set dicono che il sole è bruciato.
        ctx.fillStyle = i > COLUMNS - 4 ? '#ff5a3c' : i > COLUMNS * 0.62 ? '#ffb347' : '#aba598';
        ctx.fillRect(i * BAR * ratio, element.height - high, (BAR - 1) * ratio, high);
      }
      frame = far > 0.004 && !isCalm ? requestAnimationFrame(draw) : 0;
    };
    const leave = misure.watch(() => {
      element.dataset.live = '';
      if (frame === 0) draw();
    });
    stop.current = () => {
      leave();
      cancelAnimationFrame(frame);
      stop.current = null;
    };
  };

  // Dove non si vede, sul telefono, non si misura nemmeno.
  useOnScreen(canvas, (seen) => {
    isSeen.current = seen;
    if (seen && !stop.current) watch();
    else if (!seen) stop.current?.();
  });
  useEffect(() => () => stop.current?.(), []);
  return <canvas ref={canvas} className="al-histogram" role="img" aria-label="Istogramma dell'inquadratura: ombre a sinistra, luci a destra" />;
}

/** La scala della ghiera, in metri. I numeri scritti sono quelli di sempre; dove cadono lo decide il logaritmo. */
const NEAREST = 0.45;
const FARTHEST = 40;
const STEP = 62;
const MARKS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.5, 1.8, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40];
const WRITTEN = new Set([0.6, 1, 2, 5, 10, 20, 40]);
const along = (metres: number): number => Math.log(Math.min(FARTHEST, Math.max(NEAREST, metres)) / NEAREST) * STEP;

/** Il comando del fuoco: la scala incisa scorre sotto l'indice e si ferma ai metri veri dell'inquadratura. `subjects`: spiga e ulivo. */
export function FocusKey({ label, subjects, onPress }: { label: string; subjects: readonly number[]; onPress: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const strip = useRef<SVGGElement>(null);
  usePresa(({ metri }) => {
    strip.current?.style.setProperty('translate', `${-along(metri)}px`);
    button.current?.setAttribute('aria-label', `${label}, ora a ${inMetres(metri)} metri`);
  });
  return (
    <button ref={button} type="button" className="al-key al-ring" onClick={onPress}>
      <span>{label}</span>
      <span className="al-ghiera" aria-hidden="true">
        <svg viewBox="-80 0 160 26">
          <g ref={strip}>
            {MARKS.map((mark) => (
              <path key={mark} d={`M${along(mark)} 0v${WRITTEN.has(mark) ? 9 : 5}`} />
            ))}
            {subjects.map((metres) => (
              <path key={metres} className="al-soggetto" d={`M${along(metres)} 0v12`} />
            ))}
            {[...WRITTEN].map((mark) => (
              <text key={mark} x={along(mark)} y="23">
                {String(mark).replace('.', ',')}
              </text>
            ))}
          </g>
          <path className="al-indice" d="M0 0v26" />
        </svg>
      </span>
    </button>
  );
}

/** Il sole che scende verso l'orizzonte insieme al comando. */
export function SunDial() {
  return (
    <svg className="al-meridiana" viewBox="0 0 64 26" aria-hidden="true">
      <clipPath id="al-orizzonte">
        <path d="M0-4h64v25H0z" />
      </clipPath>
      <g clipPath="url(#al-orizzonte)">
        <circle cx="32" cy="9" r="7" />
      </g>
      <path d="M2 21.5h60" />
    </svg>
  );
}
