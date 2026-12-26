import { type CSSProperties, type ReactNode, use, useEffect, useRef, useState } from 'react';
import { CueWord } from '../cues';
import { Controls, ExitButton, FlatContext, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { usePlace } from '../usePlace';
import './panel.css';
import './pieces.css';
import './deck.css';
import { Rules } from './Rules';
import { Screws, Showcase } from './Showcase';
import { Tally } from './Tally';

/** I divisori del cassetto, nell'ordine in cui si sfogliano. */
const TABS = ['Gioco', 'Regole', 'Numeri', 'Foto', 'Storie', 'Autori', 'Limiti'] as const;
type Tab = (typeof TABS)[number];

/** Nelle altre sale del caveau si tocca ciò che si vede, e i tasti non lo dicono. */
const GESTURES: Readonly<Record<string, string>> = {
  tavoli: 'Spingi una lampada.',
  sala: 'Gira il volantino, o tocca un cassetto.',
  muro: 'Tocca un cassetto. La scala si trascina.',
  porta: 'Gira il volantino. I fari si toccano.',
};

/** I primi due nomi hanno l'etichetta rossa e quella blu: indicandoli si accende la lastra dello stesso colore. */
const HANDS = ['rossa', 'blu'];

/** VERSUS // ARCHIVE: un cassetto dello schedario aperto a sinistra, la pulsantiera della consolle sotto le lastre. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const files = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<Tab>('Gioco');
  /** Senza 3D non si duella: il punteggio resterebbe a zero per sempre, e la pulsantiera tiene solo il tasto dei pezzi. */
  const isFlat = use(FlatContext);
  const gesture = GESTURES[usePlace(files)];

  useEffect(() => {
    const drawer = files.current;
    if (!drawer) return;
    const sections = [...drawer.querySelectorAll<HTMLElement>('[data-tab]')];
    // Il divisore alzato è quello della scheda che si sta leggendo, alla stessa altezza a cui la camera cambia inquadratura; in fondo è sempre l'ultimo.
    const follow = (): void => {
      const line = drawer.scrollTop + drawer.clientHeight * 0.4;
      const isAtEnd = drawer.scrollTop + drawer.clientHeight >= drawer.scrollHeight - 2;
      const section = isAtEnd ? sections.at(-1) : sections.findLast(({ offsetTop }) => offsetTop <= line);
      setCurrent((section?.dataset.tab as Tab | undefined) ?? 'Gioco');
    };
    drawer.addEventListener('scroll', follow, { passive: true });
    return () => drawer.removeEventListener('scroll', follow);
  }, []);

  const bring = (selector: string): void => {
    const drawer = files.current;
    const target = drawer?.querySelector<HTMLElement>(selector);
    if (!drawer || !target) return;
    // Le schede ancora da sfogliare sono fuori posto: conta dove stanno nell'impaginazione, non dove si vedono adesso.
    let top = -parseFloat(getComputedStyle(target).scrollMarginTop);
    for (let node: HTMLElement | null = target; node && node !== drawer; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
    const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    drawer.scrollTo({ top, behavior: isStill ? 'auto' : 'smooth' });
  };
  const [name, ...rest] = project.titleLines ?? [project.title];

  return (
    <>
      <div className="vs-window" data-window />
      <ExitButton dispatch={dispatch} className="vs-exit">
        <span>Esci</span>
      </ExitButton>

      <div className="vs-drawer">
        <nav className="vs-tabs" aria-label="Divisori del cassetto">
          {TABS.map((tab, i) => (
            <button
              key={tab}
              type="button"
              aria-current={tab === current || undefined}
              style={{ '--i': i } as CSSProperties}
              onClick={() => bring(i === 0 ? '.vs-plaque' : `[data-tab="${tab}"]`)}
            >
              <span>{tab}</span>
            </button>
          ))}
        </nav>

        <div className="vs-files" data-scroll tabIndex={-1} ref={files}>
          <h2 className="vs-plaque" aria-label={project.title} data-cue="targa">
            <span className="vs-plate" aria-hidden="true">
              <span>{name}</span> <small>{rest.join(' ')}</small>
              <Screws />
            </span>
          </h2>

          {isExploded && (
            <section className="vs-file vs-parts" data-pieces>
              <h3>Smontata in {project.explodedCallouts.length} pezzi</h3>
              <dl>
                {project.explodedCallouts.map((part) => (
                  <div key={part.partId} data-cue={part.partId}>
                    <dt>
                      <CueWord className="vs-cue">{part.label}</CueWord>
                    </dt>
                    <dd>{part.detail}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <File tab="Gioco" shot="" className="vs-card">
            <p className="vs-kind">{project.kind}</p>
            <p className="vs-lede">{project.summary}</p>
            <dl className="vs-record">
              <div>
                <dt>Periodo</dt>
                <dd>{project.period}</dd>
              </div>
              <div>
                <dt>Stato</dt>
                <dd>{project.status}</dd>
              </div>
              {!isFlat && (
                <div>
                  <dt>Prova</dt>
                  <dd>{project.interactiveHint}</dd>
                </div>
              )}
            </dl>
          </File>

          <File tab="Regole" className="vs-board">
            <h3>Come si gioca</h3>
            <Rules features={project.features} visit={(shot) => bring(`[data-shot="${shot}"]`)} />
          </File>

          <File tab="Numeri" shot="muro" className="vs-count">
            <h3>Il tabellone</h3>
            <dl>
              {project.facts.map((fact) => (
                <Tally key={fact.label} {...fact} />
              ))}
            </dl>
          </File>

          <File tab="Foto" shot="porta" className="vs-screen">
            <h3>Dentro il Caveau 07</h3>
            <Showcase shots={project.shots} />
          </File>

          <File tab="Storie" shot="targa" className="vs-card">
            <h3>Dal registro</h3>
            {project.stories.map((story) => (
              <p key={story} className="vs-story">
                {story}
              </p>
            ))}
            <p className="vs-stamp" data-reveal>
              {project.aside}
            </p>
          </File>

          <File tab="Autori" shot="alto" className="vs-card">
            <h3>Chi ha fatto cosa</h3>
            <dl className="vs-hands">
              {project.credits.map((credit, i) => (
                <div key={credit.who} data-reveal data-cue={HANDS[i]}>
                  <dt>{HANDS[i] ? <CueWord className="vs-cue">{credit.who}</CueWord> : credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <h4>Costruito con</h4>
            <p>{project.stack.join(', ')}.</p>
          </File>

          <File tab="Limiti" shot="" className="vs-card">
            <h3>Cosa manca</h3>
            <ul className="vs-limits">
              {project.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
            <Links project={project} />
          </File>
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </div>
      </div>

      <div className={isFlat ? 'vs-deck vs-solo' : 'vs-deck'}>
        {!isFlat && <Gauge side="rossa" />}
        {gesture && !isFlat && !isExploded && (
          <p key={gesture} className="vs-gesture">
            {gesture}
          </p>
        )}
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
        {!isFlat && <Gauge side="blu" />}
      </div>
    </>
  );
}

function File({ tab, shot, className, children }: { tab: Tab; shot?: string; className: string; children: ReactNode }) {
  return (
    <section data-tab={tab} data-shot={shot} data-reveal className={`vs-file ${className}`}>
      {children}
    </section>
  );
}

const DEGREES = 15;

/** Un lato del punteggio: la lancetta sulla scala da 0 a 7 e, sotto, lo stesso numero scritto. Lo muovono i duelli della consolle. */
function Gauge({ side }: { side: 'rossa' | 'blu' }) {
  const points = usePoints(side);
  return (
    <p className="vs-gauge" data-side={side} role="status">
      <svg viewBox="0 17 120 67" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => {
          const angle = ((i - 3.5) * DEGREES * Math.PI) / 180;
          const [x, y] = [Math.sin(angle), -Math.cos(angle)];
          const isEnd = i === 0 || i === 7;
          return (
            <g key={i}>
              <path d={`M${60 + x * (isEnd ? 45 : 49)} ${78 + y * (isEnd ? 45 : 49)}L${60 + x * 57} ${78 + y * 57}`} />
              {isEnd && (
                <text x={60 + x * 66} y={78 + y * 66 + 7}>
                  {i}
                </text>
              )}
            </g>
          );
        })}
        <path className="vs-needle" d="M60 78V26" />
        <circle cx="60" cy="78" r="5" />
      </svg>
      <span>
        {side === 'rossa' ? 'Rossa' : 'Blu'} {points}
      </span>
    </p>
  );
}

/** I punti di un lato li tiene l'oggetto: la scena li scrive nel CSS della scheda, come frazione di sette. */
function usePoints(side: 'rossa' | 'blu'): number {
  const [points, setPoints] = useState(0);
  useEffect(() => {
    const sheet = document.getElementById('scheda');
    if (!sheet) return;
    const read = (): void => setPoints(Math.round(Number(sheet.style.getPropertyValue(`--${side}`)) * 7));
    read();
    const observer = new MutationObserver(read);
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [side]);
  return points;
}
