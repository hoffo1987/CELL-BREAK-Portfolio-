import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { BURST_END, BURST_HOLD, BURST_OPEN, POWERS, SLANT, type VialState } from '../../worlds/plus-ultra/powers';
import { slotIndex, type SlotName } from '../palette';
import { clamp, Spring, SPRINGS, wrapAngle } from '../physics';
import { box, extrude, type SolidGroup } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactRig } from './types';

/**
 * PLUS ULTRA: la fiala della mod. Le misure sono quelle del suo modello 3D, in sedicesimi di blocco;
 * qui un sedicesimo vale `PX`. In più c'è il selettore al posto del tappo di sotto, e dietro la stella dell'interfaccia.
 */
const PX = 0.225;
const px = (value: number): number => value * PX;
/** Altezza nel modello, contata dal centro dell'oggetto. */
const up = (value: number): number => (value - 8.125) * PX;

/** Pende come i pannelli della mod. */
const LEAN = -Math.atan(SLANT);
const AXIS: readonly [number, number] = [-Math.sin(LEAN), Math.cos(LEAN)];
const along = (distance: number, side = 0, z = 0): [number, number, number] => [AXIS[0] * distance + AXIS[1] * side, AXIS[1] * distance - AXIS[0] * side, z];

const COLUMNS = 5;
const LIQUID = { from: up(3.5), side: px(3.15), level: px(6.6) };

export async function load(): Promise<ArtifactFactory> {
  return create;
}

/** Posizioni e misure stabili da una visita all'altra. */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Icona a pixel: un cubetto per ogni pixel acceso. */
function voxels(icon: readonly string[], size: number, depth: number): THREE.BufferGeometry {
  const n = icon.length;
  const cell = size / n;
  const cubes: THREE.BufferGeometry[] = [];
  icon.forEach((row, y) => {
    for (let x = 0; x < n; x++) {
      if (row[x] !== '#') continue;
      cubes.push(new THREE.BoxGeometry(cell, cell, depth).translate((x - (n - 1) / 2) * cell, ((n - 1) / 2 - y) * cell, 0));
    }
  });
  const merged = mergeGeometries(cubes, false);
  for (const cube of cubes) cube.dispose();
  return merged;
}

/** La stella d'impatto dell'interfaccia della mod, con punte di lunghezza diversa. */
function starPoints(outer: number, inner: number, spikes: number, seed: number): [number, number][] {
  const roll = dice(seed);
  return Array.from({ length: spikes * 2 }, (_, i) => {
    const angle = (i / (spikes * 2)) * Math.PI * 2;
    const radius = i % 2 === 0 ? outer * (0.8 + roll() * 0.2) : inner;
    return [Math.sin(angle) * radius, Math.cos(angle) * radius] as [number, number];
  });
}

/** Saetta piena, con la punta verso +Y. */
function boltPoints(length: number, width: number): [number, number][] {
  const shape: readonly (readonly [number, number])[] = [
    [0.55, 0],
    [0, 0.6],
    [0.4, 0.6],
    [0.2, 1],
    [1, 0.36],
    [0.58, 0.36],
    [0.86, 0],
  ];
  return shape.map(([x, y]) => [(x - 0.5) * width, y * length]);
}

/** Lingua di fuoco con la punta che piega. */
function flamePoints(height: number, width: number): [number, number][] {
  const h = height;
  const w = width;
  return [
    [-w * 0.3, 0],
    [-w * 0.55, h * 0.3],
    [-w * 0.34, h * 0.58],
    [w * 0.12, h],
    [w * 0.1, h * 0.66],
    [w * 0.36, h * 0.78],
    [w * 0.52, h * 0.34],
    [w * 0.32, 0],
  ];
}

interface Ring {
  group: THREE.Group;
  /** Carica a cui l'anello comincia a uscire. */
  from: number;
}

