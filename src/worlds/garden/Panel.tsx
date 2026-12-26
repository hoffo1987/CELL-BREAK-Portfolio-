import { type CSSProperties, type ReactNode, use, useRef, useState, useSyncExternalStore } from 'react';
import { ExitButton, FlatContext, Links, Pager, PiecesButton } from '../parts';
import type { PanelProps } from '../types';
import { getFlowing, onFlowing, setFlowing } from './calendar';
import { Cut } from './Cut';
import { CubeChart, DayStrip, GridBox, Islets, Pagodas, Pointing, Sixteen, useLit, Views, Word } from './Figures';
import { Flock } from './Flock';
import { getMoment, HOUR_COMMAND, HOURS, onMoment, SEASON_COMMAND, SEASONS, setMoment } from './state';
import { windRequest } from './wire';
import './panel.css';
import './dock.css';
import './figures.css';

/** Dove va la camera quando si legge ogni voce, e che cosa indicano le sue parole. */
const STOPS: Readonly<Record<string, { shot: string; cues?: Readonly<Record<string, string>> }>> = {
  'Quattro stagioni': { shot: 'chioma' },
  'Quattro ore': { shot: 'torii' },
  'Due pagode': { shot: 'pagoda', cues: { 'La grande': 'grande', 'La piccola': 'piccola' } },
  'Sei inquadrature': { shot: 'cascata' },
  'Cose vive': { shot: 'carpe', cues: { 'Gru in volo': 'gru', 'carpe di stoffa su un palo': 'stoffa', 'Petali, foglie e fiocchi': 'volo' } },
  'Quattro isolotti': { shot: 'isolotto', cues: { 'un ciliegio': 'ciliegio', 'un pino': 'pino', 'un acero': 'acero', 'un piccolo santuario': 'santuario' } },
  'Se il dispositivo fatica': { shot: 'sotto', cues: { 'I cubi nascosti dagli altri': 'nascosti' } },
};

/** Nelle finestre strette (la regola è quella di `dock.css`) i cartellini dello smontato tengono solo il nome: i testi passano nella scheda. */
const narrow = matchMedia('(max-width: 1180px), (max-aspect-ratio: 1/1)');
const onNarrow = (listener: () => void): (() => void) => {
  narrow.addEventListener('change', listener);
  return () => narrow.removeEventListener('change', listener);
};

