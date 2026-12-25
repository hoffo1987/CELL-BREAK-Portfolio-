import type { DeckSnapshot } from '../state/deckLink';
import { PROJECTS, railProjects } from '../state/projects';
import { DeckMore } from './TelemetryDeck';

interface Move {
  does: string;
  how?: React.ReactNode;
  keys?: string[];
  /** Un tasto rapido: vale solo se le lettere sono accese. */
  letter?: string;
}

const SIDES = `${railProjects('main').length} progetti principali e ${PROJECTS.length - railProjects('main').length} lati B`;

const MOVES: Move[] = [
  { does: 'Cambia progetto', how: 'Taglia lo sfondo con un gesto veloce', keys: ['←', '→'] },
  {
    does: 'Guarda tutti i progetti',
    how: (
      <>
        <span className="for-mouse">Rotella verso di te; in avanti rientri</span>
        <span className="for-touch">Tocca CELL-BREAK in alto</span>
      </>
    ),
    keys: ['↓'],
  },
  { does: 'Gira l’oggetto', how: 'Trascinalo' },
  {
    does: 'Smonta l’oggetto',
    how: (
      <>
        <span className="for-mouse">Un colpo, oppure tieni premuto per sbirciare</span>
        <span className="for-touch">Poi tocca il nome di un pezzo</span>
      </>
    ),
    keys: ['Spazio'],
  },
  { does: 'Entra nel mondo del progetto', how: 'Scegli di nuovo il suo nome nel menu', keys: ['Invio'] },
  { does: 'MAIN // B-SIDES', how: SIDES, letter: 'C' },
];
const SOUND: Move[] = [
  { does: 'Musica', letter: 'P' },
  { does: 'Muto', letter: 'M' },
];

/** I gesti e i tasti del palco: il sito li usa ovunque ma non li scrive in nessun altro posto. */
export function DeckGuide({ hotkeys, audio }: Pick<DeckSnapshot, 'hotkeys' | 'audio'>) {
  const moves = [...MOVES, ...(hotkeys ? SOUND.slice(audio.hasMusic ? 0 : 1) : [])].map(({ letter, ...move }) => ({
    ...move,
    keys: letter ? (hotkeys ? [letter] : undefined) : move.keys,
  }));
  return (
    <DeckMore label="Comandi" note="I gesti e i tasti del sito">
      <dl className="deck-guide">
        {moves.map(({ does, how, keys }) => (
          <div key={does}>
            <dt>{does}</dt>
            {how && <dd>{how}</dd>}
            {keys && (
              <dd className="keys">
                {keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </DeckMore>
  );
}
