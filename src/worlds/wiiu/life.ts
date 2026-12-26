import * as THREE from 'three/webgpu';
import { abs, float, instanceIndex, positionGeometry, positionLocal, sin, smoothstep, uniform, vec3 } from 'three/tsl';
import { circlePoints } from '../../engine/artifacts/kit';
import type { Vec3Node } from '../../engine/worlds/types';
import { Cutter, type Ink, type Vec3, type Workshop } from './cutter';
import { curve, type Pt, ribbon } from './shapes';

/** Chi abita il mare: una giostrina di gabbiani appesa al graticcio e un pesce sul suo braccio di fil di ferro. */

/** Il perno della giostrina, dietro alla medaglia: i gabbiani le girano alle spalle. */
export const MOBILE: Vec3 = [0, 3.5, -3.25];

export interface Mobile {
  group: THREE.Group;
  /** Fase e ampiezza del battito d'ali. */
  beat: THREE.UniformNode<'float', number>;
  spread: THREE.UniformNode<'float', number>;
}

function gull(): Cutter {
  const cutter = new Cutter();
  // Il corpo è una sagoma di profilo, con il muso verso +Z.
  const body: Pt[] = curve([-0.3, 0.035], [
    [-0.2, 0.0, -0.14, -0.075, 0, -0.075],
    [0.1, -0.075, 0.15, -0.05, 0.2, -0.008],
    [0.21, 0.05, 0.16, 0.085, 0.11, 0.07],
    [0.03, 0.045, -0.1, 0.05, -0.3, 0.035],
  ], 8).slice(0, -1);
  const side: Vec3 = [0, -Math.PI / 2, 0];
  cutter.sheet(body, { top: '#FFFDF6', foot: '#DDE9EE', low: -0.07, high: 0.03, back: '#FFFDF6' }, { depth: 0.022, rim: 0.003, rot: side });
  cutter.sheet([[0.185, 0.0], [0.295, 0.004], [0.2, 0.036]], { top: '#F0A63C', back: '#F0A63C' }, { depth: 0.024, rim: 0.002, rot: side });
  for (const x of [-0.013, 0.013]) cutter.solid(new THREE.SphereGeometry(0.009, 6, 5), 'thread', '#2B3A44', { at: [x, 0.045, 0.145] });
  for (const flip of [-1, 1]) {
    const wing: Pt[] = curve([0, -0.085], [
      [0.16, -0.12, 0.3, -0.12, 0.4, -0.05],
      [0.47, 0.0, 0.52, 0.06, 0.56, 0.13],
      [0.42, 0.05, 0.3, 0.055, 0.2, 0.05],
      [0.12, 0.05, 0.05, 0.06, 0, 0.065],
    ], 7);
    const tip = wing.filter(([x]) => x > 0.41);
    const placed = (points: readonly Pt[]): Pt[] => points.map(([x, y]) => [x * flip, y]);
    const lay = { rot: [-Math.PI / 2, 0, 0] as Vec3, rim: 0.002 };
    cutter.sheet(placed(wing), { top: '#F4F8F9', back: '#FFFFFF' }, { depth: 0.014, at: [0, 0.03, 0], ...lay });
    cutter.sheet(placed(tip), { top: '#44545F', back: '#44545F' }, { depth: 0.02, at: [0, 0.03, 0], ...lay });
  }
  return cutter;
}

export function buildMobile(shop: Workshop, parent: THREE.Object3D, paper: THREE.MeshLambertNodeMaterial): Mobile {
  const group = new THREE.Group();
  group.position.set(...MOBILE);
  parent.add(group);
  const places = [[2.5, -1.95, 0.4], [2.15, -1.3, 1.75], [2.6, -2.35, 2.9], [2.2, -1.62, 4.15], [2.45, -2.1, 5.3]] as const;
  const frame = new Cutter();
  frame.rod([0, 0, 0], [0, 2.7, 0], 0.012, '#EFE3C4', 'thread', 5);
  const beat = uniform(0);
  const spread = uniform(1);
  // Il battito piega le ali nel vertice: più lontano dal corpo, più ampio. Ognuno ha il suo tempo.
  const own = float(instanceIndex).mul(1.7);
  const reach = smoothstep(0.03, 0.56, abs(positionGeometry.x));
  paper.positionNode = positionLocal.add(vec3(0, sin(beat.add(own)).mul(0.16).mul(spread).add(0.07).mul(reach), 0)) as unknown as Vec3Node;
  const flock = new THREE.InstancedMesh(shop.keep(gull().build()), paper, places.length);
  const turn = new THREE.Object3D();
  places.forEach(([r, y, a], i) => {
    const at: Vec3 = [Math.sin(a) * r, y, Math.cos(a) * r];
    frame.rod([at[0], 0, at[2]], [at[0], y + 0.06, at[2]], 0.008, '#EFE3C4', 'thread', 4);
    if (i < 3) frame.rod([at[0], 0.02, at[2]], [-at[0] * 0.92, 0.02 - i * 0.03, -at[2] * 0.92], 0.024, '#D6A871');
    turn.position.set(...at);
    // Volano in tondo, col muso lungo la tangente e un po' inclinati verso il centro.
    turn.rotation.set(0.05, a + Math.PI / 2, 0.22, 'YXZ');
    turn.scale.setScalar(1.05 - i * 0.04);
    turn.updateMatrix();
    flock.setMatrixAt(i, turn.matrix);
  });
  // Senza ombra: sul mare sotto sembrerebbe una macchia, non un uccello.
  flock.receiveShadow = true;
  flock.frustumCulled = false;
  group.add(flock);
  shop.put(frame, group);
  return { group, beat, spread };
}

