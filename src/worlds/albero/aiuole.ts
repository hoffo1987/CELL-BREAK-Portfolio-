import * as THREE from 'three/webgpu';
import type { Aria } from './aria';
import { plansFor, SPOT } from './piani';
import type { Keep } from './posa';
import type { Ground } from './prato';
import { Bouquet, plantMaterial } from './steli';

/** Che cosa cresce dove la camera si abbassa: attorno all'occhio nell'erba, e ai piedi della macchina da presa. */

/** Le piante messe a mano, viste dall'occhio: quanto di lato, quanto in avanti, quanto alte. */
const HARE_TAILS = [
  [0.142, 0.225, 0.112], [0.19, 0.29, 0.138], [0.118, 0.34, 0.1], [0.27, 0.36, 0.118], [0.33, 0.55, 0.15], [-0.26, 0.5, 0.12], [0.08, 0.74, 0.12],
] as const;
const BARLEY = [[-0.21, 0.24, 0.205], [-0.3, 0.33, 0.225], [0.335, 0.34, 0.225], [0.5, 0.6, 0.23], [-0.5, 0.55, 0.22], [-0.2, 0.86, 0.19]] as const;
const OATS = [[0.255, 0.27, 0.235], [-0.165, 0.42, 0.21], [0.42, 0.46, 0.25], [-0.42, 0.46, 0.24], [-0.6, 0.8, 0.25]] as const;
/** Quattro fili attaccati all'obiettivo fanno da quinta, due per lato: poi larghezza e quanto sono secchi. */
const NEAR_BLADES = [[-0.135, 0.115, 0.17, 0.0028, 0.25], [-0.175, 0.15, 0.2, 0.0022, 0.8], [0.118, 0.1, 0.16, 0.003, 0.15], [0.16, 0.135, 0.21, 0.002, 0.6]] as const;

/** Attorno all'inquadratura rasoterra: `r` = di lato, `f` = in avanti, dall'occhio verso l'albero. */
function meadow(ground: Ground): THREE.BufferGeometry {
  const { eye, target } = plansFor(false).erba;
  const long = Math.hypot(target[0] - eye[0], target[2] - eye[2]);
  const ahead = [(target[0] - eye[0]) / long, (target[2] - eye[2]) / long] as const;
  const at = (r: number, f: number): [number, number] => [eye[0] + ahead[0] * f - ahead[1] * r, eye[2] + ahead[1] * f + ahead[0] * r];
  const green = new Bouquet(4711, ground.heightAt);
  // I protagonisti, messi a mano: il papavero grande a sinistra, le code di lepre a destra, l'albero nel mezzo.
  green.poppy(green.plant(...at(-0.082, 0.2), 0.128, 0.4), 0.0225);
  green.poppy(green.plant(...at(-0.215, 0.34), 0.105, 2.1), 0.02);
  green.poppy(green.plant(...at(-0.36, 0.62), 0.15, 1.2), 0.021);
  green.poppy(green.plant(...at(0.42, 0.86), 0.14, 5), 0.021);
  green.poppy(green.plant(...at(0.02, 1.1), 0.15, 3.4), 0.021);
  for (const [r, f, height] of HARE_TAILS) green.hareTail(green.plant(...at(r, f), height));
  for (const [r, f, height] of BARLEY) green.barley(green.plant(...at(r, f), height));
  for (const [r, f, height] of OATS) green.oat(green.plant(...at(r, f), height));
  for (const [r, f, height, width, dry] of NEAR_BLADES) {
    green.blade(green.plant(...at(r, f), height, r < 0 ? 2.6 : 5.4), width, 0.55, dry);
  }
  for (let i = 0; i < 24; i++) {
    const f = green.between(0.2, 1.1);
    green.daisy(green.plant(...at(green.between(-0.75, 0.85) * f, f), green.between(0.045, 0.09)));
  }
  for (let i = 0; i < 300; i++) {
    const f = 0.19 + 1.6 * green.random() ** 1.2;
    const r = green.between(-0.98, 1.05) * (f + 0.03);
    // Al centro resta un varco, da cui si vedono l'albero e il sole: lì l'erba sta sotto l'orizzonte.
    const side = Math.min(1, Math.max(0, (Math.abs(r / f - 0.03) - 0.2) / 0.4));
    green.blade(green.plant(...at(r, f), green.between(0.045, 0.075 + side * 0.12)), green.between(0.0011, 0.0023), green.between(0.35, 1.6));
  }
  return green.build();
}

/** Attorno al treppiede. Davanti all'obiettivo resta tutto più basso dell'asse: a riposo il quadro è quello della spiga e basta. */
function camp(ground: Ground): THREE.BufferGeometry {
  const green = new Bouquet(913, ground.heightAt);
  const around = (low: number, high: number): [x: number, z: number, isAhead: boolean] => {
    const away = low + (high - low) * green.random() ** 0.8;
    const angle = green.random() * Math.PI * 2;
    const x = Math.sin(angle) * away;
    const z = Math.cos(angle) * away;
    return [SPOT[0] + x, SPOT[2] + z, z < -0.05 && Math.abs(x) < -z * 0.95];
  };
  for (let i = 0; i < 520; i++) {
    const [x, z, isAhead] = around(0.1, 1.7);
    green.blade(green.plant(x, z, green.between(0.05, isAhead ? 0.15 : 0.21)), green.between(0.0018, 0.0036), green.between(0.35, 1.4));
  }
  for (let i = 0; i < 16; i++) {
    const [x, z, isAhead] = around(0.32, 1.5);
    const plant = green.plant(x, z, isAhead ? 0.13 : green.between(0.14, 0.23));
    if (i % 4 === 0) green.barley(plant);
    else if (i % 4 === 1) green.oat(plant);
    else if (i % 4 === 2) green.hareTail(plant);
    else green.poppy(plant);
  }
  for (let i = 0; i < 26; i++) {
    const [x, z] = around(0.2, 1.4);
    green.daisy(green.plant(x, z, green.between(0.045, 0.1)));
  }
  return green.build();
}

/** Una materia sola, due mesh: attorno all'inquadratura rasoterra, e attorno al treppiede. */
export function buildBeds(air: Aria, ground: Ground, keep: Keep): [meadow: THREE.Mesh, camp: THREE.Mesh] {
  const material = keep(plantMaterial(air));
  const bed = (geometry: THREE.BufferGeometry): THREE.Mesh => {
    geometry.computeBoundingSphere();
    // Il vento piega le piante oltre il posto in cui sono nate.
    geometry.boundingSphere!.radius += 0.15;
    return new THREE.Mesh(keep(geometry), material);
  };
  return [bed(meadow(ground)), bed(camp(ground))];
}
