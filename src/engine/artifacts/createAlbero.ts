import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { FOOT, frontDelay, gust, type Ripresa, SCALE, STALK, SUN_FORK, SUN_GAP, SUN_HIGH, WIND } from '../../worlds/albero/ripresa';
import { loadModel, type Model } from '../models';
import { clamp, Spring } from '../physics';
import { box, cylinder, FACE_FRONT, softLathe, type SolidGroup, tube } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactRig } from './types';

/**
 * L'ALBERO AL TRAMONTO: l'ulivo sul dosso, la spiga d'avena in primo piano, il sole basso.
 * Tronco e rami escono dal generatore originale (public/models/albero); qui ci sono la spiga, le masse della chioma e il meccanismo.
 */

type Point = readonly [number, number, number];

/** Le masse della chioma del generatore: lungo il vento, di traverso, quota, raggi. In metri. */
const CROWN: readonly (readonly [number, number, number, number, number, number])[] = [
  [0.45, 0.05, 4.97, 1.05, 1.0, 0.6],
  [1.9, 0.75, 4.6, 1.05, 0.95, 0.58],
  [3.05, -0.25, 3.8, 0.95, 0.9, 0.52],
  [2.45, 1.35, 2.8, 0.85, 0.8, 0.45],
  [-0.95, -0.55, 4.55, 0.85, 0.85, 0.52],
  [-1.85, 0.55, 3.6, 0.72, 0.72, 0.44],
  [0.35, -1.95, 4.2, 0.95, 0.95, 0.56],
  [-0.3, -2.85, 3.15, 0.82, 0.8, 0.46],
  [1.35, -2.55, 2.6, 0.7, 0.7, 0.4],
  [0.95, 2.05, 4.15, 0.92, 0.92, 0.55],
  [1.55, 2.85, 3.05, 0.82, 0.8, 0.46],
  [-0.55, 2.2, 2.7, 0.62, 0.62, 0.38],
  [-2.1, -1.0, 2.75, 0.62, 0.62, 0.38],
];

/** Le masse che nel disegno a china prendono la luce del sole. */
const LIT = new Set([3, 7, 8, 11, 12]);

/** Nella base il disco è grande: parte più a sinistra, così la chioma non lo copre. */
const SUN_INK = new THREE.Vector3(-0.3, 0.06, -1.2);

/** Secondi in cui comincia ogni atto, sui 30 della ripresa. */
const ACTS = [0, 4, 8.5, 14, 19, 25];
const LENGTH = 30;

/** Smorzamenti e frequenze misurati nell'originale: rami maggiori 0,62 Hz, avena 0,56 Hz. */
const sway = (hz: number, damping: number): Spring => new Spring({ stiffness: (Math.PI * 2 * hz) ** 2, damping: 2 * damping * Math.PI * 2 * hz });

const crownPoint = ([along, across, up]: readonly number[]): Point => [
  FOOT.x + SCALE * (along! * WIND.x - across! * WIND.y),
  FOOT.y + SCALE * up!,
  FOOT.z + SCALE * (along! * WIND.y + across! * WIND.x),
];

export async function load(): Promise<ArtifactFactory> {
  const model = await loadModel('albero/ulivo.glb');
  return (context) => create(context, model);
}

