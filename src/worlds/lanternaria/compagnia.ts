import * as THREE from 'three/webgpu';
import { cylinder } from '../../engine/artifacts/kit';
import { cellAt, cellCenter } from './borgo';
import { CALL, type ShotName } from './copione';
import { advance, Bench, smooth } from './materia';
import { FIRE } from './pianta';
import { bridgeHeight } from './villaggio';
import { addFace } from './volti';

/**
 * Le quattro miniature. L'oggetto muove solo quella di turno, casella per casella: qui si aggiunge ciò che fa il mondo,
 * sempre come spostamento della figura rispetto al suo posto, così l'oggetto resta padrone delle sue caselle.
 */
export const PARTY = ['guerriera', 'mago', 'chierica', 'ladro'] as const;
export type Hero = (typeof PARTY)[number];
/** Quota dell'orlo della veste, nelle misure del modello. 0 = le gambe non si vedono, o sono scoperte. */
export const HEMS: Readonly<Record<Hero, number>> = { guerriera: 0.0404, mago: 0, chierica: 0.0308, ladro: 0 };

type Post = readonly [x: number, z: number, turn: number];

/** Attorno al falò, rivolti alla fiamma. */
const seat = (angle: number): Post => [FIRE.x + Math.sin(angle) * 0.2, FIRE.z + Math.cos(angle) * 0.2, angle + Math.PI];

/** La casella di partenza, la stessa dell'oggetto. */
const home = (x: number, z: number, turn: number): Post => {
  const at = cellCenter(cellAt(x, z));
  return [at.x, at.z, turn];
};
const HOME: Readonly<Record<Hero, Post>> = {
  guerriera: home(0.05, 1.02, 0.3),
  mago: home(-0.3, 0.84, 0.7),
  chierica: home(0.36, 0.72, -0.5),
  ladro: home(-0.56, 1.14, 0.2),
};

/**
 * Dove vanno le miniature quando la camera scende fra loro. Chi non ha una parte torna alla sua casella:
 * dove l'ha lasciata la mano potrebbe esserci la cinepresa.
 */
const POSTS: Readonly<Partial<Record<ShotName, Readonly<Record<Hero, Post>>>>> = {
  // In due sotto il lampione, che li illumina da dietro.
  strada: { ...HOME, chierica: [-0.758, 0.603, 0.2], mago: [-0.64, 0.77, -1.9] },
  // In cerchio, con un varco verso chi guarda.
  fuoco: { guerriera: seat(0.72), chierica: seat(1.92), mago: seat(Math.PI), ladro: seat(-1.92) },
  // La guerriera davanti, gli altri due un passo indietro.
  gruppo: { ...HOME, guerriera: [0.05, 1.02, 0.35], mago: [-0.3, 0.84, 0.5], chierica: [0.16, 0.64, 0.25] },
  // Da solo, con le spalle al bosco: non sa di non esserlo.
  segreto: { ...HOME, ladro: [-0.36, -0.8, 0.75] },
};

/** Chi entra in casa quando la scheda ne parla: piazza, soglia, tappeto. Sono celle vere, porta compresa. Il focolare resta in vista. */
const GUEST: Hero = 'mago';
const VISIT = [16 + 18 * 28, 16 + 19 * 28, 16 + 20 * 28].map(cellCenter);

/** Quanto è alto il piedistallo: le figure dell'oggetto partono da questa quota. */
export const BASE = 0.0165;
const BASE_RADIUS = 0.058;

export interface Figure {
  readonly id: Hero;
  /** Il posto che le dà l'oggetto, nel sistema del borgo. */
  readonly seat: THREE.Object3D;
  /** Ciò che si vede: qui si scrive lo spostamento. */
  readonly body: THREE.Object3D;
  /** Dove si trova in questo fotogramma, nel sistema del borgo. */
  readonly at: THREE.Vector3;
  /** Spostamento deciso dalla mano: `mano.ts` lo scrive, qui si somma. */
  readonly moved: THREE.Vector3;
  /** Inclinazione mentre pende dalle dita, attorno a x e z del borgo. */
  readonly tilt: THREE.Vector2;
  /** Un giro sul piedistallo: 1 = appena toccata, 0 = ferma. */
  whirl: number;
}

export interface Company {
  group: THREE.Group;
  figures: readonly Figure[];
  /**
   * `weight` dice quanto è presa ogni inquadratura: chi ha un posto ci va, chi va in casa fa la strada a passi.
   * `isTaken`: in casa c'è già chi ce l'ha portato la mano, e l'ospite non serve. `isStill`: ci si trova già.
   */
  update(dt: number, weight: (shot: string) => number, isTaken: boolean, isStill: boolean): void;
  /** Tutti al loro posto. */
  reset(): void;
  dispose(): void;
}

/** Piedistallo di noce con il filetto d'ottone. Sta fermo sotto i piedi, a zero. */
export function pedestal(bench: Bench, wood = '#4A2C1B', ring = '#C49A57', place: { at?: readonly [number, number, number]; scale?: number } = {}): void {
  bench.at(place);
  bench.add(cylinder(BASE_RADIUS - 0.004, BASE_RADIUS, BASE, 28, 0.004), wood, { at: [0, BASE / 2, 0], kind: 'legno' });
  bench.add(cylinder(BASE_RADIUS + 0.0012, BASE_RADIUS + 0.0012, 0.004, 28, 0.001), ring, { at: [0, 0.006, 0], kind: 'ottone' });
  bench.at();
}

const STAGES = Object.entries(POSTS);
/** Le inquadrature da cui si vede un viso. Da più lontano gli occhi sarebbero un pixel che va e viene. */
const CLOSE: readonly ShotName[] = ['strada', 'dado', 'segreto', 'casa', 'fuoco', 'gruppo'];

