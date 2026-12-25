import './panel.css';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';

/**
 * SOLARIS FRACTA: la scheda è il Cantario del gioco, il libro che tiene i ricordi. Sopra c'è l'Ordito, la fila di otto
 * caselle dei turni, che qui porta da una sezione all'altra; l'ultima resta buia, come nel gioco.
 */

/** Nel gioco il testo incastonato perde due parole ogni 60 millisecondi, a partire dalla fine. */
const EMBER_MS = 60;

type Kind = 'eroe' | 'ricordo' | 'buio';
const CELLS: readonly { id: string; label: string; name: string; kind: Kind }[] = [
  { id: 'gioco', label: 'Gioco', name: 'Il gioco', kind: 'eroe' },
  { id: 'regole', label: 'Regole', name: 'Come si gioca', kind: 'eroe' },
  { id: 'vedute', label: 'Vedute', name: 'Dal gioco vero', kind: 'eroe' },
  { id: 'ricordo-1', label: '1°', name: '1° ricordo', kind: 'ricordo' },
  { id: 'ricordo-2', label: '2°', name: '2° ricordo', kind: 'ricordo' },
  { id: 'ricordo-3', label: '3°', name: '3° ricordo', kind: 'ricordo' },
  { id: 'autori', label: 'Autori', name: 'Riconoscimenti', kind: 'eroe' },
  { id: 'manca', label: 'Manca', name: 'Ciò che manca', kind: 'buio' },
];

/** Un ricordo bruciato dà la sua nota alle campane. Il terzo suona Mi, Sol e La di fila: da sola la campana del La può essere ancora muta. */
const NOTES = [
  { name: 'Mi', control: 'mi' },
  { name: 'Sol', control: 'sol' },
  { name: 'La', control: 'tema' },
] as const;

