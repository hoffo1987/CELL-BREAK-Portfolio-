import type { CSSProperties } from 'react';
import type { ProjectEntry } from '../../types/project';
import { CueWord } from '../cues';
import { SeatMark } from './SeatMark';
import { Works } from './Works';

type Feature = ProjectEntry['features'][number];

/** Che cosa guarda la camera mentre si legge una regola. */
const SHOTS: Readonly<Record<string, string>> = {
  'Il draft': 'quadrante',
  'Sette sedi': 'sedi',
  'Lo scontro': 'scontro',
  'Altri tredici tavoli': 'tavoli',
  'Esplora il caveau': 'sala',
};

const nth = (i: number): CSSProperties => ({ '--i': i }) as CSSProperties;

/** La plancia del tavolo: ogni regola ha accanto il pezzo con cui si gioca. */
export function Rules({ features, visit }: { features: readonly Feature[]; visit: (shot: string) => void }) {
  return (
    <ul>
      {features.map(({ title, text }) => (
        <li key={title} data-shot={SHOTS[title]}>
          <h4>{title}</h4>
          {title === 'Sette sedi' ? <Seats text={text} /> : title === 'Esplora il caveau' ? <Works text={text} visit={visit} /> : <p>{text}</p>}
          {title === 'Il draft' && <Draft />}
          {title === 'Lo scontro' && <Duels />}
          {title === 'Online con un codice' && <Tumblers />}
        </li>
      ))}
    </ul>
  );
}

/** Quattordici estrazioni, a turno: le lastre cadono sulla plancia una rossa e una blu. */
const Draft = () => (
  <p className="vs-draft" data-reveal aria-hidden="true">
    {Array.from({ length: 14 }, (_, i) => (
      <i key={i} style={nth(i)} />
    ))}
  </p>
);

/** I nomi delle sedi diventano i tasti d'avorio della consolle: passandoci sopra si accende quello vero. */
function Seats({ text }: { text: string }) {
  const [list = '', ...rest] = text.split('. ');
  const names = list.split(/, | e /);
  if (names.length !== 7) return <p>{text}</p>;
  return (
    <>
      <ul className="vs-seats" data-reveal>
        {names.map((name, i) => (
          <li key={name} data-cue={`sede-${i}`} style={nth(i)}>
            <CueWord className="vs-seat">
              <span className="vs-key">
                <SeatMark index={i} />
                {name}
              </span>
            </CueWord>
          </li>
        ))}
      </ul>
      <p>{rest.join('. ')}</p>
    </>
  );
}

/** Sette duelli: le due squadre avanzano dai lati con il punteggio vero della consolle. */
const Duels = () => (
  <p className="vs-duels" aria-hidden="true">
    {Array.from({ length: 7 }, (_, i) => (
      <i key={i}>
        <SeatMark index={i} />
      </i>
    ))}
  </p>
);

/** Cinque caratteri: i cinque rulli della combinazione, senza lettere perché il codice lo sceglie chi apre la stanza. */
const Tumblers = () => (
  <p className="vs-code" data-reveal aria-hidden="true">
    {Array.from({ length: 5 }, (_, i) => (
      <i key={i} style={nth(i)} />
    ))}
  </p>
);