/** Tre anelli di energia per potere: escono uno dopo l'altro mentre la carica sale. */
function buildEnergy(parent: SolidGroup): Ring[][] {
  const thresholds = [0.06, 0.38, 0.7] as const;
  return POWERS.map(({ slot }, power) =>
    thresholds.map((from, step) => {
      const ring = parent.moving(`energia-${power}-${step}`);
      const roll = dice(97 + power * 31 + step * 7);
      const reach = [0.62, 0.95, 1.25][step] as number;
      // Il primo anello nasce sopra il selettore, che altrimenti lo nasconderebbe; gli altri gli stanno intorno.
      const foot = up(step === 0 ? 3.4 : 1.4);
      if (power === 0) {
        const count = [4, 5, 6][step] as number;
        for (let i = 0; i < count; i++) {
          const angle = ((i + 0.3 + roll() * 0.4) / count) * Math.PI * 2 + step * 0.5;
          const length = ([0.5, 0.75, 1.05][step] as number) * (0.8 + roll() * 0.4);
          ring.add(extrude(boltPoints(length, length * 0.5), 0.08, 0), i % 3 === 2 ? 'chalk' : slot, {
            at: [Math.sin(angle) * reach, Math.cos(angle) * reach * 1.15, 0.25 + roll() * 0.35],
            rot: [0, 0, -angle],
          });
        }
      } else if (power === 1) {
        const count = [5, 6, 7][step] as number;
        for (let i = 0; i < count; i++) {
          const angle = ((i + roll() * 0.5) / count) * Math.PI * 2;
          const tall = ([0.75, 1.15, 1.6][step] as number) * (0.7 + roll() * 0.5);
          const lean = 0.16 + step * 0.2 + roll() * 0.12;
          ring.add(shard(tall), i % 3 === 1 ? 'chalk' : slot, {
            at: [Math.cos(angle) * reach * 0.8, foot, Math.sin(angle) * reach * 0.8],
            rot: [Math.sin(angle) * lean, roll() * 3, -Math.cos(angle) * lean],
          });
        }
      } else if (power === 2) {
        const count = [5, 6, 7][step] as number;
        for (let i = 0; i < count; i++) {
          const angle = ((i + roll() * 0.4) / count) * Math.PI * 2 + 0.4;
          const tall = ([0.7, 1.1, 1.55][step] as number) * (0.75 + roll() * 0.45);
          const x = Math.cos(angle) * reach * 0.86;
          const z = Math.sin(angle) * reach * 0.8;
          ring.add(extrude(flamePoints(tall, tall * 0.44), 0.12, 0), slot, { at: [x, foot, z], rot: [0, (roll() - 0.5) * 0.9, -x * 0.22] });
          ring.add(extrude(flamePoints(tall * 0.55, tall * 0.24), 0.14, 0), 'accent', { at: [x, foot, z + 0.03], rot: [0, (roll() - 0.5) * 0.4, -x * 0.22] });
        }
      } else {
        const count = [6, 8, 9][step] as number;
        for (let i = 0; i < count; i++) {
          const angle = ((i + roll() * 0.6) / count) * Math.PI * 2;
          const size = 0.1 + roll() * 0.12 + step * 0.03;
          ring.add(box(size, size, size, 0), i % 3 === 0 ? 'gunmetal' : slot, {
            at: [Math.cos(angle) * reach, up(3 + roll() * 11), Math.sin(angle) * reach * 0.8],
            rot: [roll(), roll(), roll()],
          });
        }
        const w = reach * 1.7;
        const inner = w - 0.12;
        const square = (s: number): [number, number][] => [[-s / 2, -s / 2], [s / 2, -s / 2], [s / 2, s / 2], [-s / 2, s / 2]];
        ring.add(extrude(square(w), 0.05, 0, [square(inner)]), 'chalk', { at: [0, up(4 + step * 4), 0], rot: [Math.PI / 2, 0, step * 0.4] });
      }
      return { group: ring.group, from };
    }),
  );
}

/** Dove va un vertice del liquido: fermo sul fondo, in cima alla sua colonna, o appena sotto la colonna più bassa. */
const REST_ON = { floor: 0, top: 1, foot: 2 } as const;

/**
 * Le colonne del liquido: una sola mesh, si alza e si abbassa spostando i vertici. Le pareti tra una colonna e l'altra
 * scendono solo fin dove servono e dietro c'è un blocco pieno, l'ultimo: altrimenti le fessure si riempiono di puntini.
 */
