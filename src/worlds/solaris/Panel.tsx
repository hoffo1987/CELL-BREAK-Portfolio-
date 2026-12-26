import './panel.css';
import './menu.css';
import './viewer.css';
import { useEffect, useRef, useState } from 'react';
import { ShotImage } from '../Lightbox';
import { ControlButton, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { type Fate, isCalm, Memory } from './Memory';
import { MinuteBar, TestField } from './Numeri';
import { Cued, type Cues } from './Parole';

/**
 * SOLARIS FRACTA: la scheda è il menu del gioco, una finestra per ogni posto del ponte. Sopra c'è l'Ordito, la fila di otto
 * caselle dei turni, che qui porta da una sezione all'altra; l'ultima resta buia, come nel gioco.
 */

type Kind = 'eroe' | 'ricordo' | 'buio';
const CELLS: readonly { id: string; label: string; name: string; kind: Kind }[] = [
  { id: 'gioco', label: 'Gioco', name: 'Il gioco', kind: 'eroe' },
  { id: 'regole', label: 'Regole', name: 'Come si gioca', kind: 'eroe' },
  { id: 'vedute', label: 'Vedute', name: 'Dal gioco vero', kind: 'eroe' },
  { id: 'ricordo-1', label: 'Minuti', name: 'I venti minuti che non tornavano', kind: 'ricordo' },
  { id: 'ricordo-2', label: 'Riga', name: 'La riga che si poteva togliere', kind: 'ricordo' },
  { id: 'ricordo-3', label: 'Parole', name: 'Le parole degli altri', kind: 'ricordo' },
  { id: 'autori', label: 'Autori', name: 'Riconoscimenti', kind: 'eroe' },
  { id: 'manca', label: 'Manca', name: 'Ciò che manca', kind: 'buio' },
];
const FIRST_MEMORY = 3;
/** Dove si ferma una finestra chiamata dall'Ordito, in altezze della parte che scorre. */
const EYES = 0.3;

/** Le regole che hanno un posto sul ponte: dove sta la camera, e che cosa indicano le parole. Le altre restano con «Come si gioca». */
const PLACES: Readonly<Record<string, { shot: string; cues: Cues }>> = {
  'Custodisci o Incastona': { shot: 'libro', cues: { 'ricordo custodito': 'custodito', brucia: 'brucia' } },
  "L'Ordito": { shot: 'ordito', cues: { 'come cambia la fila': 'fila' } },
  'Il ponte': { shot: 'ponte', cues: { '44 metri': 'metri', 'sette campane': 'campane', 'otto lanterne': 'lanterne', 'una torre': 'torre' } },
  'Il Campanaro Sordo': { shot: 'campanaro', cues: { 'lo scudo': 'scudo' } },
};

/** Un ricordo bruciato dà la sua nota alle campane. Il terzo suona Mi, Sol e La di fila: da sola la campana del La può essere ancora muta. */
const MEMORIES: readonly { note: string; control: string; shot: string; cues: Cues }[] = [
  { note: 'Mi', control: 'mi', shot: 'minuti', cues: { 'ciò che sfora': 'sfora' } },
  { note: 'Sol', control: 'sol', shot: 'riga', cues: { 'una riga del codice': 'riga' } },
  { note: 'La', control: 'tema', shot: 'parole', cues: { cantomeccanica: 'cantomeccanica', Controcanto: 'controcanto', Cadenza: 'cadenza' } },
];
const CREDIT_CUES: Cues = { 'quella delle campane': 'campane' };

/** «339, due segnati «da fare»» e «dei venti minuti previsti se ne giocano circa cinque», in cifre per i disegni. */
const TESTS = { label: 'Test automatici', open: 2 };
const MINUTES = { planned: 20, played: 5 };

export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [place, setPlace] = useState('');
  const [fates, setFates] = useState<Readonly<Record<number, Fate>>>({});

  // La finestra che si sta leggendo ha la cornice d'oro, e l'Ordito dice a che punto si è.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const find = (): void => {
      const line = root.getBoundingClientRect().top + root.clientHeight * 0.4;
      const isAtEnd = root.scrollTop + root.clientHeight > root.scrollHeight - 8;
      const isReached = (element: Element | null): boolean => (element?.getBoundingClientRect().top ?? Infinity) < line;
      const windows = [...root.querySelectorAll<HTMLElement>('.sf-win')];
      const active = windows.findLast(isReached) ?? windows[0];
      for (const it of windows) it.toggleAttribute('data-active', it === active);
      setPlace(active?.dataset.shot ?? '');
      setCurrent(isAtEnd ? CELLS.length - 1 : Math.max(0, CELLS.findLastIndex(({ id }) => isReached(root.querySelector(`#sf-${id}`)))));
    };
    find();
    root.addEventListener('scroll', find, { passive: true });
    return () => root.removeEventListener('scroll', find);
  }, [isExploded]);

  // Smontando l'oggetto si legge cosa sono i pezzi; ricomponendolo si torna al punto di prima.
  const reading = useRef(0);
  useEffect(() => {
    const root = scroller.current;
    if (!root || !isExploded) return;
    reading.current = root.scrollTop;
    root.scrollTo(0, 0);
    return () => root.scrollTo(0, reading.current);
  }, [isExploded]);

  /** Porta una finestra all'altezza degli occhi, più su solo se non ci sta: in cima, la scena sarebbe già quella della finestra dopo. */
  const goTo = (id: string): void => {
    const root = scroller.current;
    const target = root?.querySelector<HTMLElement>(`#sf-${id}`);
    const win = target?.classList.contains('sf-win') ? target : target?.querySelector<HTMLElement>('.sf-win');
    if (!root || !win) return;
    const { top, height } = win.getBoundingClientRect();
    const edge = parseFloat(getComputedStyle(root).scrollPaddingTop);
    const above = Math.max(edge, Math.min(root.clientHeight * EYES, root.clientHeight - height - edge));
    root.scrollTo({ top: root.scrollTop + top - root.getBoundingClientRect().top - above, behavior: isCalm() ? 'auto' : 'smooth' });
    win.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
  };

  const rules = project.features.filter(({ title }) => !PLACES[title]);

  return (
    <>
      <div className="sf-window" data-window />

      <div className="sf-top">
        <ExitButton dispatch={dispatch} className="sf-exit">
          Esci
        </ExitButton>
        <nav className="sf-ordito" aria-label="Sezioni" data-wave={place === 'ordito' || undefined}>
          <ol>
            {CELLS.map((cell, i) => (
              <li key={cell.id} style={{ '--n': i } as React.CSSProperties}>
                <button
                  type="button"
                  data-kind={cell.kind}
                  data-fate={fates[i - FIRST_MEMORY]}
                  title={cell.name}
                  aria-current={current === i ? 'true' : undefined}
                  onClick={() => goTo(cell.id)}
                >
                  {cell.label}
                </button>
              </li>
            ))}
          </ol>
          <span className="sf-cursor" aria-hidden="true" style={{ '--n': current } as React.CSSProperties} />
        </nav>
      </div>

      <div className="sf-pages" ref={scroller} data-scroll tabIndex={-1}>
        {isExploded && (
          <section className="sf-win sf-parts" aria-labelledby="sf-pezzi">
            <h3 id="sf-pezzi">I pezzi</h3>
            <dl>
              {project.explodedCallouts.map((part) => (
                <div key={part.partId} data-cue={`pezzo-${part.partId}`}>
                  <dt>{part.label}</dt>
                  <dd>{part.detail}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section id="sf-gioco" className="sf-win sf-cover" data-shot="" data-reveal>
          <h2>{project.title}</h2>
          <p className="sf-kind">
            {project.kind}, {project.period}
          </p>
          <p className="sf-prose">{project.summary}</p>
          <dl className="sf-status">
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
                {fact.label === TESTS.label && (
                  <dd className="sf-drawing">
                    <TestField count={Number.parseInt(fact.value)} open={TESTS.open} />
                  </dd>
                )}
              </div>
            ))}
            <div>
              <dt>Stato</dt>
              <dd>{project.status}</dd>
            </div>
          </dl>
        </section>

        <section id="sf-regole" className="sf-row" aria-labelledby="sf-come">
          <div className="sf-win" data-shot="note" data-reveal>
            <h3 id="sf-come" tabIndex={-1}>
              Come si gioca
            </h3>
            <dl className="sf-rules">
              {rules.map((feature) => (
                <div key={feature.title}>
                  <dt>{feature.title}</dt>
                  <dd>{feature.text}</dd>
                </div>
              ))}
            </dl>
          </div>
          <dl className="sf-row">
            {project.features.map(({ title, text }) => {
              const spot = PLACES[title];
              return (
                spot && (
                  <div key={title} className="sf-win sf-rule" data-shot={spot.shot} data-reveal>
                    <dt>{title}</dt>
                    <dd>
                      <Cued text={text} cues={spot.cues} />
                    </dd>
                  </div>
                )
              );
            })}
          </dl>
        </section>

        <section id="sf-vedute" className="sf-win" data-shot="sotto" data-reveal>
          <h3 tabIndex={-1}>Dal gioco vero</h3>
          {project.shots.map((shot, i) => (
            <figure key={shot.src}>
              <ShotImage shots={project.shots} index={i} />
              <figcaption>{shot.alt}</figcaption>
            </figure>
          ))}
        </section>

        {MEMORIES.map(({ note, control, shot, cues }, i) => (
          <Memory
            key={note}
            id={`sf-ricordo-${i + 1}`}
            shot={shot}
            story={project.stories[i]!}
            cues={cues}
            note={note}
            isLive={controls.length > 0}
            onFate={(fate) => {
              setFates((all) => ({ ...all, [i]: fate }));
              if (fate === 'brucia' || fate === 'bruciato') dispatch({ type: 'control', id: control, phase: 'down' });
            }}
          />
        ))}

        <section id="sf-autori" className="sf-win" data-shot="voltati" data-reveal>
          <h3 tabIndex={-1}>Riconoscimenti</h3>
          <dl className="sf-credits">
            {project.credits.map((credit) => (
              <div key={credit.who}>
                <dt>{credit.who}</dt>
                <dd>
                  <Cued text={credit.did} cues={CREDIT_CUES} />
                </dd>
              </div>
            ))}
            <div>
              <dt>Strumenti</dt>
              <dd>{project.stack.join(', ')}</dd>
            </div>
          </dl>
          <Links project={project} />
        </section>

        <section id="sf-manca" className="sf-win sf-dark" data-shot="manca" data-reveal>
          <h3 tabIndex={-1}>Ciò che manca</h3>
          <MinuteBar {...MINUTES} />
          <p className="sf-aside">{project.aside}</p>
          <ul>
            {project.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </section>

        <div className="sf-win sf-end" data-shot="" data-reveal>
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </div>
      </div>

      {/* Le stesse voci dei comandi comuni: qui ognuna indica anche la campana che suona. */}
      <div className="sf-commands">
        {controls.length > 0 && (
          <p>
            <span>{project.interactiveHint}</span> <span>Ora tira la fune: la campana suona il La.</span>
          </p>
        )}
        <div className="w-controls">
          {controls.map((control) => (
            <span key={control.id} data-cue={control.id}>
              <ControlButton control={control} dispatch={dispatch} className="w-key" />
            </span>
          ))}
          <button type="button" className="w-key" aria-pressed={isExploded} onClick={() => dispatch({ type: 'explode' })}>
            {isExploded ? 'Ricomponi' : 'Smonta'}
          </button>
        </div>
      </div>
    </>
  );
}
