import { frameInArea } from '../../engine/rest';
import { freeArea } from '../freeArea';
import { type Layout, REST } from './shots';

const REST_TAN = Math.tan((19 * Math.PI) / 180);

/**
 * L'impaginazione della scheda, tradotta in angoli per le inquadrature. Si misura solo quando il riquadro libero cambia:
 * leggere la pagina a ogni fotogramma la costringerebbe a rifare i conti.
 */
export function watchLayout(onChange: (layout: Layout) => void): { start(): void; stop(): void } {
  const measure = (): void => {
    const area = freeArea();
    const [width, height] = [window.innerWidth, window.innerHeight];
    onChange({
      x: ((1 - area.left - area.right) * REST_TAN * width) / height,
      y: (area.top + area.bottom - 1) * REST_TAN,
      reach: frameInArea({ width, height, rem: 16 }, area, REST.distance, 0).distance,
    });
  };
  const observer = new ResizeObserver(measure);
  return {
    start(): void {
      const opening = document.querySelector('#scheda [data-window]');
      if (opening) observer.observe(opening);
      else measure();
    },
    stop: () => observer.disconnect(),
  };
}
