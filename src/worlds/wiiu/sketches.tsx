import type { CSSProperties, ReactNode } from 'react';
import { curve, type Pt, waveCrown } from './shapes';

/**
 * Gli schizzi a matita della scheda: la stessa mano che ha numerato i cartoncini dietro le quinte spiega come funziona
 * il programma. Dicono con un disegno ciò che il testo accanto dice già: per chi ascolta la pagina non ci sono.
 */

/** Tratto a mano libera: due passate leggere che non combaciano mai. */
function pencil(points: readonly Pt[], wobble = 1.1): string {
  const pass = (seed: number): string =>
    points
      .map(([x, y], i) => {
        const [dx, dy] = [Math.sin(i * 12.9 + x * 0.7 + seed) * wobble, Math.cos(i * 7.3 + y * 0.9 + seed * 1.7) * wobble];
        return `${i === 0 ? 'M' : 'L'}${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}`;
      })
      .join('');
  return pass(1) + pass(4.2);
}
/** Una linea dritta, spezzata quanto basta perché tremi. */
const rule = (x1: number, y1: number, x2: number, y2: number, wobble?: number): string => {
  const n = Math.max(2, Math.round(Math.hypot(x2 - x1, y2 - y1) / 34));
  return pencil(Array.from({ length: n + 1 }, (_, i): Pt => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]), wobble);
};
const box = (x: number, y: number, w: number, h: number): string =>
  rule(x, y, x + w, y) + rule(x + w, y, x + w, y + h) + rule(x + w, y + h, x, y + h) + rule(x, y + h, x, y);
const closed = (points: readonly Pt[]): string => `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`;

/** Quando tocca a questo pezzo, in millesimi dall'arrivo del disegno. */
const after = (ms: number): CSSProperties => ({ '--after': `${ms}ms` }) as CSSProperties;

function Sheet({ kind, height, children }: { kind: string; height: number; children: ReactNode }) {
  return (
    <svg className={`wu-sketch wu-sketch-${kind}`} viewBox={`0 0 640 ${height}`} aria-hidden="true" data-reveal>
      {children}
    </svg>
  );
}

/** Cento millesimi sul foglio: le letture e le conferme sono disegnate alla stessa scala, così si confrontano. */
const STEP = 48;
const beadAt = (i: number): number => 34 + i * STEP;

/** Le parentesi che misurano un passo. */
function Gap({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <path className="wu-line" pathLength={1} d={rule(x, y + 10, x, y) + rule(x, y, x + STEP, y) + rule(x + STEP, y, x + STEP, y + 10)} />
      <text x={x + STEP / 2} y={y - 9}>
        100 ms
      </text>
    </g>
  );
}

/** «Guarda e non tocca»: una lettura ogni decimo di secondo, e la pausa quando si torna al menu. */
export function Readings() {
  const beads = [0, 1, 2, 3, 4, 9, 10, 11, 12];
  return (
    <Sheet kind="readings" height={132}>
      <path className="wu-line" pathLength={1} d={rule(14, 84, beadAt(4) + 22, 84) + rule(beadAt(9) - 22, 84, 632, 84)} />
      <path className="wu-dashes" d={`M${beadAt(4) + 30} 84H${beadAt(9) - 28}`} />
      <Gap x={beadAt(0)} y={52} />
      <text x={beadAt(6.5)} y={66}>
        menu: aspetta
      </text>
      {beads.map((i, order) => (
        <circle key={i} className="wu-bead" cx={beadAt(i)} cy={84} r={9.5} style={after(120 + order * 55)} />
      ))}
    </Sheet>
  );
}

/** «Tre conferme», coi tempi veri: 750 millesimi fermi, poi tre letture. È l'unico disegno che dura quanto ciò che racconta. */
export function Confirmations() {
  const settled = 34;
  const wide = STEP * 7.5;
  return (
    <Sheet kind="confirm" height={132}>
      <rect className="wu-fill" x={settled} y={64} width={wide} height={38} rx={3} />
      <path className="wu-line" pathLength={1} d={box(settled, 64, wide, 38)} />
      <text x={settled + wide / 2} y={92}>
        750 ms fermo
      </text>
      <Gap x={settled + wide + STEP} y={42} />
      {[1, 2, 3].map((i) => (
        <g key={i} className="wu-tick" style={after(650 + i * 100)}>
          <circle cx={settled + wide + STEP * i} cy={83} r={17} />
          <path d={`M${settled + wide + STEP * i - 8} 83l6 7 10-13`} />
        </g>
      ))}
      <g className="wu-coin" style={after(980)}>
        <circle className="wu-coin-rim" cx={596} cy={83} r={29} />
        <circle className="wu-coin-face" cx={596} cy={83} r={22} />
        <path d="M596 68q14 6 11 19q-4 9 -13 9q-10-3 -9-13q1-10 11-15z" />
      </g>
    </Sheet>
  );
}

