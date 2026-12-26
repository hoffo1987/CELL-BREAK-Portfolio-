import { useRef } from 'react';
import { blowing, inMetres, useOnScreen, usePresa } from './presa';
import profile from './profilo.json';

/**
 * I disegni della scheda: lo schema di ripresa di ogni scena. I numeri scritti vengono dal testo; ciò che si muove
 * segue la scena di fianco, che manda metri, raffica e sole mentre la si gira.
 */

/** Il pezzo di testo che corrisponde, o niente: se il testo cambia, il disegno resta senza scritta. */
const find = (text: string, pattern: RegExp): string => text.match(pattern)?.[0] ?? '';

function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** La sagoma vera dell'ulivo, vista di fronte e ricavata dal modello: il piede nell'origine, `scale` unità per decimetro. */
const Tree = ({ scale }: { scale: number }) => (
  <g transform={`scale(${scale})`}>
    <path className="al-chioma" d={profile.crown} />
    <path className="al-legno" d={profile.wood} />
  </g>
);

// ------------------------------------------------------------------ il cambio di fuoco

const AXIS = { from: 0.6, to: 24, left: 34, wide: 462 };
const onAxis = (metres: number): number => AXIS.left + (Math.log(Math.min(AXIS.to, Math.max(AXIS.from, metres)) / AXIS.from) / Math.log(AXIS.to / AXIS.from)) * AXIS.wide;
const TICKS = [0.7, 0.8, 0.9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20];
/** L'avena: lo stelo, e per ogni rametto l'attaccatura e la punta. */
const TWIGS = [[0, -36, -17, -30], [1, -46, 17, -38], [2, -55, -13, -49], [5, -62, 21, -53], [10, -70, 25, -66], [12, -74, 12, -60]] as const;
const twig = ([x, y, tipX, tipY]: (typeof TWIGS)[number]): string =>
  `M${x} ${y}Q${(x + tipX) / 2} ${Math.min(y, tipY) - 6} ${tipX} ${tipY}m0 0q-4 6-1 13q5-6 1-13`;
const OAT = `M0 0C-1-26-2-46 12-76${TWIGS.map(twig).join('')}`;

/** L'asse dell'obiettivo: la spiga vicina, l'ulivo in fondo, e il piano di fuoco dove sta davvero. */
export function FocusAxis({ near, far }: { near: number; far: number }) {
  const plane = useRef<SVGGElement>(null);
  const oat = useRef<SVGGElement>(null);
  const tree = useRef<SVGGElement>(null);
  usePresa(({ metri }) => {
    if (!plane.current) return;
    plane.current.style.translate = `${onAxis(metri)}px`;
    plane.current.querySelector('text')!.textContent = `${inMetres(metri)} m`;
    // Lo sfocato va con le diottrie, come nell'obiettivo.
    for (const [subject, metres] of [[oat, near], [tree, far]] as const) {
      const soft = Math.min(2.6, Math.abs(1 / metres - 1 / metri) * 2.4);
      subject.current!.style.filter = soft < 0.12 ? '' : `blur(${soft.toFixed(2)}px)`;
    }
  });
  return (
    <svg className="al-disegno al-asse" viewBox="0 0 520 168" data-reveal aria-hidden="true">
      <path className="al-filo" d={`M${AXIS.left - 14} 84L506 26M${AXIS.left - 14} 84L506 134`} pathLength={1} />
      <path d={`M10 134h500${TICKS.map((metres) => `M${onAxis(metres).toFixed(1)} 134v${[1, 2, 5, 10, 20].includes(metres) ? 8 : 5}`).join('')}`} />
      {[1, 2, 5, 10, 20].map((metres) => (
        <text key={metres} x={onAxis(metres)} y="158">
          {metres}
        </text>
      ))}
      <g ref={oat} className="al-tratto">
        <path
          transform={`translate(${onAxis(near)} 134)`}
          d={OAT}
        />
      </g>
      <g ref={tree}>
        <g transform={`translate(${onAxis(far)} 134)`}>
          <Tree scale={1.5} />
        </g>
      </g>
      <g ref={plane} className="al-piano">
        <path d="M0 22V142M-5 15h10l-5 8z" />
        <text y="10">{inMetres(near)} m</text>
      </g>
    </svg>
  );
}

// ------------------------------------------------------------------ la raffica

