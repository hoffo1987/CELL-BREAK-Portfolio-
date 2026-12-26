import './panel.css';
import './carta.css';
import './parti.css';
import './visore.css';
import { type RefObject, type UIEvent, useEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../../capabilities/detectCapabilities';
import type { ProjectShot } from '../../types/project';
import { useShotViewer } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { Tape, type TapeState } from './Nastro';
import { pieceCue } from './posta';
import { Mark, Quantity, Wave } from './Segni';
import { Rooms } from './Stanze';

/** Aprendo una schermata la carta della stanza prende la stessa forma: l'accesso è il vortice, cioè il riposo. */
const SHOT_PLACES = ['', 'podio', 'righe', 'libro'];

/** IL CIRCUITO: la scheda è un rotolo di carta teso tra due rulli; ciò che succede lo stampa la telescrivente. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const root = useRef<HTMLDivElement>(null);
  const pieces = useRef<HTMLElement>(null);
  const { form, ...tape } = useSignals(root);
  const { night, power, paper } = tape;
  const isLive = controls.length > 0;
  const isStill = detectCapabilities().reducedMotion;
  // Smontando il marchio il rotolo corre da solo fino ai nomi dei pezzi.
  const wasExploded = useRef(isExploded);
  useEffect(() => {
    if (isExploded && !wasExploded.current) pieces.current?.scrollIntoView({ block: 'start', behavior: isStill ? 'instant' : 'smooth' });
    wasExploded.current = isExploded;
  }, [isExploded, isStill]);

  return (
    // La carta si spegne appena arriva il buio, la notte un istante dopo: l'inchiostro deve schiarirsi insieme alla carta.
    <div ref={root} className="ci" data-notte={night || power === 1} data-buio={power === 1}>
      <div className="ci-window" data-window />
      <ExitButton dispatch={dispatch} className="ci-exit">
        Esci
      </ExitButton>

      <div className="ci-desk">
        <Tape status={project.status} isApart={isExploded && isLive} {...tape} />
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>

      <div className="ci-roll">
        <div className="ci-sheet" data-scroll tabIndex={-1} onScroll={wind}>
          <article className="ci-paper">
            <header className="ci-title">
              <Mark />
              <h2>{wordmark(project.title)}</h2>
              <p>{project.kind}</p>
            </header>
            <p className="ci-lede">{project.summary}</p>

            <dl className="ci-facts" data-reveal>
              {project.facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>
                    {fact.value}
                    <Quantity value={fact.value} />
                  </dd>
                </div>
              ))}
            </dl>

            <Shots shots={project.shots} />

            <section>
              <Wave emotion="riconosco" />
              <h3>Dentro il sito</h3>
              <Rooms project={project} isLive={isLive} form={form} paper={paper} isLit={power === 2} />
            </section>

            <section ref={pieces} className="ci-pieces" data-shot="pezzi">
              <h3>I pezzi</h3>
              <dl data-reveal>
                {project.explodedCallouts.map((piece) => (
                  <div key={piece.partId} data-cue={pieceCue(piece.partId)}>
                    <dt>
                      <button type="button">
                        <Mark only={piece.partId} />
                        {piece.label}
                      </button>
                    </dt>
                    <dd>{piece.detail}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section data-shot="libro">
              <Wave emotion="ridere" />
              <h3>Com'è andata</h3>
              <div className="ci-notebook ci-wide" data-reveal>
                {project.stories.map((story) => (
                  <p key={story}>{story}</p>
                ))}
                <p className="ci-aside">{project.aside}</p>
              </div>
            </section>

            <section data-shot="retro">
              <Wave emotion="bellissima" />
              <h3>Chi ha fatto cosa</h3>
              <dl className="ci-credits" data-reveal>
                {project.credits.map((credit) => (
                  <div key={credit.who}>
                    <dt>{credit.who}</dt>
                    <dd>{credit.did}</dd>
                  </div>
                ))}
              </dl>
              <p className="ci-stack">Fatto con {project.stack.join(', ')}.</p>
              <p className="ci-stack">{project.period}.</p>
            </section>

            <section data-shot="">
              <Wave emotion="commosso" />
              <h3>Cosa manca</h3>
              <ul className="ci-limits" data-reveal>
                {project.limits.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
              <Links project={project} />
            </section>
            {ask}
            <Pager project={project} dispatch={dispatch} />
          </article>
        </div>
        <div className="ci-roller" aria-hidden="true" />
        <div className="ci-roller ci-roller-low" aria-hidden="true" />
      </div>
    </div>
  );
}

/** I rulli girano davvero mentre la carta scorre, e la carta passa da quello di sotto a quello di sopra: uno ingrossa e l'altro si assottiglia. */
function wind({ currentTarget: { scrollTop, scrollHeight, clientHeight, parentElement } }: UIEvent<HTMLElement>): void {
  const done = scrollTop / Math.max(1, scrollHeight - clientHeight);
  parentElement!.querySelectorAll<HTMLElement>(':scope > .ci-roller').forEach((roller, i) => {
    roller.style.setProperty('--giro', `${-scrollTop}px`);
    roller.style.setProperty('--carta', (i === 0 ? done : 1 - done).toFixed(3));
  });
}

/** Nel marchio il nome è scritto così, non in maiuscolo. */
const wordmark = (title: string): string => title.toLowerCase().replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase());

interface Signals extends TapeState {
  /** La forma che la carta ha adesso, in `FORM`. */
  form: number;
}
const QUIET: Signals = { night: false, power: 0, paper: 0, form: 0, fold: 0, pushes: 0, place: 0 };

/** Legge i valori che il mondo 3D scrive su `#scheda`. */
function useSignals(root: RefObject<HTMLElement | null>): Signals {
  const [signals, setSignals] = useState(QUIET);
  useEffect(() => {
    const host = root.current?.closest<HTMLElement>('#scheda');
    if (!host) return;
    const value = (name: string): number => Math.round(Number(host.style.getPropertyValue(name)) || 0);
    const read = (): void => {
      const next: Signals = {
        night: value('--notte') > 0, power: value('--tasto'), paper: value('--foglio'),
        form: value('--forma'), fold: value('--piega'), pushes: value('--spinte'), place: value('--posto'),
      };
      setSignals((now) => ((Object.keys(next) as (keyof Signals)[]).every((key) => now[key] === next[key]) ? now : next));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(host, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [root]);
  return signals;
}

/** Le schermate vere, tagliate a strisce: una è aperta, le altre si vedono di taglio. Quella aperta, toccata, va a tutto schermo. */
function Shots({ shots }: { shots: readonly ProjectShot[] }) {
  const [open, setOpen] = useState(0);
  const view = useShotViewer();
  return (
    <figure className="ci-shots ci-wide" data-shot={SHOT_PLACES[open]}>
      <div>
        {shots.map((shot, i) => (
          <button
            key={shot.src}
            type="button"
            data-aperta={i === open}
            aria-label={i === open ? `Guarda da vicino: ${shot.alt}` : `Apri: ${shot.alt}`}
            onClick={() => (i === open ? view({ shots, index: i }) : setOpen(i))}
          >
            <img src={shot.src} width={shot.width} height={shot.height} alt="" loading="lazy" data-zoom={shot.src} />
            <span className="ci-tag">Da vicino</span>
          </button>
        ))}
      </div>
      <figcaption>{shots[open]?.alt}</figcaption>
    </figure>
  );
}