/**
 * GARDEN ABOVE THE CLOUDS: la scheda è una nuvola di cubi al bordo del giardino, e prende il colore dell'ora.
 * I comandi stanno sulla lastra di vetro dell'originale; al posto delle schermate ci sono i suoi dati, da premere.
 */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const { season, hour } = useSyncExternalStore(onMoment, getMoment);
  const isFlowing = useSyncExternalStore(onFlowing, getFlowing);
  const isNarrow = useSyncExternalStore(onNarrow, () => narrow.matches);
  const page = useRef<HTMLDivElement>(null);
  const [gusts, setGusts] = useState(0);
  const [s, h] = [SEASONS.indexOf(season), HOURS.indexOf(hour)];
  const isLive = controls.length > 0;
  const isFlat = use(FlatContext);

  /** Con il 3D passa dall'oggetto, che ha anche il suono; senza, cambia solo la luce della pagina. */
  const goTo = (nextSeason: number | null, nextHour: number | null): void => {
    // Anche scegliendo ciò che c'è già: chi preme vuole restarci.
    setFlowing(false);
    if (!isLive) {
      setMoment({ season: SEASONS[nextSeason ?? s]!, hour: HOURS[nextHour ?? h]! });
      return;
    }
    if (nextSeason !== null) dispatch({ type: 'control', id: `${SEASON_COMMAND}${nextSeason}`, phase: 'down' });
    if (nextHour !== null) dispatch({ type: 'control', id: `${HOUR_COMMAND}${nextHour}`, phase: 'down' });
  };
  const moment = { season: s, hour: h, goTo };

  /** Porta a una sezione senza sfogliare quelle in mezzo: la camera ci vola, il testo è già lì. */
  const visit = (shot: string): void => {
    const scroller = page.current;
    const section = scroller?.querySelector<HTMLElement>(`[data-shot="${shot}"]`);
    if (!scroller || !section) return;
    let top = scroller.clientHeight * -0.12;
    for (let node: HTMLElement | null = section; node && node !== scroller; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
    scroller.scrollTo({ top, behavior: 'instant' });
    const title = section.querySelector<HTMLElement>('.gd-title') ?? section;
    title.focus({ preventScroll: true });
    // Il titolo si ricompone: dice che la pagina è cambiata.
    delete title.dataset.seen;
    void title.offsetWidth;
    title.dataset.seen = '';
  };

  const figures: Readonly<Record<string, ReactNode>> = {
    chioma: <CubeChart {...moment} isLive={isLive} />,
    torii: <DayStrip {...moment} />,
    pagoda: <Pagodas season={s} hour={h} />,
    cascata: <Views visit={visit} />,
    isolotto: <Islets season={s} hour={h} />,
    sotto: <Cut season={s} isNight={h > 1} />,
  };
  const lift = controls.find((control) => control.id === 'guglia');

  return (
    <div className="gd" data-hour={hour} data-season={season} data-exploded={isExploded}>
      <div className="gd-window" data-window />
      <div className="gd-cloud" aria-hidden="true">
        <i />
        <i />
        {PUFFS.map(([x, y, size, depth]) => (
          <b key={y} style={{ '--x': `${x}rem`, '--y': `${y}%`, '--size': `${size}px`, '--depth': depth } as CSSProperties} />
        ))}
      </div>
      <ExitButton dispatch={dispatch} className="gd-exit gd-glass">
        Esci
      </ExitButton>

      <div className="gd-page" data-scroll tabIndex={-1} ref={page}>
        <article>
          <header className="gd-head" data-shot="">
            <h2>{inTitleCase(project.title)}</h2>
            <p>{project.kind}</p>
          </header>
          <p className="gd-status">
            {project.status}. <span>{project.period}.</span>
          </p>
          <p className="gd-lede">{project.summary}</p>

          {isExploded && (isNarrow || !isLive) && (
            <ol className="gd-floors" data-pieces>
              {project.explodedCallouts.map((callout) => (
                <li key={callout.partId} data-cue={callout.partId}>
                  <strong>{isLive ? <Word cue={callout.partId}>{callout.label}</Word> : callout.label}</strong> {callout.detail}
                </li>
              ))}
            </ol>
          )}

          <section className="gd-stop" data-shot="isola" tabIndex={-1}>
            <Sixteen {...moment} />
            {isLive && (
              <p className="gd-hint">{project.interactiveHint} Mentre scorri passano da sole: se ne scegli una, il giardino resta lì.</p>
            )}
            <div className="gd-numbers">
              <GridBox value={project.facts[0]!.value} />
              <dl>
                {project.facts.map((fact) => (
                  <div key={fact.label}>
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <h3 className="gd-title" data-reveal="">
            Cosa c'è nell'originale
          </h3>
          {project.features.map(({ title, text }) => {
            const { shot, cues = {} } = STOPS[title] ?? { shot: '' };
            return (
              <section key={title} className="gd-stop" data-shot={shot}>
                <h4 className="gd-title" data-reveal="" tabIndex={-1}>
                  {title}
                </h4>
                <p>
                  <Pointing text={text} cues={isLive ? cues : {}} />
                </p>
                {shot === 'carpe' ? (
                  <div className="gd-flying">
                    <Flock count={flockOf(text)} season={s} gusts={gusts} />
                    <button
                      type="button"
                      className="gd-press"
                      onClick={() => {
                        setGusts(gusts + 1);
                        windRequest.ask();
                      }}
                    >
                      Soffia sui cubetti
                    </button>
                  </div>
                ) : (
                  figures[shot]
                )}
                {isLive && HINTS[shot] && <p className="gd-hint">{HINTS[shot]}</p>}
              </section>
            );
          })}

          <section className="gd-stop gd-stories" data-shot="zen">
            <h3 className="gd-title" data-reveal="" tabIndex={-1}>
              Com'è fatto
            </h3>
            {isLive && <p className="gd-hint">{HINTS.zen}</p>}
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
            <p className="gd-aside">{project.aside}</p>
          </section>

          <section className="gd-stop gd-end" data-shot="nuvole">
            <h3 className="gd-title" data-reveal="" tabIndex={-1}>
              Chi e con che cosa
            </h3>
            <dl>
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <p>{project.stack.join(', ')}.</p>
            <h3 className="gd-title" data-reveal="">
              Cosa manca
            </h3>
            <ul>
              {project.limits.map((limit) => (
                <li key={limit}>{stillTrue(limit)}</li>
              ))}
            </ul>
            <Links project={project} />
          </section>
        </article>
        {ask}
        <div data-shot="">
          <Pager project={project} dispatch={dispatch} />
        </div>
      </div>

      {isLive && (
        <div className="gd-dock gd-glass">
          <button type="button" className="gd-time" aria-label={isFlowing ? 'Ferma il tempo' : 'Fai passare il tempo'} onClick={() => setFlowing(!isFlowing)}>
            <svg viewBox="0 0 9 9" shapeRendering="crispEdges" aria-hidden="true">
              <path d={isFlowing ? 'M1 0h3v9H1zM5 0h3v9H5z' : 'M1 0h2v1h2v1h1v1h1v1h1v1H7v1H6v1H5v1H3v1H1z'} />
            </svg>
          </button>
          <Choice label="Stagione" names={SEASONS} current={season} onPick={(i) => goTo(i, null)} />
          <Choice label="Ora del giorno" names={HOURS} current={hour} onPick={(i) => goTo(null, i)} />
          <div className="gd-hands">
            {lift && (
              <button type="button" onClick={() => dispatch({ type: 'control', id: lift.id, phase: 'down' })}>
                {lift.label}
              </button>
            )}
            <PiecesButton isExploded={isExploded} dispatch={dispatch} />
          </div>
        </div>
      )}

      {isFlat && (
        <div className="gd-dock gd-solo gd-glass">
          <PiecesButton isExploded={isExploded} dispatch={dispatch} />
        </div>
      )}

      {isExploded && isLive && (
        <ul className="gd-tags" aria-hidden={isNarrow}>
          {project.explodedCallouts.map((callout, i) => (
            <Tag key={callout.partId} i={i} isNarrow={isNarrow} {...callout} />
          ))}
        </ul>
      )}
    </div>
  );
}

interface TagProps {
  partId: string;
  label: string;
  detail: string;
  i: number;
  isNarrow: boolean;
}

/** Il cartellino di un pezzo smontato: si accende col suo pezzo, da qualunque parte lo si indichi. */
function Tag({ partId, label, detail, i, isNarrow }: TagProps) {
  return (
    <li data-cue={partId} data-lit={useLit(partId)} style={{ '--x': `var(--px${i})`, '--y': `var(--py${i})`, '--row': i - 2 } as CSSProperties}>
      <strong>{isNarrow ? label : <Word cue={partId}>{label}</Word>}</strong>
      {!isNarrow && <span>{detail}</span>}
    </li>
  );
}

/** I cubi staccati dal bordo della nuvola: quanto sporgono, a che altezza, lato, quanto corrono mentre si legge. */
const PUFFS = [
  [2.4, 13, 22, 0.5],
  [6.4, 24, 14, 1.3],
  [4.2, 41, 30, 0.8],
  [7.6, 55, 18, 1.7],
  [3.2, 68, 14, 1.1],
  [5.6, 84, 24, 0.6],
] as const;

/** Che cosa si può fare con le mani nel posto in cui si è: col mouse lo dice anche l'etichetta accanto al puntatore, col dito solo qui. */
const HINTS: Readonly<Record<string, string>> = {
  chioma: 'Tocca un tronco per scuotere il ciliegio.',
  cascata: "Tocca l'acqua per dare da mangiare alle carpe.",
  zen: 'Trascina sulla ghiaia per rastrellarla. Il gatto si fa accarezzare.',
};

interface ChoiceProps {
  label: string;
  names: readonly string[];
  current: string;
  onPick(index: number): void;
}

function Choice({ label, names, current, onPick }: ChoiceProps) {
  return (
    <div className="gd-choice" role="group" aria-label={label}>
      {names.map((name, i) => (
        <button key={name} type="button" aria-pressed={name === current} onClick={() => onPick(i)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** Quanti volano insieme: lo dice il testo. */
const flockOf = (text: string): number => Number(/([\d.]+) insieme/.exec(text)?.[1]!.replace('.', '') ?? 0);

/** Le parti che mancano all'oggetto della base qui ci sono: di quel limite resta vera solo la prima frase. */
const stillTrue = (limit: string): string => limit.replace(/ Mancano .+$/, '');

/** I dati hanno il titolo tutto maiuscolo; con le grazie si legge meglio come nella pagina originale. */
const inTitleCase = (title: string): string => title.toLowerCase().replace(/(^|\s)(?!the\b)\p{L}/gu, (letter) => letter.toUpperCase());
