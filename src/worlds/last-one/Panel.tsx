import './panel.css';
import { type CSSProperties, useSyncExternalStore } from 'react';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { ARENE, PRIMA_ARENA } from './arene';

/**
 * Il bordo tra il foglio e la stampa: non una linea, i colpi di sgorbia che hanno pulito la lastra.
 * In un riquadro 100 x 1000 il foglio sta a sinistra e ogni colpo entra nella stampa a punta.
 */
const SGORBIE = (() => {
  const caso = (n: number): number => Math.abs(Math.sin(n * 127.1) * 43758.5453) % 1;
  let bordo = 'M0 0';
  let schegge = '';
  for (let i = 0, y = 0; y < 1000; i++) {
    const alto = 9 + caso(i) * 15;
    const lungo = 14 + caso(i + 0.3) ** 1.7 * 78;
    const mezzo = y + alto * (0.35 + caso(i + 0.6) * 0.3);
    bordo += `L${caso(i + 0.1) * 15} ${y}Q${lungo * 0.6} ${y} ${lungo} ${mezzo}Q${lungo * 0.55} ${y + alto} ${caso(i + 0.2) * 15} ${y + alto - 2}`;
    // Qualche colpo più in là, staccato dagli altri.
    if (i % 4 === 1) schegge += `M${lungo + 4} ${mezzo}Q${lungo + 12} ${mezzo - 5} ${lungo + 24} ${mezzo + 1}Q${lungo + 12} ${mezzo + 5} ${lungo + 4} ${mezzo}Z`;
    y += alto;
  }
  return `${bordo}L0 1000Z${schegge}`;
})();

/** LAST ONE STANDING: un manifesto a due inchiostri. Il testo è stampato sullo stesso foglio della scena, in basso c'è il contatore della partita. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  // Senza 3D non ci sono comandi né partita: la scheda resta com'è appena si entra, come l'immagine ferma che ha accanto.
  const isFerma = controls.length === 0;
  const { inPiedi, arena } = usePartita(isFerma);
  const parole = project.title.split(' ');
  const righe = [parole.slice(0, -1).join(' '), parole.at(-1)!];
  const isUltimo = inPiedi === 1;
  const comandi = controls.map((control) => (control.id === 'spegni' && isUltimo ? { ...control, label: 'Riaccendi tutti' } : control));
  return (
    <div className="lo" data-ferma={isFerma} data-notte={isUltimo} data-viola={ARENE[arena]?.tinta === 275}>
      <div className="lo-finestra" data-window />
      {/* I nomi stanno già nella scheda, con la spiegazione. */}
      <ul className="lo-linguette" aria-hidden="true">
        {project.explodedCallouts.map(({ partId, label }) => (
          <li key={partId} data-pezzo={partId} style={{ '--x': `var(--x-${partId})`, '--y': `var(--y-${partId})` } as CSSProperties}>
            {label}
          </li>
        ))}
      </ul>
      <div className="lo-carta" aria-hidden="true">
        <svg viewBox="0 0 100 1000" preserveAspectRatio="none">
          <path d={SGORBIE} />
        </svg>
      </div>
      <ExitButton dispatch={dispatch} className="lo-esci">
        Esci
      </ExitButton>

      <div className="lo-rotolo" data-scroll tabIndex={-1}>
        <article className="lo-foglio">
          <h2 aria-label={project.title}>
            {righe.map((riga) => (
              <span key={riga} aria-hidden="true">
                {riga}
              </span>
            ))}
          </h2>
          <p className="lo-genere">{project.kind}</p>
          <p className="lo-testo">{project.summary}</p>
          <p className="lo-stato">
            {project.status}. {project.period}.
          </p>

          <dl className="lo-conti">
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>

          <section className="lo-voci" aria-label="Cosa c'è dentro">
            {project.features.map((feature, i) => (
              <details key={feature.title} name="lo-voci" open={i === 0}>
                <summary>{feature.title}</summary>
                <p>{feature.text}</p>
              </details>
            ))}
          </section>

          <section className="lo-stampe" aria-label="Schermate dal gioco">
            {project.shots.map((shot, i) => (
              <figure key={shot.src}>
                <ShotImage shots={project.shots} index={i} />
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </section>

          <section className="lo-storie">
            <h3>Come è andata</h3>
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
          </section>
          <p className="lo-regola">{project.aside}</p>

          <section className="lo-cast lo-pezzi">
            <h3>Pezzo per pezzo</h3>
            <dl>
              {project.explodedCallouts.map((pezzo) => (
                <div key={pezzo.partId}>
                  <dt>{pezzo.label}</dt>
                  <dd>{pezzo.detail}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="lo-cast">
            <h3>Chi ha fatto cosa</h3>
            <dl>
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <p>Fatto con {project.stack.join(', ')}.</p>
          </section>

          <section className="lo-manca">
            <h3>Cosa manca</h3>
            {project.limits.map((limit) => (
              <p key={limit}>{limit}</p>
            ))}
          </section>
          <Links project={project} />
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </article>
      </div>

      {comandi.length > 0 && (
        <div className="lo-molo">
          <div className="lo-conto">
            <output>
              <b key={inPiedi}>{inPiedi}</b> <span>{isUltimo ? "l'ultimo in piedi" : 'in piedi'}</span>
            </output>
            {arena > 0 && (
              <p key={arena} className="lo-arena">
                {ARENE[arena]!.nome}
              </p>
            )}
            <div className="lo-tacche" aria-hidden="true">
              {Array.from({ length: 24 }, (_, i) => (
                <i key={i} data-su={i < inPiedi} />
              ))}
            </div>
          </div>
          <Controls controls={comandi} isExploded={isExploded} dispatch={dispatch} />
        </div>
      )}
    </div>
  );
}

const cornice = (): HTMLElement | null => document.getElementById('scheda');

/** Il conto vero della partita: il mondo lo scrive come variabile CSS sulla cornice, qui diventa testo. */
function usePartita(isFerma: boolean): { inPiedi: number; arena: number } {
  const stato = useSyncExternalStore(segui, isFerma ? () => `24 ${PRIMA_ARENA}` : leggi);
  const [vivi, arena] = stato.split(' ').map(Number) as [number, number];
  return { inPiedi: vivi, arena };
}

function leggi(): string {
  const stile = cornice()?.style;
  const numero = (nome: string, scala: number, riserva: number): number => Math.round(Number(stile?.getPropertyValue(nome) || riserva) * scala);
  return `${numero('--vivi', 24, 1)} ${numero('--arena', 100, PRIMA_ARENA / 100)}`;
}

function segui(avvisa: () => void): () => void {
  const elemento = cornice();
  if (!elemento) return () => undefined;
  const osserva = new MutationObserver(avvisa);
  osserva.observe(elemento, { attributes: true, attributeFilter: ['style'] });
  return () => osserva.disconnect();
}
