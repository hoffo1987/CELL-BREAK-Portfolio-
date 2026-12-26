import {
  abs, atan, attribute, float, fract, length, max, mix, mx_noise_float, normalView, positionLocal, pow, sin, smoothstep, step, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { torus } from '../../engine/artifacts/kit';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { CELL } from './borgo';
import { Vec } from './forest';
import { Bench, box, mulberry, paintedMaterial } from './materia';

/**
 * Ciò che vede solo il master: la griglia delle celle, la creatura nel bosco, la botola. Nelle altre inquadrature non c'è:
 * un giocatore non riceve né la posizione né il modello, quindi nella radura non trova nemmeno due occhi.
 * Niente nebbia di guerra e niente raggio di vista: il gioco non li ha, e la scheda lo dice.
 */

/** Dove si nasconde sulla mappa, e dove sta quando si guarda la radura da vicino: lì il muro della casa la coprirebbe. */
const LURKER = { x: -0.13, z: -1.0 } as const;
const LAIR = { x: -0.24, z: -0.97 } as const;
export const HATCH = { x: -0.4, z: -0.14 } as const;
/** Quanto sta sopra il prato chi guarda la mappa. */
const EYE = 7.42;

export interface Secrets {
  group: THREE.Group;
  /** `map` 0-1: quanto si guarda la mappa del master. `unmasked` 0-1: quanto è svelata la creatura nella radura. */
  update(now: number, map: number, unmasked: number, isCalm: boolean): void;
  dispose(): void;
}

export function buildSecrets(time: FloatNode): Secrets {
  const group = new THREE.Group();
  const mapped = uniform(0);
  const ringed = uniform(0);
  /** Quanto ha preso forma la creatura, dal suolo in su. */
  const form = uniform(1);
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- griglia: le celle vere del gioco, a 45 gradi come le case
  const gridMaterial = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
  const at = positionLocal.xz;
  const turned = vec2(at.y.sub(at.x), at.y.add(at.x)).mul(Math.SQRT1_2 / CELL).add(vec2(-16.6, -16.6));
  const rule = (p: FloatNode, wide: number): FloatNode => smoothstep(0.5 - wide, 0.5 - wide * 0.35, abs(fract(p).sub(0.5))) as unknown as FloatNode;
  const cells = max(rule(turned.x as unknown as FloatNode, 0.03), rule(turned.y as unknown as FloatNode, 0.03));
  const wide = max(rule(turned.x.div(4) as unknown as FloatNode, 0.013), rule(turned.y.div(4) as unknown as FloatNode, 0.013));
  gridMaterial.colorNode = vec4(Vec('#F2E4BE'), 1);
  // Si disegna dal centro verso il bordo.
  const r = length(at);
  gridMaterial.opacityNode = max(cells.mul(0.13), wide.mul(0.34)).mul(smoothstep(mapped.mul(2.1), mapped.mul(2.1).sub(0.35), r)) as unknown as FloatNode;
  const grid = new THREE.Mesh(keep(new THREE.CircleGeometry(1.71, 64).rotateX(-Math.PI / 2)), gridMaterial);
  grid.position.y = 0.014;

  // ---------------------------------------------------------------- la creatura: un ragno grande come una capanna
  const beast = keep(paintedMaterial(float(2.6) as unknown as FloatNode));
  const joint = attribute<'vec4'>('aSeat', 'vec4');
  // Le zampe si alzano a turno: chi non è zampa ha -1.
  const isLeg = step(0, joint.w);
  const lift = sin(time.mul(2.1).add(joint.w.mul(2.4))).max(0).mul(isLeg);
  const reach = length(positionLocal.xz.sub(joint.xz));
  beast.positionNode = positionLocal.add(vec3(0, lift.mul(reach).mul(0.35), lift.mul(reach).mul(0.12))) as unknown as Vec3Node;
  // Compare come spariscono i tetti: una riga di brace che la percorre.
  const rise = positionLocal.y.div(0.19).add(mx_noise_float(positionLocal.mul(38)).mul(0.12));
  const line = form.mul(1.4).sub(0.2);
  beast.maskNode = form.greaterThan(0.999).or(rise.lessThan(line)) as unknown as THREE.Node<'bool'>;
  const singe = smoothstep(0.14, 0, line.sub(rise)).mul(step(form, 0.999));
  // Gli occhi sono perle: accesi al centro, scuri sul bordo.
  const bead = pow(normalView.z.max(0), 3).mul(1.1).add(0.12);
  beast.emissiveNode = vec3(beast.emissiveNode as unknown as Vec3Node).mul(bead).add(Vec('#FF8A32').mul(singe).mul(2.6)) as unknown as Vec3Node;
  const lurker = new THREE.Mesh(keep(spider()), beast);
  lurker.castShadow = lurker.receiveShadow = true;

  // ---------------------------------------------------------------- la botola
  const wood = keep(paintedMaterial());
  const bench = new Bench();
  bench.add(box(0.2, 0.012, 0.2, 0.004), '#6F757C', { at: [0, 0.006, 0] });
  for (let i = 0; i < 5; i++) bench.add(box(0.03, 0.014, 0.158, 0.003), i % 2 ? '#7B5230' : '#6B4527', { at: [-0.066 + i * 0.033, 0.014, 0], kind: 'legno' });
  for (const z of [-0.05, 0.05]) bench.add(box(0.17, 0.006, 0.02, 0.002), '#2F343B', { at: [0, 0.023, z] });
  bench.add(torus(0.02, 0.004, Math.PI * 2, 16), '#C49A57', { at: [0.045, 0.026, 0], rot: [Math.PI / 2, 0, 0], kind: 'ottone' });
  const hatch = new THREE.Mesh(keep(bench.finish()), wood);
  hatch.position.set(HATCH.x, 0, HATCH.z);
  hatch.rotation.y = Math.PI / 4;

  // ---------------------------------------------------------------- cerchi del master: a tratti, girano piano
  const ringMaterial = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false }));
  const p = uv().sub(0.5).mul(2);
  const ring = smoothstep(0.045, 0.02, abs(length(p).sub(0.9)));
  const turn = attribute<'float'>('aTurn', 'float').mul(time.mul(0.12));
  const angle = atan(p.y, p.x).div(Math.PI * 2).add(turn);
  const dashes = smoothstep(0.2, 0.26, abs(fract(angle.mul(18)).sub(0.5)).oneMinus().sub(0.5));
  ringMaterial.colorNode = vec4(mix(Vec('#FF6B4A'), Vec('#FFD98A'), step(0, attribute<'float'>('aTurn', 'float'))).mul(1.35), 1);
  ringMaterial.opacityNode = ring.mul(dashes).mul(ringed) as unknown as FloatNode;
  const plane = keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  plane.setAttribute('aTurn', new THREE.InstancedBufferAttribute(new Float32Array([-1, 1]), 1));
  const rings = new THREE.InstancedMesh(plane, ringMaterial, 2);
  rings.renderOrder = 4;
  rings.frustumCulled = false;
  const matrix = new THREE.Matrix4();
  group.add(grid, lurker, hatch, rings);

  return {
    group,
    update(now, map, unmasked, isCalm) {
      group.visible = map > 0.004 || unmasked > 0.004;
      if (!group.visible) return;
      const isMap = map > 0.004;
      grid.visible = hatch.visible = isMap;
      mapped.value = map;
      ringed.value = Math.max(map, unmasked);
      form.value = isMap ? 1 : unmasked;
      const late = isMap ? Math.min(1, Math.max(0, (map - 0.45) / 0.5)) : 1;
      const pop = 1 - (1 - late) ** 3;
      // Fa avanti e indietro nella radura, senza mai uscire dagli alberi.
      const walk = isCalm ? 0 : now * 0.22;
      const home = isMap ? LURKER : LAIR;
      const roam = isMap ? 1 : 0.3;
      lurker.position.set(home.x + Math.sin(walk) * 0.07 * roam, 0, home.z + Math.cos(walk * 1.3) * 0.05 * roam);
      lurker.rotation.y = (isMap ? 0.5 : -0.35) + Math.sin(walk * 0.9) * 0.45 * roam;
      lurker.scale.setScalar(Math.max(0.001, pop));
      hatch.scale.setScalar(Math.max(0.001, pop));
      const swell = 1 + (1 - (isMap ? pop : unmasked)) * 0.9;
      // Sulla mappa stanno sopra le chiome, rimpiccioliti di quanto sono più vicini all'occhio; nella radura per terra.
      const high = isMap ? 0.85 : 0.012;
      const near = isMap ? 1 - high / EYE : 1;
      rings.setMatrixAt(0, matrix.makeScale(0.56 * swell * near, 1, 0.56 * swell * near).setPosition(lurker.position.x * near, high, lurker.position.z * near));
      if (isMap) matrix.makeScale(0.36 * swell * near, 1, 0.36 * swell * near).setPosition(HATCH.x * near, high, HATCH.z * near);
      else matrix.makeScale(0, 0, 0);
      rings.setMatrixAt(1, matrix);
      rings.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      rings.dispose();
      for (const thing of disposables) thing.dispose();
    },
  };
}

