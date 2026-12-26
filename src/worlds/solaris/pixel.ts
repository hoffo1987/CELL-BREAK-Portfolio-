import * as THREE from 'three/webgpu';
import { floor, fract, int, screenCoordinate, smoothstep, step, uniformArray, vec2, vec3 } from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';

/**
 * Il colore di questo mondo non si mescola mai: ogni superficie calcola un tono e lo porta su una rampa di pochi colori,
 * con la matrice ordinata 4x4 a fare i passaggi. Le rampe sono quelle del gioco (`palette.py`, 49 colori) più i toni
 * misurati sulle sue schermate per le assi, il cielo e le nubi, dove la luce li porta fuori dalla tavolozza degli sprite.
 */
export const RAMPS = {
  ottone: ['#1C1207', '#2E1F0A', '#5A3C12', '#8A611C', '#B98E2E', '#DCB94E', '#F3E08E'],
  ottoneScuro: ['#0A0A10', '#1C1207', '#2E1F0A', '#5A3C12', '#8A611C', '#B98E2E', '#DCB94E'],
  verderame: ['#071A1E', '#0B2E33', '#10444A', '#145A5C', '#1F8A85', '#3DBFB0', '#8AE8D8'],
  cobalto: ['#0B1026', '#101955', '#1D3170', '#2A4A9C', '#4169C4', '#7A9BE0', '#C4C8D6'],
  ferro: ['#0A0A10', '#151A26', '#262F40', '#3B475C', '#566580', '#7A8AA3', '#A5B3C7'],
  acciaio: ['#151A26', '#262F40', '#3B475C', '#566580', '#7A8AA3', '#A5B3C7', '#D5DEE9'],
  assi: ['#150709', '#311614', '#612E24', '#7C3622', '#AC5636', '#D47F53', '#F2B27A'],
  travi: ['#0A0A10', '#150709', '#210E0D', '#311614', '#4F3022', '#7C3622', '#AC5636'],
  pietra: ['#0A0A10', '#1D1626', '#2F2440', '#3C3C4C', '#5D5F72', '#8C90A3', '#C4C8D6'],
  brace: ['#5A3C12', '#8A611C', '#B98E2E', '#DCB94E', '#F3E08E', '#F7F4EA', '#FFFFFF'],
  carta: ['#2E1F0A', '#5A3C12', '#8A611C', '#D47F53', '#F2B27A', '#F3E08E', '#F7F4EA'],
  viola: ['#141440', '#241E5D', '#38276B', '#4D2D66', '#7A4374', '#AA5C6F', '#FC8D74'],
  cielo: ['#0B1026', '#0F1953', '#241E5D', '#382663', '#492F6D', '#7F4A74', '#AA5C6F', '#D76F6E', '#FC8D74', '#F3C98A'],
  luna: ['#566580', '#7A8AA3', '#A5B3C7', '#C4C8D6', '#D5DEE9', '#F7F4EA', '#F7F4EA'],
  nubi: ['#0B1026', '#141F4A', '#241E5D', '#492F6D', '#793362', '#A94667', '#D76F6E', '#FC8D74', '#F3E08E'],
} as const;
type RampName = keyof typeof RAMPS;

/** Le rampe da sette colori che stanno in una tabella sola: un materiale ne usa quante vuole, e lo shader resta uno. */
export const ROWS = ['pietra', 'ottone', 'verderame', 'cobalto', 'ferro', 'acciaio', 'assi', 'travi', 'ottoneScuro', 'brace', 'viola', 'carta'] as const satisfies readonly RampName[];
export type RowName = (typeof ROWS)[number];
export const row = (name: RowName): number => ROWS.indexOf(name);

const vectors = (ramp: readonly string[]): THREE.Vector3[] => ramp.map((hex) => new THREE.Vector3(...hexToLinear(hex)));

const onScreen = floor(screenCoordinate.xy) as unknown as Vec2Node;
/** Soglia 0-1 della matrice 4x4, fissa sullo schermo come nelle console a 16 bit. */
export const bayer = (cell: Vec2Node = onScreen): FloatNode => {
  const two = (a: Vec2Node) => fract(a.x.mul(0.5).add(a.y.mul(a.y).mul(0.75)));
  return two(floor(cell.mul(0.5)) as unknown as Vec2Node).mul(0.25).add(two(cell)).add(1 / 32) as unknown as FloatNode;
};

