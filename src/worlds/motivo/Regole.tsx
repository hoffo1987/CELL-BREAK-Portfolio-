import './regole.css';
import type { ReactNode } from 'react';
import type { ProjectFeature } from '../../types/project';
import { CueWord } from '../cues';
import { useMelodia } from './ascolto';
import { Figurina, Laccio, storta } from './carta';
import { MELODIA, TACCHE } from './giostra';
import { VERBI } from './notte';

/** Una regola è un cartiglio con la sua scenetta di carta: la recita arrivando, e di nuovo quando la si tocca. */
interface Quadro {
  /** Da dove la guarda la camera. */
  posto: string;
  scena: ReactNode;
  gradi: number;
  sposta: number;
}

/** Due figure, due maschere: si scambiano il posto girando l'una attorno all'altra. */
const SCAMBIO = (
  <span className="mo-scena mo-scambio">
    <Figurina nome="figura" />
    <Figurina nome="altra" />
    <span className="mo-giro">
      <Figurina nome="andare" />
      <Figurina nome="ardere" />
    </span>
  </span>
);

/** Quattro nodi di spago e poi giù, fino a picchiare sul bordo. */
const CADUTA = (
  <span className="mo-scena mo-caduta">
    <i />
    <Figurina nome="luna" />
  </span>
);

/** Appesa al suo punto di domanda, con la stanza che si accende. */
const DOMANDA = (
  <span className="mo-scena mo-domanda">
    <svg viewBox="0 0 40 64" aria-hidden="true">
      <path d="M20 63V39q0-7 6-11 8-6 7-14Q31 3 20 3 9 3 7 13" />
    </svg>
    <Figurina nome="pietra" />
  </span>
);

/** Quello che l'aiuto dice piano: parte dal cappuccio e arriva al volto da scegliere. */
const SUSSURRO = (
  <span className="mo-scena mo-bisbiglio">
    <Figurina nome="spalle" />
    <svg viewBox="0 0 300 70" aria-hidden="true">
      <path d="M296 22c-24-16-40 18-66 12s-28-26-56-14-30 34-60 26-34-22-62-10-24 18-48 14" />
    </svg>
    <Figurina nome="restare" />
  </span>
);

/** Una tacca su sei è una pausa: sulla striscia si contano solo le note che si vedono. */
const NOTE = MELODIA.filter((lamella) => lamella >= 0).length;

/** Che cosa sta suonando, detto in una riga sola: la riga non deve mai cambiare altezza. */
const diceNote = (tacche: number, suonate: number): string => {
  if (tacche >= TACCHE) return 'La melodia è venuta intera.';
  if (suonate === 0) return 'Gira la corona con calma, allo stesso passo.';
  if (tacche < 0) return `Suona da solo: nota ${suonate} di ${NOTE}.`;
  return `${suonate === 1 ? 'Una nota' : `${suonate} note`} di fila su ${NOTE}.`;
};

/** La striscia di carta di un carillon: un foro per nota, più in alto se è più acuta. Quelli appena suonati si riempiono d'oro. */
function Striscia() {
  const { note, nota } = useMelodia();
  const isSuonata = (i: number): boolean => (nota - i + TACCHE) % TACCHE < Math.abs(note);
  return (
    <>
      <span className="mo-scena mo-striscia">
        <svg viewBox="0 0 480 84" preserveAspectRatio="none" aria-hidden="true">
          <path className="mo-righi" d="M0 9H480M0 20H480M0 31H480M0 42H480M0 53H480M0 64H480M0 75H480" />
          <path className="mo-righi" d="M60 3V81M120 3V81M180 3V81M240 3V81M300 3V81M360 3V81M420 3V81" />
          {MELODIA.map(
            (lamella, i) =>
              lamella >= 0 && (
                <rect key={i} data-suonata={isSuonata(i)} x={i * 20 + 4} y={(13 - lamella) * 11 + 4.5} width="12" height="9" rx="4.5" />
              ),
          )}
        </svg>
      </span>
      <small>{diceNote(note, MELODIA.filter((lamella, i) => lamella >= 0 && isSuonata(i)).length)}</small>
    </>
  );
}

const QUADRI: Readonly<Record<string, Quadro>> = {
  'Un gesto solo': { posto: 'gesto', scena: SCAMBIO, gradi: 0.5, sposta: 0.6 },
  'La luna cade': { posto: 'luna', scena: CADUTA, gradi: -0.6, sposta: 0 },
  'Perché?': { posto: 'perche', scena: DOMANDA, gradi: 0.4, sposta: 0.9 },
  'Il carillon': { posto: 'carillon', scena: <Striscia />, gradi: -0.4, sposta: 0.2 },
  'Un sussurro che spiega': { posto: 'sussurro', scena: SUSSURRO, gradi: 0.6, sposta: 0.7 },
};

export function Regole({ features }: { features: readonly ProjectFeature[] }) {
  return (
    <section className="mo-regole" aria-label="Come si gioca">
      <dl>
        {features.map(({ title, text }) => {
          const quadro = QUADRI[title];
          if (!quadro) return <Verbi key={title} title={title} text={text} />;
          return (
            <div key={title} className="mo-carta mo-regola" data-quadro={quadro.posto} data-shot={quadro.posto} data-reveal style={storta(quadro.gradi, quadro.sposta)}>
              <dt>
                <Laccio />
                {title}
              </dt>
              <dd>
                {text}
                {quadro.scena}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** Un verbo per tavola, appese una sotto l'altra. Ogni maschera arriva facendo quello che dice. */
function Verbi({ title, text }: ProjectFeature) {
  const frasi = text.match(/[^.]+\./g) ?? [];
  return (
    <div className="mo-verbi">
      <dt className="mo-carta" data-reveal style={storta(-0.5, 0.2)}>
        <Laccio />
        {title}
      </dt>
      <dd>
        {VERBI.map((verbo, i) => (
          <p key={verbo} data-verbo={verbo} data-shot={verbo} data-cue={verbo} data-reveal>
            <Figurina nome={verbo} />
            {/* La parola che dà il nome alla maschera ne prende il colore. */}
            <span>
              {(frasi[i] ?? '')
                .trim()
                .split(new RegExp(`(${verbo})`, 'i'))
                .map((pezzo) =>
                  pezzo.toLowerCase() === verbo ? (
                    <strong key={pezzo}>
                      <CueWord className="mo-cue">{pezzo}</CueWord>
                    </strong>
                  ) : (
                    pezzo
                  ),
                )}
            </span>
          </p>
        ))}
      </dd>
    </div>
  );
}