/** «Quattro stati»: icona, parola e forma sono quelle dei filtri nella finestra del programma. */
const STATES = [
  ['Sbloccato', 'M12 3a9 9 0 1 0 .01 0z', 'M8 12l3 3 5.5-6'],
  ['Da sbloccare', 'M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
  ['Sperimentale', 'M9 3h6M10 3v6L4.5 20h15L14 9V3', 'M7.4 15h9.2'],
  ['Non attivo', 'M6 3h12M6 21h12M7.5 3c0 5 4.5 6 4.5 9s-4.5 4-4.5 9', 'M16.5 3c0 5-4.5 6-4.5 9s4.5 4 4.5 9'],
] as const;
export function States() {
  return (
    <div className="wu-states" aria-hidden="true" data-reveal>
      {STATES.map(([word, ...paths], i) => (
        <span key={word} style={after(i * 90)}>
          <svg viewBox="0 0 24 24">
            {paths.map((d) => (
              <path key={d} d={d} />
            ))}
          </svg>
          {word}
        </span>
      ))}
    </div>
  );
}

/** «Riparte da dove sei»: la rotta fatta prima di accendere il programma ha già le sue bandierine. */
export function Route() {
  const isles = [[70, 92], [182, 66], [292, 96], [500, 88], [606, 62]] as const;
  const sea = curve([22, 104], [[44, 100, 60, 92, 70, 90], [110, 74, 140, 62, 182, 64], [230, 68, 250, 96, 292, 94], [330, 92, 360, 76, 400, 78]], 9);
  const ahead = curve([400, 78], [[440, 82, 460, 90, 500, 86], [540, 82, 570, 62, 606, 60]], 9);
  return (
    <Sheet kind="route" height={142}>
      <path className="wu-line" pathLength={1} d={pencil(sea, 0.8)} />
      <path className="wu-dashes" d={`M${ahead.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`} />
      {isles.map(([x, y], i) => (
        <g key={x}>
          <path className={i < 3 ? 'wu-land' : 'wu-land wu-land-blank'} d={`M${x - 26} ${y + 8}q26 -24 52 0q-26 9 -52 0z`} />
          {i < 3 && (
            <g className="wu-flag" style={after(220 + i * 90)}>
              <path className="wu-pole" d={`M${x} ${y - 2}V${y - 42}`} />
              <path d={`M${x + 1} ${y - 42}l25 8-25 9z`} />
            </g>
          )}
        </g>
      ))}
      <g className="wu-ship">
        <path className="wu-hull" d="M372 76h56q-6 17-18 17h-24q-9-3-14-17z" />
        <path d="M398 72V30l-22 42z" />
        <path d="M403 72V38l19 34z" />
      </g>
      <text x={182} y={128}>
        già fatti
      </text>
      <text x={400} y={128}>
        sei qui
      </text>
    </Sheet>
  );
}

/** «Dentro l'emulatore»: una finestra sola, col pannello accanto al gioco. */
export function Nested() {
  const hatch = Array.from({ length: 13 }, (_, i) => rule(66 + i * 24, 172, 88 + i * 24, 100, 0.8)).join('');
  // Il cerchio rosso attorno alla voce del menu: aperto, la matita non torna mai dov'era partita.
  const ring = Array.from({ length: 26 }, (_, i): Pt => [236 + Math.cos(i * 0.25 - 2) * (66 + i * 0.3), 62 + Math.sin(i * 0.25 - 2) * 18]);
  return (
    <Sheet kind="nested" height={196}>
      <path className="wu-line" pathLength={1} d={box(34, 12, 572, 172) + rule(34, 44, 606, 44) + rule(34, 78, 606, 78)} />
      <text className="wu-left" x={50} y={37}>
        Cemu 2.6
      </text>
      <path className="wu-line" pathLength={1} d={rule(54, 63, 92, 63) + rule(112, 63, 162, 63) + rule(322, 63, 366, 63)} />
      <text x={236} y={71}>
        Strumenti
      </text>
      <path className="wu-ring" pathLength={1} d={closed(ring).replace('Z', '')} />
      <path className="wu-hatch" d={hatch} />
      <g className="wu-inset">
        <rect x={424} y={90} width={168} height={84} rx={7} />
        <circle cx={466} cy={132} r={26} />
        <path d="M466 112l5 20h-10z" />
        <path className="wu-rows" d="M508 114h66M508 132h52M508 150h60" />
      </g>
    </Sheet>
  );
}

// ------------------------------------------------------------------ la medaglia smontata

const CROWN = waveCrown(9, 0.66, 0.34);
const flat = (points: readonly Pt[]): string => closed(points.map(([x, y]): Pt => [x, -y]));
const RAYS = Array.from({ length: 14 }, (_, i) => {
  const a = ((i + 0.5) / 14) * Math.PI * 2;
  const at = (r: number, d: number): string => `${(Math.sin(a + d) * r).toFixed(2)} ${(-Math.cos(a + d) * r).toFixed(2)}`;
  return `M${at(0.38, -0.05)}L${at(0.8, -0.1)} ${at(0.8, 0.1)} ${at(0.38, 0.05)}Z`;
}).join('');

/** Ogni pezzo com'è nella scena, visto quasi di taglio: in fila sullo stesso asse fanno il disegno esploso della medaglia. */
const LAYERS: Record<string, ReactNode> = {
  onde: (
    <>
      <path fill="#0d6cae" d={flat(CROWN.body)} />
      <path fill="#fcf2d6" d={CROWN.foam.map(flat).join('')} />
    </>
  ),
  anello: <circle r=".78" fill="none" stroke="#c4763a" strokeWidth=".26" />,
  smalto: (
    <>
      <circle r=".84" fill="#0b4c86" />
      <path fill="#2a9fcb" d={RAYS} />
    </>
  ),
  rilievo: <path fill="#55ae3c" transform="rotate(20) translate(-1 -.98) scale(2)" d="M.5 .04C.95 .2 .9 .66 .5 .82C.1 .66 .05 .2 .5 .04ZM.485 .3h.03V.98h-.03z" />,
  vetro: (
    <>
      <circle r=".84" fill="#d6eaf2" fillOpacity=".75" stroke="#8fb4c4" strokeWidth=".06" />
      <path fill="#fff" d="M-.62 .2L-.05 -.72L.2 -.66L-.44 .44Z" />
    </>
  ),
  bit: (
    <>
      <rect x="-.95" y="-.6" width="1.9" height="1.2" rx=".08" fill="#c08850" />
      <path fill="#fffaf0" d="M-.8 -.42h.7v.84h-.7z" />
      <path fill="#ffc03e" d="M.1 -.42h.7v.84h-.7z" />
      <path fill="none" stroke="#2e201a" strokeWidth=".14" d="M-.45 -.2a.13 .2 0 1 0 .01 0zM.36 -.12l.12 -.1v.44" />
    </>
  ),
};
export function Layer({ id }: { id: string }) {
  return (
    <svg className="wu-layer" viewBox="-1.1 -1.1 2.2 2.2" aria-hidden="true">
      <g>{LAYERS[id]}</g>
    </svg>
  );
}

// ------------------------------------------------------------------ equipaggio e isole da esplorare

/** La bandierina di ognuno ha la carta che ha sull'isola, nella scena. */
const CLOTHS = ['#f3cf76', '#a9d8ee', '#b9dca6', '#efb49c'];
export function Flag({ index }: { index: number }) {
  return (
    <svg className="wu-pennant" viewBox="0 0 30 44" aria-hidden="true">
      <path className="wu-pole" d="M4 43V2" />
      <path className="wu-cloth" fill={CLOTHS[index % CLOTHS.length]} d="M5 4C12 1 18 8 28 5V21C18 24 12 17 5 20Z" />
    </svg>
  );
}

/** Le stesse isole tratteggiate che stanno all'orizzonte: matita = ancora da fare. */
const SHORES = [
  [[12, 20, 27, 10, 39, 9], [57, 7, 72, 27, 101, 57]],
  [[18, 43, 24, 20, 45, 13], [69, 5, 84, 33, 101, 57]],
  [[9, 30, 33, 33, 45, 20], [60, 3, 75, 7, 101, 57]],
] as const;
export function Shore({ index }: { index: number }) {
  const ridge = curve([2, 57], SHORES[index % SHORES.length]!, 9);
  const shade = [0.58, 0.68, 0.78, 0.88].map((t) => {
    const [x, y] = ridge[Math.round(t * (ridge.length - 1))]!;
    return rule(x, y + 4, x - (57 - y) * 0.42, 56, 0.4);
  });
  return (
    <svg className="wu-shore" viewBox="0 0 104 64" aria-hidden="true">
      <path className="wu-line" pathLength={1} d={pencil(ridge, 0.6)} />
      <path className="wu-hatch" d={shade.join('') + rule(0, 60, 104, 60, 0.6)} />
    </svg>
  );
}