/** Un secondo retino, sfalsato: sceglie fra due rampe senza ricalcare quello che sceglie il gradino. */
export const weave = (): FloatNode => bayer(onScreen.add(vec2(2, 1)) as unknown as Vec2Node);

/** Gradino della rampa per un tono 0-1. `spread` è quanto del passaggio va al retino: 0.5 = tutto. */
function rung(tone: FloatNode, count: number, spread: number): FloatNode {
  const t = tone.clamp(0, 0.9999).mul(count - 1);
  const base = floor(t);
  return base.add(step(bayer(), smoothstep(0.5 - spread, 0.5 + spread, t.sub(base)))) as unknown as FloatNode;
}

export function paint(ramp: RampName, tone: FloatNode, spread = 0.3): Vec3Node {
  const colors = uniformArray(vectors(RAMPS[ramp]), 'vec3');
  return colors.element(int(rung(tone, RAMPS[ramp].length, spread).add(0.5))) as unknown as Vec3Node;
}

/** Come `paint`, ma la rampa cambia da pixel a pixel: `at` è la riga in `ROWS`. */
export function paintRow(at: FloatNode, tone: FloatNode, spread = 0.3): Vec3Node {
  const colors = uniformArray(ROWS.flatMap((name) => vectors(RAMPS[name])), 'vec3');
  return colors.element(int(at.add(0.5).floor().mul(7).add(rung(tone, 7, spread)).add(0.5))) as unknown as Vec3Node;
}

/** Rumore di Perlin che si ripete ogni 32 celle, otto campioni per cella. */
export function noiseMap(): THREE.DataTexture {
  const CELLS = 32;
  const SIZE = CELLS * 8;
  const angles = Float32Array.from({ length: CELLS * CELLS }, (_, i) => (Math.sin(i * 127.1 + 311.7) * 43758.5453) % (Math.PI * 2));
  const data = new Uint16Array(SIZE * SIZE);
  const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  const lean = (cx: number, cy: number, dx: number, dy: number): number => {
    const angle = angles[(cy % CELLS) * CELLS + (cx % CELLS)]!;
    return Math.cos(angle) * dx + Math.sin(angle) * dy;
  };
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [cx, cy] = [Math.floor(x / 8), Math.floor(y / 8)];
      const [dx, dy] = [x / 8 - cx, y / 8 - cy];
      const top = THREE.MathUtils.lerp(lean(cx, cy, dx, dy), lean(cx + 1, cy, dx - 1, dy), ease(dx));
      const bottom = THREE.MathUtils.lerp(lean(cx, cy + 1, dx, dy - 1), lean(cx + 1, cy + 1, dx - 1, dy - 1), ease(dx));
      data[y * SIZE + x] = THREE.DataUtils.toHalfFloat(THREE.MathUtils.lerp(top, bottom, ease(dy)) * 1.5);
    }
  }
  const map = new THREE.DataTexture(data, SIZE, SIZE, THREE.RedFormat, THREE.HalfFloatType);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** Quattro numeri a caso per cella, 64 x 64 celle: sono i punti attorno a cui si spacca il quarzo. */
export function diceMap(): THREE.DataTexture {
  const data = Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => Math.abs((Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1) * 255);
  const map = new THREE.DataTexture(data, 64, 64, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.UVMapping, THREE.RepeatWrapping, THREE.RepeatWrapping);
  map.needsUpdate = true;
  return map;
}

/**
 * Le sorgenti calde escono quattro volte più luminose del bianco. Nessun colore delle rampe supera 1, quindi la passata
 * finale le riconosce senza una maschera a parte, le riporta al loro colore e fa l'alone solo lì.
 */
export const HOT = 4;
export const hot = (color: Vec3Node): Vec3Node => color.mul(HOT) as unknown as Vec3Node;

/** Un colore della tavolozza, senza rampa. */
export const hex = (value: string): Vec3Node => vec3(...hexToLinear(value)) as unknown as Vec3Node;
export const v2 = (x: FloatNode | number, y: FloatNode | number): Vec2Node => vec2(x, y) as unknown as Vec2Node;
export const v3 = (x: FloatNode | number, y: FloatNode | number, z: FloatNode | number): Vec3Node => vec3(x, y, z) as unknown as Vec3Node;