export function buildCompany(root: THREE.Object3D, material: THREE.Material): Company {
  const group = new THREE.Group();
  const bench = new Bench();
  pedestal(bench);
  const shape = bench.finish();
  const bases = new THREE.InstancedMesh(shape, material, PARTY.length);
  bases.receiveShadow = true;
  bases.frustumCulled = false;
  group.add(bases);
  const faces = PARTY.map((id) => {
    addFace(bench, id);
    const face = new THREE.Mesh(bench.finish(), material);
    face.matrixAutoUpdate = false;
    group.add(face);
    return face;
  });

  const figures = PARTY.map((id): Figure => ({
    id,
    seat: root.getObjectByName(id)!,
    body: root.getObjectByName(`${id}-vera`)!,
    at: new THREE.Vector3(),
    moved: new THREE.Vector3(),
    tilt: new THREE.Vector2(),
    whirl: 0,
  }));
  /** L'anello che sta sopra chi è di turno, cioè la prima. */
  const ring = root.getObjectByName('segnalino')!;
  const offset = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const back = new THREE.Quaternion();
  const lean = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const matrix = new THREE.Matrix4();
  /** A che punto è il trasferimento verso ogni inquadratura, e la visita in casa. */
  const moves = STAGES.map(() => 0);
  let visit = 0;

  return {
    group,
    figures,
    update(dt, weight, isTaken, isStill) {
      for (let s = 0; s < moves.length; s++) moves[s] = advance(moves[s]!, weight(STAGES[s]![0]) > CALL, isStill ? 1 : dt / 0.95);
      visit = advance(visit, weight('casa') > CALL && !isTaken, isStill ? 1 : dt / 1.5);
      let near = 0;
      for (const name of CLOSE) near += weight(name);
      for (let i = 0; i < figures.length; i++) {
        const figure = figures[i]!;
        const { id, seat, body, at, moved, tilt } = figure;
        at.copy(seat.position).add(moved);
        let turn = 0;
        for (let s = 0; s < moves.length; s++) {
          if (moves[s] === 0) continue;
          const post = STAGES[s]![1][id];
          // Partono una dopo l'altra, ognuna con un salto lungo quanto la strada che deve fare.
          const t = smooth((moves[s]! - i * 0.09) / 0.62);
          const far = Math.hypot(post[0] - at.x, post[1] - at.z);
          at.x += (post[0] - at.x) * t;
          at.z += (post[1] - at.z) * t;
          // I posti sono tutti sul prato: chi era in casa lascia il pavimento.
          at.y += Math.sin(t * Math.PI) * (Math.min(0.06, far) + far * 0.3) - at.y * t;
          turn = post[2] - seat.rotation.y;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
        }
        if (id === GUEST && visit > 0) {
          // Un salto lungo fino alla porta, poi una cella alla volta.
          const step = Math.min(VISIT.length - 0.001, visit * VISIT.length);
          const from = Math.floor(step) - 1;
          const u = smooth(step - from - 1);
          const to = VISIT[from + 1]!;
          const start = from < 0 ? at : VISIT[from]!;
          const facing = Math.atan2(to.x - start.x, to.z - start.z);
          const long = Math.hypot(to.x - start.x, to.z - start.z);
          at.set(start.x + (to.x - start.x) * u, start.y + (to.y - start.y) * u + Math.sin(u * Math.PI) * (0.03 + long * 0.22), start.z + (to.z - start.z) * u);
          turn = facing - seat.rotation.y;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn)) * (from < 0 ? Math.min(1, u * 2) : 1);
        } else {
          // Alto com'è in mano, una miniatura sta già sopra il ponte: la quota delle assi arriva man mano che scende.
          at.y += bridgeHeight(at.x, at.z) * (1 - smooth(at.y / 0.17));
        }
        if (figure.whirl > 0) {
          figure.whirl = Math.max(0, figure.whirl - dt / 0.95);
          turn += figure.whirl ** 2 * (3 - 2 * figure.whirl) * Math.PI * 2;
        }
        offset.copy(at).sub(seat.position).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -seat.rotation.y);
        body.position.copy(offset);
        body.quaternion.setFromEuler(euler.set(0, turn, 0));
        if (tilt.x !== 0 || tilt.y !== 0) {
          lean.setFromEuler(euler.set(tilt.x, 0, tilt.y));
          spin.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, seat.rotation.y);
          // L'inclinazione è nel sistema del borgo, la figura è girata: si porta nel suo.
          body.quaternion.premultiply(back.copy(spin).invert().multiply(lean).multiply(spin));
        }
        seat.updateMatrix();
        body.updateMatrix();
        matrix.multiplyMatrices(seat.matrix, body.matrix);
        bases.setMatrixAt(i, matrix);
        const face = faces[i]!;
        face.visible = near > 0.05;
        face.matrix.copy(matrix);
        face.matrixWorldNeedsUpdate = true;
      }
      bases.instanceMatrix.needsUpdate = true;
      // L'oggetto lo tiene sopra la casella e a ogni fotogramma gli riscrive l'altezza: qui segue la figura anche in mano.
      const lead = figures[0]!.body.position;
      ring.position.set(lead.x, ring.position.y + lead.y, lead.z);
    },
    reset() {
      moves.fill(0);
      visit = 0;
      for (const figure of figures) {
        const { body, moved, tilt } = figure;
        figure.whirl = 0;
        moved.set(0, 0, 0);
        tilt.set(0, 0);
        body.position.set(0, 0, 0);
        body.quaternion.identity();
      }
      ring.position.setX(0).setZ(0);
    },
    dispose() {
      this.reset();
      shape.dispose();
      bases.dispose();
      for (const face of faces) face.geometry.dispose();
    },
  };
}
