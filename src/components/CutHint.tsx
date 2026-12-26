import { useLayoutEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../capabilities/detectCapabilities';
import { hubGap } from '../worlds/freeArea';
import type { InkSlash } from './inkSlash';
import { watchSpace } from './titlePlace';

/** Prima si guarda il palco, poi la nota si stampa, poi il taglierino mostra il gesto. */
const PASS = { wait: 1250, length: 360 };
/** Il gesto si mostra una volta per visita: poi restano la scritta e la linea. */
let isShown = false;

interface CutHintProps {
  /** Chi legge ha appena provato a tagliare, ma troppo piano. */
  isSlow: boolean;
  /** Il pennello che disegna la scia dei tagli veri. */
  ink(): InkSlash | null;
  /** Una mano sta già toccando il palco: la dimostrazione si toglie di mezzo. */
  isBusy(): boolean;
}

/**
 * «Taglia per cambiare progetto»: una linea tratteggiata sul vuoto accanto all'oggetto, e il taglierino che la percorre con lo stesso inchiostro del gesto vero.
 * Non prende il puntatore: ci si taglia sopra. Per chi non la vede il menu e l'elenco dei comandi dicono già tutto.
 */
export function CutHint({ isSlow, ink, isBusy }: CutHintProps) {
  const note = useRef<HTMLDivElement>(null);
  const line = useRef<SVGSVGElement>(null);
  const blade = useRef<SVGSVGElement>(null);
  const latest = useRef({ ink, isBusy });
  /** La frase è ancora quella con cui la nota si è stampata. */
  const [isFresh, setFresh] = useState(true);
  if (isSlow && isFresh) setFresh(false);

  useLayoutEffect(() => {
    latest.current = { ink, isBusy };
  });

  // Sta sopra la presentazione, a filo del suo bordo, e arriva fino al margine della pagina.
  useLayoutEffect(() => {
    const element = note.current!;
    return watchSpace(element, () => {
      const gap = hubGap();
      if (!gap) return;
      element.style.setProperty('--x', `${gap.brief.edge}px`);
      element.style.setProperty('--y', `${gap.brief.top}px`);
    });
  }, []);

  useLayoutEffect(() => {
    if (isShown || detectCapabilities().reducedMotion) return;
    let frame = 0;
    let start = 0;
    const cutter = blade.current!;
    // Arriva col gesto, dal margine della pagina.
    cutter.style.visibility = 'hidden';
    const rest = (): void => {
      cutter.style.translate = cutter.style.visibility = '';
    };
    const run = (now: number): void => {
      const brush = latest.current.ink();
      if (!brush || latest.current.isBusy()) {
        rest();
        return;
      }
      const { right, top, bottom, width } = line.current!.getBoundingClientRect();
      if (start === 0) {
        start = now;
        brush.begin(right, top, now);
        cutter.style.visibility = '';
      }
      const t = Math.min(1, (now - start) / PASS.length);
      // Parte svelto e frena alla fine, come un polso.
      const along = 1 - (1 - t) ** 3;
      brush.add(right - width * along, top + (bottom - top) * along, now);
      cutter.style.translate = `${line.current!.clientWidth * (1 - along)}px`;
      if (t < 1) frame = requestAnimationFrame(run);
      else {
        isShown = true;
        rest();
      }
    };
    const timer = setTimeout(() => {
      frame = requestAnimationFrame(run);
    }, PASS.wait);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      rest();
    };
  }, []);

  return (
    <div ref={note} className="cut-hint" data-fresh={isFresh} aria-hidden="true">
      <p key={String(isSlow)}>
        {isSlow ? 'Più veloce, in un colpo solo' : 'Taglia per cambiare progetto'}
        <span>
          <kbd>←</kbd>
          <kbd>→</kbd>
        </span>
      </p>
      <div>
        <svg ref={line} className="cut-line">
          <line x2="100%" y1="50%" y2="50%" />
          <line x2="100%" y1="50%" y2="50%" />
        </svg>
        {/* Lo stesso taglierino che si ha in mano sul vuoto: scripts/build-cursors.mjs. */}
        <svg ref={blade} className="cut-blade" viewBox="0 0 40 40">
          <path d="M4 4 14.500 9.500 11 17Z" />
          <path d="M12.400 9.200 17.600 7 34 23.400a4.600 4.600 0 0 1-6.600 6.600L9.800 14Z" />
          <path d="m15.400 11.600 4 4M25 21.200l4 4M28.200 18l-6.400 6.400" />
        </svg>
      </div>
    </div>
  );
}
