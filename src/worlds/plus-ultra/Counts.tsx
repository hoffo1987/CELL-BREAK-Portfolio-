import { ICONS } from './icons';
import { Symbol } from './Marks';

/** Sotto a ogni numero, il numero contato davvero: quattordici simboli, un puntino per suono, una tacca per mossa, un quadretto per file. */

/** Punti a griglia, colonna per colonna, dal numero `from` al numero `to`. Con le estremità tonde un tratto lungo zero è un punto. */
function grid(from: number, to: number, rows: number): string {
  let path = '';
  for (let i = from; i < to; i++) path += `M${Math.floor(i / rows) + 0.5} ${(i % rows) + 0.5}h0`;
  return path;
}

/** Gruppi di cinque per riga. */
const BUNDLES = 8;

/** Stanghette a mano, a gruppi di cinque: la quinta barra le altre quattro. `from` è il primo gruppo libero. */
function tally(from: number, count: number): string {
  let path = '';
  for (let i = 0; i < count; i++) {
    const bundle = from + Math.floor(i / 5);
    const x = (bundle % BUNDLES) * 6 + (i % 5);
    const y = Math.floor(bundle / BUNDLES) * 6.6;
    const sway = ((i * 7) % 5) * 0.09 - 0.18;
    path += i % 5 === 4 ? `M${x - 4.7} ${y + 4.4 + sway}L${x - 0.5} ${y + 1.4 - sway}` : `M${x + 0.5 + sway} ${y + 0.7}L${x + 0.5 - sway} ${y + 5.3}`;
  }
  return path;
}

const cast = (count: number) => (
  <svg viewBox="0 0 7 2" data-count="simboli">
    {ICONS.slice(0, count).map((marks, i) => (
      <Symbol key={i} marks={marks} x={(i % 7) + 0.5} y={Math.floor(i / 7) + 0.5} size={0.4} />
    ))}
  </svg>
);
const sounds = (made: number, all: number) => (
  <svg viewBox={`0 0 ${Math.ceil(all / 7)} 7`} data-count="punti">
    <path d={grid(0, all, 7)} />
    <path d={grid(made, all, 7)} data-ink="vuoto" />
  </svg>
);
const moves = (tested: number, risen: number) => (
  <svg viewBox={`0 0 ${BUNDLES * 6 - 1} ${Math.ceil((tested + risen) / 5 / BUNDLES) * 6.6 - 0.6}`} data-count="tacche">
    <path d={tally(0, tested)} />
    <path d={tally(Math.ceil(tested / 5), risen)} data-ink="colore" />
  </svg>
);
const files = (count: number) => (
  <svg viewBox={`0 0 ${Math.ceil(count / 9)} 9`} data-count="file">
    <path d={grid(0, count, 9)} />
  </svg>
);

/** `index` è il posto del fatto in projects.json; i numeri vengono dal suo valore. */
export function Count({ index, value }: { index: number; value: string }) {
  const [first = 0, second = 0] = (value.match(/[\d.]+/g) ?? []).map((text) => Number(text.replace('.', '')));
  return (
    <span className="pu-tally" aria-hidden="true">
      {index === 0 ? cast(first) : index === 1 ? sounds(first, second) : index === 2 ? moves(first, second) : files(second)}
    </span>
  );
}
