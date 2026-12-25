import './fonts.css';
import './panel.css';
import { type CSSProperties, useEffect, useState } from 'react';
import { ShotImage } from '../Lightbox';
import { ControlButton, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { POWERS } from './powers';

/** PLUS ULTRA: a sinistra la tavola con l'interfaccia della mod sotto, a destra la pagina che si legge. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const power = usePower();
  // Senza 3D non c'è nessuna scena a scrivere il potere scelto: lo scrive il bottone, nello stesso posto.
  const isStill = controls.length === 0;
  const choose = (next: number): void => {
    dispatch({ type: 'control', id: `potere:${next}`, phase: 'down' });
    if (isStill) document.getElementById('scheda')?.style.setProperty('--pu-power', String(next));
  };
  const control = (id: string) => controls.find((one) => one.id === id);
  const charge = control('carica');
  const shake = control('scuoti');
  return (
    <>
      <div className="pu-window" data-window />
      {isStill && power > 0 && <StillInk power={power} />}
      <ExitButton dispatch={dispatch} className="pu-exit">
        <span>Esci</span>
      </ExitButton>

      <div className="pu-hud">
        <div className="pu-slots" role="group" aria-label="Effetto nella fiala">
          {POWERS.map(({ name, hex, icon }, i) => (
            <button
              key={name}
              type="button"
              className="pu-slot"
              aria-pressed={i === power}
              aria-label={name}
              title={name}
              style={{ '--pu-tint': hex } as CSSProperties}
              onClick={() => choose(i)}
            >
              <PixelIcon rows={icon} />
            </button>
          ))}
        </div>
        <div className="pu-gauge" data-power={power}>
          <p>
            <b>{POWERS[power]!.name}</b> {POWERS[power]!.gauge}
          </p>
          <div className="pu-bar" aria-hidden="true">
            <i className="pu-ghost" />
            <i className="pu-fill" />
          </div>
        </div>
        <div className="pu-keys">
          {charge && <ControlButton control={charge} dispatch={dispatch} className="pu-key pu-charge" />}
          {shake && <ControlButton control={shake} dispatch={dispatch} className="pu-key" />}
          <button type="button" className="pu-key" aria-pressed={isExploded} onClick={() => dispatch({ type: 'explode' })}>
            {isExploded ? 'Ricomponi' : 'Smonta'}
          </button>
        </div>
      </div>

      {isExploded && (
        <ul className="pu-tags">
          {project.explodedCallouts.map(({ partId, label, detail }) => (
            <li key={partId} data-part={partId}>
              <b>{label}</b>
              <span>{detail}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="pu-strip" aria-hidden="true" />
      <div className="pu-sheet" data-scroll tabIndex={-1}>
        <article>
          <header className="pu-cover">
            <h2 aria-label={project.title}>
              {(project.titleLines ?? [project.title]).map((line) => (
                <span key={line} aria-hidden="true">
                  {line}
                </span>
              ))}
            </h2>
            <p className="pu-kind">{project.kind}</p>
          </header>
          <p className="pu-when">
            <span>{project.period}</span>
            <span>{project.status}</span>
          </p>
          <p className="pu-lede">{project.summary}</p>

          {isExploded && (
            <dl className="pu-parts">
              {project.explodedCallouts.map(({ partId, label, detail }) => (
                <div key={partId}>
                  <dt>{label}</dt>
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
          )}

          <dl className="pu-facts">
            {project.facts.map(({ label, value }) => {
              const [, count, rest] = /^([\d.]+)\s*,?\s*(.*)$/.exec(value) ?? [null, value, ''];
              return (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <b>{count}</b> <span>{rest}</span>
                  </dd>
                </div>
              );
            })}
          </dl>

          <section className="pu-moves" aria-label="Cosa c'è nella mod">
            {project.features.map(({ title, text }) => (
              <div key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </section>

          <section className="pu-shots" aria-label="Materiale della mod">
            {project.shots.map((shot, i) => (
              <figure key={shot.src}>
                <ShotImage shots={project.shots} index={i} />
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </section>

          <section className="pu-stories">
            <h3>Com'è andata</h3>
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
          </section>
          <p className="pu-shout">
            <span>{project.aside}</span>
          </p>

          <section className="pu-staff">
            <h3>Autori</h3>
            <dl>
              {project.credits.map(({ who, did }) => (
                <div key={who}>
                  <dt>{who}</dt>
                  <dd>{did}</dd>
                </div>
              ))}
            </dl>
            <p>Strumenti: {project.stack.join(', ')}.</p>
          </section>

          <section className="pu-notice">
            <h3>Avviso ai lettori</h3>
            {project.limits.map((limit) => (
              <p key={limit}>{limit}</p>
            ))}
          </section>
          <Links project={project} />
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </article>
      </div>
    </>
  );
}

/** Un quadrato per pixel acceso, uniti in un solo tracciato. */
const pixels = (rows: readonly string[]): string =>
  rows.flatMap((row, y) => [...row].flatMap((cell, x) => (cell === '#' ? [`M${x} ${y}h1v1h-1z`] : []))).join('');

function PixelIcon({ rows }: { rows: readonly string[] }) {
  return (
    <svg viewBox={`-1 -1 ${rows.length + 2} ${rows.length + 2}`} shapeRendering="crispEdges" aria-hidden="true">
      <path d={pixels(rows)} />
    </svg>
  );
}

/** Dove l'immagine ferma ha stampato la saetta: la faccia del selettore, nella vignetta grande e nel dettaglio. In pixel dell'immagine. */
const STILLS = [
  {
    shape: 'wide',
    viewBox: '0 0 1600 900',
    fit: 'xMinYMid slice',
    faces: [
      { cut: '288,552 438,595 422,690 275,644', icon: 'matrix(8.6 2.5 -1.1 8.2 314 561)' },
      { cut: '806,484 901,512 901,667 771,605', icon: 'matrix(12.7 4.4 -2.4 12.3 748 464)' },
    ],
  },
  {
    shape: 'tall',
    viewBox: '0 0 720 1507',
    fit: 'xMidYMin slice',
    faces: [
      { cut: '222,482 364,511 347,597 206,564', icon: 'matrix(8 1.7 -1.5 7.6 249 487)' },
      { cut: '628,417 720,447 720,629 591,565', icon: 'matrix(14 5 -2.9 13.8 566 399)' },
    ],
  },
] as const;

/** Il bianco della carta, lo stesso `--pu-paper` del CSS. */
const PAPER = [252 / 255, 251 / 255, 247 / 255] as const;

/** Senza 3D la tavola è un'immagine in nero e giallo: qui cambia inchiostro, e sul selettore va l'icona del potere scelto. */
function StillInk({ power }: { power: number }) {
  const { hex, icon } = POWERS[power]!;
  // Il blu manca solo dove c'è il giallo: lì entra la tinta nuova, mentre carta e nero restano come sono.
  const rows = PAPER.map((paper, i) => {
    const ink = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return `${ink} 0 ${(paper - PAPER[0] * ink) / PAPER[2]} 0 0`;
  });
  return (
    <>
      <svg className="pu-still" aria-hidden="true">
        <filter id="pu-inchiostro" colorInterpolationFilters="sRGB">
          <feColorMatrix values={`${rows.join(' ')} 0 0 0 1 0`} />
        </filter>
      </svg>
      {STILLS.map(({ shape, viewBox, fit, faces }) => (
        <svg key={shape} className="pu-still" data-shape={shape} viewBox={viewBox} preserveAspectRatio={fit} aria-hidden="true">
          {faces.map(({ cut, icon: place }, i) => (
            <g key={cut} clipPath={`url(#pu-faccia-${shape}-${i})`}>
              <clipPath id={`pu-faccia-${shape}-${i}`}>
                <polygon points={cut} />
              </clipPath>
              <polygon points={cut} fill={hex} />
              <path d={pixels(icon)} transform={place} />
            </g>
          ))}
        </svg>
      ))}
    </>
  );
}

/** Il potere lo cambia anche il selettore dell'oggetto: sta scritto in `--pu-power`, qui lo si rilegge. */
function usePower(): number {
  const [power, setPower] = useState(0);
  useEffect(() => {
    const sheet = document.getElementById('scheda');
    if (!sheet) return;
    const read = (): void => setPower(Math.min(POWERS.length - 1, Math.round(Number(sheet.style.getPropertyValue('--pu-power')) || 0)));
    read();
    const observer = new MutationObserver(read);
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, []);
  return power;
}
