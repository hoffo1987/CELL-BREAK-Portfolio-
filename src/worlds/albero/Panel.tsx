import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import './panel.css';
import './bobina.css';
import './disegni.css';
import './consolle.css';
import './visore.css';
import './schermi.css';
import { store } from '../../state/store';
import { CueWord } from '../cues';
import { ShotImage } from '../Lightbox';
import { ControlButton, ExitButton, Links, Pager, PiecesButton } from '../parts';
import { planSections } from '../reading';
import type { PanelProps } from '../types';
import { MonitorConsole } from './Console';
import { FocusAxis, ForkSun, GustFront, LeafFrames, TreeSurvey, TurnedEdges } from './Disegni';
import { Parole } from './Parole';
import { usePresa } from './presa';
import { FilmLooks, WindVoices } from './Prove';
import { FocusKey, Histogram, Readings, SunDial } from './Strumenti';

/** Le parti della scheda, sulla linea dei trenta secondi. */
const SCENES = ['Soggetto', 'Numeri', 'Foto', 'Scene', 'Note', 'Titoli'] as const;
/** Che cosa si inquadra leggendo ogni scena, e le parole che nella scena accendono qualcosa. */
const TAKES: readonly { shot: string; cues: Readonly<Record<string, string>> }[] = [
  { shot: 'fuoco', cues: { "una spiga d'avena": 'spiga', "all'ulivo": 'ulivo' } },
  { shot: 'raffica', cues: { "Un fronte d'aria vero": 'raffica' } },
  { shot: 'ulivo', cues: { 'Tronco, rami maggiori, rami': 'legno', foglie: 'foglie' } },
  { shot: 'foglie', cues: { 'fino a 48 foglie': 'raffica' } },
  { shot: 'pellicola', cues: {} },
  { shot: 'monitor', cues: { vento: 'raffica', sole: 'sole', raggi: 'raggi', apertura: 'apertura' } },
  { shot: 'vento', cues: { 'Due rumori filtrati': 'raffica' } },
];
/** Lo stesso anche nei fatti: i numeri dell'erba la fanno muovere, il diaframma si apre davvero. */
const FACT_CUES = { '120.832 steli': 'raffica', '30.000 foglie': 'foglie', 'diaframma T 2.0': 'apertura' };
/** Che cosa si può fare con le mani in ogni inquadratura: col mouse lo dice anche l'etichetta accanto al puntatore, col dito solo qui. */
const GESTURES: Readonly<Record<string, string>> = {
  erba: "Accarezza l'erba: si piega, e il fuoco segue la mano.",
  campo: 'Tocca il prato: si alza uno stormo.',
  fuoco: 'Tocca la spiga per spostare il fuoco.',
  raffica: "Trascina il sole fino all'orizzonte: viene sera.",
  ulivo: 'Tocca la chioma: parte una raffica.',
  foglie: 'Nella forca si è fermata una foglia. Toccala e vola via.',
  pellicola: 'Trascina il sole: le strisce lo seguono.',
  monitor: 'Tocca il monitor della macchina da presa: il fuoco si sposta anche lì.',
  vento: "Accarezza il prato: l'erba fruscia.",
  crepuscolo: 'Batti il ciak. Il pettirosso sulla sedia vola, se lo tocchi.',
};
const SECONDS = 30;
const FPS = 60;
/** Dove cade l'occhio, come frazione della parte che scorre. */
const EYE = 0.4;

const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Il segno sono le guide del mirino, col punto dove si tocca. */
const Gesture = ({ children }: { children: ReactNode }) => (
  <p className="al-gesto">
    <svg viewBox="0 0 18 14" aria-hidden="true">
      <path d="M1 4V1h4M13 1h4v3M17 10v3h-4M5 13H1v-3" />
      <circle cx="9" cy="7" r="1.8" />
    </svg>
    <span>{children}</span>
  </p>
);

