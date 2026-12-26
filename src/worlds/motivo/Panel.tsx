import './panel.css';
import './visore.css';
import type { CSSProperties, ReactNode } from 'react';
import type { ProjectEntry } from '../../types/project';
import { CueWord } from '../cues';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { useNotte } from './ascolto';
import { Figurina, Laccio, storta } from './carta';
import { Conti } from './Conti';
import type { NomeFigurina } from './figurine';
import { Filo } from './Filo';
import { PASSI } from './notte';
import { Lastra, Vena } from './oro';
import { Regole } from './Regole';

/** I cinque volti, incisi come le icone del gioco: un tratto solo, mai simmetrico. */
const VOLTI: readonly { nome: string; tinta: string; segno: ReactNode }[] = [
  { nome: 'nessun volto', tinta: '#efe4cc', segno: <path d="M12 5q11-4 17 2 5 7 2 17-3 9-10 11-8-1-11-11-3-12 2-19M14 19q3 2 5 0M24 18q3 2 5 0M18 28q3 1 6 0" /> },
  {
    nome: 'ardere',
    tinta: '#ff9a3c',
    segno: <path d="M11 15 5 17l4 5-5 4 7 2-1 7 7-3 4 6 4-6 7 2-1-7 7-3-6-4 4-6-7 1 1-8-6 4-4-9-4 8-7-5zM13 20l6 3M29 19l-6 4M16 25h2M25 24h2M17 31q4-3 8 0" />,
  },
  {
    nome: 'andare',
    tinta: '#3fd3a6',
    segno: <path d="M20 38q-9-9-9-19L4 13l8 1-4-9 8 6 4-10 5 10 8-7-4 10 8-2-7 7q1 11-10 19M13 21l6 3M28 20l-5 4M20 25l1 8" />,
  },
  {
    nome: 'restare',
    tinta: '#8b9dff',
    segno: <path d="M8 13h24l1-7-26 1zM10 13l1 21q9 4 18-1l1-20M13 19h6M22 18l6 1M14 23h4M23 23h4M20 19v7M15 30h11M15 33l11-1" />,
  },
  {
    nome: 'chiamare',
    tinta: '#ff6f9c',
    segno: <path d="M20 4Q9 6 8 20q0 9-4 15l6-1 2 4 5-4 4 4 4-4 5 3 1-4 6 1q-4-6-4-14Q31 6 20 4M13 16l5 1M23 17l5-2M20 21q5 1 4 7-3 5-7 1-2-6 3-8" />,
  },
];

/** La manina delle locandine: «leggi qui». */
const MANINA = (
  <svg viewBox="0 0 56 34" aria-hidden="true">
    <path d="M3 9 12 7l1 20-9 1zM13 10q6-1 10-5 5-3 9-1 2 2-1 5M26 11 48 9.5q5 0 5 3t-5 3.5l-16 1q4 1 3 4t-5 2.5q3 1 2 3.5t-5 2.5q-8 2-15-4" />
  </svg>
);

/** Chi recita ogni pezzo nell'elenco. */
const ATTORI: Readonly<Record<string, NomeFigurina>> = {
  luna: 'luna', corona: 'corona', manovella: 'manovella', figura: 'figura', maschere: 'chiamare', pietra: 'pietra',
};

/** Che cosa portava il pezzo rotto di ogni storia: la strada troppo lunga, la campana bucata, il viso fuori dallo schermo. */
const EMBLEMI: readonly ReactNode[] = [
  <span key="passi" className="mo-accorcia">
    {Array.from({ length: 16 }, (_, i) => (
      <i key={i} style={{ '--i': i } as CSSProperties} />
    ))}
  </span>,
  <Figurina key="campana" nome="chiamare" className="mo-campana" />,
  <span key="viso" className="mo-inquadra">
    <Figurina nome="luna" />
  </span>,
];

/** Il titolo fa il gesto del gioco: due lettere, una davanti all'altra, si scambiano il posto. */
function Titolo({ testo }: { testo: string }) {
  const lettere = [...testo.toLowerCase()];
  return (
    <h2 aria-label={testo}>
      {lettere.map((lettera, i) => (
        <span key={i} data-lettera={lettera} aria-hidden="true">
          {i === 0 ? lettera.toUpperCase() : lettera}
        </span>
      ))}
    </h2>
  );
}

/** Quanto manca alla luna, a parole. */
function diceLuna(restano: number, volto: number, isAlba: boolean): string {
  if (isAlba) return 'la luna si è fermata';
  if (restano === 0) return volto === 3 ? 'va alla luna' : 'la luna cade';
  return restano === 1 ? 'un passo alla luna' : `${restano} passi alla luna`;
}