/** Quando il fronte passa dalla spiga e dall'ulivo, in secondi dalla partenza: come sul prato di fianco. */
const FRONT = { oat: 0.15, tree: 1.76 };
const FIELD = { oat: 46, tree: 424 };
const passes = (x: number): number => FRONT.oat + ((x - FIELD.oat) / (FIELD.tree - FIELD.oat)) * (FRONT.tree - FRONT.oat);
const slope = (x: number): number => 112 - Math.sin(x * 0.011 + 0.4) * 7 - x * 0.018;
const random = seeded(41);
const STALKS = Array.from({ length: 46 }, (_, i) => {
  const x = 14 + i * 8.2 + random() * 5;
  return { x, tall: 17 + random() * 15, lean: random() * 5 - 1 };
});

export function GustFront({ text }: { text: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const isSeen = useRef(false);
  useOnScreen(svg, (seen) => (isSeen.current = seen));
  usePresa(({ raffica }) => {
    const field = svg.current;
    if (!field || !isSeen.current) return;
    field.querySelectorAll<SVGPathElement>('.al-stelo').forEach((stalk, i) => (stalk.style.rotate = `${(blowing(raffica, passes(STALKS[i]!.x)) * 52).toFixed(1)}deg`));
    field.querySelector<SVGGElement>('.al-pianta')!.style.rotate = `${(blowing(raffica, FRONT.tree) * 5).toFixed(2)}deg`;
    const front = field.querySelector<SVGPathElement>('.al-fronte')!;
    const x = FIELD.oat + ((raffica - FRONT.oat) / (FRONT.tree - FRONT.oat)) * (FIELD.tree - FIELD.oat);
    front.style.translate = `${Math.min(560, x).toFixed(1)}px`;
    front.style.opacity = raffica > 0 && x < 520 ? '1' : '0';
  });
  return (
    <svg ref={svg} className="al-disegno al-raffica" viewBox="0 0 520 168" data-reveal aria-hidden="true">
      <path d={`M4 ${slope(4)}${Array.from({ length: 17 }, (_, i) => `L${(i + 1) * 30} ${slope((i + 1) * 30).toFixed(1)}`).join('')}`} />
      {STALKS.map(({ x, tall, lean }) => (
        <g key={x} transform={`translate(${x.toFixed(1)} ${slope(x).toFixed(1)})`}>
          <path className="al-stelo" d={`M0 0q${lean} ${-tall * 0.6} ${lean * 2} ${-tall}`} />
        </g>
      ))}
      <g transform={`translate(${FIELD.tree} ${slope(FIELD.tree).toFixed(1)})`}>
        <g className="al-pianta">
          <Tree scale={1.5} />
        </g>
      </g>
      <path className="al-fronte" d="M0 128V42q-9-12-18-9M0 70q-12-13-26-8M0 98q-9-10-20-7" />
      <path className="al-quota" d={`M${FIELD.oat} 138v10M${FIELD.tree} 138v10M${FIELD.oat} 143H${FIELD.tree}`} pathLength={1} />
      <text x={(FIELD.oat + FIELD.tree) / 2} y="162">
        {find(text, /circa un secondo e mezzo/)}
      </text>
      <text x={FIELD.oat} y="13" className="al-inizio al-forte">
        {find(text, /[\d,]+ metri al secondo/)}
      </text>
    </svg>
  );
}

// ------------------------------------------------------------------ l'ulivo

const WAVES = [1.4, 2.7, 5, 13];
const wave = (turns: number): string => {
  const points = Array.from({ length: 80 }, (_, k) => `L${((k + 1) * 1.5).toFixed(1)} ${(12 - Math.sin(((k + 1) / 80) * Math.PI * 2 * turns) * 10).toFixed(1)}`);
  return `M0 12${points.join('')}`;
};

/** Il rilievo dell'albero, con le sue misure, e quanto si muove ogni sua parte. */
export function TreeSurvey({ text }: { text: string }) {
  const waves = useRef<HTMLUListElement>(null);
  const tall = find(text, /\d+ metri/);
  const lean = find(text, /\d+ gradi/);
  const fork = find(text, /[\d,]+ metri da terra/);
  const parts = text.match(/([^.]+) oscillano/)?.[1]?.trim().split(/, | e /) ?? [];
  usePresa(({ raffica }) => {
    waves.current?.style.setProperty('--ampio', (0.16 + blowing(raffica, FRONT.tree) * 0.84).toFixed(2));
  });
  return (
    <div className="al-rilievo" data-reveal aria-hidden="true">
      <svg className="al-disegno" viewBox="-240 -252 480 262">
        <path d="M-230 0H230" />
        <Tree scale={4} />
        {/* Altezza a sinistra, inclinazione sull'asse, biforcazione a destra: quattro unità per decimetro. */}
        <path className="al-quota" d="M-210 0V-240M-216 0h12M-216-240H-8" pathLength={1} />
        <path className="al-quota" d="M100 0V-58M94 0h12M18-58H106" pathLength={1} />
        <path className="al-inclina" d="M0 0V-138M0 0L17-138M0-124q8-1.2 15.4.8" pathLength={1} />
        <path className="al-filo" d="M-34-34H-4" pathLength={1} />
        <text x="-198" y="-184" className="al-inizio">
          {tall}
        </text>
        <text x="114" y="-24" className="al-inizio">
          {fork.replace(' da terra', '')}
        </text>
        <text x="-40" y="-29" className="al-forte al-fine">
          {lean}
        </text>
      </svg>
      <ul ref={waves}>
        {parts.map((part, i) => (
          <li key={part}>
            <span>{part}</span>
            <svg viewBox="0 0 120 24" preserveAspectRatio="none">
              <path d={wave(WAVES[i % 4]!)} />
            </svg>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ le foglie staccate

const pick = seeded(7);

/** Tutta la pellicola in alto; sotto, ingrandito, il tratto in cui si staccano le foglie. */
export function LeafFrames({ text, total }: { text: string; total: string }) {
  const [first = 0, last = 0] = (text.match(/fotogramma (\d+) e il (\d+)/)?.slice(1) ?? []).map(Number);
  const count = Number(find(text, /\d+(?= foglie)/));
  const all = Number(total.match(/([\d.]+) fotogrammi/)?.[1]?.replace('.', '') ?? 0);
  if (!all || !last) return null;
  const at = (frame: number): number => 10 + (frame / all) * 500;
  const leaves = LEAVES.slice(0, count);
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => `M${(10 + (i * 500) / (last - first)).toFixed(1)} 54v${i % 10 ? 4 : 9}`);
  return (
    <svg className="al-disegno al-foglie" viewBox="0 0 520 176" data-reveal aria-hidden="true">
      <path d={`M10 16H510${Array.from({ length: 61 }, (_, i) => `M${(10 + i * (500 / 60)).toFixed(1)} 12v8`).join('')}`} />
      <path className="al-tratto-acceso" d={`M${at(first)} 16H${at(last)}`} />
      <path className="al-filo" d={`M${at(first)} 24L10 54M${at(last)} 24L510 54`} pathLength={1} />
      <path d={`M10 54H510${ticks.join('')}`} />
      {leaves.map(({ x, y, turn, size }, i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`}>
          <path className="al-foglia" style={{ '--n': i } as React.CSSProperties} d="M-7 0Q-1-4.4 8 0Q-1 4.4-7 0zM-7 0H5" />
        </g>
      ))}
      <text x="10" y="172" className="al-inizio">
        {first}
      </text>
      <text x="510" y="172" className="al-fine">
        {last}
      </text>
    </svg>
  );
}
const LEAVES = Array.from({ length: 48 }, (_, i) => {
  const along = (i + 0.5) / 48;
  // Le prime sono appena partite, le ultime sono già in basso e lontane.
  const y = Math.round(74 + pick() * 40 + along * 34);
  return { x: Math.round(22 + along * 476), y, turn: Math.round(pick() * 140 - 40), size: Number((0.62 + pick() * 0.7).toFixed(2)) };
});

// ------------------------------------------------------------------ note di regia: il sole nella forca

/** La posizione calcolata: il disco nella biforcazione, con un decimo ancora dietro il legno. */
export function ForkSun({ text }: { text: string }) {
  return (
    <svg className="al-disegno al-forca" viewBox="-240 -316 480 201" data-reveal aria-hidden="true">
      <circle cx="16" cy="-236" r="30" />
      <path className="al-legno" transform="scale(12)" d={profile.wood} />
      <path className="al-tacche" d="M-228-286v-18h18M228-286v-18h-18M-228-145v18h18M228-145v18h-18" />
      <text x="-218" y="-140" className="al-inizio">
        {find(text, /fotogramma \d+/)}
      </text>
      <text x="218" y="-140" className="al-fine al-forte">
        {find(text, /\d+ per cento/)}
      </text>
    </svg>
  );
}

// ------------------------------------------------------------------ note di regia: i bordi al contrario

/** Una curva per ogni punto sbagliato: nascono al contrario e si girano una dopo l'altra. */
export function TurnedEdges({ text }: { text: string }) {
  const count = Number(find(text, /\d+(?= punti)/));
  if (!count) return null;
  return (
    <svg className="al-disegno al-bordi" viewBox="0 0 520 86" data-reveal aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <g key={i} transform={`translate(${24 + (i % 12) * 42.9} ${16 + Math.floor(i / 12) * 28})`}>
          <path style={{ '--n': i } as React.CSSProperties} d="M-13 8H-8C0 8 0-8 8-8H13" />
        </g>
      ))}
    </svg>
  );
}
