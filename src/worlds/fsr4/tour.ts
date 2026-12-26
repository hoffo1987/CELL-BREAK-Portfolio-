import * as THREE from 'three/webgpu';
import { max, mix, step, uniform, vec3 } from 'three/tsl';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node, WorldFrame, WorldTarget } from '../../engine/worlds/types';
import { TOUR } from './bench';
import { type Brick, Bricks } from './bricks';
import { FALSE } from './colors';
import { PAINT } from './diorama';
import { ARRIVED, glide, type Kit, type Place, type Take } from './kit';
import { Board, type BoardLine, Overlay } from './overlay';
import { tint } from './palette';
import { INK, Print, strip } from './prints';
import { Rain } from './rain';
import { change, settings } from './settings';
import { dice } from './voxels';

/**
 * Prove che girano da sole: 26 riquadri in fila su una strada che sale, uno per dimensione. Il comando li visita uno alla volta:
 * dove passa il riquadro diventa verde e dentro cresce il suo terreno. Lo stesso posto, di notte, è quello da cui è nato il comando:
 * 1.750 quadretti rossi al secondo.
 */

const AT = new THREE.Vector3(-2, 25, -8);
const GATE = { w: 1.62, h: 1.06, bead: 0.054 };
const LAND = { columns: 8, rows: 4, cell: 0.18 };
/** Scatti (dodici al secondo) per ogni dimensione. */
const TICKS = 2;
/** Con meno movimento la notte è ferma a questo secondo: quadretti a mezz'aria, e il mucchio già cominciato. */
const STILL = 3.4;
const LOOK = { gain: 1.1, yaw: 0.3, tilt: 0.16 };
const TURN = { stiffness: 90, damping: 19 };

type Rgb = readonly [number, number, number];

const count = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, '.');
/** Che cosa dice il tabellone: da zero in su la dimensione a cui è il comando, sotto zero i secondi passati di notte a contare errori. */
const boardLines = (state: number): readonly BoardLine[] =>
  state < 0
    ? [
        ['errori al secondo', count(TOUR.perSecond), 'red'],
        ['da quando guardi', count((-1 - state) * TOUR.perSecond), 'red'],
      ]
    : [
        ['dimensione', `${String(state).padStart(2, '0')} di ${TOUR.stops}`],
        ['errori', String(TOUR.errors), 'green'],
      ];

/** Dove sta un riquadro, e da che parte guarda: una S che si allarga salendo. */
const roadAt = (i: number): { x: number; y: number; z: number; turn: number } => {
  const x = (t: number): number => Math.sin(t * 0.215 + 0.5) * (0.9 + t * 0.085);
  return { x: x(i), y: i * 0.2, z: -i * 0.98, turn: Math.atan2(x(i - 0.5) - x(i + 0.5), 0.98) };
};
const GATES = Array.from({ length: TOUR.stops }, (_, i) => roadAt(i));

const paint = (slot: keyof typeof PAINT): Rgb => PAINT[slot]!;
/** Le famiglie di terreno: altezza di una colonna (0-1), quanto è staccata da terra, colori di cima e di fianco. */
const LANDS: readonly { height(x: number, z: number, seed: number): number; float?: number; top: Rgb; side: Rgb }[] = [
  { height: (x, z, s) => 0.2 + dice(x * 3 + z * 17 + s) * 0.22, top: paint('tint3'), side: paint('copper') },
  { height: (x, z, s) => 0.12 + Math.max(0, 1 - Math.hypot(x - 4 - dice(s) * 2, z - 1.5) / 3.6) * 0.8, top: paint('chalk'), side: paint('body') },
  { height: (x, z, s) => (dice(x + z * 9 + s) > 0.62 ? 0.95 - dice(x * 5 + s) * 0.45 : 0.1), top: paint('signal'), side: paint('gunmetal') },
  { height: (x, z) => 0.16 + (3 - Math.max(Math.abs(x - 3.5) - 0.5, Math.abs(z - 1.5) * 1.6)) * 0.2, top: paint('cream'), side: paint('secondary') },
  { height: (x, z, s) => (Math.hypot(x - 3.5, (z - 1.5) * 1.8) < 3.1 - dice(x * 7 + z + s) ? 0.2 : 0), float: 0.34, top: paint('tint3'), side: paint('steel') },
  { height: (x, _, s) => 0.1 + Math.abs(Math.sin(x * 0.9 + s)) * 0.55, top: paint('accent'), side: paint('body') },
  { height: (x, z, s) => (dice(x * 11 + z * 5 + s) > 0.86 ? 0.5 : 0.08), top: paint('accent'), side: paint('accent') },
  { height: (x, z, s) => 0.7 - Math.max(0, 1.6 - Math.abs(x - 3.2 - Math.sin(z + s) * 0.8)) * 0.4, top: paint('secondary'), side: paint('copper') },
];