function buildColumns(): { geometry: THREE.BufferGeometry; rests: Uint8Array } {
  const cell = LIQUID.side / COLUMNS;
  const last = COLUMNS - 1;
  const boxes: THREE.BufferGeometry[] = [];
  const rests: number[] = [];
  for (let c = 0; c < COLUMNS * COLUMNS; c++) {
    const x = c % COLUMNS;
    const z = Math.floor(c / COLUMNS);
    const column = new THREE.BoxGeometry(cell * 1.02, 1, cell * 1.02);
    const at = column.getAttribute('position');
    // Le facce di una scatola, quattro vertici l'una: +x, -x, +y, -y, +z, -z.
    const isInner = [x < last, x > 0, false, false, z < last, z > 0];
    for (let v = 0; v < at.count; v++) {
      const face = Math.floor(v / 4);
      rests.push(at.getY(v) > 0 ? REST_ON.top : isInner[face] ? REST_ON.foot : REST_ON.floor);
      // Viste di taglio, le pareti interne bucano la faccia davanti se le arrivano a filo.
      if (isInner[face]) at.setXYZ(v, at.getX(v) * (face > 3 ? 0.8 : 1), at.getY(v), at.getZ(v) * (face < 2 ? 0.8 : 1));
    }
    boxes.push(column.translate((x - last / 2) * cell, 0.5, (z - last / 2) * cell));
  }
  const core = new THREE.BoxGeometry(LIQUID.side * 0.985, 1, LIQUID.side * 0.985).translate(0, 0.5, 0);
  // Senza la faccia di sopra (gli indici da 12 a 17): non si vede mai, e di taglio bucherebbe anche lei.
  core.setIndex([...core.index!.array].filter((_, i) => i < 12 || i > 17));
  const inside = core.getAttribute('position');
  for (let v = 0; v < inside.count; v++) rests.push(inside.getY(v) > 0 ? REST_ON.foot : REST_ON.floor);
  boxes.push(core);
  const geometry = mergeGeometries(boxes, false);
  for (const one of boxes) one.dispose();
  return { geometry, rests: new Uint8Array(rests) };
}

/** Scheggia di ghiaccio: quattro facce piane, con la base in 0. */
function shard(tall: number): THREE.BufferGeometry {
  const cone = new THREE.ConeGeometry(tall * 0.13, tall, 4, 1).translate(0, tall / 2, 0).toNonIndexed();
  cone.computeVertexNormals();
  return cone;
}

