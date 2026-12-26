import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Bench, CM, FINISH } from './officina';
import { SPOT } from './piani';
import type { Ground } from './prato';

/** La macchina da presa con cui si è girato tutto: sta dove a riposo sta l'occhio di chi legge. Misure in centimetri, l'obiettivo guarda -z. */

type Triple = readonly [x: number, y: number, z: number];

/** Verso l'albero: nove gradi a destra, sei in su. */
const AIM = new THREE.Euler((6 * Math.PI) / 180, (-9 * Math.PI) / 180, 0, 'YXZ');
/** Il monitor, sul braccio a sinistra dell'operatore, girato verso di lui. */
const MONITOR = { at: [-19.5, 12.5, 22] as Triple, turn: new THREE.Euler(-0.08, 0.1, 0, 'YXZ'), size: [20.6, 11.59] as const };
const { black, body, rubber, steel, brass, white, red } = FINISH;

export const rigMatrix = new THREE.Matrix4().makeRotationFromEuler(AIM).setPosition(...SPOT);
const inCm = ([x, y, z]: Triple): THREE.Vector3 => new THREE.Vector3(x * CM, y * CM, z * CM);
export const monitorMatrix = rigMatrix.clone().multiply(new THREE.Matrix4().makeRotationFromEuler(MONITOR.turn).setPosition(inCm(MONITOR.at)));

export const SCREEN = { width: MONITOR.size[0] * CM, height: MONITOR.size[1] * CM };

