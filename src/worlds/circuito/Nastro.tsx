import { useEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../../capabilities/detectCapabilities';
import { PLACE_NAMES } from './posta';

/** Che cosa si può fare in ogni posto, nell'ordine di `PLACE_NAMES`: le mani si scoprono leggendo il nastro, anche col dito. */
const PLACE_LINES: readonly Line[] = [
  ['righe di quaderno', 'pizzicane una'],
  ['controluce', 'sposta la lampada'],
  ['quattro onde', 'toccane una'],
  ['foglio a quadretti', 'disegnaci sopra'],
  ['tre coccarde', 'falle girare'],
  ['consegna', 'un tocco e riparte'],
  ['buio', 'premi il nodo ambra'],
  ['marchio', 'smontalo'],
  ['libro aperto', 'trascina e sfoglia'],
  ['cavo piatto', 'pizzicalo'],
];
/** Il foglio si chiama come la carta che gli si è scelta, nell'ordine di `PAPERS`. */
const SHEET_PLACE = PLACE_NAMES.indexOf('foglio') + 1;
const SHEETS = ['foglio a quadretti', 'foglio a righe', 'foglio bianco'];
/** In cima, prima di mettersi a leggere. */
const REST = 'tocca la carta o il nodo ambra';
/** Smontato, la stanza mostra i pezzi dovunque si sia arrivati a leggere. */
const APART: Line = ['marchio a pezzi', 'tocca un nome'];
/** Acceso il tasto, lo stesso nodo spegne. Solo lì: appena fuori è già di nuovo quello del giorno e della notte. */
const KEY_PLACE = PLACE_NAMES.indexOf('accensione') + 1;
const LIT: Line = ['acceso', 'ripremi il nodo ambra'];
/** Le tre forme del comando «Cambia forma». */
const FOLDS = ['vortice', 'coccarde', 'stelle filanti'];
/** Quanto resta stampato un comando, in ms, e quanto ci mette una lettera. */
const HOLD = 4200;
const KEYSTROKE = 24;

type Line = readonly [string, string];
export interface TapeState {
  night: boolean;
  /** Forma scelta col comando, spinte date, posto della visita (0 = riposo). */
  fold: number;
  pushes: number;
  place: number;
  /** Il tasto d'accensione: 0 = altrove, 1 = buio, 2 = acceso. */
  power: number;
  /** La carta del foglio nella stanza, contando da 1 nell'ordine di `PAPERS`: 0 = la stanza non c'è. */
  paper: number;
}

/** Il nastro della telescrivente: stampa ciò che si fa all'oggetto, poi torna a dire dove si è. Senza 3D non c'è niente da toccare: `isIdle`, e dice lo stato. */
export function Tape({ status, isIdle, isApart, night, fold, pushes, place, power, paper }: TapeState & { status: string; isIdle: boolean; isApart: boolean }) {
  const [event, setEvent] = useState<Line | null>(null);
  const seen = useRef({ night, fold, pushes, place });
  useEffect(() => {
    const before = seen.current;
    seen.current = { night, fold, pushes, place };
    let next: Line | null = null;
    if (pushes > before.pushes) next = ['gira --logo', `${pushes} ${pushes === 1 ? 'spinta' : 'spinte'}, più corrente`];
    else if (fold !== before.fold) next = ['piega --carta', FOLDS[fold] ?? ''];
    // Il buio del tasto d'accensione è del posto, non di chi preme «Giorno e notte».
    else if (night !== before.night && place === before.place && power === 0) next = ['luce', night ? 'notte, passa la corrente' : 'giorno'];
    if (next || place !== before.place) setEvent(next);
  }, [night, fold, pushes, place, power]);
  useEffect(() => {
    if (!event) return;
    const timer = setTimeout(() => setEvent(null), HOLD);
    return () => clearTimeout(timer);
  }, [event]);

  const [name, hint] = event ?? (isApart ? APART : power === 2 && place === KEY_PLACE ? LIT : PLACE_LINES[place - 1]) ?? ['circuito', isIdle ? status : REST];
  const command = !event && !isApart && place === SHEET_PLACE ? SHEETS[paper - 1]! : name;
  const text = `${command}: ${hint}`;
  const [typed, setTyped] = useState(text.length);
  useEffect(() => {
    if (detectCapabilities().reducedMotion) {
      setTyped(text.length);
      return;
    }
    let at = 0;
    setTyped(0);
    const timer = setInterval(() => {
      at += 1;
      setTyped(at);
      if (at >= text.length) clearInterval(timer);
    }, KEYSTROKE);
    return () => clearInterval(timer);
  }, [text]);

  return (
    <p className="ci-tape">
      {/* Si annuncia solo la risposta a un comando: scorrendo la scheda il posto cambia di continuo. */}
      <span className="ci-hidden" role="status">
        {event && text}
      </span>
      {!event && <span className="ci-hidden">{text}</span>}
      <span aria-hidden="true">
        <b>{text.slice(0, Math.min(typed, command.length + 1))}</b>
        {text.slice(command.length + 1, typed)}
        <i data-fermo={typed >= text.length} />
      </span>
    </p>
  );
}
