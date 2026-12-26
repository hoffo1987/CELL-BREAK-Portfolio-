import { attribute, float, mix, mx_noise_float, positionLocal, smoothstep, userData, varying, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { box, cylinder, softLathe } from '../../engine/artifacts/kit';
import type { Model } from '../../engine/models';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { pedestal, type Hero } from './compagnia';
import { Vec } from './forest';
import { Bench, metalOf, mulberry, paintedMaterial, tint } from './materia';
import { DRAWER, TABLE } from './pianta';
import { drawerFront } from './tavolo';
import { addFace } from './volti';

/**
 * Il cassetto vero del tavolo: miniature grezze, una a metà, due finite, i colori e i pennelli.
 * A toccarne una grezza si dipinge dal piedistallo in su.
 */

/** Quanto esce. */
const TRAVEL = 0.6;
const SIZE = { w: 0.56, d: 0.6 } as const;
const SCALE = 1.12;
/** Quanto l'oggetto ingrandisce le figure del modello: i volti sono nelle sue misure. */
const MODEL = 1.5;

interface Piece {
  model: Hero;
  at: readonly [x: number, z: number];
  turn: number;
  /** 0 = fondo grigio, 1 = finita. */
  paint: number;
}
/** Coordinate del cassetto: x di traverso, z verso il pomello. */
const PIECES: readonly Piece[] = [
  { model: 'mago', at: [-0.165, -0.06], turn: 0.35, paint: 0 },
  { model: 'guerriera', at: [-0.03, -0.12], turn: 0.1, paint: 1 },
  { model: 'chierica', at: [0.115, -0.07], turn: -0.25, paint: 0 },
  { model: 'ladro', at: [-0.19, 0.095], turn: 0.5, paint: 1 },
  { model: 'guerriera', at: [-0.07, 0.05], turn: 0.25, paint: 0.52 },
  { model: 'ladro', at: [0.055, 0.09], turn: -0.15, paint: 0 },
];

export interface Figurine {
  /** Dove toccarla, in coordinate mondo. */
  readonly at: THREE.Vector3;
  readonly isFinished: boolean;
  /** Se è grezza si dipinge, se è finita fa un giro per farsi vedere. */
  touch(): void;
}

export interface Tray {
  group: THREE.Group;
  figurines: readonly Figurine[];
  update(dt: number, shown: number, isCalm: boolean): void;
  /** Le grezze tornano grezze. */
  reset(): void;
  dispose(): void;
}

export function buildTray(model: Model): Tray {
  const group = new THREE.Group();
  const drawer = new THREE.Group();
  group.rotation.y = DRAWER;
  group.position.y = (TABLE.frieze.top + TABLE.frieze.bottom) / 2 + 0.002;
  group.add(drawer);
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- cassetto, colori e pennelli
  const wood = keep(paintedMaterial());
  const still = new THREE.Mesh(keep(chest()), wood);
  still.receiveShadow = true;
  still.castShadow = true;
  drawer.add(still);

  // ---------------------------------------------------------------- miniature: fondo grigio finché il pennello non passa
  const enamel = keep(paintedMaterial());
  const done = userData('paint', 'float') as unknown as FloatNode;
  const height = positionLocal.y.div(0.2).add(mx_noise_float(positionLocal.mul(60)).mul(0.05));
  const level = done.mul(1.18).sub(0.08);
  const isDone = smoothstep(level.add(0.006), level.sub(0.006), height) as unknown as FloatNode;
  // Il fondo si spruzza dall'alto: chiaro sopra, scuro nelle pieghe.
  const normal = varying(attribute<'vec3'>('normal', 'vec3'));
  const primer = mix(Vec('#4C4F52'), Vec('#C9CAC4'), normal.y.mul(0.5).add(0.5).mul(0.85)) as unknown as Vec3Node;
  const wet = smoothstep(0.1, 0, level.sub(height)).mul(isDone).mul(smoothstep(0.995, 0.94, done)).mul(smoothstep(0.02, 0.08, done)) as unknown as FloatNode;
  const { metal, steel } = metalOf(tint);
  const armour = metal.mul(isDone);
  enamel.colorNode = vec4(mix(primer, tint.mul(steel.mul(0.4).add(1)), isDone).mul(wet.mul(0.35).add(1)), 1);
  enamel.roughnessNode = mix(float(0.88), mix(float(0.56).sub(armour.mul(0.2)), 0.12, wet), isDone) as unknown as FloatNode;
  enamel.metalnessNode = armour as unknown as FloatNode;
  enamel.emissiveNode = vec3(0) as unknown as Vec3Node;

  const shapes = new Map<Hero, THREE.BufferGeometry>();
  const shapeOf = (id: Hero): THREE.BufferGeometry => {
    const known = shapes.get(id);
    if (known) return known;
    const bench = new Bench();
    pedestal(bench, '#2C2A2B', '#8D8F90', { scale: 0.72 });
    bench.at({ at: [0, 0.001, 0], scale: SCALE });
    bench.addModel(model.get(id)!);
    bench.addModel(model.get(`${id}Luce`)!);
    addFace(bench, id, { at: [0, 0.001, 0], scale: SCALE / MODEL });
    const shape = keep(bench.finish());
    shapes.set(id, shape);
    return shape;
  };
  const rocking = new Spring({ stiffness: 90, damping: 5 }, 0);
  let out = 0;
  let speed = 0;
  const pieces = PIECES.map(({ model: id, at: [x, z], turn, paint }) => {
    const mesh = new THREE.Mesh(shapeOf(id), enamel);
    mesh.position.set(x, -0.071, z - SIZE.d / 2);
    mesh.rotation.y = turn;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.paint = paint;
    drawer.add(mesh);
    return { mesh, at: new THREE.Vector3(), goal: paint, hop: 0, whirl: 0, turn };
  });

  return {
    group,
    figurines: pieces.map((piece): Figurine => ({
      at: piece.at,
      get isFinished() {
        return piece.goal === 1;
      },
      touch() {
        // Giro e salto già cominciati si finiscono: ripartire da capo sarebbe uno scatto.
        if (piece.goal === 1 && piece.whirl === 0) piece.whirl = 1;
        piece.goal = 1;
        if (piece.hop === 0) piece.hop = 1;
      },
    })),
    update(dt, shown, isCalm) {
      const before = out;
      out = shown;
      drawer.position.z = TABLE.radius - 0.012 + out * TRAVEL;
      // Il cassetto frena e le miniature continuano per un attimo.
      if (dt > 0 && !isCalm) {
        const now = (out - before) / dt;
        rocking.kick(Math.min(0.9, Math.max(-0.9, (speed - now) * 0.7)));
        speed = now;
      }
      const lean = isCalm ? 0 : rocking.step(dt) * 0.12;
      for (const piece of pieces) {
        const { mesh } = piece;
        mesh.visible = out > 0.02;
        if (mesh.userData.paint !== piece.goal) mesh.userData.paint = isCalm ? piece.goal : Math.min(piece.goal, mesh.userData.paint + dt / 1.15);
        piece.hop = Math.max(0, piece.hop - dt / 0.42);
        mesh.position.y = -0.071 + (isCalm ? 0 : Math.sin(piece.hop * Math.PI) * 0.035);
        mesh.rotation.x = lean;
        // Il giro resta anche con meno movimento: è ciò che si è chiesto, e senza il tocco non farebbe niente.
        piece.whirl = Math.max(0, piece.whirl - dt / 0.95);
        mesh.rotation.y = piece.turn + piece.whirl ** 2 * (3 - 2 * piece.whirl) * Math.PI * 2;
        mesh.getWorldPosition(piece.at);
        piece.at.y += 0.09;
      }
    },
    reset() {
      pieces.forEach((piece, i) => {
        piece.mesh.userData.paint = piece.goal = PIECES[i]!.paint;
        piece.hop = piece.whirl = 0;
      });
      rocking.snap(0);
      out = speed = 0;
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}

/** La cassa e ciò che c'è dentro, tranne le miniature. L'origine è al centro del frontale. */
function chest(): THREE.BufferGeometry {
  const bench = new Bench();
  const random = mulberry(77);
  const { w, d } = SIZE;
  for (const { geometry, color, kind } of drawerFront()) bench.add(geometry, color, { kind });
  const BOX = '#5B3823';
  bench.add(box(w, 0.012, d, 0.002), BOX, { at: [0, -0.084, -d / 2], kind: 'legno' });
  for (const side of [-1, 1]) bench.add(box(0.014, 0.075, d, 0.003), BOX, { at: [side * (w / 2 - 0.007), -0.05, -d / 2], kind: 'legno' });
  bench.add(box(w, 0.075, 0.014, 0.003), BOX, { at: [0, -0.05, -d + 0.007], kind: 'legno' });
  // Panno verde da gioco, con un angolo sollevato.
  bench.add(box(w - 0.034, 0.005, d - 0.05, 0.002), '#1F4A3C', { at: [0, -0.0755, -d / 2 - 0.006] });
  bench.add(box(0.012, 0.045, d - 0.04, 0.002), BOX, { at: [0.182, -0.055, -d / 2], kind: 'legno' });

  // I barattoli nello scomparto di destra: ognuno col suo colore, uno aperto.
  const POTS = ['#4A3B9E', '#B8322F', '#D9A23A', '#3F7A4A', '#8E99A8', '#6B4226'] as const;
  POTS.forEach((color, i) => {
    const [x, z] = [0.23, -0.1 - i * 0.082];
    bench.add(cylinder(0.026, 0.028, 0.045, 16, 0.004), '#D8D5CB', { at: [x, -0.052, z], kind: 'lucido' });
    bench.add(cylinder(0.0275, 0.0275, 0.018, 16, 0.002), color, { at: [x, -0.05, z] });
    if (i !== 1) bench.add(cylinder(0.029, 0.029, 0.014, 16, 0.003), '#23262B', { at: [x, -0.024, z] });
    else bench.add(cylinder(0.022, 0.022, 0.003, 16, 0), color, { at: [x, -0.029, z], kind: 'lucido' });
  });
  // Il coperchio dell'aperto, appoggiato lì accanto.
  bench.add(cylinder(0.029, 0.029, 0.014, 16, 0.003), '#23262B', { at: [0.135, -0.066, -0.07], rot: [0.12, 0, 0.1] });
  // Due pennelli e la tavolozza con le macchie.
  for (const [x, z, turn, color] of [[0.06, -0.075, 1.15, '#B8322F'], [0.03, -0.055, 1.32, '#4A3B9E']] as const) {
    bench.at({ at: [x, -0.065, z], rot: [0, turn, 0] });
    bench.add(softLathe([[0.002, -0.1], [0.0055, -0.05], [0.0045, 0.02], [0.0035, 0.045]], 9), '#A9713B', { rot: [Math.PI / 2, 0, 0], kind: 'lucido' });
    bench.add(cylinder(0.0042, 0.0038, 0.024, 9, 0), '#C9CDD2', { at: [0, 0, 0.056], rot: [Math.PI / 2, 0, 0], kind: 'ottone' });
    bench.add(softLathe([[0.0036, 0], [0.0046, 0.009], [0, 0.026]], 8), color, { at: [0, 0, 0.067], rot: [Math.PI / 2, 0, 0], kind: 'lucido' });
    bench.at();
  }
  bench.add(cylinder(0.062, 0.062, 0.006, 24, 0.002), '#E6E1D3', { at: [-0.19, -0.07, -0.085], scale: [1, 1, 0.78], kind: 'lucido' });
  POTS.slice(0, 5).forEach((color, i) => {
    const a = i * 1.2 + 0.4;
    bench.add(new THREE.SphereGeometry(0.0125 + random() * 0.006, 10, 6), color, {
      at: [-0.19 + Math.cos(a) * 0.034, -0.066, -0.085 + Math.sin(a) * 0.024],
      scale: [1, 0.22, 1],
      kind: 'lucido',
    });
  });
  return bench.finish();
}