export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(CELLS[0]!.id);
  const [burnt, setBurnt] = useState<readonly number[]>([]);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const find = (): void => {
      const line = root.getBoundingClientRect().top + root.clientHeight * 0.36;
      const isAtEnd = root.scrollTop + root.clientHeight > root.scrollHeight - 8;
      const reached = CELLS.filter(({ id }) => (root.querySelector(`#sf-${id}`)?.getBoundingClientRect().top ?? Infinity) < line);
      setCurrent((isAtEnd ? CELLS.at(-1) : (reached.at(-1) ?? CELLS[0]))!.id);
    };
    root.addEventListener('scroll', find, { passive: true });
    return () => root.removeEventListener('scroll', find);
  }, []);

  // Smontando l'oggetto si legge cosa sono i pezzi; ricomponendolo si torna al punto di prima.
  const place = useRef(0);
  useEffect(() => {
    const root = scroller.current;
    if (!root || !isExploded) return;
    place.current = root.scrollTop;
    root.scrollTo(0, 0);
    return () => root.scrollTo(0, place.current);
  }, [isExploded]);

  const goTo = (id: string): void => {
    const target = scroller.current?.querySelector<HTMLElement>(`#sf-${id}`);
    target?.scrollIntoView({ behavior: isCalm() ? 'auto' : 'smooth', block: 'start' });
    target?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
  };

  return (
    <>
      <div className="sf-window" data-window />

      <div className="sf-top">
        <ExitButton dispatch={dispatch} className="sf-exit">
          Esci
        </ExitButton>
        <nav className="sf-ordito" aria-label="Sezioni">
          <ol>
            {CELLS.map((cell, i) => (
              <li key={cell.id}>
                <button
                  type="button"
                  data-kind={cell.kind}
                  data-burnt={burnt.includes(i - 3) || undefined}
                  title={cell.name}
                  aria-current={current === cell.id ? 'true' : undefined}
                  onClick={() => goTo(cell.id)}
                >
                  {cell.kind === 'ricordo' ? (
                    <>
                      <span aria-hidden="true">{cell.label}</span>
                      <span className="visually-hidden">{cell.name}</span>
                    </>
                  ) : (
                    cell.label
                  )}
                </button>
              </li>
            ))}
          </ol>
        </nav>
      </div>

      <div className="sf-book">
        <div className="sf-pages" ref={scroller} data-scroll tabIndex={-1}>
          {isExploded && (
            <section className="sf-parts" aria-labelledby="sf-pezzi">
              <h3 id="sf-pezzi">I pezzi</h3>
              <dl>
                {project.explodedCallouts.map((part) => (
                  <div key={part.partId}>
                    <dt>{part.label}</dt>
                    <dd>{part.detail}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <section id="sf-gioco" className="sf-cover">
            <h2>{project.title}</h2>
            <p className="sf-kind">
              {project.kind}, {project.period}
            </p>
            <p className="sf-prose">{project.summary}</p>
            <dl className="sf-table">
              {project.facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
              <div>
                <dt>Stato</dt>
                <dd>{project.status}</dd>
              </div>
            </dl>
          </section>

          <section id="sf-regole">
            <h3 tabIndex={-1}>Come si gioca</h3>
            <dl className="sf-rules">
              {project.features.map((feature) => (
                <div key={feature.title}>
                  <dt>{feature.title}</dt>
                  <dd>{feature.text}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section id="sf-vedute">
            <h3 tabIndex={-1}>Dal gioco vero</h3>
            {project.shots.map((shot, i) => (
              <figure key={shot.src}>
                <ShotImage shots={project.shots} index={i} />
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </section>

          {NOTES.map((note, i) => (
            <Memory
              key={note.name}
              id={`sf-ricordo-${i + 1}`}
              story={project.stories[i]!}
              note={note.name}
              isLive={controls.length > 0}
              onBurn={() => {
                setBurnt((all) => [...all, i]);
                dispatch({ type: 'control', id: note.control, phase: 'down' });
              }}
              onRecover={() => setBurnt((all) => all.filter((n) => n !== i))}
            />
          ))}

          <section id="sf-autori">
            <h3 tabIndex={-1}>Riconoscimenti</h3>
            <dl className="sf-table">
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
              <div>
                <dt>Strumenti</dt>
                <dd>{project.stack.join(', ')}</dd>
              </div>
            </dl>
            <Links project={project} />
          </section>

          <section id="sf-manca" className="sf-dark">
            <h3 tabIndex={-1}>Ciò che manca</h3>
            <ul>
              {project.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
            <p className="sf-aside">{project.aside}</p>
          </section>

          {ask}
          <Pager project={project} dispatch={dispatch} />
        </div>
      </div>

      <div className="sf-commands">
        {controls.length > 0 && <p>{project.interactiveHint}</p>}
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}

const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

interface MemoryProps {
  id: string;
  /** La prima frase è il titolo: è tutto ciò che resta dopo il fuoco. */
  story: string;
  note: string;
  /** Senza 3D le campane non suonano. */
  isLive: boolean;
  onBurn(): void;
  onRecover(): void;
}

function Memory({ id, story, note, isLive, onBurn, onRecover }: MemoryProps) {
  const cut = story.indexOf('. ');
  const title = story.slice(0, cut);
  const words = story.slice(cut + 2).split(' ');
  const [fate, setFate] = useState<'aperto' | 'custodito' | 'brucia' | 'bruciato'>('aperto');
  const [left, setLeft] = useState(words.length);
  const recover = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (fate !== 'brucia') return;
    // Si misura sull'orologio, come nel gioco: se la pagina rallenta spariscono più parole per volta.
    const start = performance.now();
    const duration = EMBER_MS * Math.ceil(words.length / 2);
    const timer = setInterval(() => {
      const done = Math.min(1, (performance.now() - start) / duration);
      setLeft(Math.ceil(words.length * (1 - done)));
      if (done === 1) setFate('bruciato');
    }, EMBER_MS);
    return () => clearInterval(timer);
  }, [fate, words.length]);
  useEffect(() => {
    if (fate === 'bruciato') recover.current?.focus({ preventScroll: true });
  }, [fate]);

  const burn = (): void => {
    onBurn();
    if (isCalm()) {
      setLeft(0);
      setFate('bruciato');
    } else setFate('brucia');
  };

  let body: ReactNode;
  if (fate === 'bruciato') {
    body = (
      <>
        <p className="sf-fate">Bruciato nella campana del {note}. Ne resta il titolo.</p>
        <div className="sf-choices">
          <button
            type="button"
            ref={recover}
            onClick={() => {
              setLeft(words.length);
              setFate('aperto');
              onRecover();
              requestAnimationFrame(() => keep.current?.focus({ preventScroll: true }));
            }}
          >
            <strong>Riprendilo.</strong> Nel gioco non si può, qui sì.
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {fate === 'custodito' && <p className="sf-fate">Custodito. Resta nel Cantario.</p>}
        <p className="sf-prose" data-burning={fate === 'brucia' || undefined}>
          {words.slice(0, left).join(' ')}
        </p>
        <div className="sf-choices" inert={fate === 'brucia'}>
          <button type="button" ref={keep} aria-pressed={fate === 'custodito'} onClick={() => setFate('custodito')}>
            <strong>Custodisci.</strong> Resta nel Cantario.
          </button>
          <button type="button" onClick={burn}>
            <strong>Brucia.</strong> {isLive ? `Il testo sparisce e suona un ${note}.` : 'Il testo sparisce, resta il titolo.'}
          </button>
        </div>
      </>
    );
  }

  return (
    <article id={id} className="sf-memory" data-fate={fate}>
      <h3 tabIndex={-1}>{title}</h3>
      <div aria-live="polite" aria-busy={fate === 'brucia'}>
        {body}
      </div>
    </article>
  );
}