function build(): Brick[] {
  const list: Brick[] = [];
  for (let i = 0; i < TOUR.stops; i++) {
    const { x: gx, y: gy, z: gz, turn } = GATES[i]!;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const put = (x: number, y: number, z: number, size: Brick['size'], more: Pick<Brick, 'tint' | 'b'>): void => {
      list.push({ at: [gx + x * c + z * s, gy + y, gz - x * s + z * c], size, turn, a: i, ...more });
    };
    // La cornice è una fila di pixel, come quelle delle lastre. `b`: 0 = cornice, 1 = terreno.
    const nx = Math.round(GATE.w / GATE.bead / 1.3);
    const ny = Math.round(GATE.h / GATE.bead / 1.3);
    const bead: Brick['size'] = [GATE.bead, GATE.bead, GATE.bead];
    for (let k = 0; k <= nx; k++) for (const y of [0, GATE.h]) put((k / nx - 0.5) * GATE.w, y, 0, bead, { b: 0 });
    for (let k = 1; k < ny; k++) for (const x of [-0.5, 0.5]) put(x * GATE.w, (k / ny) * GATE.h, 0, bead, { b: 0 });
    const land = LANDS[(i * 3 + (i >> 3)) % LANDS.length]!;
    for (let z = 0; z < LAND.rows; z++) {
      for (let x = 0; x < LAND.columns; x++) {
        const tall = Math.round(land.height(x, z, i * 13) * 10) * 0.075;
        if (tall <= 0) continue;
        const [px, pz] = [(x - (LAND.columns - 1) / 2) * LAND.cell, (z - (LAND.rows - 1) / 2) * LAND.cell];
        const base = 0.05 + (land.float ?? 0);
        const crust = Math.min(tall, 0.06);
        put(px, base + tall - crust / 2, pz, [LAND.cell, crust, LAND.cell], { b: 1, tint: land.top });
        if (tall > crust) put(px, base + (tall - crust) / 2, pz, [LAND.cell, tall - crust, LAND.cell], { b: 1, tint: land.side });
      }
    }
  }
  return list;
}

export class Tour implements Place {
  readonly group = new THREE.Group();
  readonly takes: Record<'corridoio' | 'notte', Take>;
  /** A che punto della strada è il comando: l'intero è la dimensione, il resto quanto è già cresciuta. */
  private readonly now = uniform(-1);
  /** 1 = di notte: il terreno c'è già, ma finché il comando non passa è tutto spento. */
  private readonly night = uniform(0);
  private readonly rain: Rain;
  private readonly overlay: Overlay;
  private readonly board: Board;
  private readonly signs: Print;
  private readonly yaw = new Spring(TURN);
  private readonly tilt = new Spring(TURN);
  private readonly local = new THREE.Ray();
  private readonly spot = new THREE.Vector3();
  private signed = -2;
  private readonly weights = { tour: 0, night: 0 };
  private isNight = false;
  /** Il comando è partito: di notte lo si lancia a mano, di giorno parte quando si arriva. */
  private isRunning = false;
  private seconds = 0;
  private isHeld = false;
  private hovered = -1;

