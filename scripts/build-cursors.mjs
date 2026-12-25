// Disegna i cursori del palco e li scrive in src/styles/cursors.css. Uso: node scripts/build-cursors.mjs
// Sono cursori veri del sistema, non un elemento che insegue il puntatore: nessun ritardo e nessun lavoro per la pagina.
import { writeFileSync } from 'node:fs';

const INK = '#09090b';
const PAPER = '#fbfaf5';
const EDGE = `fill='${PAPER}' stroke='${INK}' stroke-width='2.4' stroke-linejoin='round' stroke-linecap='round'`;

/** Il taglierino: la punta è in alto a sinistra, dove l'occhio cerca la punta di una freccia. */
const cutter = `
  <path d='M4 4 14.5 9.5 11 17Z' ${EDGE}/>
  <path d='M12.4 9.2 17.6 7 34 23.4a4.6 4.6 0 0 1-6.6 6.6L9.8 14Z' ${EDGE}/>
  <path d='m15.4 11.6 4 4M25 21.2l4 4M28.2 18l-6.4 6.4' fill='none' stroke='${INK}' stroke-width='2.2' stroke-linecap='round'/>`;

/** Guanto a quattro dita, da cartone animato. */
const glove = (fingers) => `
  <path d='${fingers}' ${EDGE}/>
  <path d='M12.6 30.4h13.6l.8 4.4H11.8Z' ${EDGE}/>
  <path d='M16.4 25.8v2.6M22.4 25.8v2.6' fill='none' stroke='${INK}' stroke-width='2' stroke-linecap='round'/>`;
const open = glove('M12 30c-1.4-3.4-4.4-6-7.2-9.4-2-2.6.8-5.4 3.4-3.6l3.2 2.6-1.2-9.2c-.4-3.4 4.2-4 4.8-.7l1 5.7.2-8c.2-3.4 5-3.4 5.1 0l.2 7.8 1.6-6.4c.8-3.2 5.3-2.3 4.8 1l-1 7 .3-.4c1.6-2.4 5.2-.6 4.3 2.2-1.4 4-2.5 8.200-5.300 11.400Z');
const closed = glove('M12.4 30c-2-2.600-3.800-4.800-4.200-8-.4-3 1.800-4.600 3.800-4.100.2-3.200 4-3.900 5.200-1.500 1-2.600 4.700-2.400 5.300.2 1.400-2 4.600-1.300 4.700 1.300 2.200-.8 4.300.6 4 3.300-.4 3.200-2 6-4.200 8.800Z');
const press = glove('M12.400 30c-2-2.800-4.600-5-6.800-8-1.900-2.600.9-5.200 3.300-3.400l3.100 2.500V6.600c0-3.500 5-3.500 5 0v8.200c1.200-1.700 4.300-1.300 4.800.8 1.500-1.300 4.200-.5 4.500 1.500 1.900-.5 3.900.8 3.700 3.100-.3 3.600-1.500 6.800-3.600 9.800Z');
const slide = `
  <path d='M20 3 29 13h-5.600v14H29l-9 10-9-10h5.600V13H11Z' ${EDGE}/>
  <path d='M11.500 20h17' fill='none' stroke='${INK}' stroke-width='2.400' stroke-linecap='round'/>`;

/** Il pennello della tavola indice: la punta bagnata è in alto a sinistra. */
const brush = `
  <path d='M4 4c5.400-.6 9.600 1.300 11.800 4.200 1.900 2.500 1.500 5.200-.6 6.900-2.300 1.900-5.300 1.700-7.300-.6C5.400 11.700 5.600 7.600 4 4Z' fill='${INK}' stroke='${INK}' stroke-width='2.4' stroke-linejoin='round'/>
  <path d='m12.600 16.600 4.600-4 5 5.200-4.600 4.200Z' ${EDGE}/>
  <path d='M19 21.400 21.600 19 35.200 32.400a2 2 0 0 1-2.800 2.800Z' ${EDGE}/>
  <path d='M7.200 6.800c2.200.6 4 1.600 5.200 3' fill='none' stroke='${PAPER}' stroke-width='1.6' stroke-linecap='round'/>`;

const url = (drawing) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 40 40'>${drawing.replace(/\s*\n\s*/g, '')}</svg>`).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/%2C/g, ',')}")`;

const rules = [
  ['cutter', cutter, 3, 3, 'crosshair'],
  ['open', open, 19, 18, 'grab'],
  ['closed', closed, 19, 20, 'grabbing'],
  ['press', press, 14, 4, 'pointer'],
  ['slide', slide, 20, 20, 'ns-resize'],
  ['brush', brush, 4, 4, 'crosshair'],
];
writeFileSync(
  new URL('../src/styles/cursors.css', import.meta.url),
  `/* Generato da scripts/build-cursors.mjs: si cambia il disegno lì. Sul vuoto c'è il taglierino, sull'oggetto il guanto, sulla tavola indice il pennello. */\n:root {\n${rules.map(([name, drawing, x, y, fallback]) => `  --cursor-${name}: ${url(drawing)} ${x} ${y}, ${fallback};`).join('\n')}\n}\n`,
);