/** L'ALBERO AL TRAMONTO: il monitor di una macchina da presa. Le bande nere del formato portano letture e comandi. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const root = useRef<HTMLDivElement>(null);
  const reel = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  const [scene, setScene] = useState(0);
  /** L'inquadratura in cui si è: a ogni stacco le guide si ridisegnano. */
  const [take, setTake] = useState(0);
  /** Dove cadono gli stacchi lungo la lettura, 0-1. */
  const [cuts, setCuts] = useState<readonly number[]>([]);
  const [isGuided, setGuided] = useState(true);
  /** Inizi delle scene e stacchi delle inquadrature, in pixel: si misurano quando la scheda cambia, non mentre scorre. */
  const layout = useRef({ scenes: [] as number[], takes: [] as number[], end: 1, eye: 0 });

  // Scorrere la scheda è far girare la pellicola: il timecode segue la lettura.
  const follow = (): void => {
    const page = reel.current;
    if (!page || !line.current) return;
    const { scenes, takes, end, eye } = layout.current;
    const top = page.scrollTop;
    const read = Math.min(1, Math.max(0, top / end));
    const seconds = read * SECONDS;
    line.current.style.setProperty('--letto', read.toFixed(4));
    const clock = `00:${seconds.toFixed(2).padStart(5, '0')}`;
    for (const place of root.current?.querySelectorAll('[data-timecode]') ?? []) place.textContent = clock;
    line.current.querySelector('[data-fotogramma]')!.textContent = `F${String(Math.round(seconds * FPS)).padStart(4, '0')}`;
    const passed = (tops: readonly number[], at: number): number => Math.max(0, tops.filter((start) => start <= at).length - 1);
    setScene(read > 0.995 ? scenes.length - 1 : passed(scenes, top + eye));
    setTake(passed(takes, top));
  };

  const latest = useRef(follow);
  useLayoutEffect(() => {
    latest.current = follow;
  });
  useEffect(() => {
    const page = reel.current;
    if (!page) return;
    const measure = (): void => {
      const eye = page.clientHeight * EYE;
      const end = Math.max(1, page.scrollHeight - page.clientHeight);
      const topsOf = (selector: string): number[] => [...page.querySelectorAll<HTMLElement>(selector)].map((element) => element.offsetTop);
      // La macchina da presa stacca a metà del tratto in cui il motore la farebbe viaggiare.
      const takes = planSections(topsOf('[data-shot]').map((top) => ({ shot: '', top })), page.clientHeight, end).map(({ from, to }) => (from + to) / 2);
      layout.current = { scenes: topsOf('[data-scena]'), takes, end, eye };
      setCuts(takes.slice(1).map((at) => Math.min(1, Math.max(0, at / end))));
      latest.current();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    for (const child of page.children) observer.observe(child);
    return () => observer.disconnect();
  }, [isExploded]);

  const goTo = (index: number): void => {
    const top = index === 0 ? 0 : (layout.current.scenes[index] ?? 0) - 24;
    reel.current?.scrollTo({ top, behavior: isCalm() ? 'auto' : 'smooth' });
  };

  const toggleGuides = (): void => setGuided((isOn) => !isOn);
  // I due tasti della ripresa originale valgono anche qui: G lancia la raffica, H toglie e rimette il monitor.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || !store.get().hotkeys) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select')) return;
      const key = event.key.toLowerCase();
      if (key === 'g') dispatch({ type: 'control', id: 'raffica', phase: 'down' });
      else if (key === 'h') toggleGuides();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);

  // Dov'è il sole lo sa la scena, che lo scrive nel CSS della scheda: da lì si rilegge per dirlo anche a voce, a corsa finita.
  const [isInFork, setInFork] = useState(false);
  usePresa(({ sole }) => {
    if (sole < 0.02 || sole > 0.98) setInFork(sole > 0.5);
  });

  /** I numeri delle ghiere sono quelli scritti nella nota del pezzo, partenza e arrivo. */
  const readings = (partId: string): readonly string[] => project.explodedCallouts.find((piece) => piece.partId === partId)?.detail.match(/\d+,\d+/g) ?? [];
  const [nearAt = 0, farAt = 0] = readings('spiga').map((metres) => Number(metres.replace(',', '.')));
  const [high, low] = readings('sole');
  const fact = (label: string): string => project.facts.find((entry) => entry.label === label)?.value ?? '';
  const camera = fact('Macchina da presa').split(', ');
  /** Il formato delle guide: è l'ultima voce della macchina da presa. */
  const format = camera.at(-1)?.split(' ').at(-1);

  const control = (id: string) => controls.find((entry) => entry.id === id);
  const gust = control('raffica');
  const focus = control('fuoco');
  const sun = control('sole');

  /** Senza la scena 3D non c'è niente da toccare né da accendere. */
  const isLive = controls.length > 0;
  const words = (text: string, cues?: Readonly<Record<string, string>>, hasFigures = false): ReactNode => (
    <Parole text={text} cues={isLive ? cues : undefined} hasFigures={hasFigures} />
  );
  // Col movimento ridotto lo stormo è già in volo.
  const gesture = (shot: string): ReactNode => isLive && GESTURES[shot] && !(shot === 'campo' && isCalm()) && <Gesture>{GESTURES[shot]}</Gesture>;

  const DIAGRAMS: readonly ((text: string) => ReactNode)[] = [
    () => <FocusAxis near={nearAt} far={farAt} />,
    (text) => <GustFront text={text} />,
    (text) => <TreeSurvey text={text} />,
    (text) => <LeafFrames text={text} total={fact('Durata')} />,
    (text) => <FilmLooks text={text} isLive={isLive} />,
    (text) => <MonitorConsole text={text} isGuided={isGuided} onGuide={toggleGuides} isLive={isLive} />,
    (text) => <WindVoices text={text} />,
  ];

  return (
    <div ref={root} className="al-monitor" data-guide={isGuided}>
      <div className="al-window" data-window />
      <div key={take} className="al-frame" style={{ '--al-ratio': parseFloat(format ?? '') || undefined } as CSSProperties} aria-hidden="true">
        <i />
        <i />
        <span>
          <b>{format}</b>
        </span>
      </div>

      <header className="al-top">
        <ExitButton dispatch={dispatch} className="al-exit">
          Esci
        </ExitButton>
        <p className="al-play">{project.status}</p>
        <Readings />
        <Histogram />
      </header>

      <div ref={reel} className="al-reel" data-scroll tabIndex={-1} onScroll={follow}>
        {isExploded && (
          <section className="al-pieces" data-pieces aria-label="Pezzi smontati">
            <dl>
              {project.explodedCallouts.map((piece) => (
                <div key={piece.partId} data-cue={`pezzo-${piece.partId}`}>
                  <dt>
                    <CueWord className="al-parola">{piece.label}</CueWord>
                  </dt>
                  <dd>{piece.detail}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section className="al-subject" data-scena data-shot="">
          <h2>{project.title}</h2>
          <p className="al-kind">
            {project.kind}, {project.period}
            <span className="al-stato">{project.status}</span>
          </p>
          <p className="al-lede">{words(project.summary, { "una spiga d'avena": 'spiga', 'una raffica': 'raffica', 'un ulivo in controluce': 'ulivo' })}</p>
          {isLive && <Gesture>{project.interactiveHint}</Gesture>}
          <Links project={project} />
        </section>

        <section data-scena data-shot="erba">
          <h3 data-reveal>In numeri</h3>
          {gesture('erba')}
          <dl className="al-report">
            {project.facts.map(({ label, value }) => {
              const pieces = value.split(', ');
              const isList = pieces.length > 3;
              return (
                <div key={label} className={value === '0' ? 'al-zero' : undefined} data-reveal>
                  <dt>{label}</dt>
                  <dd className={isList ? 'al-camera' : undefined}>
                    {isList ? pieces.map((piece) => <span key={piece}>{words(piece, FACT_CUES)}</span>) : words(value, FACT_CUES, true)}
                  </dd>
                </div>
              );
            })}
            <div data-reveal>
              <dt>Strumenti</dt>
              <dd className="al-tools">{project.stack.join(', ')}</dd>
            </div>
          </dl>
        </section>

        <section data-scena data-shot="campo">
          <h3 data-reveal>Dalla ripresa originale</h3>
          {gesture('campo')}
          <div className="al-shots">
            {project.shots.map((shot, i) => (
              <figure key={shot.src} data-reveal>
                <div>
                  <ShotImage shots={project.shots} index={i} />
                </div>
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section data-scena>
          <h3 data-reveal>Che cosa succede</h3>
          <dl className="al-action">
            {project.features.map((feature, i) => (
              <div key={feature.title} data-shot={TAKES[i]?.shot}>
                <dt data-reveal>{feature.title}</dt>
                <dd>
                  <p>{words(feature.text, TAKES[i]?.cues)}</p>
                  {gesture(TAKES[i]?.shot ?? '')}
                  {DIAGRAMS[i]?.(feature.text)}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="al-notes" data-scena data-shot="crepuscolo">
          <h3 data-reveal>Note di regia</h3>
          {gesture('crepuscolo')}
          {project.stories.map((story, i) => (
            <div key={story}>
              <p>{words(story, { 'particelle grandi come stelle': 'stelle' })}</p>
              {i === 1 && <ForkSun text={story} />}
              {i === 2 && <TurnedEdges text={story} />}
            </div>
          ))}
          <p className="al-aside">{project.aside}</p>
        </section>

        <section data-scena data-shot="coda">
          <h3 data-reveal>Titoli di coda</h3>
          <dl className="al-credits">
            {project.credits.map((credit) => (
              <div key={credit.who} data-reveal>
                <dt>{credit.who}</dt>
                <dd>{credit.did}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section data-shot="">
          <h3 data-reveal>Cosa manca</h3>
          <ul className="al-limits">
            {project.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </section>
        {ask}
        <Pager project={project} dispatch={dispatch} />
      </div>

      <nav ref={line} className="al-line" aria-label="Parti della scheda">
        <p aria-hidden="true">
          <b data-timecode>00:00.00</b>
          <span data-fotogramma>F0000</span>
        </p>
        <div className="al-righello" aria-hidden="true">
          {cuts.map((at, i) => (
            <i key={i} style={{ '--at': at } as CSSProperties} />
          ))}
          <b />
          <u />
        </div>
        <ol>
          {SCENES.map((name, index) => (
            <li key={name}>
              <button type="button" aria-current={scene === index ? 'true' : undefined} onClick={() => goTo(index)}>
                {name}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="al-deck">
        {gust && (
          <div className="al-gust">
            <ControlButton control={gust} dispatch={dispatch} className="al-key" />
            <svg viewBox="0 0 120 60" preserveAspectRatio="none" aria-hidden="true">
              <path pathLength={1} d="M4 10H72q11 0 9-7" />
              <path pathLength={1} d="M4 18H100q13 0 10-10" />
              <path pathLength={1} d="M4 47H62q15 0 13 9" />
            </svg>
          </div>
        )}
        {focus && <FocusKey label={focus.label} subjects={[nearAt, farAt]} onPress={() => dispatch({ type: 'control', id: focus.id, phase: 'down' })} />}
        {sun && (
          <button
            type="button"
            className="al-key al-ring"
            aria-label={`${sun.label}, ora a ${isInFork ? low : high} gradi`}
            onClick={() => dispatch({ type: 'control', id: sun.id, phase: 'down' })}
          >
            <span>{sun.label}</span>
            <small>
              <span>{high}°</span>
              <SunDial />
              <span>{low}°</span>
            </small>
          </button>
        )}
        <PiecesButton className="al-key" isExploded={isExploded} dispatch={dispatch} />
      </div>
    </div>
  );
}