  constructor(private readonly kit: Kit) {
    const { now, night, yaw, tilt } = this;
    const { tone, motion } = kit;
    const bricks = new Bricks(
      kit,
      build(),
      ({ a, b, tint: own, facing, vertex }) => {
        const isLand = step(0.5, b);
        const isSeen = step(a, now.add(0.01));
        const isHere = isSeen.mul(step(now, a.add(0.99)));
        const fade = tone.depth.mul(1.25);
        const frame = mix(vec3(0.2), mix(tint(FALSE.right).mul(0.9), vec3(1.6), isHere), isSeen).mul(facing.mul(0.5).add(0.5)).mul(max(fade, isSeen.mul(0.1)));
        const land = mix(mix(vec3(0.42), own.mul(0.26).add(0.08), night), own.mul(1.25), isSeen).mul(facing.mul(1.15)).mul(fade.mul(1.1).add(isHere.mul(0.25)));
        // Il terreno cresce dal pavimento del suo riquadro, in due scatti.
        const grown = max(now.sub(vertex.a).add(0.5).clamp(0.07, 1), night);
        const floor = vertex.a.mul(0.2).add(0.05);
        return {
          color: mix(frame, land, isLand) as unknown as Vec3Node,
          offset: vec3(0, vertex.at.y.sub(floor).mul(grown.sub(1)).mul(step(0.5, vertex.b)), 0) as unknown as Vec3Node,
          scale: mix(mix(1, 1.45, step(vertex.a, now.add(0.01)).mul(step(now, vertex.a.add(0.99)))), 1, step(0.5, vertex.b)) as unknown as FloatNode,
        };
      },
      { mrtNode: motion.changing },
    );
    this.rain = new Rain(kit, now, roadAt);

    // I cartellini dei numeri: un foglio solo, un ritaglio per riquadro.
    this.signs = new Print(kit, 512, 256, (ctx) => {
      for (let i = 0; i < TOUR.stops; i++) {
        const ink = i <= this.now.value ? INK.green : INK.soft;
        strip(ctx, String(i + 1).padStart(2, '0'), (i % 8) * 64 + 2, Math.floor(i / 8) * 64 + 32, 33, ink);
      }
    });
    this.overlay = new Overlay(kit);
    this.board = new Board(kit, this.overlay, boardLines);

    const land = new THREE.Group();
    land.position.copy(AT);
    land.add(bricks.mesh, this.buildSigns(), this.rain.mesh);
    this.group.add(land, this.overlay.group);
    this.takes = {
      corridoio: {
        look: [AT.x + 0.62, AT.y + 1.35, AT.z - 4.4],
        distance: 1.4,
        get orbit() {
          return 0.16 + yaw.value;
        },
        get elevation() {
          return 0.2 + tilt.value;
        },
        fov: 46,
        window: [6.5, 15],
      },
      notte: {
        look: [AT.x + 0.4, AT.y + 3.3, AT.z - 13],
        distance: 1.35,
        get orbit() {
          return -0.7 + yaw.value;
        },
        get elevation() {
          return -0.12 + tilt.value;
        },
        roll: 0.05,
        fov: 60,
        window: [6.5, 13],
      },
    };
  }