function create({ kit, live, interactSfx, emit }: ArtifactContext, model: Model): ArtifactRig {
  const piece = (name: string) => model.get(name) ?? new Map<string, THREE.BufferGeometry>();

  // ---------------------------------------------------------------- dosso, con la linea dei sei atti
  const mound = kit.part('dosso', { explode: [0, -0.42, 0], anchor: [1.2, -1.5, 0.6] }).onlyIn('hub');
  mound.add(hill(), 'secondary');
  mound.add(softLathe([[0, 0.1], [1.6, 0.1], [1.64, 0], [1.56, -0.12], [0, -0.12]], 48), 'copper', { at: [0.05, -1.58, -0.1], scale: [1, 1, 0.48] });
  mound.add(box(3.4, 0.24, 1.64, 0.05), 'rubber', { at: [0.05, -1.76, -0.1] });
  const strip = live.custom(1536, 96, paintActs, { font: '700 40px "JetBrains Mono"' });
  mound.surface(strip.texture, [3.26, 0.2], { at: [0.05, -1.76, 0.726] });
  const playhead = mound.moving('testina', [-1.53, -1.76, 0.74]).onlyIn('hub');
  playhead.add(box(0.05, 0.31, 0.05, 0.01), 'accent');

  // Ciuffi d'erba grossi, che si piegano con la raffica.
  const tufts: { group: THREE.Group; delay: number }[] = [];
  for (const [x, z, size] of [[-0.5, 0.45, 0.95], [0.82, 0.5, 1.1], [1.36, 0.05, 0.9], [-1.4, -0.1, 0.8]] as const) {
    const tuft = mound.moving('ciuffo', [x, hillHeight(x, z) - 0.03, z]).onlyIn('hub');
    for (const [lean, height, slot] of [[-0.5, 0.42, 'copper'], [0.02, 0.6, 'tint2'], [0.5, 0.46, 'copper']] as const) {
      tuft.add(blade(height * size, 0.1 * size), slot, { rot: [0, 0, -lean] });
    }
    tufts.push({ group: tuft.group, delay: frontDelay(x, z) });
  }

  // ---------------------------------------------------------------- ulivo
  const trunk = kit.part('tronco', { explode: [0, 0, 0], anchor: [0.3, -0.85, -0.4] });
  trunk.moving('tronco-base').onlyIn('hub').addModel(piece('tronco_base'), { corteccia: 'tint1' });
  trunk.moving('tronco-vero').onlyIn('world').addModel(piece('tronco'), { corteccia: 'tint1' });

  const limbs = kit.part('rami', { explode: [0.05, 0.42, 0], anchor: [0.75, -0.15, -0.4] });
  /** I rami ruotano attorno alla biforcazione: da lì in giù il tronco resta fermo. */
  const fork: Point = [0.247, -0.591, -0.559];
  const limbsHub = limbs.moving('rami-base', fork).onlyIn('hub');
  limbsHub.addModel(piece('rami_base'), { corteccia: 'tint1' }, { at: [-fork[0], -fork[1], -fork[2]] });
  limbs.moving('rami-veri').onlyIn('world').addModel(piece('rami'), { corteccia: 'tint1' });

  const crown = kit.part('chioma', { explode: [0.12, 0.86, 0.1], anchor: [0.55, 0.95, -0.2] });
  const canopy = crown.moving('masse', fork).onlyIn('hub').asControl('raffica');
  CROWN.forEach((lobe, i) => {
    const [x, y, z] = crownPoint(lobe);
    const [, , , along, across, up] = lobe;
    // Dove passa la luce la chioma è ambra, altrove oliva: le masse basse stanno davanti al sole.
    const slot = LIT.has(i) ? 'copper' : 'tint2';
    canopy.add(cloud(i), slot, {
      at: [x - fork[0], y - fork[1], z - fork[2]],
      rot: [0, Math.atan2(-WIND.y, WIND.x), 0],
      scale: [along * SCALE * 1.12, up * SCALE * 1.3, across * SCALE * 1.12],
    });
    // Due foglie grandi sul bordo: bastano a dire che è una chioma.
    for (const angle of [0.5 + i * 2.4, 2.9 + i * 1.7]) {
      const rx = Math.cos(angle) * along * SCALE;
      const ry = Math.sin(angle) * up * SCALE * 1.25;
      canopy.add(leaf(0.3), slot, { at: [x - fork[0] + rx, y - fork[1] + ry, z - fork[2] + 0.12], rot: [0, 0, angle - Math.PI / 2] });
    }
  });
  // Nel mondo le foglie sono vere e le disegna la scena: qui restano solo le masse da toccare, trasparenti.
  const reach = crown.moving('masse-da-toccare').onlyIn('world').asControl('raffica');
  for (const lobe of CROWN) reach.add(new THREE.IcosahedronGeometry(0.8 * SCALE * lobe[3], 1), 'glass', { at: crownPoint(lobe) });

  const flying = Array.from({ length: 7 }, (_, i) => {
    const group = crown.moving('foglia-staccata').onlyIn('hub');
    group.add(leaf(0.2), i % 2 ? 'accent' : 'copper');
    group.group.scale.setScalar(0.0001);
    return { group: group.group, start: crownPoint(CROWN[(i * 5) % CROWN.length]!), wait: i * 0.13, turn: 3 + i * 0.7 };
  });

  // ---------------------------------------------------------------- sole
  const sun = kit.part('sole', { explode: [1.35, 0.1, -0.2], anchor: [0.45, 0.4, -1.1] });
  const disc = sun.moving('disco').asControl('sole').onlyIn('hub');
  disc.add(cylinder(0.78, 0.78, 0.08, 56, 0.02), 'copper', { rot: FACE_FRONT, glow: 0.35 });
  disc.add(cylinder(0.6, 0.6, 0.08, 56, 0.02), 'cream', { rot: FACE_FRONT, at: [0, 0, 0.05], glow: 0.4 });
  const grip = sun.moving('sole-da-toccare', [SUN_HIGH.x, SUN_HIGH.y, SUN_HIGH.z]).asControl('sole').onlyIn('world');
  grip.add(new THREE.SphereGeometry(0.2, 12, 8), 'glass');

  // ---------------------------------------------------------------- spiga d'avena
  const oat = kit.part('spiga', { explode: [-0.7, 0.05, 0.25], anchor: [-0.61, 0.9, 0.62] });
  const stalk = oat.moving('stelo', [-1.03, -1.42, 0.62]).asControl('fuoco').onlyIn('hub');
  const head = stalk.moving('pannocchia', [...spine(2.95, 0.5).at] as [number, number, number]).asControl('fuoco').onlyIn('hub');
  buildOatForInk(stalk, head);
  const fine = oat.moving('avena-vera', [STALK.x, STALK.y, STALK.z]).asControl('fuoco').onlyIn('world');
  buildOat(fine);

  // Il mirino del fuoco: quattro angoli che passano dalla spiga all'ulivo.
  const reticle = oat.moving('mirino').onlyIn('hub');
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      reticle.add(box(0.2, 0.045, 0.045, 0.008), 'chalk', { at: [sx * 0.5 - sx * 0.1, sy * 0.5, 0] });
      reticle.add(box(0.045, 0.2, 0.045, 0.008), 'chalk', { at: [sx * 0.5, sy * 0.5 - sy * 0.1, 0] });
    }
  }

  const parts = kit.finish();

  // ---------------------------------------------------------------- meccanismo
  const state: Ripresa = { focus: 0, sun: 0, age: 99, tree: 0, oat: 0 };
  kit.root.userData.ripresa = state;
  const treeSway = sway(0.62, 0.24);
  const oatSway = sway(0.56, 0.22);
  // Il fuoco corre e si posa senza rimbalzo, come una ghiera: circa un secondo e mezzo.
  const focus = new Spring({ stiffness: 16, damping: 8 });
  const sunDrop = new Spring({ stiffness: 60, damping: 15 });
  const treeDelay = frontDelay(FOOT.x, FOOT.z);
  const oatDelay = frontDelay(STALK.x, STALK.z);
  let clock = 0;
  let hasFallen = true;

  const blow = (): void => {
    state.age = 0;
    hasFallen = false;
    emit({ type: 'sfx', id: interactSfx });
  };

  return {
    type: 'albero',
    root: kit.root,
    parts,
    controls: [
      { id: 'raffica', partId: 'chioma', label: 'Raffica', kind: 'press' },
      { id: 'fuoco', partId: 'spiga', label: 'Sposta il fuoco', kind: 'press' },
      { id: 'sole', partId: 'sole', label: 'Muovi il sole', kind: 'drag-y' },
    ],
    onControl(id, phase) {
      if (phase !== 'down') return;
      if (id === 'raffica') blow();
      if (id === 'fuoco') {
        focus.target = focus.target > 0.5 ? 0 : 1;
        emit({ type: 'sfx', id: 'dial_click', rate: focus.target ? 1.05 : 0.9 });
      }
      if (id === 'sole') {
        sunDrop.target = sunDrop.target > 0.5 ? 0 : 1;
        emit({ type: 'sfx', id: 'dial_click', rate: 0.75 });
      }
    },
    onControlDrag(id, delta) {
      if (id === 'sole') sunDrop.target = clamp(sunDrop.target - delta / 0.55, 0, 1);
    },
    onPartClick(partId) {
      if (partId === 'dosso') {
        // Al prossimo atto.
        clock = ACTS.find((start) => start > clock + 0.05) ?? 0;
        emit({ type: 'sfx', id: 'dial_click', rate: 1.2 });
      } else {
        treeSway.kick(1.5);
        emit({ type: 'tap', strength: 0.5 });
        emit({ type: 'sfx', id: 'wood_block', rate: 0.8, gain: 0.7 });
      }
    },
    update({ dt, time, reducedMotion }) {
      state.age += dt;
      if (!reducedMotion) clock = (clock + dt) % LENGTH;
      const calm = reducedMotion ? 0 : 1;
      const breath = Math.sin(time * 0.9) * 0.5 + Math.sin(time * 0.37 + 1) * 0.5;
      treeSway.target = gust(state.age - treeDelay) + breath * 0.07 * calm;
      oatSway.target = gust(state.age - oatDelay) + Math.sin(time * 1.3 + 2) * 0.09 * calm;
      state.tree = treeSway.step(dt);
      state.oat = oatSway.step(dt);
      if (reducedMotion) {
        focus.snap(focus.target);
        sunDrop.snap(sunDrop.target);
      }
      state.focus = clamp(focus.step(dt), 0, 1);
      state.sun = clamp(sunDrop.step(dt), 0, 1);

      limbsHub.group.rotation.z = -state.tree * 0.07;
      canopy.group.rotation.z = -state.tree * 0.095;
      canopy.group.rotation.x = -state.tree * 0.03;
      stalk.group.rotation.z = -state.oat * 0.17;
      head.group.rotation.z = -state.oat * 0.26;
      for (const { group, delay } of tufts) group.rotation.z = -gust(state.age - delay) * 0.7 - breath * 0.05 * calm;

      disc.group.position.lerpVectors(SUN_INK, SUN_FORK, state.sun);
      grip.group.position.lerpVectors(SUN_HIGH, SUN_GAP, state.sun);
      playhead.group.position.x = -1.53 + (clock / LENGTH) * 3.16;
      const { focus: f } = state;
      reticle.group.position.set(-0.75 + f * 1.09, 0.72 - f * 0.42, 1.35 - f * 0.55);
      reticle.group.scale.setScalar((1.42 + f * 1.18) * (1 + Math.sin(f * Math.PI) * 0.16));

      if (!hasFallen) {
        const since = state.age - treeDelay;
        hasFallen = since > 4;
        for (const { group, start, wait, turn } of flying) {
          const t = since - wait;
          const isOut = t > 0 && t < 2.4;
          group.scale.setScalar(isOut ? Math.min(1, t * 6, (2.4 - t) * 3) : 0.0001);
          if (!isOut) continue;
          group.position.set(start[0] + t * 0.75 + t * t * 0.12, start[1] - t * 0.32 + Math.sin(t * turn) * 0.09, start[2] + 0.6 + t * 0.1);
          group.rotation.set(t * turn * 0.7, t * turn, t * 2);
        }
      }
    },
    onLeave() {
      state.age = 99;
      focus.snap(0);
      sunDrop.snap(0);
    },
    dispose() {
      kit.dispose();
    },
  };
}