function cameraBody(): THREE.BufferGeometry {
  const bench = new Bench()
    .box([12.5, 13.5, 17], body, [0, -0.5, 25.5], [0, 0, 0], 1.1)
    .box([0.9, 10.5, 14.5], black, [-6.5, -0.4, 25.4])
    .box([0.9, 10.5, 14.5], black, [6.5, -0.4, 25.4])
    .box([11, 1.2, 15.4], black, [0, 6.9, 25.2])
    // Lo schermino di servizio e i tasti sul fianco dell'operatore.
    .box([0.4, 3.4, 6.2], { tint: '#0a0d12', gloss: 0.95 }, [-7, 2.6, 26])
    .tube(5.7, 2.6, steel, [0, 0, 16], 'z', 32)
    // L'obiettivo: canna, ghiere, campana davanti.
    .tube([5.1, 5.4], 12.6, { tint: '#141417', gloss: 0.55 }, [0, 0, 9], 'z', 40)
    .tube(5.75, 1.1, black, [0, 0, 14], 'z', 40)
    .gear(5.5, 0.36, 1.7, 64, black, [0, 0, 11.4])
    .tube([5.9, 5.75], 2.3, black, [0, 0, 1.7], 'z', 40)
    .tube(5.95, 0.22, brass, [0, 0, 3.1], 'z', 40)
    .add(new THREE.SphereGeometry(7.4, 28, 6, 0, Math.PI * 2, 0, 0.72).rotateX(-Math.PI / 2), { tint: '#120a1c', gloss: 1 }, [0, 0, 7.4])
    // Il paraluce, con le bandiere.
    .box([18.6, 1.9, 6.6], black, [0, 6.8, -3])
    .box([18.6, 1.9, 6.6], black, [0, -6.8, -3])
    .box([2.2, 12, 6.6], black, [-8.2, 0, -3])
    .box([2.2, 12, 6.6], black, [8.2, 0, -3])
    .box([19, 0.3, 9.4], black, [0, 9.4, -9.6], [0.36, 0, 0], 0.1)
    .box([0.3, 12.6, 7.4], black, [-10.6, 0, -8.8], [0, 0.34, 0], 0.1)
    .box([0.3, 12.6, 7.4], black, [10.6, 0, -8.8], [0, -0.34, 0], 0.1)
    // Aste, basetta, comando del fuoco.
    .tube(0.8, 42, steel, [-3.1, -9.2, 11], 'z')
    .tube(0.8, 42, steel, [3.1, -9.2, 11], 'z')
    .box([10.4, 2.4, 19], body, [0, -8.6, 25])
    .box([7, 1.6, 17], steel, [0, -10.6, 24.5])
    .box([4.6, 5.2, 3.2], black, [-6.6, -7.2, 6])
    .gear(1.9, 0.34, 1.5, 22, steel, [-6.4, -4.2, 6.2])
    .tube(1.1, 4, steel, [-9.6, -7, 6], 'x', 14)
    .tube(3.5, 1.7, rubber, [-12, -7, 6], 'x', 36)
    .tube(3.6, 0.34, white, [-11, -7, 6], 'x', 36)
    // Maniglia, microfono, batteria.
    .box([2.2, 5.2, 2.4], black, [0, 9.8, 18.4])
    .box([2.2, 5.2, 2.4], black, [0, 9.8, 31])
    .tube(1.7, 18, rubber, [0, 12.7, 24.6], 'z', 40)
    .tube(0.8, 4, steel, [4.4, 13, 17], 'x')
    .tube(1.2, 13, black, [6.4, 13.8, 19], 'z', 32)
    .add(new THREE.CapsuleGeometry(2.7, 13, 8, 32).rotateX(Math.PI / 2), { tint: '#4a4640', gloss: 0 }, [6.4, 13.8, 5.6])
    .box([11.6, 15, 1.2], black, [0, -1, 34.4])
    .box([10.6, 13.8, 5.4], body, [0, -1, 37.6], [0, 0, 0], 0.9)
    .box([5.4, 1.1, 0.3], { tint: '#0a0d12', gloss: 0.9 }, [0, 3.4, 40.3])
    // Braccio del monitor.
    .rod([-1, 12.4, 16.6], [-9.5, 17.6, 17.4], 0.75, steel)
    .rod([-9.5, 17.6, 17.4], [-18.5, 14, 19.6], 0.75, steel)
    .cable([[5, -4, 34], [9.4, -7, 36.5], [9.8, -13, 31], [3, -13.2, 22], [-7, -10.6, 22], [-10.4, 1, 21], [-14, 6, 19.4], [-16.5, 10, 20]], 0.36, rubber)
    .cable([[-3.2, 5.8, 33], [-7.4, 3.4, 34], [-9.6, 1, 27], [-10.4, 4, 20.6], [-14, 8.2, 19.6]], 0.27, red);
  for (const [x, y, z] of [[-1, 12.4, 16.6], [-9.5, 17.6, 17.4], [-18.5, 14, 19.6]] as const) bench.add(new THREE.SphereGeometry(1.45, 24, 16), black, [x, y, z]);
  for (let i = 0; i < 6; i++) bench.tube(0.62, 0.5, i === 0 ? red : steel, [-7, -1.4 - (i % 2) * 2.1, 21.6 + Math.floor(i / 2) * 2.4], 'x', 12);
  // Le feritoie di raffreddamento sul dorso, ai lati della batteria.
  for (let i = 0; i < 9; i++) bench.box([0.4, 9.4, 0.5], rubber, [6.95, -0.4, 20 + i * 1.3], [0, 0, 0], 0.08);
  for (const x of [-4.6, 4.6]) for (const z of [19.4, 31]) bench.tube(0.42, 0.3, steel, [x, 7.55, z], 'y', 8);
  for (const x of [-7.6, 7.6]) for (const y of [-6.1, 6.1]) bench.tube(0.4, 0.3, steel, [x, y, 0.4], 'z', 8);
  return bench.build().applyMatrix4(rigMatrix);
}

function monitor(): THREE.BufferGeometry {
  const [w, h] = MONITOR.size;
  // La cornice sta attorno allo schermo, il parasole sporge verso chi guarda.
  return new Bench()
    .box([w + 2.6, h + 3.4, 2.4], black, [0, -0.3, -1.5], [0, 0, 0], 0.5)
    .box([w + 2.6, 1, 0.5], black, [0, h / 2 + 0.7, -0.1], [0, 0, 0], 0.12)
    .box([w + 2.6, 1.9, 0.5], black, [0, -h / 2 - 1.05, -0.1], [0, 0, 0], 0.12)
    .box([1.1, h + 0.6, 0.5], black, [-w / 2 - 0.7, 0, -0.1], [0, 0, 0], 0.12)
    .box([1.1, h + 0.6, 0.5], black, [w / 2 + 0.7, 0, -0.1], [0, 0, 0], 0.12)
    .box([w + 3, 0.24, 7], rubber, [0, h / 2 + 1.5, 3.4], [-0.06, 0, 0], 0.08)
    .box([0.24, h + 2, 6.6], rubber, [-w / 2 - 1.4, 0.4, 3.2], [0, -0.05, 0], 0.08)
    .box([0.24, h + 2, 6.6], rubber, [w / 2 + 1.4, 0.4, 3.2], [0, 0.05, 0], 0.08)
    .tube(0.42, 0.4, steel, [-w / 2 + 1, -h / 2 - 1.05, 0.2], 'z', 12)
    .tube(0.42, 0.4, steel, [-w / 2 + 2.6, -h / 2 - 1.05, 0.2], 'z', 12)
    .tube(0.42, 0.4, steel, [-w / 2 + 4.2, -h / 2 - 1.05, 0.2], 'z', 12)
    .build()
    .applyMatrix4(monitorMatrix);
}

