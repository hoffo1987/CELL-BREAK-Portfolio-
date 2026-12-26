import { type CSSProperties, type ReactNode, useState } from 'react';
import { intesa } from './intesa';
import { beachAt, GAP, HOMES, LAKE, LANE, orderOf, PIECES, RISE, RIVER, ROAD, RUINS, SIDE, type Spot, TOWER } from './mappa';

/**
 * Le tavole del manuale: incisioni in ottone accanto alle regole. Sono figure di ciò che il testo dice già,
 * quindi chi ascolta le salta; i bottoni invece parlano con la scena.
 */

type Point = readonly [x: number, y: number];

/** Un valore passato al CSS come proprietà. */
const vars = (values: Readonly<Record<`--${string}`, string | number>>): CSSProperties => values as CSSProperties;

/** Un tratto che si disegna: `pathLength` 1 fa valere la stessa animazione per ogni lunghezza. */
function Line({ d, className = 'lan-line', at = 0 }: { d: string; className?: string; at?: number }) {
  return <path className={className} d={d} pathLength={1} style={vars({ '--at': at })} />;
}

/** Lo stesso segno in più posti. */
const marks = (points: readonly Point[], glyph: string): string => points.map(([x, y]) => `M${round(x)} ${round(y)}${glyph}`).join('');
const round = (n: number): number => Math.round(n * 10) / 10;

/** Punti a distanza uguale lungo una spezzata. */
function dotsAlong(points: readonly Point[], gap: number): Point[] {
  const dots: Point[] = [];
  let rest = 0;
  for (let i = 1; i < points.length; i++) {
    const [[ax, ay], [bx, by]] = [points[i - 1]!, points[i]!];
    const long = Math.hypot(bx - ax, by - ay);
    for (; rest <= long; rest += gap) dots.push([ax + ((bx - ax) * rest) / long, ay + ((by - ay) * rest) / long]);
    rest -= long;
  }
  return dots;
}

function Dots({ points, gap = 8, from = 0 }: { points: readonly Point[]; gap?: number; from?: number }) {
  const dots = dotsAlong(points, gap);
  return dots.map(([x, y], i) => <circle key={i} className="lan-dot" cx={x} cy={y} r={1.9} style={vars({ '--at': from + (i / dots.length) * 0.45 })} />);
}

/** Una miniatura col suo piedistallo, vista da lontano: l'origine è il centro della base. */
function Pawn({ x, y, className = '' }: { x: number; y: number; className?: string }) {
  return (
    <g className={`lan-pawn ${className}`} transform={`translate(${x} ${y})`}>
      <ellipse cx="0" cy="0" rx="10" ry="4.4" />
      <path d="M-5.5-2c.3-6 1.7-10 3.6-12a4.6 4.6 0 1 1 3.8 0c1.9 2 3.3 6 3.6 12z" />
    </g>
  );
}

// ---------------------------------------------------------------- un mondo senza bordi

/** Dalla griglia della mappa al foglio: girata di 45 gradi e schiacciata, come la si guarda dal tavolo. */
const ZOOM = 400 / (6 * SIDE * Math.SQRT1_2);
const sheet = ([x, z]: Spot): Point => [((x + z) * Math.SQRT1_2 + SIDE * Math.SQRT2) * ZOOM, (((z - x) * Math.SQRT1_2 + SIDE * Math.SQRT1_2 * 5) * ZOOM) / 2];
const HALF_TILE: Point = [SIDE * Math.SQRT1_2 * ZOOM, (SIDE * Math.SQRT1_2 * ZOOM) / 2];
const TILE = `M0 ${-HALF_TILE[1]} ${HALF_TILE[0]} 0 0 ${HALF_TILE[1]} ${-HALF_TILE[0]} 0z`;

/** Una curva che passa dai punti (Catmull-Rom scritta come Bézier). */
function curve(spots: readonly Spot[]): string {
  const p = spots.map(sheet);
  let d = `M${p[0]!.map(round).join(' ')}`;
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, e] = [p[Math.max(0, i - 1)]!, p[i]!, p[i + 1]!, p[Math.min(p.length - 1, i + 2)]!];
    d += `C${[b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6, ...c].map(round).join(' ')}`;
  }
  return d;
}