// ------------------------------------------------------------------ geometrie

function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Una massa di foglie: sfera mossa, abbastanza irregolare da non sembrare una nuvola. */
function cloud(seed: number): THREE.BufferGeometry {
  const rough = new THREE.IcosahedronGeometry(1, 5);
  rough.deleteAttribute('uv');
  rough.deleteAttribute('normal');
  const geometry = mergeVertices(rough, 1e-3);
  const at = geometry.getAttribute('position');
  const p = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    p.fromBufferAttribute(at, i);
    const bumps = Math.abs(Math.sin(p.x * 4.1 + seed) * Math.sin(p.y * 4.7 + seed * 1.7) * Math.sin(p.z * 4.3 - seed));
    p.multiplyScalar(0.88 + Math.sqrt(bumps) * 0.26);
    at.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Foglia d'ulivo: stretta, appuntita, piegata lungo la nervatura. */
function leaf(length: number): THREE.BufferGeometry {
  const w = length * 0.19;
  const d = length * 0.05;
  const points = [0, 0, 0, -w, length * 0.38, 0, -w * 0.72, length * 0.7, 0, 0, length, 0, w * 0.72, length * 0.7, 0, w, length * 0.38, 0, 0, length * 0.5, d, 0, length * 0.5, -d];
  const rim = [0, 1, 2, 3, 4, 5];
  const index: number[] = [];
  rim.forEach((a, i) => {
    const b = rim[(i + 1) % rim.length]!;
    index.push(a, 6, b, a, b, 7);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Il dosso: più alto sotto l'albero, mosso, con il bordo che scende. */
const hillHeight = (x: number, z: number): number => {
  const edge = Math.min(1, Math.hypot(x - 0.05, (z + 0.1) / 0.48) / 1.56);
  const waves = Math.sin(x * 2.6 + 0.6) * Math.cos(z * 3.1 + x) * 0.055;
  return -1.52 + 0.28 * Math.exp(-((x - FOOT.x) ** 2) * 0.9 - (z - FOOT.z) ** 2 * 1.5) + waves * (1 - edge ** 4);
};

function hill(): THREE.BufferGeometry {
  const rings = 14;
  const sides = 48;
  const positions = [0.05, hillHeight(0.05, -0.1), -0.1];
  const index: number[] = [];
  for (let r = 1; r <= rings; r++) {
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const x = 0.05 + (Math.cos(a) * 1.56 * r) / rings;
      const z = -0.1 + (Math.sin(a) * 1.56 * 0.48 * r) / rings;
      positions.push(x, hillHeight(x, z), z);
      const next = (s + 1) % sides;
      const outer = 1 + (r - 1) * sides;
      if (r === 1) index.push(0, 1 + next, 1 + s);
      else index.push(outer - sides + s, outer - sides + next, outer + s, outer - sides + next, outer + next, outer + s);
    }
  }
  return shell(positions, index);
}

/** Filo d'erba grosso, da disegnare a china. */
function blade(height: number, width: number): THREE.BufferGeometry {
  const geometry = new THREE.ConeGeometry(width, height, 5, 1);
  geometry.translate(0, height / 2, 0);
  geometry.scale(1, 1, 0.5);
  return geometry;
}

/** Il culmo dell'avena: sale quasi dritto e si piega in cima sotto il peso della pannocchia. */
function spine(length: number, t: number): { at: Point; angle: number } {
  const steps = 40;
  let x = 0;
  let y = 0;
  let angle = 0;
  for (let i = 0; i <= Math.round(t * steps); i++) {
    const s = i / steps;
    angle = -0.1 + 1.15 * s ** 2.6;
    if (i === 0) continue;
    x += (Math.sin(angle) * length) / steps;
    y += (Math.cos(angle) * length) / steps;
  }
  return { at: [x, y, 0], angle };
}

const stem = (length: number, from: number, to: number, radius: number, origin: Point = [0, 0, 0], sides = 6): THREE.BufferGeometry =>
  tube(
    Array.from({ length: 9 }, (_, i) => {
      const { at } = spine(length, from + ((to - from) * i) / 8);
      return [at[0] - origin[0], at[1] - origin[1], at[2] - origin[2]] as const;
    }),
    radius,
    20,
    sides,
  );

/** Un rametto che esce, sale appena e ricade. `t` 0-1 lungo il rametto. */
const droop = (node: Point, azimuth: number, reach: number, t: number): Point => [
  node[0] + Math.cos(azimuth) * reach * t,
  node[1] + reach * (0.55 * t - 0.72 * t * t),
  node[2] + Math.sin(azimuth) * reach * t * 0.7,
];

/** Versione a grandi masse: poche spighette a goccia, ognuna con il suo contorno. */
function buildOatForInk(stalk: SolidGroup, head: SolidGroup): void {
  const length = 2.95;
  const joint = spine(length, 0.5).at;
  stalk.add(stem(length, 0, 0.5, 0.032), 'copper');
  head.add(stem(length, 0.5, 1, 0.024, joint), 'copper');
  stalk.add(blade(0.95, 0.075), 'tint2', { at: [0, 0.25, 0.02], rot: [0, 0, 0.42] });
  stalk.add(blade(0.8, 0.07), 'tint2', { at: [0.05, 0.05, 0.05], rot: [0, 0, -0.55] });
  const drop = (): THREE.BufferGeometry => softLathe([[0, 0], [0.036, -0.03], [0.08, -0.16], [0.062, -0.3], [0, -0.46]], 10).scale(1, 1, 0.6);
  // Una per parte, alternate: così ogni spighetta resta staccata dalle altre.
  [0.54, 0.64, 0.73, 0.82, 0.91, 1].forEach((t, i) => {
    const { at } = spine(length, t);
    const node: Point = [at[0] - joint[0], at[1] - joint[1], at[2]];
    const isLast = i === 5;
    const isLeft = i % 2 === 0;
    const reach = isLast ? 0.16 : 0.66 - i * 0.07;
    const azimuth = isLeft ? Math.PI + 0.3 : 0.3;
    const tip = droop(node, azimuth, reach, 1);
    head.add(tube([node, droop(node, azimuth, reach, 0.5), tip], 0.016, 8, 5), 'copper');
    head.add(drop(), 'cream', { at: tip, rot: [0, 0, 0.2] });
    head.add(drop(), 'cream', { at: [tip[0], tip[1], tip[2] + 0.04], rot: [0, 0.3, -0.22] });
  });
}

/** L'avena vera: culmo con i nodi, verticilli di rametti, spighette con due glume, un seme e due reste. */
function buildOat(target: SolidGroup): void {
  const random = seeded(29);
  const spread = (from: number, to: number): number => from + (to - from) * random();
  const stalks: { at: Point; length: number; turn: number }[] = [
    { at: [0, 0, 0], length: 2.5, turn: 0 },
    { at: [-0.42, -0.05, -0.35], length: 1.85, turn: 0.35 },
  ];
  for (const { at: [ox, oy, oz], length, turn } of stalks) {
    const place = { at: [ox, oy, oz] as const, rot: [0, -turn, 0] as const };
    target.add(stem(length, 0, 0.62, 0.0135, undefined, 7), 'secondary', place);
    target.add(stem(length, 0.6, 1, 0.008, undefined, 5), 'copper', place);
    for (const t of [0.18, 0.4]) {
      const { at, angle } = spine(length, t);
      const knot = softLathe([[0.012, -0.03], [0.021, 0], [0.012, 0.03]], 8).rotateZ(-angle).translate(at[0], at[1], at[2]);
      target.add(knot, 'board', place);
    }
    for (const [t, side, reach] of [[0.18, 1, 0.8], [0.4, -1, 0.95]] as const) target.add(sheath(spine(length, t).at, side, reach), 'tint2', place);
    [5, 4, 4, 3, 3, 2, 2, 2, 1].forEach((count, ring) => {
      const { at: node } = spine(length, 0.56 + (ring / 8) * 0.44);
      const first = spread(0, Math.PI * 2);
      for (let k = 0; k < count; k++) {
        const azimuth = first + (k / count) * Math.PI * 2 + spread(-0.4, 0.4);
        const reach = (count === 1 ? 0.08 : 0.66 * (1 - ring / 9.5) * spread(0.55, 1.05)) * (length / 2.95);
        const hang = droop(node, azimuth, reach, 1);
        target.add(tube([node, droop(node, azimuth, reach, 0.35), droop(node, azimuth, reach, 0.75), hang], 0.0034, 10, 3), 'copper', place);
        for (const part of spikelet(spread(0.135, 0.175), spread(0.1, 0.3))) {
          part.geometry.rotateY(spread(0, Math.PI)).rotateZ(spread(-0.22, 0.12)).translate(hang[0], hang[1], hang[2]);
          target.add(part.geometry, part.slot, place);
        }
      }
    });
  }
}

/** Foglia lunga che si stacca dal culmo e ricade. */
function sheath(from: Point, side: number, reach: number): THREE.BufferGeometry {
  const steps = 12;
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const half = 0.026 * (1 - t) ** 0.62 * Math.min(1, t * 5 + 0.4);
    const x = from[0] + side * reach * (0.25 * t + 0.6 * t * t);
    const y = from[1] + reach * (1.05 * t - 0.95 * t ** 2.4);
    positions.push(x, y - half * 0.6, from[2] - half, x, y + half * 0.6, from[2] + half);
    if (i < steps) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  return shell(positions, index);
}

function shell(positions: number[], index: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Appesa nell'origine, punta in basso. `open` = quanto si aprono le due glume, in radianti. */
function spikelet(length: number, open: number): { geometry: THREE.BufferGeometry; slot: 'cream' | 'copper' | 'board' }[] {
  const glume = (side: number): THREE.BufferGeometry => {
    const positions: number[] = [];
    const index: number[] = [];
    const rows = 6;
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      const half = length * 0.16 * (4 * t * (1 - t)) ** 0.72 * (1.2 - 0.4 * t);
      for (let k = -1; k <= 1; k++) {
        const bulge = (1 - Math.abs(k)) * half * 0.75;
        positions.push(k * half, -t * length, side * (bulge + 0.004));
        if (i < rows && k < 1) {
          const a = i * 3 + k + 1;
          index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
        }
      }
    }
    return shell(positions, index).rotateX(-side * open);
  };
  const awn = (side: number): THREE.BufferGeometry =>
    tube([[0, -length * 0.55, 0], [side * length * 0.1, -length * 1.05, side * 0.01], [side * length * 0.42, -length * 1.75, side * 0.03]], 0.0022, 6, 3);
  return [
    { geometry: glume(1), slot: 'cream' },
    { geometry: glume(-1), slot: 'cream' },
    { geometry: new THREE.SphereGeometry(1, 6, 5).scale(length * 0.07, length * 0.33, length * 0.07).translate(0, -length * 0.45, 0), slot: 'board' },
    { geometry: awn(1), slot: 'copper' },
    { geometry: awn(-1), slot: 'copper' },
  ];
}

// ------------------------------------------------------------------ superfici

/** La linea del monitor originale: 30 secondi, sei atti. */
function paintActs(ctx: CanvasRenderingContext2D): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#0A0B10';
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  ctx.font = '700 40px "JetBrains Mono", monospace';
  ACTS.forEach((start, i) => {
    const x = 24 + (start / LENGTH) * (width - 48);
    ctx.fillStyle = '#FFB347';
    ctx.fillRect(x, 14, 6, height - 28);
    ctx.fillText(['I', 'II', 'III', 'IV', 'V', 'VI'][i]!, x + 18, height / 2 - 10);
  });
  ctx.fillStyle = '#E9E4D8';
  ctx.fillRect(24, height - 24, width - 48, 5);
}
