import { type RefObject, useEffect, useRef } from 'react';

/**
 * Un arrivo che succede una volta sola, la prima volta che l'elemento si vede. `onFrame` riceve la frazione da 0 a 1:
 * 0 subito, per nascondere, e 1 alla fine. Con il movimento ridotto non viene mai chiamata: l'elemento è già arrivato.
 */
export function useArrival(element: RefObject<HTMLElement | null>, ms: number, onFrame: (t: number) => void): void {
  const latest = useRef(onFrame);
  useEffect(() => {
    latest.current = onFrame;
  });
  useEffect(() => {
    if (!element.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    latest.current(0);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry!.isIntersecting) return;
        observer.disconnect();
        const start = performance.now();
        const tick = (now: number): void => {
          const t = Math.min(1, Math.max(0, (now - start) / ms));
          latest.current(t);
          if (t < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      },
      { threshold: 0.5 },
    );
    observer.observe(element.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [element, ms]);
}
