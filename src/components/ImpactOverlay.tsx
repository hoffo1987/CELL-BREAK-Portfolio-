import { type Ref, useImperativeHandle, useMemo, useRef } from 'react';

export interface ImpactHandle {
  /** Due fotogrammi in bianco e nero, 45 ms in tutto, con le linee che corrono verso il colpo. Si risolve quando lo schermo è di nuovo a colori. */
  flash(at: { x: number; y: number }): Promise<void>;
}

const FRAME_MS = 22;
const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

/** Speedline a cuneo dal bordo verso il centro, generate una volta e sempre uguali. */
function speedlines(seed: number, count: number, inner: number): string {
  let state = seed;
  const random = (): number => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  let path = '';
  for (let i = 0; i < count; i++) {
    const angle = ((i + random() * 0.8) / count) * Math.PI * 2;
    const spread = 0.004 + random() * 0.022;
    const start = inner * (0.86 + random() * 0.7);
    const point = (a: number, r: number): string => `${(800 + Math.cos(a) * r).toFixed(1)} ${(450 + Math.sin(a) * r * 0.72).toFixed(1)}`;
    path += `M${point(angle, start)}L${point(angle - spread, 1300)}L${point(angle + spread, 1300)}Z`;
  }
  return path;
}

/** Impact frame: la scena vera ridotta a bianco e nero puro, più speedline vettoriali. */
export function ImpactOverlay({ ref }: { ref: Ref<ImpactHandle> }) {
  const root = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => [speedlines(7, 74, 300), speedlines(991, 58, 240)], []);

  useImperativeHandle(ref, () => ({
    async flash({ x, y }) {
      const element = root.current;
      if (!element || document.visibilityState === 'hidden') return;
      element.style.setProperty('--x', String(x));
      element.style.setProperty('--y', String(y));
      // A scheda nascosta requestAnimationFrame si ferma: il timer garantisce che il taglio parta comunque.
      const wait = async (): Promise<void> => {
        const start = performance.now();
        await Promise.race([
          (async () => {
            while (performance.now() - start < FRAME_MS - 4) await nextFrame();
          })(),
          new Promise((resolve) => setTimeout(resolve, FRAME_MS * 4)),
        ]);
      };
      element.dataset.frame = '1';
      await wait();
      element.dataset.frame = '2';
      await wait();
      element.dataset.frame = '0';
    },
  }));

  return (
    <div className="layer-impact" aria-hidden="true">
      <div ref={root} className="impact" data-frame="0">
        <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
          <path d={lines[0]} />
          <path d={lines[1]} />
        </svg>
      </div>
    </div>
  );
}
