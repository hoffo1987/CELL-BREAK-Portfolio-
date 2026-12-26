import type { Mark } from './icons';

/** I disegni a tratto pieno della scheda: icone a pixel dei poteri e simboli della ruota, gli stessi della scena. */

/** Un quadrato per pixel acceso, uniti in un solo tracciato. */
export const pixels = (rows: readonly string[]): string =>
  rows.flatMap((row, y) => [...row].flatMap((cell, x) => (cell === '#' ? [`M${x} ${y}h1v1h-1z`] : []))).join('');

export function PixelIcon({ rows }: { rows: readonly string[] }) {
  return (
    <svg viewBox={`-1 -1 ${rows.length + 2} ${rows.length + 2}`} shapeRendering="crispEdges" aria-hidden="true">
      <path d={pixels(rows)} />
    </svg>
  );
}

/** Un simbolo della ruota, centrato in `x, y` e largo due volte `size`. I segni bucati prendono la carta. */
export function Symbol({ marks, x = 0, y = 0, size = 1 }: { marks: readonly Mark[]; x?: number; y?: number; size?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size} ${-size})`}>
      {marks.map(({ shape, cut }, i) => (
        <path key={i} d={`M${shape.map((point) => point.map((v) => v.toFixed(2)).join(' ')).join('L')}Z`} fill={cut ? 'var(--pu-under, var(--pu-paper))' : 'currentColor'} />
      ))}
    </g>
  );
}