const COAST = curve(Array.from({ length: 12 }, (_, i): Spot => [2 + i * 0.76, beachAt(2 + i * 0.76)]));
/** I segni di una mappa vecchia: posto e disegno. */
const PINES: readonly Spot[] = [
  [2.6, -3], [3.3, -3.6], [2.9, -4.8], [3.7, -5.4], [5, -3.2], [5.8, -4], [6.8, -3.2], [7.2, -5.5], [8, -6.5],
  [9.3, -5.7], [9.9, -4.6], [-0.9, -3.2], [0.5, -3.8], [-0.4, -4.8], [1, -5.2], [6.9, -7.2], [8.6, -7.8],
];
const OAKS: readonly Spot[] = [[7.2, 1.2], [7.8, 1.9], [8.6, 1.6], [6.2, -2.6]];
const PEAKS: readonly Spot[] = [[11.2, 1.1], [12.4, 0.4], [13.5, 1.3], [11.6, -2.6], [13, -2.9], [12.3, -4.9], [13.6, -5.6]];
const WAVES: readonly Spot[] = [[4.4, 3.8], [3.3, 5], [5.3, 5.1], [7.4, 3.7], [8.9, 4.4], [7.6, 5.3]];

/** La stessa mappa che sale oltre il tavolo. Ogni pezzo ne ritaglia la sua parte, e porta il numero di quando è nato. */
export function BorderlessMap({ isLive }: { isLive: boolean }) {
  const [order, setOrder] = useState(intesa.order);
  const rank = orderOf(order);
  const [lakeX, lakeY] = sheet([LAKE.x, LAKE.z]);
  return (
    <>
      <svg className="lan-fig lan-map" viewBox="0 -4 400 220" aria-hidden="true" key={order} style={vars({ '--rise': `${RISE * 0.55}s`, '--gap': `${GAP * 0.3}s` })}>
        <defs>
          <clipPath id="lan-tile">
            <path d={TILE} />
          </clipPath>
          <g id="lan-chart">
            <path className="lan-river" d={curve(RIVER)} />
            <ellipse className="lan-lake" cx={lakeX} cy={lakeY} rx={LAKE.half[0] * ZOOM} ry={LAKE.half[1] * ZOOM * 0.62} transform={`rotate(-14 ${lakeX} ${lakeY})`} />
            <path className="lan-road" d={curve(ROAD) + curve(LANE)} />
            <path d={COAST} />
            <path d={marks(PINES.map(sheet), 'm-5 0 5-13 5 13z')} />
            <path d={marks(OAKS.map(sheet), 'm-1 1v-5m2 5v-5m-1 0a5 5 0 1 1 .1 0')} />
            <path d={marks(PEAKS.map(sheet), 'm-13 0 13-21 13 21m-9-14 4 3 3-3')} />
            <path className="lan-faint" d={marks(WAVES.map(sheet), 'm-14 0q4-5 8 0t8 0 8 0')} />
            <path className="lan-home" d={marks(HOMES.map(([, x, z]) => sheet([x, z])), 'm-6 0v-6l6-5 6 5v6z')} />
            <path d={marks([sheet(RUINS)], 'm-9 0v-10m6 10v-13m6 13v-8m6 8v-12m-20 0h22')} />
            <path className="lan-home" d={marks([sheet(TOWER)], 'm-4 0v-16h8v16zm-1-16v-3h10v3z')} />
          </g>
        </defs>
        {PIECES.map((piece, i) => {
          const [x, y] = sheet([piece[0] * SIDE, piece[1] * SIDE]);
          return (
            <g key={i} transform={`translate(${round(x)} ${round(y)})`}>
              <g className="lan-tile" style={vars({ '--rank': rank[i]! })}>
                <path className="lan-soil" d={`M${-HALF_TILE[0]} 0 0 ${HALF_TILE[1]} ${HALF_TILE[0]} 0v7L0 ${HALF_TILE[1] + 7} ${-HALF_TILE[0]} 7z`} />
                <path className="lan-ground" d={TILE} />
                <g clipPath="url(#lan-tile)">
                  <use href="#lan-chart" x={round(-x)} y={round(-y)} />
                  {i === 0 && <ellipse className="lan-well" cx="0" cy="0" rx={1.8 * ZOOM} ry={0.9 * ZOOM} />}
                </g>
                <circle className="lan-token" cx="0" cy={round(HALF_TILE[1] - 11)} r="9.5" />
                <text x="0" y={round(HALF_TILE[1] - 6)}>
                  {rank[i]! + 1}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      <p className="lan-note">I numeri dicono in che ordine sono nati i pezzi.</p>
      {isLive && (
        <button
          type="button"
          className="lan-key"
          data-cue="bordi"
          onClick={() => {
            intesa.order += 1;
            setOrder(intesa.order);
          }}
        >
          <Glyph d="M4 9a8.5 8.5 0 0 1 15-2.5L21 9 M21 4v5h-5 M20 15a8.5 8.5 0 0 1-15 2.5L3 15 M3 20v-5h5" />
          Genera in un altro ordine
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- la cripta

const ROUTE: readonly Point[] = [[205, 14], [205, 92], [345, 92], [345, 175], [213, 175], [213, 14]];
const SCONCES: readonly Point[] = [[156, 64], [264, 64], [36, 70], [90, 70], [322, 56], [370, 56], [172, 200], [246, 200]];
/** Gradini, colonne, casse e altare. */
const STEPS = 'M202 38h14m-13 5h12m-11 5h10m-9 5h8';
const COLUMNS = 'M170 70v12h12V70zm68 0v12h12V70zm-68 40v12h12v-12zm68 0v12h12v-12z';
const CHESTS = 'M326 64h16v8h-16zm24 0h16v8h-16zM194 188h30v7h-30z';

/** La pianta di un sotterraneo come sui moduli di una volta: si scende, si gira, si risale dallo stesso ingresso. */
export function CryptPlan() {
  const wall = 'M200 34V64H150V88H96V70H30V130H96V104H150V128H200V152H166V200H252V182H352V118H376V56H316V84H270V64H218V34M270 100H316V118H338V168H252V152H218V128H270z';
  return (
    <svg className="lan-fig" viewBox="0 0 400 212" aria-hidden="true">
      <defs>
        <pattern id="lan-hatch" width="9" height="9" patternUnits="userSpaceOnUse">
          <path d="m0 3 3-3m0 9 6-6M1 6l3 3" />
        </pattern>
      </defs>
      <path className="lan-rock" d={wall} />
      <path className="lan-floor" d={wall} fillRule="evenodd" />
      <Line d={wall} />
      <path className="lan-faint" d={STEPS + COLUMNS + CHESTS} />
      <circle className="lan-faint" cx="63" cy="100" r="13" />
      <circle className="lan-faint" cx="63" cy="100" r="8" />
      <path className="lan-torch" d={marks(SCONCES, 'm0-1c-2.5-3 0-5 0-8 2.5 3 2.5 5 0 8z')} />
      <Dots points={ROUTE} from={0.2} />
      <path className="lan-arrow" d="m208.5 19 4.5-7 4.5 7" />
      <text x="226" y="22">
        ingresso
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------- decide il server

/** Una cella vista dal tavolo. */
const cellAt = (x: number, y: number, s = 1): string => `M${x} ${y - 15 * s}l${30 * s} ${15 * s}-${30 * s} ${15 * s}-${30 * s}-${15 * s}z`;
const FIELD: readonly Point[] = [[0, -30], [-30, -15], [30, -15], [-60, 0], [0, 0], [60, 0], [-30, 15], [30, 15], [0, 30]];

/** I due segni delle celle: quella che va bene si accende, l'altra rimanda indietro la miniatura. */
export function CellSigns() {
  const field = FIELD.map(([x, y]) => cellAt(x, y)).join('');
  return (
    <div className="lan-signs">
      <figure>
        <svg className="lan-fig" viewBox="-94 -62 188 112" aria-hidden="true">
          <path className="lan-faint" d={field} />
          <path className="lan-good" d={cellAt(60, 0)} />
          <Dots points={[[-46, 0], [-30, 8], [0, 8], [30, -7], [46, 0]]} gap={7} />
          <Pawn x={-60} y={1} />
        </svg>
        <figcaption>Se la cella è libera si accende, e il percorso si disegna.</figcaption>
      </figure>
      <figure>
        <svg className="lan-fig" viewBox="-94 -62 188 112" aria-hidden="true">
          <path className="lan-faint" d={field} />
          <path className="lan-bad" d={`${cellAt(60, 0)}m-10-5 20 10m0-10-20 10`} />
          <Dots points={[[-46, 0], [-30, 8], [0, 8], [22, -3]]} gap={7} />
          <Line className="lan-line lan-back" at={0.4} d="M52-14C34-56-30-58-52-24m-2-11 1 12 12-2" />
          <Pawn x={-60} y={1} />
        </svg>
        <figcaption>Se è occupata, la miniatura torna indietro da sola.</figcaption>
      </figure>
    </div>
  );
}

// ---------------------------------------------------------------- i segreti

/** Il contorno di una goccia di ceralacca schiacciata: non viene mai tondo. */
const WAX = [
  'M24 3c4 0 5 3 8.5 4.5S39 8 41 11.5s0 6 1.5 9.5 3 4 1.5 8-4.5 3.5-6.5 6.5-1.5 6-5.5 7.5',
  '-5-1-8.5-1-5.5 2.5-9 .5-3-5-5.5-7.5-5.5-3-6-7 2.5-5 3-8.5S5 13 8 10.5s5.5 0 8.5-2S20 3 24 3z',
].join('');

/** Le tre cose che il giocatore non riceve, e il bottone che fa vedere la radura con gli occhi del master. */
export function SecretSeals({ isLive }: { isLive: boolean }) {
  const [isMaster, setMaster] = useState(false);
  return (
    <>
      <ul className="lan-seals" data-lit={isMaster} aria-hidden="true">
        {['nome', 'posizione', 'modello'].map((what, i) => (
          <li key={what} style={vars({ '--at': i })}>
            <svg viewBox="0 0 48 48">
              <path className="lan-wax" d={WAX} />
              <path className="lan-eye" d="M11 25c7.5-9.5 18.5-9.5 26 0-7.5 9.5-18.5 9.5-26 0z M24 29.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z" />
              <path className="lan-lash" d="M11 23c7.5 8 18.5 8 26 0 M15.5 27.5l-2.5 3.5 M24 29.5v4.5 M32.5 27.5l2.5 3.5" />
            </svg>
            {what}
          </li>
        ))}
      </ul>
      {isLive && (
        <button
          type="button"
          className="lan-key"
          aria-pressed={isMaster}
          onClick={() => {
            intesa.isMaster = !isMaster;
            setMaster(!isMaster);
          }}
        >
          <Glyph d="m3 7 4 4 5-7 5 7 4-4-2 12H5z M6 22h12" />
          Guarda come il master
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- le case

const FURNITURE = [
  ['letto', 'Letto', 'M6 40V14 M6 32h36v8 M42 40V26c0-3-2-5-5-5H20v11 M8 25a5 4 0 0 1 10 0v7H8z'],
  ['tavolo', 'Tavolo', 'M6 24h36v4H6z M11 28v13 M37 28v13 M11 35h26 M24 24v-6 M21.5 18h5v-7h-5z M24 11c-2-2.5 0-4 0-6 2 2 2 4 0 6z'],
  ['focolare', 'Focolare', 'M5 41h38 M9 41V12h30v29 M6 8h36v4H6z M15 41V27a9 9 0 0 1 18 0v14 M24 40c-5-4-3-8 0-13 4 5 5 9 0 13z'],
] as const;

/** I tre mobili di cui parla il testo: indicandone uno, in casa la luce va lì. */
export function Furniture() {
  return (
    <div className="lan-rooms" role="group" aria-label="Illumina un mobile">
      {FURNITURE.map(([cue, label, d]) => (
        <button key={cue} type="button" data-cue={cue}>
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <path d={d} />
          </svg>
          {label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- turni e miniature

/** Scudo, bastone, martello, pugnale: le quattro miniature del tavolo. */
export const EMBLEMS = {
  guerriera: 'M12 3l7.5 2.5v6c0 4.5-3.2 7.7-7.5 9.5-4.3-1.8-7.5-5-7.5-9.5v-6z M12 3v18 M4.5 10.5h15',
  mago: 'M12 10v12 M12 1.5l1.7 3.8L17.5 7l-3.8 1.7L12 12.5l-1.7-3.8L6.5 7l3.8-1.7z',
  chierica: 'M12 9v13 M5.5 3h13v6h-13z M8.5 3v6 M15.5 3v6',
  ladro: 'M12 2l2.5 4.5V14h-5V6.5z M7 14h10 M12 14v6 M10 21.5h4',
} as const;

/** L'ordine dell'iniziativa: l'anello passa su tutti e si ferma su chi è di turno. */
export function TurnTrack() {
  return (
    <svg className="lan-fig" viewBox="0 0 400 88" aria-hidden="true">
      <path className="lan-faint" d="M20 44h360 M20 38v12 M380 38v12" />
      {Object.values(EMBLEMS).map((d, i) => (
        <g key={d} transform={`translate(${62 + i * 92} 44)`}>
          <circle className="lan-token" r="25" />
          <path d={d} transform="translate(-15.6 -15.6) scale(1.3)" />
        </g>
      ))}
      <g className="lan-ring">
        <circle cx="62" cy="44" r="31" />
        <path d="M62 7l5-6H57z" />
      </g>
    </svg>
  );
}

/** I formati che si importano, col timbro del master che li approva. */
export function FileTags() {
  return (
    <ul className="lan-tags" aria-hidden="true">
      {['GLB', 'glTF', 'OBJ', 'STL'].map((format, i) => (
        <li key={format} style={vars({ '--at': i })}>
          {format}
          <svg viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="17.5" />
            <circle cx="20" cy="20" r="14.5" />
            <path d="m11 15 4 4 5-7 5 7 4-4-2 11H13z" />
          </svg>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- il registro

/** Il testo dell'errore senza le sue «s»: poi cadono al loro posto. Chi ascolta sente la frase intera. */
function FallenLetters({ text }: { text: string }) {
  return (
    <p>
      <span className="visually-hidden">{text}</span>
      <span aria-hidden="true">
        {text.split(/(s)/i).map((part, i) => (i % 2 ? <i key={i} style={vars({ '--at': (i * 7) % 11 })}>{part}</i> : part))}
      </span>
    </p>
  );
}

/** Quattordici blocchi, otto accettati: scorrono uno sull'altro e diventano uno solo. */
function MergedBlocks() {
  return (
    <svg className="lan-fig lan-blocks" viewBox="0 0 400 46" aria-hidden="true">
      {Array.from({ length: 14 }, (_, i) => (
        <g key={i} style={vars({ '--at': i })}>
          <rect className="lan-faint" x={1 + i * 28.6} y="13" width="24" height="24" rx="2" />
          <rect className="lan-block" x={1 + i * 28.6} y="13" width="24" height="24" rx="2" style={vars({ '--shift': `${-i * 28.6}px` })} />
        </g>
      ))}
      <path className="lan-limit" d="M227.5 4v38" />
      <text x="233" y="11">
        8
      </text>
    </svg>
  );
}

/** Settantaquattro mappe, segnate a una a una. */
function CheckedMaps() {
  return (
    <svg className="lan-fig lan-maps" viewBox="0 0 400 48" aria-hidden="true">
      {Array.from({ length: 74 }, (_, i) => (
        <path key={i} d={`M${1 + (i % 25) * 16.1} ${1 + Math.floor(i / 25) * 16}h12v12h-12zm3 6 2.5 3 4.5-6`} style={vars({ '--at': i })} />
      ))}
    </svg>
  );
}

/** Le voci del registro, ognuna con la prova di ciò che racconta. */
export function Story({ index, text }: { index: number; text: string }) {
  if (index === 0) return <FallenLetters text={text} />;
  return (
    <>
      <p>{text}</p>
      {index === 1 ? <MergedBlocks /> : <CheckedMaps />}
    </>
  );
}

// ---------------------------------------------------------------- la bottega

/** Vasetto di colore: si riempie quando la pagina arriva. */
export function PaintPot({ color }: { color: string }) {
  return (
    <svg className="lan-pot" viewBox="0 0 26 26" aria-hidden="true">
      <path className="lan-paint" fill={color} d="M4.5 8h17v12.5a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3z" />
      <path d="M4.5 8h17v12.5a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3z M3 3h20v5H3z M7 3v5m4-5v5m4-5v5m4-5v5" />
    </svg>
  );
}

/** Icona da 24 px, tratto sottile, come quelle dell'app. */
export function Glyph({ d }: { d: string }): ReactNode {
  return (
    <svg className="lan-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
