import './panel.css';
import './boards.css';
import './console.css';
import './slips.css';
import './viewer.css';
import { useEffect, useState } from 'react';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { Board, Doodle, Tick } from './Boards';
import { Cast } from './Cast';

/** Che cosa si inquadra leggendo ogni battuta, e quali sue parole indicano qualcosa in sala. */
const LINES: readonly { shot: string; cues: Readonly<Record<string, string>> }[] = [
  { shot: 'leggio', cues: { 'chi è al leggio': 'leggio', 'Una take si rifà': 'take' } },
  { shot: 'aderenza', cues: { ritmo: 'ritmo', durata: 'durata', melodia: 'melodia', impronta: 'impronta', 'Nel 3D è stato tolto': 'tolto' } },
  { shot: 'filtri', cues: { caverna: 'voce-0', megafono: 'voce-10' } },
  { shot: 'proiezione', cues: { 'conto alla rovescia': 'conto', barra: 'barra', sottotitoli: 'sottotitoli', 'titoli di coda': 'titoli' } },
  { shot: 'montaggio', cues: { taglio: 'taglio', 'separazione delle voci': 'voci', 'trascrizione e copione': 'trascrizione', 'anche Claude può lavorarci': 'claude' } },
  { shot: 'casa', cues: { 'si bussa': 'bussa', 'la lampada è rossa': 'rossa' } },
  { shot: 'rullo', cues: { 'compare in cabina': 'rullo', 'sul proiettore': 'proiettore', 'la platea si oscura': 'platea' } },
];
const SEATS = ['platea', 'fianco', 'galleria'];

/** VOXSHOW: la scheda è una pagina di copione sotto la lampada, i comandi stanno sulla consolle di metallo. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  // Si registra anche toccando l'insegna o il microfono: lo dice la scena.
  const isOnAir = useSignal('--on-air') > 0.5;
  const voice = useSignal('--voce');
  return (
    <>
      <div className="vx-window" data-window />
      <header className="vx-bar">
        <ExitButton dispatch={dispatch} className="vx-exit">
          Esci
        </ExitButton>
      </header>

      <div className="vx-desk" data-scroll tabIndex={-1}>
        <article className="vx-page">
          <header className="vx-title" data-shot="">
            <h2 aria-label={project.title}>
              <span aria-hidden="true">V</span>
              <RecLight />
              <span aria-hidden="true">X</span>
              <small aria-hidden="true">SHOW</small>
            </h2>
            <p className="vx-stamp" data-reveal>
              {project.status.split(', ').map((line) => (
                <span key={line}>{line}</span>
              ))}
            </p>
            <p className="vx-kind">{project.kind}</p>
            <p className="vx-date">{project.period}</p>
          </header>
          <p className="vx-lede">{project.summary}</p>
          <Cast facts={project.facts} />

          <ul className="vx-film" aria-label="Fotogrammi dal gioco vero">
            {project.shots.map((shot, i) => (
              <li key={shot.src} data-shot={SEATS[i]} data-reveal>
                <figure>
                  <ShotImage shots={project.shots} index={i} />
                  <figcaption>{shot.alt}</figcaption>
                </figure>
              </li>
            ))}
          </ul>

          <ol className="vx-lines">
            {project.features.map((feature, i) => (
              <li key={feature.title} data-shot={LINES[i]?.shot}>
                <Title>{feature.title}</Title>
                <p>
                  <Marked text={feature.text} cues={LINES[i]?.cues ?? {}} />
                </p>
                <Board index={i} voice={voice} />
              </li>
            ))}
          </ol>

          <section className="vx-notes" data-shot="insegna">
            <Title>Dietro le quinte</Title>
            {project.stories.map((story, i) => (
              <div key={story} className="vx-story">
                <p>
                  <Marked text={story} cues={{ 'la sala cambia colore': 'colore' }} />
                </p>
                <Doodle index={i} />
              </div>
            ))}
            <p className="vx-hand" data-reveal>
              {project.aside.split(' ').map((word, i) => (
                // Una parola alla volta, come la scrive la mano.
                <span key={i} style={{ '--n': i } as React.CSSProperties}>
                  {word}{' '}
                </span>
              ))}
            </p>
          </section>

          <section className="vx-credits" data-shot="coda">
            <Title>Titoli di coda</Title>
            <dl data-reveal>
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <p className="vx-tools">Girato con {project.stack.join(', ')}.</p>
          </section>

          <section className="vx-todo" data-shot="">
            <Title>Da rifare</Title>
            <ul>
              {project.limits.map((limit, i) => (
                <li key={limit} data-reveal>
                  <Tick index={i} />
                  {limit}
                </li>
              ))}
            </ul>
          </section>
          <Links project={project} />
        </article>
        {ask}
        <Pager project={project} dispatch={dispatch} />
        {isExploded && (
          <section className="vx-parts" aria-labelledby="vx-pezzi">
            <h3 id="vx-pezzi">Attrezzeria</h3>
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
      </div>
      <div className="vx-lamp" aria-hidden="true" />

      <div className="vx-console" data-on-air={isOnAir}>
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}

/** Titolo di una battuta: l'evidenziatore si stende la prima volta che ci si arriva. */
function Title({ children }: { children: string }) {
  return <h3 data-reveal>{children}</h3>;
}

/** Le parole di `cues` indicano qualcosa nella scena. Se il testo cambia e una non c'è più, resta il testo com'è. */
function Marked({ text, cues }: { text: string; cues: Readonly<Record<string, string>> }) {
  const words = Object.keys(cues);
  if (words.length === 0) return text;
  return text.split(new RegExp(`(${words.join('|')})`)).map((part, i) =>
    Object.hasOwn(cues, part) ? (
      <span key={i} className="vx-cue" data-cue={cues[part]}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** Un valore che la scena scrive sulla scheda, riletto solo quando cambia. */
function useSignal(name: `--${string}`): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    const sheet = document.getElementById('scheda');
    if (!sheet) return;
    const read = (): void => setValue(Number(sheet.style.getPropertyValue(name)));
    read();
    const observer = new MutationObserver(read);
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [name]);
  return value;
}

/** La O di VOX: anello rosso, quattro tacche da mirino, punto che respira. */
function RecLight() {
  return (
    <svg className="vx-rec" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="34" fill="none" strokeWidth="17" />
      <path d="M50 0v17M50 83v17M0 50h17M83 50h17" strokeWidth="6" />
      <circle className="vx-dot" cx="50" cy="50" r="12" stroke="none" />
    </svg>
  );
}
