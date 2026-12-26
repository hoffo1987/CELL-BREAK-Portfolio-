import * as THREE from 'three/webgpu';
import { abs, attribute, fract, length, max, mix, mx_noise_float, normalLocal, positionGeometry, positionLocal, step, vec2, vec3, vec4 } from 'three/tsl';
import { box, cylinder, extrude } from '../../engine/artifacts/kit';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { AMBER, chance, col, FILM, gel, ink, type Lume, MINT, slab } from './luce';
import type { Lucido } from './lucidi';
import type { Cosa } from './mani';
import { Pezzo } from './officina';
import { bend, type Sheets, sheen } from './pellicole';

/** Ciò che resta sempre su un banco vero: squadra, taglierino, nastro da montaggio e un velo di polvere. */

// ---------------------------------------------------------------- polvere
const SPECKS = 230;
/** Fin dove il vetro è stato pulito attorno ai lavori: lì le fibre finirebbero in mezzo alle parole, o attaccate al taglierino. */
const CLEAN = 2.7;

export function createPolvere(lume: Lume, area: { x0: number; x1: number; z0: number; z1: number }, jobs: readonly { x: number; z: number }[]) {
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as unknown as THREE.InstancedBufferGeometry);
  geometry.rotateX(-Math.PI / 2);
  /** Per ognuno: 0 granello, 1 fibra; misura; un numero a caso. */
  const looks = new Float32Array(SPECKS * 3);
  const spots = Array.from({ length: SPECKS }, (_, i) => {
    const x = area.x0 + chance(i * 2.3 + 4) * (area.x1 - area.x0);
    const z = area.z0 + chance(i * 3.1 + 8) * (area.z1 - area.z0);
    // Le fibre sono poche e corte: più lunghe, da lontano, sembrano graffi.
    const isFibre = chance(i * 5.1) < 0.13 && jobs.every((job) => Math.hypot(x - job.x, z - job.z) > CLEAN);
    const size = isFibre ? 0.1 + chance(i * 1.7) * 0.16 : 0.012 + chance(i * 1.7) ** 3 * 0.036;
    looks.set([isFibre ? 1 : 0, size, chance(i * 9.3)], i * 3);
    return { x, z, homeX: x, homeZ: z, vx: 0, vz: 0, turn: chance(i * 4.7) * Math.PI * 2, size };
  });
  geometry.setAttribute('aLook', new THREE.InstancedBufferAttribute(looks, 3));
  const material = gel(new THREE.MeshBasicNodeMaterial());
  {
    const look = attribute<'vec3'>('aLook', 'vec3') as unknown as Vec3Node;
    const p = positionGeometry.xz.mul(look.y).toVar() as unknown as Vec2Node;
    const isFibre = step(0.5, look.x);
    const ragged = length(p).sub(look.y.mul(mx_noise_float(p.mul(110).add(look.z.mul(40))).mul(0.16).add(0.3)));
    // Una fibra è un arco: a volte quasi dritta, a volte chiusa.
    const bow = p.x.mul(p.x).div(look.y).mul(look.z.mul(3.4).sub(1.2));
    const fibre = max(abs(p.y.sub(bow).add(look.y.mul(0.12))).sub(0.0022), abs(p.x).sub(look.y.mul(0.42)));
    const mask = lume.inside(mix(ragged, fibre, isFibre) as unknown as FloatNode).toVar();
    material.colorNode = vec4(ink(mask.mul(mix(0.55, 0.62, isFibre)).mul(lume.level) as unknown as FloatNode).mul(lume.rim(mask, MINT, 13)) as unknown as Vec3Node, 1);
  }
  const mesh = new THREE.InstancedMesh(geometry, material, SPECKS);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  mesh.position.y = 0.055;
  const dummy = new THREE.Object3D();
  let isMoving = true;
  const lay = (): void => {
    spots.forEach(({ x, z, turn, size }, i) => {
      dummy.position.set(x, 0, z);
      dummy.rotation.y = turn;
      dummy.scale.set(size, 1, size);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  lay();
  return {
    mesh,
    /** Un soffio in quel punto. */
    puff(x: number, z: number) {
      isMoving = true;
      for (const spot of spots) {
        const dx = spot.x - x;
        const dz = spot.z - z;
        const far = Math.hypot(dx, dz) + 0.05;
        const push = 5.5 * Math.exp(-far * 0.85) * (0.6 + spot.size);
        spot.vx += (dx / far) * push;
        spot.vz += (dz / far) * push;
      }
    },
    update(dt: number, isCalm: boolean) {
      if (!isMoving) return;
      isMoving = false;
      const slow = Math.exp(-3.2 * dt);
      for (const spot of spots) {
        const speed = Math.abs(spot.vx) + Math.abs(spot.vz);
        if (speed < 0.01) continue;
        isMoving = true;
        const step = isCalm ? 0.3 : dt;
        spot.x += spot.vx * step;
        spot.z += spot.vz * step;
        spot.turn += speed * dt * (spot.size > 0.1 ? 2.2 : 0);
        spot.vx = isCalm ? 0 : spot.vx * slow;
        spot.vz = isCalm ? 0 : spot.vz * slow;
      }
      if (isMoving) lay();
    },
    reset() {
      for (const spot of spots) Object.assign(spot, { x: spot.homeX, z: spot.homeZ, vx: 0, vz: 0 });
      lay();
    },
    dispose() {
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

// ---------------------------------------------------------------- squadra e taglierino
export function createAttrezzi(lume: Lume, metal: THREE.Material) {
  const group = new THREE.Group();
  const LEG = { x: 2.3, z: 1.33 };
  // Squadra di plexiglas, 30 e 60 gradi, col buco in mezzo e i millimetri su un cateto.
  const outer: [number, number][] = [[0, 0], [LEG.x, 0], [0, LEG.z]];
  const inner: [number, number][] = [[0.34, 0.34], [0.34, 0.76], [1.08, 0.34]];
  const squareGeometry = extrude(outer, 0.055, 0.012, [inner]);
  squareGeometry.rotateX(-Math.PI / 2);
  const squareMaterial = gel(new THREE.MeshBasicNodeMaterial());
  squareMaterial.side = THREE.FrontSide;
  {
    const p = vec2(positionLocal.x, positionLocal.z.negate()).toVar() as unknown as Vec2Node;
    const isTop = step(0.9, normalLocal.y);
    const isFlat = step(0.9, abs(normalLocal.y));
    const isSide = step(abs(normalLocal.y), 0.2);
    const tick = (gap: number, long: number): FloatNode =>
      lume.comb(p.x as unknown as FloatNode, gap, 0.0019).mul(step(0.012, p.y)).mul(step(p.y, long)) as unknown as FloatNode;
    const scale = max(max(tick(0.01, 0.055), tick(0.05, 0.08)), tick(0.1, 0.115)).mul(step(0.05, p.x)).mul(step(p.x, LEG.x - 0.32));
    const plexi = mix(vec3(1), col('#4D9C97'), isSide);
    const body = mix(plexi, col('#DDF3EE'), isFlat.mul(0.9));
    const engraved = body.mul(ink(scale.mul(isTop).mul(0.85) as unknown as FloatNode));
    squareMaterial.colorNode = vec4(engraved.mul(lume.rim(isFlat.oneMinus() as unknown as FloatNode, MINT, 14)) as unknown as Vec3Node, 1);
  }
  const square = new THREE.Mesh(squareGeometry, squareMaterial);
  square.position.y = 0.045;
  square.renderOrder = 18;
  group.add(square);

  const cutter = new Pezzo();
  const lie: [number, number, number] = [0, 0, Math.PI / 2];
  cutter.add(cylinder(0.052, 0.058, 1.05, 18, 0.02), '#79E5C1', [0.1, 0, 0], lie);
  for (let i = 0; i < 9; i++) cutter.add(cylinder(0.06, 0.06, 0.018, 18, 0.005), '#2A5F78', [-0.36 + i * 0.034, 0, 0], lie);
  cutter.add(cylinder(0.05, 0.036, 0.16, 18, 0.01), '#C5D8DF', [-0.5, 0, 0], lie);
  const blade: [number, number][] = [[0, -0.032], [0.2, -0.032], [0.34, 0.034], [0, 0.034]];
  cutter.add(extrude(blade, 0.008, 0), '#DCE9ED', [-0.56, 0, 0], [Math.PI / 2, 0, Math.PI]);
  cutter.add(box(0.05, 0.13, 0.13, 0.03), '#2A5F78', [0.64, 0, 0]);
  const cutterGeometry = cutter.build();
  const knife = new THREE.Mesh(cutterGeometry, metal);
  knife.position.y = 0.075;
  group.add(knife);

  return {
    group,
    square,
    knife,
    dispose() {
      for (const thing of [squareGeometry, squareMaterial, cutterGeometry]) thing.dispose();
    },
  };
}

// ---------------------------------------------------------------- nastro
const TAPE = { w: 0.86, h: 0.27 };

/** Due pezzi di nastro che tengono fermo un foglio. Si staccano toccandoli, o tirando il foglio. */
export function createNastro(
  lume: Lume,
  sheets: Sheets,
  sheet: Lucido,
  corners: readonly { u: number; v: number; turn: number }[],
  emit: (event: ArtifactEvent) => void,
) {
  const group = new THREE.Group();
  const material = gel(new THREE.MeshBasicNodeMaterial());
  {
    const { p, slope, position } = bend();
    material.positionNode = position;
    // Strappato a mano: i capi sono a denti piccoli.
    const teeth = abs(fract(p.y.div(0.034)).sub(0.5)).mul(0.03);
    const outline = max(slab(p, TAPE.w, TAPE.h), abs(p.x).add(teeth).sub(TAPE.w / 2));
    const body = lume.inside(outline as unknown as FloatNode);
    const crepe = mx_noise_float(vec2(p.x.mul(38), p.y.mul(9))).mul(0.09);
    const hem = lume.line(slab(p, TAPE.w, TAPE.h).add(0.006) as unknown as FloatNode, 0.005);
    const amber = mix(col(FILM.amber), col(AMBER), 0.42).mul(crepe.add(1)).mul(ink(hem.mul(0.4) as unknown as FloatNode, '#7A3A22'));
    material.colorNode = vec4(mix(vec3(1), mix(amber, vec3(1), sheen(slope).mul(0.8)), body.mul(lume.veil.mul(0.86).oneMinus())) as unknown as Vec3Node, 1);
  }
  const strips = corners.map(({ u, v, turn }, i) => {
    const mesh = sheets.make(material, TAPE.w, TAPE.h, FILM.amber, { seed: 31 + i, curl: new THREE.Vector4(i ? 1 : -1, 0, 0.012, 0.6) });
    mesh.renderOrder = 19;
    group.add(mesh);
    return { mesh, u, v, turn, peeled: -1, x: 0, z: 0, angle: 0 };
  });
  const stick = (): void => {
    const c = Math.cos(sheet.home.turn);
    const s = Math.sin(sheet.home.turn);
    for (const strip of strips) {
      strip.peeled = -1;
      strip.x = sheet.home.x + strip.u * c + strip.v * s;
      strip.z = sheet.home.z - strip.u * s + strip.v * c;
      strip.angle = sheet.home.turn + strip.turn;
      strip.mesh.position.set(strip.x, 0.052, strip.z);
      strip.mesh.rotation.y = strip.angle;
      (strip.mesh.userData.curl as THREE.Vector4).z = 0.012;
    }
  };
  stick();
  const peel = (i: number): void => {
    const strip = strips[i]!;
    if (strip.peeled >= 0) return;
    strip.peeled = 0;
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.5, rate: 1.7 + i * 0.15 });
  };
  return {
    group,
    peelAll: () => strips.forEach((_, i) => peel(i)),
    things: strips.map<Cosa>((strip, i) => ({
      id: `nastro-${i}`,
      label: 'Stacca il nastro',
      hit({ x, z, slack }) {
        if (strip.peeled >= 0) return false;
        const c = Math.cos(strip.angle);
        const s = Math.sin(strip.angle);
        const u = (x - strip.x) * c - (z - strip.z) * s;
        const v = (x - strip.x) * s + (z - strip.z) * c;
        return Math.abs(u) < TAPE.w / 2 + slack && Math.abs(v) < TAPE.h / 2 + slack;
      },
      grab: () => peel(i),
    })),
    update(dt: number, isCalm: boolean) {
      strips.forEach((strip, i) => {
        if (strip.peeled < 0 || strip.peeled >= 1) return;
        strip.peeled = isCalm ? 1 : Math.min(1, strip.peeled + dt / 0.7);
        const t = strip.peeled;
        const side = i ? 1 : -1;
        const up = Math.sin(t * Math.PI);
        strip.mesh.position.set(strip.x + side * t * 0.55, 0.052 + up * 0.5, strip.z - t * 0.35);
        strip.mesh.rotation.y = strip.angle + side * t * 0.9;
        (strip.mesh.userData.curl as THREE.Vector4).z = 0.012 + up * 0.4 + t * 0.07;
      });
    },
    reset: stick,
    dispose: () => material.dispose(),
  };
}
