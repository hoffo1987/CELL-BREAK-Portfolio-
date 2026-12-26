import './panel.css';
import './layouts.css';
import { type ComponentType, Fragment } from 'react';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { WINDOW } from './bench';
import { MODES } from './diorama';
import { change, settings, type Settings, TRIES, useSettings } from './settings';
import { Strip } from './Strip';
import { Tables } from './Tables';
import { Cells, Choices, Command, Compare, Legend, Modes, Options, Tries, Turns, Version } from './Tools';

/** Le cifre di una riga di dati, più grandi del resto. Ogni dato sta su una riga: si va a capo solo tra l'uno e l'altro. */
const figures = (text: string) =>
  text.split(/(?<=[,:]) /).map((datum) => (
    <Fragment key={datum}>
      <span>{datum.split(/(\d+(?:[.,]\d+)*)/).map((part, i) => (i % 2 === 1 ? <b key={i}>{part}</b> : part))}</span>{' '}
    </Fragment>
  ));

const sentencesOf = (text: string): string[] => text.split(/(?<=\.) /);

interface Stop {
  shot: string;
  Tool: ComponentType;
}

/** Per ogni voce di «Cosa fa», nell'ordine di projects.json: dove va la camera e che cosa si può provare. */
const FEATURES: readonly Stop[] = [
  { shot: 'cinque', Tool: Modes },
  { shot: 'hud', Tool: Compare },
  { shot: 'vettori', Tool: Legend },
  { shot: 'memoria', Tool: Turns },
  { shot: 'menu', Tool: Options },
  { shot: 'scelte', Tool: Choices },
  { shot: 'corridoio', Tool: Cells },
];
/** Lo stesso, per i tre difetti. */
const STORIES: readonly Stop[] = [
  { shot: 'fantasma', Tool: Tries },
  { shot: 'rotta', Tool: Version },
  { shot: 'notte', Tool: Command },
];

/** Che cosa si può fare con le mani in ogni posto della scena, in una riga anche sul telefono. A riposo lo dice il progetto. */
const HINTS: Readonly<Record<string, string>> = {
  selettore: 'Gira la manopola per cambiare modalità.',
  cinque: 'Trascina: si separano. Tocca: ne usi una.',
  hud: 'Tocca e posi un blocco, trascina e ti giri.',
  vettori: 'Trascina: i vettori si ricalcolano.',
  memoria: 'Trascina la barra. Tocca: passa il turno.',
  menu: 'Tocca una voce del menu per cambiarla.',
  scelte: 'Tocca una delle sei scelte.',
  corridoio: 'Tocca un riquadro: si riparte da lì.',
  notte: 'Tocca la scena per lanciare il comando.',
  pezzi: 'Tocca una lastra: dietro dice che cos’è.',
};

/** Dove il gesto cambia con lo stato, l'istruzione dice quello di adesso. */
function hintAt({ place, tries, isDropped, isLaunched }: Settings): string | undefined {
  if (place === 'notte' && isLaunched) return 'Tocca di nuovo: riparte da capo.';
  if (place === 'rotta') return `Tocca l’immagine per ${isDropped ? 'rimettere' : 'scartare'} la versione.`;
  if (place === 'fantasma') return `Tocca l’immagine: ${tries < TRIES ? 'provi una correzione' : tries === TRIES ? 'usi le misure giuste' : 'rifai il fantasma'}.`;
  return HINTS[place];
}