function tripod(ground: Ground): THREE.BufferGeometry {
  const turn = new THREE.Matrix4().makeRotationY(AIM.y).setPosition(...SPOT);
  const inverse = turn.clone().invert();
  const bench = new Bench()
    .box([9.4, 3, 12], body, [0, -15, 24])
    .tube(4.3, 11.4, body, [0, -18.4, 24], 'x', 28)
    .tube(2.4, 13, steel, [0, -18.4, 24], 'x', 18)
    .tube(5.2, 3, black, [0, -22.6, 24], 'y', 28)
    .tube([3.4, 6.4], 4.4, body, [0, -26, 24], 'y', 28)
    .rod([4.4, -18.6, 27], [13, -25, 55], 0.85, steel)
    .rod([13, -25, 55], [16.4, -27.6, 66], 1.5, rubber, 28);
  const foot = new THREE.Vector3();
  for (const angle of [0.5, 2.6, 4.7]) {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    foot.set(cos * 41 * CM, 0, (24 + sin * 41) * CM).applyMatrix4(turn);
    foot.setY(ground.heightAt(foot.x, foot.z)).applyMatrix4(inverse).divideScalar(CM);
    /** Un punto della gamba: `t` da sotto la testa fino a terra, `side` di fianco. */
    const at = (t: number, side = 0): Triple => {
      const x = cos * 5 * (1 - t) + foot.x * t - sin * side;
      const z = 24 + sin * 5 * (1 - t) + (foot.z - 24) * t + cos * side;
      return [x, -26 + (foot.y + 27) * t, z];
    };
    bench.rod(at(0.02, 1.7), at(0.58, 1.7), 0.95, black).rod(at(0.02, -1.7), at(0.58, -1.7), 0.95, black).rod(at(0.3), at(1), 1.2, steel);
    bench.add(new THREE.SphereGeometry(2.3, 12, 8), black, at(0.56)).add(new THREE.SphereGeometry(2, 12, 8), rubber, at(0.985));
    bench.rod(at(0.5), [0, -26 + (foot.y + 27) * 0.62, 24], 0.55, steel);
  }
  return bench.build().applyMatrix4(turn);
}

/** Tutto ciò che non si muove, in un mesh solo. */
export const filmCamera = (ground: Ground): THREE.BufferGeometry => mergeGeometries([cameraBody(), monitor(), tripod(ground)], false);

/** La ghiera del fuoco, che gira col comando: tacche fitte e un segno chiaro per ognuno dei due soggetti. */
export function focusRing(): THREE.BufferGeometry {
  const bench = new Bench().gear(5.55, 0.4, 2, 72, black, [0, 0, 0]).tube(5.62, 1.5, black, [0, 0, 1.8], 'z', 40);
  for (let i = 0; i < 26; i++) {
    const angle = -0.5 + (i / 25) * 4.4;
    const isSubject = i === 0 || i === 25;
    const [width, long] = isSubject ? [0.34, 1.4] : [0.13, i % 5 ? 0.5 : 0.95];
    bench.box([width, 0.12, long], isSubject ? red : white, [Math.sin(angle) * 5.64, Math.cos(angle) * 5.64, 1.8], [0, 0, -angle], 0.02);
  }
  return bench.build();
}
/** Dove sta la ghiera lungo l'obiettivo, in unità. */
export const RING_AT = 6.6 * CM;
