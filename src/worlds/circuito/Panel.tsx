import './panel.css';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { ProjectShot } from '../../types/project';
import { useShotViewer } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { type Emotion, wavePath } from './onde';

/** IL CIRCUITO: la scheda è un rotolo di carta teso tra due rulli; gli eventi li stampa la telescrivente. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const root = useRef<HTMLDivElement>(null);
  const rollers = useRef<HTMLDivElement>(null);
  const pieces = useRef<HTMLElement>(null);
  const { night, form, pushes } = useSignals(root);
  // Smontando il marchio il rotolo corre da solo fino ai nomi dei pezzi.
  const wasExploded = useRef(isExploded);
  useEffect(() => {
    if (isExploded && !wasExploded.current) {
      const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
      pieces.current?.scrollIntoView({ block: 'start', behavior: isStill ? 'instant' : 'smooth' });
    }
    wasExploded.current = isExploded;
  }, [isExploded]);

  return (
    <div ref={root} className="ci" data-notte={night}>
      <div className="ci-window" data-window />
      <ExitButton dispatch={dispatch} className="ci-exit">
        Esci
      </ExitButton>

      <div className="ci-desk">
        <Telex idle={project.status} night={night} form={form} pushes={pushes} />
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>

      <div ref={rollers} className="ci-roll">
        <div className="ci-roller" aria-hidden="true" />
        <div
          className="ci-sheet"
          data-scroll
          tabIndex={-1}
          // I rulli girano davvero mentre la carta scorre.
          onScroll={(event) => rollers.current?.style.setProperty('--giro', `${-event.currentTarget.scrollTop}px`)}
        >
          <article className="ci-paper">
            <header className="ci-title">
              <Mark />
              <h2>{wordmark(project.title)}</h2>
              <p>{project.kind}</p>
            </header>
            <p className="ci-lede">{project.summary}</p>

            <dl className="ci-facts">
              {project.facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>

            <Strips shots={project.shots} />

            <section>
              <Wave emotion="riconosco" />
              <h3>Dentro il sito</h3>
              <dl className="ci-features">
                {project.features.map((feature) => (
                  <div key={feature.title}>
                    <dt>{feature.title}</dt>
                    <dd>{feature.text}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section ref={pieces} className="ci-pieces">
              <h3>I pezzi</h3>
              <dl>
                {project.explodedCallouts.map((piece) => (
                  <div key={piece.partId}>
                    <dt>
                      <Mark only={piece.partId} />
                      {piece.label}
                    </dt>
                    <dd>{piece.detail}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section>
              <Wave emotion="ridere" />
              <h3>Com'è andata</h3>
              <div className="ci-notebook">
                {project.stories.map((story) => (
                  <p key={story}>{story}</p>
                ))}
                <p className="ci-aside">{project.aside}</p>
              </div>
            </section>

            <section>
              <Wave emotion="bellissima" />
              <h3>Chi ha fatto cosa</h3>
              <dl className="ci-credits">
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

            <section>
              <Wave emotion="commosso" />
              <h3>Cosa manca</h3>
              <ul className="ci-limits">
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
        <div className="ci-roller ci-roller-low" aria-hidden="true" />
      </div>
    </div>
  );
}

/** Nel marchio il nome è scritto così, non in maiuscolo. */
const wordmark = (title: string): string => title.toLowerCase().replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase());

/** Legge i valori che il mondo 3D scrive su `#scheda`. */
function useSignals(root: RefObject<HTMLElement | null>): { night: boolean; form: number; pushes: number } {
  const [signals, setSignals] = useState({ night: false, form: 0, pushes: 0 });
  useEffect(() => {
    const host = root.current?.closest<HTMLElement>('#scheda');
    if (!host) return;
    const read = (): void => {
      const value = (name: string): number => Number(host.style.getPropertyValue(name)) || 0;
      const next = { night: value('--notte') > 0.5, form: Math.round(value('--forma')), pushes: Math.round(value('--spinte')) };
      setSignals((now) => (now.night === next.night && now.form === next.form && now.pushes === next.pushes ? now : next));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(host, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [root]);
  return signals;
}

const FORM_NAMES = ['vortice', 'coccarda', 'stelle filanti'];
const TAPE_HOLD = 5200;

/** Il nastro della telescrivente: stampa ciò che succede all'oggetto, poi torna allo stato del progetto. */
function Telex({ idle, night, form, pushes }: { idle: string; night: boolean; form: number; pushes: number }) {
  const rest = { command: 'circuito', answer: idle };
  const [event, setEvent] = useState<typeof rest | null>(null);
  const seen = useRef({ night, form, pushes });
  useEffect(() => {
    const before = seen.current;
    seen.current = { night, form, pushes };
    let next: typeof rest | null = null;
    if (pushes > before.pushes) next = { command: 'gira --logo', answer: `${pushes} ${pushes === 1 ? 'spinta' : 'spinte'}, la corrente accelera` };
    else if (form !== before.form) next = { command: 'piega --carta', answer: FORM_NAMES[form] ?? '' };
    else if (night !== before.night) next = { command: 'luce', answer: night ? 'notte, passa la corrente' : 'giorno' };
    if (!next) return;
    setEvent(next);
    const timer = setTimeout(() => setEvent(null), TAPE_HOLD);
    return () => clearTimeout(timer);
  }, [night, form, pushes]);

  const { command, answer } = event ?? rest;
  const text = `${command}: ${answer}`;
  const [typed, setTyped] = useState(text.length);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTyped(text.length);
      return;
    }
    setTyped(0);
    let at = 0;
    const timer = setInterval(() => {
      at += 1;
      setTyped(at);
      if (at >= text.length) clearInterval(timer);
    }, 28);
    return () => clearInterval(timer);
  }, [text]);

  return (
    <p className="ci-tape">
      <span className="ci-hidden" role="status">
        {text}
      </span>
      <span aria-hidden="true">
        <b>{text.slice(0, Math.min(typed, command.length + 1))}</b>
        {text.slice(command.length + 1, typed)}
        <i data-fermo={typed >= text.length} />
      </span>
    </p>
  );
}