/** Zampe a tre segmenti con le giunture, peli, otto occhi: si guarda anche da un palmo. */
function spider(): THREE.BufferGeometry {
  const bench = new Bench();
  const HIDE = '#5B4A66';
  const DARK = '#3C3148';
  const JOINT = '#2A2133';
  const up = new THREE.Vector3(0, 1, 0);
  const along = new THREE.Vector3();
  const turn = new THREE.Euler();
  type Point = readonly [x: number, y: number, z: number];
  const limb = (a: Point, b: Point, from: number, to: number, color: string): void => {
    const long = along.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    turn.setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, along.divideScalar(long)));
    bench.add(new THREE.CylinderGeometry(to, from, long, 7, 1, true), color, {
      at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      rot: [turn.x, turn.y, turn.z],
    });
  };
  const joint = (at: Point, radius: number): void => void bench.add(new THREE.IcosahedronGeometry(radius, 0), JOINT, { at: [...at] });

  bench.seat(0, 0, 0, -1);
  bench.add(new THREE.IcosahedronGeometry(0.075, 2), HIDE, { at: [0, 0.09, -0.08], scale: [1, 0.88, 1.25] });
  bench.add(new THREE.IcosahedronGeometry(0.046, 1), DARK, { at: [0, 0.072, 0.03], scale: [1, 0.82, 1.15] });
  // Segni chiari sul dorso, come li dipingerebbe chi fa miniature.
  for (const [z, s] of [[-0.03, 0.014], [-0.06, 0.02], [-0.095, 0.024], [-0.13, 0.015]] as const) {
    const y = 0.09 + 0.066 * Math.sqrt(1 - ((z + 0.08) / 0.094) ** 2);
    bench.add(new THREE.OctahedronGeometry(s, 0), '#D9B27A', { at: [0, y, z], rot: [(z + 0.08) * -7, 0, 0], scale: [1.1, 0.22, 0.8] });
  }
  // Setole: più lunghe dietro.
  const random = mulberry(8);
  for (let i = 0; i < 46; i++) {
    const [a, b] = [random() * Math.PI * 2, 0.15 + random() * 1.1];
    const [nx, ny, nz] = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)];
    const root: Point = [nx * 0.073, 0.09 + ny * 0.064, -0.08 + nz * 0.091];
    const reach = 0.014 + random() * 0.014;
    limb(root, [root[0] + nx * reach, root[1] + ny * reach, root[2] + (nz - 0.4) * reach], 0.0016, 0.0001, JOINT);
  }
  for (const side of [-1, 1]) {
    for (const [x, y, z, s] of [[0.0125, 0.092, 0.074, 0.0095], [0.028, 0.089, 0.062, 0.0065], [0.0095, 0.076, 0.081, 0.0055], [0.026, 0.1, 0.044, 0.0045]] as const) {
      bench.add(new THREE.SphereGeometry(s, 9, 7), '#FF3B2E', { at: [side * x, y, z], kind: 'acceso' });
    }
    // Zanne e palpi.
    joint([side * 0.016, 0.054, 0.072], 0.014);
    bench.add(new THREE.ConeGeometry(0.0075, 0.034, 6), '#E4D9C2', { at: [side * 0.015, 0.032, 0.078], rot: [Math.PI - 0.2, 0, side * 0.12] });
    limb([side * 0.03, 0.06, 0.06], [side * 0.044, 0.07, 0.1], 0.006, 0.0045, DARK);
    limb([side * 0.044, 0.07, 0.1], [side * 0.034, 0.03, 0.118], 0.0045, 0.002, HIDE);
    for (let i = 0; i < 4; i++) {
      const angle = [0.5, 1.12, 1.78, 2.5][i]!;
      const long = i === 1 || i === 2 ? 0.18 : 0.215;
      const [dx, dz] = [Math.sin(angle) * side, Math.cos(angle)];
      const on = (reach: number, y: number): Point => [dx * (0.036 + long * reach), y, 0.02 + dz * (0.036 + long * reach)];
      const [hip, knee, ankle, foot] = [on(0, 0.072), on(0.34, 0.168), on(0.72, 0.078), on(1, 0.002)];
      bench.seat(hip[0], hip[1], hip[2], i + (side > 0 ? 0 : 1.3));
      joint(hip, 0.014);
      limb(hip, knee, 0.0115, 0.0085, DARK);
      joint(knee, 0.0125);
      limb(knee, ankle, 0.0095, 0.006, HIDE);
      joint(ankle, 0.0085);
      limb(ankle, foot, 0.0055, 0.0012, JOINT);
      for (let k = 1; k <= 3; k++) {
        const t = k / 4;
        const at: Point = [knee[0] + (ankle[0] - knee[0]) * t, knee[1] + (ankle[1] - knee[1]) * t, knee[2] + (ankle[2] - knee[2]) * t];
        limb(at, [at[0] + dx * 0.016, at[1] + 0.014, at[2] + dz * 0.016], 0.0022, 0.0002, JOINT);
      }
      bench.seat(0, 0, 0, -1);
    }
  }
  return bench.finish();
}
