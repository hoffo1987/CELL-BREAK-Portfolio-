import './tavole.css';
import './leve.css';
import { type ComponentType, type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../../capabilities/detectCapabilities';
import type { ProjectEntry } from '../../types/project';
import { send } from './posta';
import { useSignal } from './segnali';

/**
 * Le figure del foglio tecnico, una per lavorazione. Quattro si usano davvero e muovono il banco: i livelli, il bottone, la pellicola,
 * il tasto che ferma. Dove il banco non c'è, o non è ancora pronto, fanno da sole.
 */
interface TavolaProps {
  project: ProjectEntry;
  /** Senza il banco: le figure tengono da sole il proprio stato. */
  isFlat: boolean;
}

/** Le forme dell'icona dell'app, nelle sue unità, un livello per foglio. I crocini stanno nel margine, fuori dalla stampa. */
const GRID = Array.from({ length: 9 }, (_, i) => `M${i * 6} 0V48M0 ${i * 6}H48`).join('');
const CROSS = [[-5, -5], [53, -5], [-5, 53], [53, 53]]
  .map(([x, y]) => `M${x! - 2.6} ${y}h5.2M${x} ${y! - 2.6}v5.2M${x! - 1.5} ${y}a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0`)
  .join('');
const ARROW = 'M21 8h6v17h8L24 36 13 25h8z';
const TRAY = 'M9 37h30v5H9z';
const LEVELS = [
  { name: 'fondo', shape: 'M0 0h48v48H0z' },
  { name: 'griglia', shape: GRID },
  { name: 'vassoio', shape: TRAY },
  { name: 'asta', shape: 'M21 8h6v17h-6z' },
  { name: 'punta', shape: 'M13 25h22L24 36z' },
  { name: 'crocini', shape: CROSS },
] as const;
const NATURAL = LEVELS.map((_, i) => i);

/** Il numero d'ordine di un pezzo, per il CSS. */
const nth = (i: number): CSSProperties => ({ '--i': i }) as CSSProperties;

/** Una figura parte quando la sua metà è entrata nella parte che si legge: il segnale sta su un punto, non sul bordo di sopra. */
function Figura({ name, children }: { name: string; children: ReactNode }) {
  return (
    <figure className={`ts-fig ${name}`}>
      <span className="ts-eye" data-reveal aria-hidden="true" />
      {children}
    </figure>
  );
}

/** I livelli separati, con le misure del disegno: scorrendo la pila si apre, poi si tracciano le quote. */
export function Esplosa() {
  const films = [LEVELS[0], LEVELS[2], LEVELS[3], LEVELS[4]];
  const quotes = [
    { line: 'M-6 0V48', ends: 'M-8 0H-1M-8 48H-1', text: '48', at: [-8.4, 24], turn: -90 },
    { line: 'M9 32H39', ends: 'M9 30V36M39 30V36', text: '30', at: [24, 30.2], turn: 0 },
    { line: 'M32 8V25', ends: 'M28 8H34M28 25H34', text: '17', at: [34.6, 16.5], turn: 90 },
    { line: 'M13 20H35', ends: 'M13 18V24M35 18V24', text: '22', at: [24, 18.2], turn: 0 },
  ] as const;
  return (
    <figure className="ts-esplosa">
      <svg viewBox="0 0 176 76" aria-hidden="true">
        <marker id="ts-punta" viewBox="0 0 8 4" refX="8" refY="2" markerWidth="8" markerHeight="4" orient="auto-start-reverse">
          <path d="M0 0 8 2 0 4z" />
        </marker>
        {films.map(({ name, shape }, i) => (
          <g key={name} className="ts-film" style={nth(i)}>
            <g transform={`matrix(.8 .24 0 1 ${22 + i * 34} ${7 + i})`}>
              <path className="ts-acetato" d="M0 0h48v48H0z" />
              <path className="ts-forma" d={shape} />
              <g className="ts-quota">
                <path d={quotes[i]!.ends} />
                <path d={quotes[i]!.line} pathLength="1" markerStart="url(#ts-punta)" markerEnd="url(#ts-punta)" />
                <text transform={`translate(${quotes[i]!.at.join(' ')}) rotate(${quotes[i]!.turn})`}>{quotes[i]!.text}</text>
              </g>
            </g>
          </g>
        ))}
      </svg>
      <figcaption>I livelli dell'icona dell'app, uno per foglio: fondo, vassoio, asta, punta.</figcaption>
    </figure>
  );
}

/** I fogli della pressa, nell'ordine in cui stanno. Le due frecce spostano quello scelto, sul banco e nell'immagine finita. */
function Livelli({ isFlat }: TavolaProps) {
  const told = useSignal('--ordine', 123456);
  const [own, setOwn] = useState(NATURAL);
  const order = isFlat ? own : [...String(told)].map((digit) => Number(digit) - 1);
  // Si parte dalla griglia: è il foglio che spostato di un posto cambia subito l'immagine.
  const [picked, pick] = useState(1);
  const place = order.indexOf(picked);

  // Lo scambio si vede: ogni riga parte da dov'era. Le righe sono alte uguali, quindi basta contare i posti.
  const rows = useRef<(HTMLLabelElement | null)[]>([]);
  const last = useRef(order);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = order;
    if (detectCapabilities().reducedMotion) return;
    order.forEach((sheet, now) => {
      const hop = now - before.indexOf(sheet);
      if (hop === 0) return;
      rows.current[sheet]?.animate([{ transform: `translateY(${hop * 100}%)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,.7,.2,1)' });
    });
  });

  const shift = (by: 1 | -1): void => {
    const to = place + by;
    if (to < 0 || to >= order.length) return;
    if (!isFlat) return send('sposta', { sheet: picked, by });
    const next = [...order];
    [next[place], next[to]] = [next[to]!, next[place]!];
    setOwn(next);
  };

  return (
    <Figura name="ts-livelli">
      <fieldset>
        <legend className="visually-hidden">I sei fogli sul banco, da quello davanti al fondo</legend>
        {/* I posti che restano, fino a dodici. */}
        <span className="ts-posti" aria-hidden="true">
          12
        </span>
        {[...order].reverse().map((sheet) => (
          <label
            key={sheet}
            ref={(row) => {
              rows.current[sheet] = row;
            }}
          >
            <input type="radio" name="ts-livello" checked={sheet === picked} onChange={() => pick(sheet)} />
            <b>{order.indexOf(sheet) + 1}</b>
            <Lastra order={[sheet]} />
            <span>{LEVELS[sheet]!.name}</span>
          </label>
        ))}
      </fieldset>
      <div className="ts-frecce">
        <button type="button" aria-disabled={place === order.length - 1} onClick={() => shift(1)}>
          <Punta /> Porta su
        </button>
        <button type="button" aria-disabled={place === 0} onClick={() => shift(-1)}>
          <Punta /> Porta giù
        </button>
      </div>
      <div className="ts-esito" aria-hidden="true">
        <Lastra order={order} />
        <span>PNG</span>
      </div>
      <output className="visually-hidden">Dal fondo: {order.map((sheet) => LEVELS[sheet]!.name).join(', ')}</output>
    </Figura>
  );
}

/** Uno o più livelli sulla scacchiera della trasparenza, il primo sotto a tutti. */
function Lastra({ order }: { order: readonly number[] }) {
  return (
    <svg className="ts-lastra" viewBox="-8 -8 64 64" aria-hidden="true">
      {order.map((sheet) => (
        <path key={sheet} className={`ts-${LEVELS[sheet]!.name}`} d={LEVELS[sheet]!.shape} />
      ))}
    </svg>
  );
}
const Punta = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4 21 14h-6v6H9v-6H3z" />
  </svg>
);

/** Il campo, il bottone e il vassoio come in uno schema elettrico: il bottone è l'interruttore, e finché non si tocca il circuito è aperto. */
function Campo({ isFlat }: TavolaProps) {
  const told = useSignal('--salva');
  const [own, setOwn] = useState(0);
  const trips = isFlat ? own : told;
  return (
    <Figura name="ts-campo">
      <p className="ts-url" aria-hidden="true">
        https://
        <i />
        <i />
      </p>
      <div className="ts-circuito">
        <button type="button" onClick={() => (isFlat ? setOwn(own + 1) : send('salva', null))}>
          {trips > 0 ? 'Rifai' : 'Salva'}
        </button>
        <div key={trips} className="ts-filo" data-on={trips > 0} aria-hidden="true">
          <i />
          <svg viewBox="0 0 72 48">
            <path className="ts-arco" d="M54.5 12.3A46 46 0 0 1 60 36" />
            <path className="ts-leva" d="M12 33H60V39H12z" />
            <circle cx="12" cy="36" r="5" />
            <circle cx="60" cy="36" r="5" />
          </svg>
          <b />
        </div>
        <svg key={`v${trips}`} className="ts-vassoio-pieno" data-on={trips > 0} viewBox="0 0 48 48" aria-hidden="true">
          <path className="ts-fondo" d={LEVELS[0].shape} />
          <path d={ARROW} />
          <path d={TRAY} />
        </svg>
      </div>
    </Figura>
  );
}

const FRAMES = 12;
const PIECES = 4;
/** Di quanto la freccia sta sopra il suo posto nel primo fotogramma, in unità dell'icona: come sulla pellicola del banco. */
const FALL = 26;

/** Le tre versioni e quella scelta, coi suoi spezzoni. Il mirino è un cursore vero: porta la pellicola del banco dove lo si mette. */
function Pellicola({ isFlat }: TavolaProps) {
  const told = useSignal('--fotogramma');
  const [own, setOwn] = useState(1);
  // Zero: il banco non sta proiettando, e il mirino resta dove lo si è messo.
  const frame = isFlat ? own : told || own;
  return (
    <Figura name="ts-pellicola">
      <span className="ts-scarto" aria-hidden="true" />
      <span className="ts-scarto" aria-hidden="true" />
      <div className="ts-spezzoni">
        {Array.from({ length: PIECES }, (_, piece) => (
          <svg key={piece} viewBox="0 0 120 76" aria-hidden="true" style={nth(piece)}>
            <path className="ts-base" d="M0 0h120v52H0z" />
            <path className="ts-fori" d="M0 3.6h120M0 48.4h120" />
            {Array.from({ length: FRAMES / PIECES }, (_, i) => {
              const fall = FALL * (1 - (piece * 3 + i) / (FRAMES - 1));
              return (
                <svg key={i} x={i * 40 + 3} y="9" width="34" height="34" viewBox="0 0 48 48">
                  <path className="ts-quadro" d={LEVELS[0].shape} />
                  <path d={ARROW} transform={`translate(0 ${-fall})`} />
                  <path d={TRAY} />
                </svg>
              );
            })}
            <g className="ts-suono">
              <path className="ts-base" d="M0 54h120v22H0z" />
              <path d={VOICE[piece]} />
            </g>
          </svg>
        ))}
        <input
          type="range"
          min={1}
          max={FRAMES}
          value={frame}
          aria-label="Fotogramma del video"
          onChange={(event) => {
            const wanted = event.target.valueAsNumber;
            setOwn(wanted);
            send('fotogramma', wanted - 1);
          }}
        />
      </div>
    </Figura>
  );
}
/** La colonna del suono, spezzone per spezzone: la stessa onda della pellicola sul banco. */
const VOICE = Array.from({ length: PIECES }, (_, piece) =>
  Array.from({ length: 60 }, (_, i) => {
    const run = (piece + i / 60) * 2.16;
    const swell = Math.abs(Math.sin(run * 2.1) * 0.5 + Math.sin(run * 5.3 + 1.2) * 0.3 + Math.sin(run * 11.7) * 0.2);
    const tall = (0.6 + 9 * swell * (0.45 + 0.55 * Math.abs(Math.sin(run * 46)))).toFixed(1);
    return `M${i * 2 + 1} ${65 - Number(tall)}v${2 * Number(tall)}`;
  }).join(''),
);

/** I byte del titolo di questa scheda, veri: quelli che entrano e quelli che escono. */
function Byte({ project }: TavolaProps) {
  const letters = [...project.title];
  const codes = letters.map((letter) => letter.charCodeAt(0).toString(16).toUpperCase());
  return (
    <Figura name="ts-byte">
      <table>
        <tbody>
          <tr>
            <th scope="row">file</th>
            {letters.map((letter, i) => (
              <td key={i} style={nth(i)}>
                {letter}
              </td>
            ))}
          </tr>
          {['entra', 'esce'].map((way) => (
            <tr key={way}>
              <th scope="row">{way}</th>
              {codes.map((code, i) => (
                <td key={i} style={nth(i)}>
                  {code}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>Per esempio il titolo di questa scheda, byte per byte.</figcaption>
    </Figura>
  );
}

/** Quale pezzo dell'icona si guarda da vicino, in unità sue: un'unità è un punto dell'immagine. */
const CROP = { x: 6, y: 21, w: 36, h: 23 };

/** La punta dell'icona ingrandita punto per punto. La disegna il browser a 48 punti di lato: le mezze tinte ai bordi sono quelle vere. */
function Punti() {
  const draw = (canvas: HTMLCanvasElement | null): void => {
    const pen = canvas?.getContext('2d');
    if (!pen) return;
    pen.setTransform(1, 0, 0, 1, -CROP.x, -CROP.y);
    pen.clearRect(0, 0, 48, 48);
    pen.fillStyle = '#79e5c1';
    pen.fill(new Path2D(ARROW));
    pen.fill(new Path2D(TRAY));
  };
  return (
    <Figura name="ts-punti">
      <div style={{ '--col': CROP.w, '--row': CROP.h } as CSSProperties}>
        <canvas ref={draw} width={CROP.w} height={CROP.h} aria-hidden="true" />
        <i aria-hidden="true" />
      </div>
      <figcaption>La punta dell'icona, punto per punto: sui bordi la tinta è a metà e lascia vedere la scacchiera.</figcaption>
    </Figura>
  );
}

/** Una pagina è un pezzo solo; passando dalla stampa si divide in fogli. */
function Fogli() {
  const rows = (from: number, x: number, count: number, wide: number): string =>
    Array.from({ length: count }, (_, i) => `M${x} ${from + i * 9}h${wide * (i === count - 1 ? 0.6 : 1 - ((i * 7) % 4) * 0.05)}`).join('');
  return (
    <Figura name="ts-fogli">
      <svg viewBox="0 0 634 330" aria-hidden="true">
        <path className="ts-taglio" d="M0 110H634M0 220H634" />
        {[0, 1, 2].map((i) => (
          <g key={i} style={nth(i)}>
            <path className="ts-carta" d={`M1 ${i * 110}h198v110H1z`} />
          </g>
        ))}
        <g style={nth(0)}>
          <path className="ts-fondo" d="M16 14h168v14H16z" />
          <path className="ts-fondo" d="M16 40h74v56H16z" />
          <g transform="translate(25 40) scale(1.16)">
            <path className="ts-menta" d={ARROW + TRAY} />
          </g>
          <path className="ts-testo" d={rows(44, 104, 6, 80)} />
        </g>
        <g style={nth(1)}>
          <path className="ts-testo" d={rows(126, 16, 10, 76) + rows(126, 108, 10, 76)} />
        </g>
        <g style={nth(2)}>
          <path className="ts-testo" d={rows(236, 16, 9, 76) + rows(236, 108, 4, 76)} />
          <path className="ts-menta" d="M108 284h76v28h-76z" />
        </g>
      </svg>
    </Figura>
  );
}

/** La notifica col suo avanzamento, lo stesso che corre nel bordo del vetro. */
function Notifica({ project, isFlat }: TavolaProps) {
  const fill = useSignal('--avanzamento');
  const told = useSignal('--corre') > 0.5;
  const [own, setOwn] = useState(true);
  const isRunning = isFlat ? own : told;
  const amount = isFlat ? Number(own) * 0.62 : fill;
  const state = isRunning ? `${Math.round(amount * 100)} %` : amount >= 1 ? 'finito' : 'fermo';
  return (
    <Figura name="ts-notifica">
      <div data-state={isRunning ? 'corre' : state}>
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path className="ts-fondo" d={LEVELS[0].shape} />
          <path className="ts-menta" d={ARROW + TRAY} />
        </svg>
        <b>{project.title}</b>
        <span className="ts-stato">{state}</span>
        <span className="ts-barra" role="progressbar" aria-label="Avanzamento del salvataggio" aria-valuenow={Math.round(amount * 100)}>
          <i style={{ transform: `scaleX(${amount})` }} />
        </span>
        <button type="button" onClick={() => (isFlat ? setOwn(!own) : send('ferma', null))}>
          {isRunning ? 'Ferma' : 'Ricomincia'}
        </button>
      </div>
      <svg className="ts-strappo" viewBox="0 0 400 24" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 8H168L180 0 220 24 232 14H400" />
      </svg>
    </Figura>
  );
}

/** Per ogni lavorazione, nell'ordine in cui le elenca il progetto: il posto sul banco e la figura. */
export const LAVORAZIONI: readonly { shot: string; Tavola: ComponentType<TavolaProps> }[] = [
  { shot: 'livelli', Tavola: Livelli },
  { shot: 'filo', Tavola: Campo },
  { shot: 'nastri', Tavola: Pellicola },
  { shot: 'busta', Tavola: Byte },
  { shot: 'retino', Tavola: Punti },
  { shot: 'pagina', Tavola: Fogli },
  { shot: 'barra', Tavola: Notifica },
];

/** Il segno che la pressa lascia in fondo al foglio: l'icona, e la data. */
export function Timbro({ date, isFlat }: { date: string; isFlat: boolean }) {
  const isStruck = useSignal('--timbro') > 0.5 || isFlat;
  return (
    <div className="ts-timbro" data-struck={isStruck} aria-hidden="true">
      <svg viewBox="0 0 48 48">
        <path fillRule="evenodd" d={`M0 0h48v48H0z${ARROW}${TRAY}`} />
      </svg>
      <span>{date}</span>
    </div>
  );
}