/** Lunghezza del braccio che lancia il pesce, e mezzo angolo del salto. */
const ARM = 1.2;
const SWEEP = 1.35;
const LEAP = 1.05;

export interface Fish {
  /** Salta dietro alla fila d'onde che sta a `z`, nel punto `x` del teatro, verso destra o sinistra. Se è già in aria finisce prima il suo salto. */
  leap(x: number, z: number, toward: number): void;
  update(dt: number): void;
}

export function buildFish(shop: Workshop, parent: THREE.Object3D): Fish {
  const cutter = new Cutter();
  const body: Pt[] = curve([0.36, 0], [
    [0.28, 0.14, 0.08, 0.17, -0.1, 0.09],
    [-0.18, 0.05, -0.22, 0.03, -0.25, 0.03],
    [-0.3, 0.09, -0.36, 0.14, -0.43, 0.16],
    [-0.38, 0.06, -0.38, -0.04, -0.43, -0.15],
    [-0.36, -0.13, -0.3, -0.08, -0.25, -0.03],
    [-0.16, -0.07, 0.1, -0.2, 0.36, 0],
  ], 7).slice(0, -1);
  const fin = curve([0.12, 0.13], [[0.05, 0.25, -0.05, 0.24, -0.12, 0.2], [-0.08, 0.16, -0.08, 0.12, -0.06, 0.09]], 7);
  const scale = ribbon(Array.from({ length: 8 }, (_, i): Pt => [-Math.sin((i / 7) * Math.PI) * 0.035, (i / 7 - 0.5) * 0.07]), () => 0.008);
  // Salta nei due versi: è stampato e incollato su tutte e due le facce.
  for (const face of [1, -1]) {
    const rot: Vec3 = [0, face > 0 ? 0 : Math.PI, 0];
    const sheet = (outline: readonly Pt[], ink: Ink, depth: number, x: number, y: number, z: number): void => {
      cutter.sheet(outline.map(([px, py]): Pt => [px * face, py]), ink, { depth, rim: Math.min(0.006, depth * 0.15), at: [x, y, z * face], rot });
    };
    sheet(body, { top: '#FFAE2B', foot: '#FFF3CF', low: -0.11, high: 0.03 }, 0.022, 0, 0, 0.011);
    sheet(fin, { top: '#EE5B3A' }, 0.012, 0, 0, 0.006);
    // Le squame: tre file di archetti incollati.
    for (const [x, y] of [[0.06, 0.05], [0.06, -0.03], [-0.03, 0.02], [-0.03, -0.05], [-0.12, 0.02], [-0.12, -0.035]] as const) {
      sheet(scale, { top: '#FFF1CF' }, 0.01, x, y, 0.027);
    }
    sheet(circlePoints(0.032, 14), { top: '#FFFDF6' }, 0.01, 0.21, 0.035, 0.027);
    sheet(circlePoints(0.015, 10), { top: '#2B3A44' }, 0.01, 0.218, 0.035, 0.036);
  }
  cutter.rod([-0.02, -0.1, 0], [-0.02, -ARM, 0], 0.009, '#8B9298', 'thread', 5);
  const group = new THREE.Group();
  parent.add(group);
  const mesh = shop.put(cutter, group, [0, ARM, 0]);
  group.visible = false;
  let time = LEAP;
  let side = 1;
  return {
    leap(x, z, toward) {
      if (time < LEAP) return;
      time = 0;
      side = toward < 0 ? -1 : 1;
      group.position.set(x, -1.96, z - 0.3);
      mesh.rotation.y = side > 0 ? 0 : Math.PI;
      group.visible = true;
    },
    update(dt) {
      if (time >= LEAP) return;
      time += dt;
      // Il braccio gira veloce in acqua e rallenta in cima, come fa il peso.
      const t = Math.min(1, time / LEAP) * 2 - 1;
      group.rotation.z = -side * SWEEP * (0.45 * t + 0.55 * t ** 3);
      group.visible = time < LEAP;
    },
  };
}