/** MOTIVO: un teatrino di carta appeso al filo della luna. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  // Senza 3D non c'è una notte in corso: resta l'immagine ferma, prima del primo volto.
  const isFerma = controls.length === 0;
  const { passi, volto, isAlba } = useNotte(isFerma);
  const restano = PASSI - passi;
  return (
    <div className="mo" data-ferma={isFerma} data-vicina={restano <= 3 && !isAlba}>
      <div className="mo-finestra" data-window />
      {/* I nomi stanno già nella scheda, con la spiegazione. */}
      <ul className="mo-cartigli" aria-hidden="true">
        {project.explodedCallouts.map(({ partId, label }) => (
          <li key={partId} data-pezzo={partId} style={{ '--x': `var(--x-${partId})`, '--y': `var(--y-${partId})` } as CSSProperties}>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <Filo passi={passi} isAlba={isAlba} />
      <ExitButton dispatch={dispatch} className="mo-esci">
        Esci
      </ExitButton>

      <div className="mo-rotolo" data-scroll tabIndex={-1}>
        <article className="mo-foglio">
          <header>
            <p className="mo-genere">{project.kind}</p>
            <Titolo testo={project.title} />
            <p className="mo-stato">
              {project.status}. <span>{project.period}.</span>
            </p>
          </header>

          <div className="mo-carta mo-apre" data-reveal style={storta(-0.7)}>
            <Laccio />
            <p className="mo-motto">{project.tagline}</p>
            <p>{project.summary}</p>
          </div>
          <div className="mo-comincia">
            <Links project={project} />
            {!isFerma && (
              <p className="mo-prova">
                {MANINA}
                <span>
                  <span data-cue="corona">Qui la corona si gira a mano.</span> {project.interactiveHint}
                </span>
              </p>
            )}
          </div>
          <Conti facts={project.facts} />

          <Regole features={project.features} />

          <Vena quale={0} />
          <section className="mo-stampe" aria-label="Schermate dal gioco" data-shot="citta">
            {project.shots.map((shot, i) => (
              <figure key={shot.src} style={storta([-0.9, 1.1, -1.3, 0.8][i % 4]!)} data-shot={i === 1 ? 'finestre' : undefined} data-reveal>
                <div>
                  <ShotImage shots={project.shots} index={i} />
                  <figcaption>{shot.alt}</figcaption>
                </div>
              </figure>
            ))}
          </section>

          <Vena quale={1} />
          <section className="mo-storie" data-shot="alto">
            <h3>Perché è così</h3>
            {project.stories.map((story, i) => (
              <Lastra key={story} quale={i} gradi={[0.5, -0.6, 0.4][i % 3]!} sposta={[0, 1.2, 0.3][i % 3]!} emblema={EMBLEMI[i]}>
                {story}
              </Lastra>
            ))}
            <p className="mo-regola-d-oro">{project.aside}</p>
          </section>

          <Vena quale={0} />
          <section className="mo-pezzi" data-pieces data-shot="">
            <h3>Pezzo per pezzo</h3>
            <dl data-reveal>
              {project.explodedCallouts.map(({ partId, label, detail }, i) => (
                <div key={partId} data-cue={partId} style={{ '--i': i } as CSSProperties}>
                  <dt>
                    {ATTORI[partId] && <Figurina nome={ATTORI[partId]} />}
                    <CueWord className="mo-cue">{label}</CueWord>
                  </dt>
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
          </section>

          <Locandina project={project} />

          <section className="mo-carta mo-manca" data-reveal style={storta(-0.5, 0.3)}>
            <Laccio />
            <h3>Cosa manca</h3>
            {project.limits.map((limit) => (
              <p key={limit}>{limit}</p>
            ))}
          </section>
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </article>
      </div>

      {!isFerma && (
        <div className="mo-listello">
          <p className="mo-addosso" style={{ '--verbo': VOLTI[volto]!.tinta } as CSSProperties}>
            <svg key={volto} className="mo-volto" viewBox="0 0 42 42" aria-hidden="true">
              {VOLTI[volto]!.segno}
            </svg>
            <output>{VOLTI[volto]!.nome}</output>
            <span>{diceLuna(restano, volto, isAlba)}</span>
          </p>
          <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
        </div>
      )}
    </div>
  );
}

/** Chi ha fatto cosa, come sul manifesto fuori dal teatro. */
function Locandina({ project }: { project: ProjectEntry }) {
  return (
    <section className="mo-locandina" data-reveal>
      <h3>Chi ha fatto cosa</h3>
      <dl>
        {project.credits.map(({ who, did }) => (
          <div key={who}>
            <dt>{who}</dt>
            <dd>{did}</dd>
          </div>
        ))}
      </dl>
      <p>Fatto con {project.stack.join(', ')}.</p>
    </section>
  );
}
