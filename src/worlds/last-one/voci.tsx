import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import type { ProjectEntry } from '../../types/project';
import type { Nome } from './regia';
import { Due } from './stampati';

/** Il posto della scena in cui porta ogni voce, nell'ordine in cui il progetto le racconta. */
const POSTI: readonly Nome[] = ['arene', 'diretta', 'seme', 'memoria', 'ruoli', 'festa', 'senza3d'];
/** Dove cade l'occhio nella scheda: la stessa quota di `reading.ts`. */
const OCCHIO = 0.4;
/** Quanto prima dell'arrivo della camera si gira la lastra, in frazioni di passo. */
const ANTICIPO = 0.32;

/**
 * Le voci come il menu del gioco. L'elenco si ferma e la lettura gira le lastre una alla volta: a ognuna la camera è già altrove.
 * Toccandone una ci si va dritti. `aperte` = senza scena da visitare restano tutte girate, una sotto l'altra.
 */
export function Voci({ voci, aperte }: { voci: ProjectEntry['features']; aperte: boolean }) {
  const lista = useRef<HTMLElement>(null);
  const [quale, setQuale] = useState(0);
  /** Dove sta andando uno scorrimento chiesto da un tocco: strada facendo le altre lastre restano ferme. */
  const meta = useRef<number | null>(null);
  /** Dove comincia l'elenco e quanto è lungo un passo. Si misura quando il foglio cambia forma: a ogni scorrimento costerebbe un'impaginazione. */
  const misure = useRef({ base: 0, passo: 1 });

  // Di layout: chiudendo la scheda l'osservatore deve tacere nello stesso istante in cui l'elenco sparisce.
  useLayoutEffect(() => {
    const elenco = lista.current;
    const scorre = elenco?.closest<HTMLElement>('[data-scroll]');
    if (!elenco || !scorre || aperte) return;
    const leggi = (): void => {
      const { base, passo } = misure.current;
      const ora = Math.min(POSTI.length - 1, Math.max(0, Math.floor((scorre.scrollTop - base) / passo + ANTICIPO)));
      if (meta.current !== null && meta.current !== ora) return;
      meta.current = null;
      setQuale(ora);
    };
    const libera = (): void => void (meta.current = null);
    const occhio = new ResizeObserver(() => {
      misure.current = misura(elenco, scorre);
      leggi();
    });
    occhio.observe(scorre);
    occhio.observe(scorre.firstElementChild!);
    const stop = new AbortController();
    const { signal } = stop;
    scorre.addEventListener('scroll', leggi, { passive: true, signal });
    for (const gesto of ['wheel', 'touchmove', 'keydown'] as const) scorre.addEventListener(gesto, libera, { passive: true, signal });
    return () => {
      stop.abort();
      occhio.disconnect();
    };
  }, [aperte]);

  const vai = (i: number): void => {
    const scorre = lista.current!.closest<HTMLElement>('[data-scroll]')!;
    const { base, passo } = misure.current;
    // Con l'elenco già fermo il salto non si vede: si gira la lastra e basta.
    const isFermo = scorre.scrollTop >= base - passo * ANTICIPO && scorre.scrollTop <= base + passo * (POSTI.length - 1 + ANTICIPO);
    meta.current = i;
    setQuale(i);
    scorre.scrollTo({ top: base + passo * i, behavior: isFermo ? 'instant' : 'smooth' });
  };

  if (aperte) {
    return (
      <section className="lo-voci" data-aperte aria-label="Cosa c'è dentro">
        <ol>
          {voci.map(({ title, text }, i) => (
            <li key={title} className="lo-voce" data-shot={POSTI[i]}>
              <h3>
                <Due>{title}</Due>
              </h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>
    );
  }
  return (
    <section ref={lista} className="lo-voci" aria-label="Cosa c'è dentro" style={{ '--quante': voci.length, '--quale': quale } as CSSProperties}>
      {POSTI.map((posto, i) => (
        <i key={posto} data-shot={posto} style={{ '--i': i } as CSSProperties} />
      ))}
      <ol>
        {voci.map(({ title, text }, i) => (
          <li key={title} className="lo-voce" data-girata={i === quale} data-dopo={i > quale} style={{ '--i': i } as CSSProperties}>
            <h3>
              <button type="button" aria-expanded={i === quale} aria-controls={`lo-voce-${i}`} onClick={() => vai(i)}>
                <Due>{title}</Due>
              </button>
            </h3>
            <div id={`lo-voce-${i}`} className="lo-lastra">
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Lo scorrimento a cui la prima voce è arrivata, e quello tra una voce e l'altra. */
function misura(lista: HTMLElement, scorre: HTMLElement): { base: number; passo: number } {
  const [primo, secondo] = Array.from(lista.querySelectorAll('[data-shot]'), (posto) => posto.getBoundingClientRect().top) as [number, number];
  const base = primo - scorre.getBoundingClientRect().top + scorre.scrollTop - scorre.clientHeight * OCCHIO;
  return { base, passo: Math.max(1, secondo - primo) };
}