/** Le schermate vere, tagliate a strisce: una è aperta, le altre si vedono di taglio. Quella aperta, toccata, va a tutto schermo. */
function Strips({ shots }: { shots: readonly ProjectShot[] }) {
  const [open, setOpen] = useState(0);
  const view = useShotViewer();
  return (
    <figure className="ci-shots">
      <div>
        {shots.map((shot, i) => (
          <button key={shot.src} type="button" aria-pressed={i === open} aria-label={shot.alt} onClick={() => (i === open ? view({ shots, index: i }) : setOpen(i))}>
            <img src={shot.src} width={shot.width} height={shot.height} alt="" loading="lazy" data-zoom={shot.src} />
          </button>
        ))}
      </div>
      <figcaption>{shots[open]?.alt}</figcaption>
    </figure>
  );
}

/** Le quattro emozioni delle scintille sono forme d'onda: qui separano le parti del foglio. */
function Wave({ emotion }: { emotion: Emotion }) {
  return (
    <svg className="ci-wave" data-onda={emotion} viewBox="0 0 480 24" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      <path d={wavePath(emotion, 192, 12, 8)} />
      <path d="M200 12H480" />
    </svg>
  );
}

/** Il marchio, dal file SVG del sito. Con `only` si vede un pezzo solo, sulla sua piastra. */
function Mark({ only }: { only?: string }) {
  const shows = (part: string): boolean => !only || only === part;
  return (
    <svg className="ci-mark" viewBox="0 0 64 64" aria-hidden="true">
      {!only && (
        <defs>
          <linearGradient id="ci-smalto" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#22CDB7" />
            <stop offset=".5" stopColor="#0B7466" />
            <stop offset="1" stopColor="#063B36" />
          </linearGradient>
        </defs>
      )}
      {only === 'carta' ? (
        <>
          <Hoop />
          <rect x="14" y="14" width="36" height="36" rx="9.5" fill="url(#ci-smalto)" />
          <Hoop isFront />
        </>
      ) : (
        <rect width="64" height="64" rx="17" fill="url(#ci-smalto)" />
      )}
      {only === 'piastra' && <path d="M0 47H9L15 53V64M64 15H55L49 9V0" fill="none" stroke="#E39A5E" strokeWidth="2.4" />}
      {shows('c') && (
        <>
          <path d="M43.5 22.4A15 15 0 1 0 43.5 41.6" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
          <circle cx="43.5" cy="22.4" r="4.2" fill="#fff" />
        </>
      )}
      {shows('stanghetta') && (
        <>
          <path d="M31 32H47" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
          <circle cx="31" cy="32" r="3.2" fill="#fff" />
        </>
      )}
      {shows('ambra') && <circle cx="43.5" cy="41.6" r={only ? 6 : 4.2} fill="#FBBF24" stroke="#E39A5E" strokeWidth={only ? 2 : 0} />}
    </svg>
  );
}

/** Mezzo cerchio di carta col taglio di rame: dietro la piastra, o davanti. */
function Hoop({ isFront }: { isFront?: boolean }) {
  const arc = `M4 32A28 16 0 0 ${isFront ? 0 : 1} 60 32`;
  return (
    <g fill="none" transform="rotate(-14 32 32)">
      <path d={arc} stroke="#B4652A" strokeWidth="8" />
      <path d={arc} stroke={isFront ? '#FFFDF4' : '#D9D2BC'} strokeWidth="5" />
    </g>
  );
}