/** FSR 4: la scheda è la sovrimpressione che si legge mentre si prova il gioco. Ogni riga ha la sua striscia scura. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const hasScene = controls.length > 0;
  const [ghost, copy] = sentencesOf(project.stories[0]!);
  // Gli strumenti muovono la scena: senza 3D non servono.
  const tool = ({ Tool }: Stop) => hasScene && <Tool />;
  return (
    <>
      <div className="fs4-window" data-window />
      <Mosaics />
      <header className="fs4-hud">
        <Readout />
      </header>
      <ExitButton dispatch={dispatch} className="fs4-exit">
        Esci
      </ExitButton>
      <div className="fs4-keys">
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
      <Hint text={project.interactiveHint} hasScene={hasScene} />
      {/* Acceso l'interruttore, la nota lascia il posto al difetto vero: è il primo dei tre raccontati sotto. */}
      <p className="fs4-hint fs4-ghost">
        <Strip text={ghost!} /> <Strip text={copy!} />
      </p>

      <div className="fs4-scroll" data-scroll tabIndex={-1}>
        <header className="fs4-title">
          <h2 data-text={project.title}>{project.title}</h2>
          <p>
            <span>{project.kind}</span>
          </p>
          <p>
            <span>{project.status}</span>
          </p>
          <p>
            <span>{project.period}</span>
          </p>
        </header>
        <p className="fs4-lede">
          <Strip text={project.summary} />
        </p>

        <dl className="fs4-rows fs4-facts" data-reveal>
          {project.facts.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{figures(value)}</dd>
            </div>
          ))}
        </dl>

        <section data-shot="selettore">
          <h3 data-reveal>Le misure</h3>
          <Tables hasScene={hasScene} />
          <p className="fs4-aside">
            <Strip text={project.aside} />
          </p>
        </section>

        <section data-shot={FEATURES[0]!.shot}>
          <h3 data-reveal>Cosa fa</h3>
          <dl className="fs4-stops">
            {project.features.map(({ title, text }, i) => {
              const stop = FEATURES[i]!;
              return (
                <div key={title} data-shot={i === 0 ? undefined : stop.shot}>
                  <dt>
                    <Strip text={title} last={2} />
                  </dt>
                  <dd>
                    <Strip text={text} />
                  </dd>
                  <dd>{tool(stop)}</dd>
                </div>
              );
            })}
          </dl>
        </section>

        <section data-shot={STORIES[0]!.shot}>
          <h3 data-reveal>Tre difetti veri</h3>
          <ul className="fs4-stops">
            {project.stories.map((story, i) => (
              <li key={story} data-shot={i === 0 ? undefined : STORIES[i]!.shot}>
                <p>
                  <Strip text={story} />
                </p>
                {tool(STORIES[i]!)}
              </li>
            ))}
          </ul>
        </section>

        <section data-pieces data-shot="pezzi">
          <h3 data-reveal>I pezzi</h3>
          <dl className="fs4-rows fs4-parts">
            {project.explodedCallouts.map(({ partId, label, detail }) => (
              <div key={partId} data-cue={partId}>
                {/* Un tasto, così la lastra si chiama anche dalla tastiera: basta il fuoco. */}
                <dt>
                  {hasScene ? (
                    <button type="button" onClick={() => change({ calls: settings().calls + 1 })}>
                      {label}
                    </button>
                  ) : (
                    label
                  )}
                </dt>
                <dd>{detail}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section data-shot="">
          <h3 data-reveal>Cosa manca</h3>
          <ul className="fs4-log">
            {project.limits.map((limit) => (
              <li key={limit}>
                <Strip text={limit} />
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3 data-reveal>Chi ha fatto cosa</h3>
          <dl className="fs4-rows">
            {project.credits.map(({ who, did }) => (
              <div key={who}>
                <dt>{who}</dt>
                <dd>{did}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section>
          <h3 data-reveal>Strumenti</h3>
          <ul className="fs4-stack">
            {project.stack.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </section>

        <Links project={project} />
        {ask}
        <Pager project={project} dispatch={dispatch} />
      </div>
    </>
  );
}

/** Che cosa si può fare qui; l'avvertenza, che è l'ultima frase, resta sempre. */
function Hint({ text, hasScene }: { text: string; hasScene: boolean }) {
  const now = useSettings();
  const sentences = sentencesOf(text);
  const here = hintAt(now);
  // Il gesto, e che cosa ne viene: sul telefono, dove c'è una riga sola, resta il gesto.
  const [gesture, effect] = sentences[0]!.split(/(?=: )/);
  return (
    <p className="fs4-hint" data-place={now.place || undefined}>
      {/* Senza 3D non c'è niente da muovere. */}
      {hasScene && (
        <span key={here}>
          {here ?? gesture}
          {!here && <span className="fs4-effect">{effect}</span>}
        </span>
      )}{' '}
      <Strip text={sentences.at(-1)!} />
    </p>
  );
}

/** La riga che la mod scrive nella schermata F3 di Minecraft, per la modalità scelta, e le fasi raccolte dallo schermo. */
function Readout() {
  const { isOn } = useSettings();
  return (
    <>
      <p className="fs4-line" data-off={!isOn || undefined}>
        <span className="fs4-reel" aria-hidden="true">
          <span>
            {MODES.map(({ code, ratio }) => (
              <span key={code}>
                <em>FSR 4.1.2: </em>
                {Math.round(WINDOW.w / ratio)}x{Math.round(WINDOW.h / ratio)} {'->'} {WINDOW.w}x{WINDOW.h} <b>({code})</b>
              </span>
            ))}
            <span>
              {/* Spento non c'è niente da ricostruire. */}
              <em>FSR 4.1.2: </em>spento, {WINDOW.w}x{WINDOW.h}
            </span>
          </span>
        </span>
      </p>
      <p className="fs4-line fs4-phase" aria-hidden="true">
        <span>
          <i /> <b />
        </span>
      </p>
    </>
  );
}

/** I filtri che ridisegnano una scritta a quadretti: le cifre e il titolo ci passano dal più grosso al più fine. */
function Mosaics() {
  return (
    <svg className="fs4-mosaics" aria-hidden="true">
      {[4, 8, 13, 26, 39].map((size) => (
        <filter key={size} id={`fs4-mosaico-${size}`} x="0" y="0" width="1" height="1">
          <feFlood x={Math.floor(size / 2) - 1} y={Math.floor(size / 2) - 1} width="2" height="2" />
          <feComposite width={size} height={size} />
          <feTile result="punti" />
          <feComposite in="SourceGraphic" in2="punti" operator="in" />
          <feMorphology operator="dilate" radius={size / 2} />
        </filter>
      ))}
    </svg>
  );
}