function create({ kit, project, interactSfx, emit }: ArtifactContext): ArtifactRig {
  // ---------------------------------------------------------------- pezzi
  const stella = kit.part('stella', { explode: [0.1, 0.35, -1.5], explodeRot: [0, 0, 0.3], anchor: [0.75, 1.2, -0.7] });
  const star = stella.moving('stella-piatta', [0.05, 0, -0.78]);
  star.add(extrude(starPoints(1.88, 1.16, 14, 5), 0.14, 0.02), 'secondary');
  star.add(extrude(starPoints(1.36, 0.92, 14, 5), 0.06, 0), 'chalk', { at: [0, 0, 0.1] });

  const aste = kit.part('aste', { explode: along(0, 1.55, 0.3), anchor: [-px(1.85), 0.3, px(1.85)] });
  for (const x of [-1.85, 1.85]) {
    for (const z of [-1.85, 1.85]) aste.add(box(px(0.52), px(9.2), px(0.52), 0.012), 'gunmetal', { at: [px(x), up(8), px(z)] });
  }

  const vetro = kit.part('vetro', { explode: along(0.05, -1.5, 0.2), anchor: [px(0.8), 0.85, px(-1.7)] });
  // Le facce guardano dentro: si vede il fondo del vetro e non si copre il liquido.
  // Sopra e sotto (gli indici da 12 a 23) non ci sono, come nel modello del gioco.
  const pane = new THREE.BoxGeometry(px(3.5), px(9.4), px(3.5));
  pane.setIndex([...pane.index!.array].filter((_, i) => i < 12 || i > 23).reverse());
  const normals = pane.getAttribute('normal');
  for (let i = 0; i < normals.array.length; i++) normals.array[i] = -(normals.array[i] as number);
  vetro.add(pane, 'glass', { at: [0, up(8), 0] });
  vetro.add(box(px(0.42), px(6.6), 0.02, 0), 'chalk', { at: [px(-0.95), up(8.5), px(1.72)] });
  vetro.add(box(px(0.2), px(3.1), 0.02, 0), 'chalk', { at: [px(-0.4), up(10), px(1.72)] });
  vetro.add(box(px(0.2), px(1.1), 0.02, 0), 'chalk', { at: [px(1.15), up(4.9), px(1.72)] });
  vetro.asControl('carica');

  const liquido = kit.part('liquido', { explode: along(0.25, 0, 1.1), anchor: [0.2, 0.1, px(1.6)] });
  const pool = liquido.moving('liquido-colonne', [0, LIQUID.from, 0]);
  const columns = buildColumns();
  pool.add(columns.geometry, POWERS[0]!.slot, { glow: 0.55 });
  pool.asControl('carica');
  const energy = buildEnergy(liquido);

  const selettore = kit.part('selettore', { explode: along(-0.38), anchor: [px(-2.6), up(1.9), px(2.6)] });
  const dial = selettore.moving('selettore-dado', [0, up(2.05), 0]).asControl('cambia');
  dial.add(box(px(5.3), px(3.1), px(5.3), 0.03), 'steel');
  dial.add(box(px(5.5), px(0.42), px(5.5), 0.015), 'gunmetal', { at: [0, px(-1.4), 0] });
  dial.add(box(px(5.5), px(0.42), px(5.5), 0.015), 'gunmetal', { at: [0, px(1.4), 0] });
  dial.add(box(px(2.4), px(0.8), px(2.4), 0.02), 'steel', { at: [0, px(-1.85), 0] });
  POWERS.forEach(({ slot, icon }, i) => {
    // La faccia davanti è quella del potere in uso: ogni scatto gira il dado di un quarto.
    const turn = (i * Math.PI) / 2;
    const face = (depth: number): [number, number, number] => [Math.sin(turn) * depth, 0, Math.cos(turn) * depth];
    dial.add(box(px(4.1), px(2.4), 0.04, 0), slot, { at: face(px(2.66)), rot: [0, turn, 0] });
    dial.add(voxels(icon, px(2.1), 0.03), 'rubber', { at: face(px(2.66) + 0.03), rot: [0, turn, 0] });
  });

  const tappo = kit.part('tappo', { explode: along(0.55), anchor: [px(-1.6), up(13.6), px(2.2)] });
  const cap = tappo.moving('tappo-metallo', [0, up(13.5), 0]).asControl('scuoti');
  cap.add(box(px(4.5), px(2), px(4.5), 0.03), 'steel');
  cap.add(box(px(4.62), px(0.36), px(4.62), 0.012), 'gunmetal', { at: [0, px(-0.15), 0] });
  cap.add(box(px(2), px(1.1), px(2), 0.02), 'steel', { at: [0, px(1.5), 0] });
  cap.add(box(px(1.2), px(0.5), px(1.2), 0.01), 'secondary', { at: [0, px(2.1), 0] });

  const parts = kit.finish();

  const pillars = pool.group.getObjectByName('liquido-colonne:solid') as THREE.Mesh;
  const tops = pillars.geometry.getAttribute('position') as THREE.BufferAttribute;
  const cel = pillars.geometry.getAttribute('aCel') as THREE.BufferAttribute;
  tops.setUsage(THREE.DynamicDrawUsage);
  // I vertici si spostano: l'ingombro va dichiarato per il punto più alto.
  pillars.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.4);
  const heights = new Float32Array(COLUMNS * COLUMNS);
  const perColumn = tops.count / (heights.length + 1);

  // ---------------------------------------------------------------- stato
  const state: VialState = { power: 0, charge: 0, ghost: 0, burst: -1, shake: 0 };
  kit.root.userData.plus = state;
  const leaning = [aste, vetro, liquido, selettore, tappo].map((part) => part.group);
  const sway = new Spring({ stiffness: 260, damping: 7 });
  const hop = new Spring({ stiffness: 420, damping: 15 });
  const turn = new Spring(SPRINGS.eject);
  const press = new Spring(SPRINGS.control);
  const lid = new Spring(SPRINGS.eject);
  /** Pendenza della superficie, nelle due direzioni: segue la mano in ritardo. */
  const slopeX = new Spring({ stiffness: 90, damping: 4.2 });
  const slopeZ = new Spring({ stiffness: 110, damping: 4.6 });
  const wobble = [sway, hop, slopeX, slopeZ];
  let isHeld = false;
  let idle = 0;
  let ghostHold = 0;
  let nextTick = 0;
  let starTurn = 0;
  let quarter = 0;
  let lastYaw = 0;
  let lastPitch = 0;
  let isTracking = false;

  function recolor(slot: SlotName): void {
    const index = slotIndex(slot);
    for (let i = 0; i < cel.count; i++) cel.setX(i, index);
    cel.needsUpdate = true;
  }

  function choose(power: number): void {
    if (power === state.power || state.burst >= 0) return;
    // Si arriva alla faccia giusta girando sempre nello stesso verso.
    quarter += (power - state.power + POWERS.length) % POWERS.length;
    turn.target = (-quarter * Math.PI) / 2;
    state.power = power;
    recolor(POWERS[power]!.slot);
    slopeX.kick(5);
    emit({ type: 'sfx', id: 'dial_click' });
    emit({ type: 'tap', strength: 0.4 });
  }

  function shake(amount: number): void {
    sway.kick(amount * 7);
    hop.kick(amount * 3.2);
    slopeX.kick(-amount * 26);
    slopeZ.kick(amount * 18);
    state.shake = 1;
  }

  function add(amount: number): void {
    if (state.burst >= 0) return;
    idle = 0;
    state.charge = Math.min(1, state.charge + amount);
    if (state.charge < 1) return;
    state.burst = 0;
    isHeld = false;
    lid.kick(16);
    const { sfx } = POWERS[state.power]!;
    emit({ type: 'sfx', id: 'impact_cut', gain: 0.8 });
    emit({ type: 'sfx', id: sfx.id, rate: sfx.rate });
    emit({ type: 'impact', strength: 1, partId: 'vetro' });
  }

  function pour(time: number, isStill: boolean): void {
    const { charge, burst } = state;
    const isOut = burst >= 0 && burst < BURST_HOLD;
    const level = LIQUID.level + px(1.9) * charge;
    const boil = isStill ? 0 : 0.012 + charge * 0.075 + Math.min(0.05, state.shake * 0.05);
    const half = (COLUMNS - 1) / 2;
    let lowest = 9;
    for (let c = 0; c < heights.length; c++) {
      const x = (c % COLUMNS) - half;
      const z = Math.floor(c / COLUMNS) - half;
      let height = level + x * clamp(slopeX.value, -1.6, 1.6) * 0.075 + z * clamp(slopeZ.value, -1.6, 1.6) * 0.06;
      height += Math.sin(time * 9 + c * 2.4) * boil;
      // Allo scoppio il tappo salta e il liquido esce a colonne.
      if (isOut) height = px(9.2) + (1.5 - Math.hypot(x, z) * 0.42) * (0.75 + ((c * 37) % 11) / 18);
      height = Math.max(0.2, isOut ? height : Math.min(height, px(9)));
      heights[c] = height;
      lowest = Math.min(lowest, height);
    }
    for (let v = 0; v < tops.count; v++) {
      const rest = columns.rests[v];
      if (rest !== REST_ON.floor) tops.setY(v, rest === REST_ON.top ? heights[Math.floor(v / perColumn)]! : lowest - 0.06);
    }
    tops.needsUpdate = true;
  }

  function radiate(tick: number, time: number, isStill: boolean): void {
    const { charge, burst, power } = state;
    const isOut = burst >= 0 && burst < BURST_HOLD;
    // Dallo scoppio in poi l'energia è tutta fuori, poi rientra di colpo.
    const blast = isOut ? 1 + 0.18 * Math.min(1, burst / BURST_OPEN) : 1;
    for (let p = 0; p < energy.length; p++) {
      const rings = energy[p]!;
      for (let step = 0; step < rings.length; step++) {
        const { group, from } = rings[step]!;
        const open = p !== power ? 0 : isOut ? 1 : clamp((charge - from) / 0.24, 0, 1);
        const size = (1 - (1 - open) ** 3) * blast;
        group.visible = size > 0.02;
        group.scale.setScalar(Math.max(size, 0.001));
        if (!group.visible) continue;
        const beat = isStill || isOut ? step : tick;
        if (p === 0) {
          // Le saette cambiano posto a scatti, dodici volte al secondo.
          group.rotation.z = ((beat * 7 + step * 5) % 9) * 0.7;
          group.scale.x *= (beat + step) % 2 === 0 ? 1 : -1;
        } else if (p === 2) {
          group.scale.y *= 1 + (((beat * 5 + step * 3) % 7) / 7 - 0.4) * 0.35;
        } else if (p === 3) {
          group.rotation.y = isStill ? 0 : time * (0.5 + step * 0.2) * (step % 2 === 0 ? 1 : -1);
          group.position.y = isStill ? 0 : Math.sin(time * 1.4 + step * 1.7) * 0.1 + charge * 0.12;
        }
      }
    }
  }

  function settle(): void {
    state.burst = -1;
    state.charge = 0;
    state.ghost = 0;
    lid.snap(0);
  }

  pour(0, true);
  radiate(0, 0, true);

  return {
    type: project.artifact,
    root: kit.root,
    parts,
    controls: [
      { id: 'carica', partId: 'vetro', label: 'Tieni premuto per caricare', kind: 'hold' },
      { id: 'scuoti', partId: 'tappo', label: 'Scuoti', kind: 'press' },
      { id: 'cambia', partId: 'selettore', label: 'Cambia effetto', kind: 'press' },
    ],
    onControl(id, phase) {
      if (id === 'carica') {
        isHeld = phase === 'down' && state.burst < 0;
        press.target = isHeld ? 1 : 0;
        if (isHeld) emit({ type: 'sfx', id: interactSfx, rate: 0.9 });
        return;
      }
      if (phase !== 'down') return;
      if (id === 'scuoti') {
        shake(1);
        emit({ type: 'sfx', id: interactSfx, rate: 1.05 + state.charge * 0.5 });
        emit({ type: 'tap', strength: 0.6 });
        add(0.17);
      } else if (id === 'cambia') choose((state.power + 1) % POWERS.length);
      // La scheda chiede un potere preciso: `potere:2`.
      else if (id.startsWith('potere:')) choose(clamp(Number(id.slice(7)) || 0, 0, POWERS.length - 1));
    },
    onPartClick(partId, local) {
      if (partId === 'stella') {
        starTurn += 1;
        emit({ type: 'sfx', id: 'impact_cut', rate: 1.4, gain: 0.4 });
        emit({ type: 'tap', strength: 0.5 });
        return;
      }
      // Un colpetto sulle aste: più in alto si tocca, più il suono è acuto.
      shake(0.35);
      emit({ type: 'sfx', id: interactSfx, rate: 1 + local.y * 0.2, gain: 0.7 });
      emit({ type: 'tap', strength: 0.35 });
    },
    update({ dt, time, tick12, onTwos, reducedMotion }) {
      // Anche girare l'oggetto a mano lo scuote.
      const m = kit.root.matrixWorld.elements;
      const yaw = Math.atan2(-(m[2] as number), m[0] as number);
      const pitch = Math.atan2(m[6] as number, m[5] as number);
      if (dt > 0) {
        const speedY = isTracking ? wrapAngle(yaw - lastYaw) / dt : 0;
        const speedX = isTracking ? wrapAngle(pitch - lastPitch) / dt : 0;
        lastYaw = yaw;
        lastPitch = pitch;
        isTracking = true;
        slopeX.kick(clamp(speedY, -8, 8) * dt * 9);
        slopeZ.kick(clamp(speedX, -8, 8) * dt * 12);
        const speed = Math.hypot(speedX, speedY);
        if (speed > 3.5) {
          state.shake = Math.min(1, state.shake + dt * 5);
          add(Math.min(speed, 12) * dt * 0.028);
        }
      }

      if (state.burst >= 0) {
        const wasFrozen = state.burst < BURST_HOLD;
        state.burst += dt;
        if (wasFrozen && state.burst >= BURST_HOLD) {
          // Il tempo riparte: tutto rientra e il tappo ricade.
          state.charge = 0;
          lid.target = 0;
          lid.velocity = -9;
          slopeX.kick(16);
          emit({ type: 'sfx', id: interactSfx, rate: 0.75 });
        }
        // Con movimento ridotto la carica non sparisce di colpo: si spegne in quattro decimi.
        if (reducedMotion && state.burst >= BURST_HOLD) state.charge = Math.max(0, (BURST_END - state.burst) / (BURST_END - BURST_HOLD));
        if (state.burst >= BURST_END) settle();
      } else if (isHeld) {
        add(dt / 2.1);
        if (time > nextTick) {
          nextTick = time + 0.17;
          emit({ type: 'sfx', id: interactSfx, rate: 0.9 + state.charge * 1.1, gain: 0.2 + state.charge * 0.35 });
        }
      } else {
        idle += dt;
        if (idle > 0.5) state.charge = Math.max(0, state.charge - dt * 0.26);
      }
      // La seconda barra aspetta 0,3 secondi e poi scende, come nella mod.
      if (state.charge >= state.ghost) {
        state.ghost = state.charge;
        ghostHold = 0.3;
      } else {
        ghostHold -= dt;
        if (ghostHold <= 0) state.ghost += (state.charge - state.ghost) * (1 - Math.exp(-dt * 6.6));
      }
      state.shake = Math.max(0, state.shake - dt * 1.6);

      const isFrozen = state.burst > BURST_OPEN && state.burst < BURST_HOLD;
      if (state.burst >= 0 && state.burst < BURST_HOLD) lid.target = 0.95;
      if (!isFrozen) {
        for (const spring of wobble) spring.step(dt);
        starTurn += reducedMotion ? 0 : dt * 0.35;
      }
      turn.step(dt);
      press.step(dt);
      lid.step(dt);
      if (reducedMotion) {
        for (const spring of wobble) spring.snap(0);
        turn.snap(turn.target);
        lid.snap(lid.target);
      }

      const tremble = reducedMotion || isFrozen || state.burst >= 0 ? 0 : state.charge ** 2 * 0.022;
      const jitter = Math.sin(tick12 * 12.9898) * tremble;
      const tilt = LEAN + sway.value * 0.16 + jitter;
      const lift = hop.value * 0.16 + Math.cos(tick12 * 7.7) * tremble;
      const squeeze = 1 - press.value * 0.018;
      for (const group of leaning) {
        group.rotation.z = tilt;
        group.position.y = lift;
        group.scale.set(1 + press.value * 0.02, squeeze, 1 + press.value * 0.02);
      }
      cap.group.position.y = up(13.5) + Math.max(0, lid.value);
      cap.group.rotation.z = lid.value * 0.34;
      dial.group.rotation.y = turn.value;

      const isOut = state.burst >= 0 && state.burst < BURST_HOLD;
      star.group.rotation.z = Math.floor(starTurn * 6) * 0.075;
      star.group.scale.setScalar(1 + state.charge * 0.08 + (isOut && !reducedMotion ? 0.24 : 0));
      pool.setGlow(0.4 + state.charge * 0.5);

      if (!isFrozen || state.burst - dt <= BURST_OPEN) {
        if (onTwos || state.burst >= 0 || reducedMotion) radiate(tick12, time, reducedMotion);
        pour(time, reducedMotion);
      }
    },
    onLeave() {
      isHeld = false;
      press.target = 0;
      settle();
    },
    dispose: () => kit.dispose(),
  };
}
