import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, distance, float, floor, fract, mix, screenCoordinate, step, uniform, vec4 } from 'three/tsl';
import type { FloatNode, WorldFrame } from '../../engine/worlds/types';
import type { Triple } from './heap';
import { hex, HOT } from './pixel';
import { BELLS, BRIDGE, cable, LAMPS, onBridge, RAIL, TOWER } from './ponte';
import type { Corner, Tools } from './posto';

/**
 * Il resto del gioco: tre campate da cinque minuti ancora solo disegnate, dopo quella che si gioca.
 * Linee da un pixel, tracciate mentre si legge ciò che manca.
 */

const SPANS = 3;
const LENGTH = 46;
/** Dove finiscono le assi vere e comincia il disegno. */
const START = -BRIDGE.half - 3.6;

type Line = [Triple, Triple];

function span(shift: number): Line[] {
  const lines: Line[] = [];
  const at = (s: number, y: number, w: number): Triple => onBridge(s + shift, y, w);
  const box = ([s, y, w]: Triple, [ls, ly, lw]: Triple): void => {
    const c = (i: number, j: number, k: number): Triple => at(s + (i * ls) / 2, y + (j * ly) / 2, w + (k * lw) / 2);
    for (const a of [-1, 1]) for (const b of [-1, 1]) lines.push([c(-1, a, b), c(1, a, b)], [c(a, -1, b), c(a, 1, b)], [c(a, b, -1), c(a, b, 1)]);
  };
  const { half, side } = BRIDGE;
  for (const w of [-side, side]) for (const y of [0, -0.55]) lines.push([at(half, y, w), at(-half, y, w)]);
  for (let s = half; s >= -half; s -= 1) lines.push([at(s, 0, -side), at(s, 0, side)]);
  // Balaustra: cimasa, base e un montante ogni metro.
  for (const y of [1.25, 1.02, 0.2]) lines.push([at(half - 0.8, y, RAIL - 0.25), at(-half + 0.8, y, RAIL - 0.25)]);
  for (let s = half - 1; s > -half; s -= 1) if (Math.abs(s) > 2.6) lines.push([at(s, 0.2, RAIL - 0.25), at(s, 1.02, RAIL - 0.25)]);
  for (const w of [-3.55, 3.55]) {
    box([-half, 3.9, w], [1.6, 7.8, 1.4]);
    box([-half, 8, w], [2.05, 0.45, 1.85]);
  }
  box([-half, 6.95, 0], [1.15, 1.1, 5.7]);
  box([0, 6.1, TOWER.z], [4.6, 12.2, 5]);
  box([0, 12.5, TOWER.z], [5.3, 0.6, 5.7]);
  box([0, 14.3, TOWER.z], [4.4, 3, 4.8]);
  const top = at(0, 19.4, TOWER.z);
  for (const a of [-1, 1]) for (const b of [-1, 1]) lines.push([at(a * 2.7, 15.9, TOWER.z + b * 2.9), top]);
  for (const s of LAMPS) {
    lines.push([at(s, 0, RAIL), at(s, 2.3, RAIL)]);
    const [low, mid, high]: Triple = [2.3, 2.6, 2.95];
    for (const d of [-0.2, 0.2]) lines.push([at(s, low, RAIL), at(s + d, mid, RAIL)], [at(s + d, mid, RAIL), at(s, high, RAIL)]);
  }
  const profile = [[0, 5.15], [0.28, 4.7], [0.5, 4.3], [0.62, 3.75], [0.95, 3.1]] as const;
  for (const s of BELLS) {
    lines.push([at(s, 0, -3.05), at(s, 5.9, -3.05)], [at(s, 5.35, -3.05), at(s, 5.35, -1)], [at(s - 0.95, 3.1, -1.35), at(s + 0.95, 3.1, -1.35)]);
    for (const d of [-1, 1]) {
      const side = profile.map(([out, up]) => at(s + d * out, up, -1.35));
      for (let i = 1; i < side.length; i++) lines.push([side[i - 1]!, side[i]!]);
    }
  }
  for (const flank of [-1, 1]) for (let i = 0; i < 11; i++) lines.push([at(flank * 2 * i, cable(2 * i), -3.05), at(flank * 2 * (i + 1), cable(2 * i + 2), -3.05)]);
  return lines;
}

export class Contorni implements Corner {
  readonly group = new THREE.Group();
  /** Fin dove è arrivata la matita, in metri dal bordo rotto. */
  private readonly drawn = uniform(0);

  constructor({ keep }: Tools) {
    const places: number[] = [];
    const turns: number[] = [];
    const [edge] = onBridge(START, 0, 0);
    for (let n = 1; n <= SPANS; n++) {
      for (const [a, b] of span(-n * LENGTH)) {
        // Ogni tratto si traccia da un capo all'altro: il turno è la distanza, più un ritardo per le linee alte.
        for (const p of [a, b]) {
          places.push(...p);
          turns.push(Math.max(0, edge - p[0]) + Math.max(0, p[1] + 2) * 0.7);
        }
      }
    }
    const geometry = keep(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
    geometry.setAttribute('aTurn', new THREE.Float32BufferAttribute(turns, 1));
    const turn = attribute<'float'>('aTurn', 'float') as unknown as FloatNode;
    const material = keep(new THREE.LineBasicNodeMaterial());
    const cell = floor(screenCoordinate.x).add(floor(screenCoordinate.y));
    const away = distance(attribute<'vec3'>('position', 'vec3'), cameraPosition);
    // Lontano il tratto si dirada, come a matita: un pixel sì e uno no, poi uno su quattro.
    const every = mix(mix(float(1), 2, step(44, away)), 4, step(86, away));
    material.maskNode = step(turn, this.drawn).mul(step(fract(cell.div(every)), 0.01)).greaterThan(0.5) as unknown as typeof material.maskNode;
    const isTip = step(this.drawn.sub(1.6), turn);
    material.colorNode = vec4(mix(mix(hex('#8AE8D8'), hex('#1F8A85'), step(52, away)), hex('#F3E08E').mul(HOT), isTip), 1);
    const lines = new THREE.LineSegments(geometry, material);
    lines.frustumCulled = false;
    this.group.add(lines);
  }

  update(frame: WorldFrame): void {
    const weight = Math.max(frame.shot('manca'), 0);
    this.group.visible = weight > 0.02 || this.drawn.value > 0;
    if (!this.group.visible) return;
    const goal = weight > 0.5 ? 190 : 0;
    // Si traccia con calma vicino e sempre più in fretta; andandosene si cancella in un attimo.
    const speed = goal > this.drawn.value ? 7 + this.drawn.value * 0.75 : -240;
    this.drawn.value = frame.reducedMotion ? goal : Math.min(190, Math.max(0, this.drawn.value + speed * frame.dt));
  }

  reset(): void {
    this.drawn.value = 0;
  }
}