  private buildSigns(): THREE.Mesh {
    const position: number[] = [];
    const uv: number[] = [];
    const [w, h] = [0.24, 0.24];
    for (let i = 0; i < TOUR.stops; i++) {
      const { x, y, z, turn } = GATES[i]!;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const [u, v] = [(i % 8) / 8, 1 - Math.floor(i / 8) / 4];
      for (const [px, py] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const) {
        const local = -GATE.w / 2 - GATE.bead / 2 + px * w;
        position.push(x + local * c, y + GATE.h + 0.02 + py * h, z - local * s);
        uv.push(u + px / 8, v - (1 - py) / 4);
      }
    }
    const geometry = this.kit.keep(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const mesh = new THREE.Mesh(geometry, this.signs.material);
    mesh.frustumCulled = false;
    return mesh;
  }

  update(frame: WorldFrame): void {
    const { now, overlay, board, kit, rain, weights } = this;
    const { onTwos, dt } = frame;
    weights.tour = frame.shot('corridoio');
    weights.night = frame.shot('notte');
    const isNight = weights.night > weights.tour;
    if (isNight !== this.isNight) {
      this.isNight = isNight;
      this.isRunning = false;
      this.seconds = 0;
      this.night.value = isNight ? 1 : 0;
      now.value = -1;
      change({ isLaunched: false });
    }
    glide(this.yaw, dt, kit.isCalm);
    glide(this.tilt, dt, kit.isCalm);
    const weight = Math.max(weights.tour, weights.night);
    const { launchAt } = settings();
    // Il tasto della scheda si vede prima che la camera sia qui: chiesto allora, il comando aspetta che lo si possa vedere.
    if (launchAt && frame.shot(launchAt) > ARRIVED) {
      change({ launchAt: null });
      this.launch();
    }
    if (!isNight && !this.isRunning && weight > ARRIVED) {
      this.isRunning = true;
      if (kit.isCalm) now.value = TOUR.stops;
    }
    if (onTwos) {
      if (this.isRunning && now.value < TOUR.stops) {
        now.value = Math.min(TOUR.stops, now.value + 1 / TICKS);
        if (now.value % 1 === 0 && now.value < TOUR.stops) kit.emit({ type: 'sfx', id: 'dial_click', gain: 0.12, rate: 1 + now.value * 0.03 });
      }
      if (isNight && !this.isRunning && weight > ARRIVED) this.seconds += 1 / 12;
      rain.update(kit.isCalm ? STILL : this.seconds, isNight, this.isRunning);
    }
    if (this.signed !== Math.floor(now.value)) {
      this.signed = Math.floor(now.value);
      this.signs.draw();
      kit.send('--stop', clamp(this.signed + 1, 0, TOUR.stops));
    }
    overlay.update();
    if (weight <= ARRIVED) return board.hide();
    // Di giorno la strada parte dall'angolo a sinistra: il conto sta nell'altro. Dove i comandi sono sotto la scena lo riempie tutto, ma libera l'angolo in alto.
    const corner = isNight ? 'left' : kit.pane.left > 0 ? 'right' : 'top';
    board.show(isNight && !this.isRunning ? -1 - Math.floor(this.seconds) : clamp(this.signed + 1, 0, TOUR.stops), corner);
  }

  reset(): void {
    this.now.value = -1;
    this.night.value = 0;
    this.isRunning = false;
    this.isNight = false;
    this.seconds = 0;
    this.isHeld = false;
    this.yaw.snap(0);
    this.tilt.snap(0);
  }

  /** Il riquadro attraversato dal raggio, il più vicino, o -1. */
  private find({ ray }: THREE.Raycaster): number {
    const { origin, direction } = this.local.copy(ray);
    origin.sub(AT);
    for (let i = 0; i < TOUR.stops; i++) {
      const { x, y, z, turn } = GATES[i]!;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      // Il piano del riquadro ha la normale (s, 0, c).
      const t = ((x - origin.x) * s + (z - origin.z) * c) / (direction.x * s + direction.z * c);
      if (t <= 0) continue;
      const p = this.spot.copy(direction).multiplyScalar(t).add(origin);
      const local = (p.x - x) * c - (p.z - z) * s;
      if (Math.abs(local) < GATE.w / 2 && p.y > y && p.y < y + GATE.h) return i;
    }
    return -1;
  }

  over(ray: THREE.Raycaster): WorldTarget | null {
    if (this.isNight) return this.weights.night > 0.9 ? { id: 'comando', label: `${this.isRunning ? 'Rilancia' : 'Lancia'} il comando` } : null;
    this.hovered = this.weights.tour > 0.9 ? this.find(ray) : -1;
    return this.hovered < 0 ? null : { id: `dimensione-${this.hovered}`, label: `Riparti dalla ${this.hovered + 1}` };
  }

  down(): boolean {
    if (Math.max(this.weights.tour, this.weights.night) < 0.5) return false;
    this.isHeld = true;
    return true;
  }

  move(dx: number, dy: number): void {
    if (!this.isHeld) return;
    this.yaw.target = clamp(this.yaw.target - dx * LOOK.gain, -LOOK.yaw, LOOK.yaw);
    this.tilt.target = clamp(this.tilt.target - dy * LOOK.gain, -LOOK.tilt, LOOK.tilt);
  }

  up(ray: THREE.Raycaster, isTap: boolean): void {
    if (!this.isHeld) return;
    this.isHeld = false;
    if (!isTap) return;
    if (this.isNight) this.launch();
    else this.launch(this.find(ray));
  }

  /** Fa partire il comando dalla prima dimensione, o da quella toccata. Con meno movimento le ha già visitate tutte. */
  launch(from = -1): void {
    this.isRunning = true;
    this.now.value = this.kit.isCalm ? TOUR.stops : Math.max(-1, from - 1);
    this.kit.emit({ type: 'sfx', id: 'ui_confirm', gain: 0.5 });
    if (this.isNight) change({ isLaunched: true });
  }
}
