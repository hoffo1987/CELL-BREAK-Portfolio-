import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, float, mix, positionGeometry, select, step, uniform, varying, vec3 } from 'three/tsl';
import type { ArtifactEvent, ArtifactRig } from '../../engine/artifacts/types';
import type { SlotName } from '../../engine/palette';
import { clamp } from '../../engine/physics';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { bloccoDi, type Faccia, geometria, type P3, prisma, S } from './isola';
import { dati, type Lastre, pezzoDi } from './lastre';

/**
 * «Tre ruoli»: si mandano doni. Una cassa col paracadute scende dondolando, tocca un blocco e lo fa tremare;
 * la tela si affloscia, i più vicini accorrono e la cassa se la portano via.
 */

const { sin, cos, PI } = Math;
const DISCESA = 4.4;
const RESTA = 3.4;
const QUOTA = 10.5;
/** Tra un dono e l'altro si torna a guardare l'isola intera. */
const PAUSA = 1.2;
/** Quanto prima dell'arrivo cominciano a correre. */
const ANTICIPO = 0.5;
/** Dove scende (x e z del gioco): la tela passa a fianco della figura, e davanti alla cassa non ci sono lumi. */
const META = { x: 2.5, z: 3.1 };

/** Dove sta per arrivare un dono, per chi gli corre incontro. */
export type Arrivo = typeof META & { chiama: boolean };

export function preparaDono(rig: ArtifactRig, lastre: Lastre, emit: (event: ArtifactEvent) => void) {
  const isola = rig.parts.find((part) => part.id === 'isola')!.object.children[0]!;
  const blocco = rig.root.getObjectByName(`blocco-${bloccoDi(META.x, META.z)}`)!;
  const pezzi: THREE.BufferGeometry[] = [];
  const metti = (slot: SlotName, facce: Faccia[], tela: number): void => void pezzi.push(pezzoDi(geometria(facce), slot, 895 + pezzi.length, { tela }));

  // La cassa: assi, due cinghie in croce e il coperchio che sporge.
  const scatola = (l: number, h: number, y: number): Faccia[] => {
    const v = (a: number, b: number, c: number): P3 => [(a * l) / 2, y + b * h, (c * l) / 2];
    return [
      [v(-1, 0, 1), v(1, 0, 1), v(1, 1, 1), v(-1, 1, 1)], [v(1, 0, -1), v(-1, 0, -1), v(-1, 1, -1), v(1, 1, -1)],
      [v(1, 0, 1), v(1, 0, -1), v(1, 1, -1), v(1, 1, 1)], [v(-1, 0, -1), v(-1, 0, 1), v(-1, 1, 1), v(-1, 1, -1)],
      [v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)], [v(-1, 0, -1), v(1, 0, -1), v(1, 0, 1), v(-1, 0, 1)],
    ];
  };
  metti('body', scatola(0.98, 0.72, 0), 0);
  metti('chalk', scatola(1.08, 0.14, 0.72), 0);
  for (const [largo, fondo] of [[1.06, 0.22], [0.22, 1.06]] as const) {
    metti('tint3', scatola(1, 0.9, 0).map((faccia): Faccia => faccia.map(([x, y, z]): P3 => [x * largo, y, z * fondo])), 0);
  }

  // La tela: otto spicchi, uno di carta e uno di tinta, con l'orlo che fa le onde.
  const spicchi = 8;
  const quote = [[0.05, 4.05], [0.95, 3.82], [1.55, 3.28], [1.78, 2.55]] as const;
  const punto = (k: number, [raggio, y]: readonly [number, number], n: number): P3 => {
    const a = (k / (spicchi * 2)) * 2 * PI;
    const gonfia = k % 2 ? 1.06 : 0.97;
    return [sin(a) * raggio * gonfia, y - (n === 3 && k % 2 === 0 ? 0.2 : 0), cos(a) * raggio * gonfia];
  };
  for (let s = 0; s < spicchi; s++) {
    const facce: Faccia[] = [];
    for (const k of [s * 2, s * 2 + 1]) {
      for (let n = 0; n < 3; n++) {
        const f = [punto(k, quote[n + 1]!, n + 1), punto(k + 1, quote[n + 1]!, n + 1), punto(k + 1, quote[n]!, n), punto(k, quote[n]!, n)];
        facce.push(f, [...f].reverse().map(([x, y, z]): P3 => [x * 0.985, y - 0.03, z * 0.985]));
      }
    }
    metti(s % 2 ? 'chalk' : 'tint1', facce, 1);
    // Le funi, una per giunta.
    const [x, y, z] = punto(s * 2, quote[3], 3);
    const l = Math.hypot(x, y - 0.86, z);
    const corda = geometria(prisma(3, 0.022, 0.022, l)).rotateX(Math.atan2(Math.hypot(x, z), y - 0.86)).rotateY(Math.atan2(x, z)).translate(0, 0.86, 0);
    pezzi.push(pezzoDi(corda, 'body', 940, { tela: 0.999 }));
  }
  const geometry = mergeGeometries(pezzi);
  for (const pezzo of pezzi) pezzo.dispose();

  /** 0 = tela gonfia, 1 = afflosciata a terra. */
  const cade = uniform(0);
  const p = positionGeometry;
  const floscia = vec3(p.x.mul(1.15).add(p.y.mul(0.42)), p.y.mul(0.07), p.z.mul(1.2).sub(p.y.mul(0.12)));
  const tela = attribute<'float'>('tela', 'float');
  const material = lastre.materia({
    posizione: mix(p, floscia, cade.mul(tela)) as unknown as Vec3Node,
    // La luce passa attraverso la tela: in ombra gli spicchi restano di carta e di tinta, non si fanno neri.
    ritocca: (tono, luce) => mix(tono, mix(select(tono.lessThan(1.6), float(2), float(3.3)), tono, luce), step(0.9995, varying(tela))) as unknown as FloatNode,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'dono';
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.visible = false;
  Object.assign(mesh.userData, dati(S));

  let eta = -1;
  let attesa = 0;
  let toccato = false;
  /** Quanto è in alto, da 1 a 0, per la camera che lo segue: ammorbidita, così dal dono a terra al prossimo non salta. */
  let seguita = 1;
  const dove = new THREE.Vector3();
  const posa = new THREE.Object3D();
  const arrivo: Arrivo = { ...META, chiama: false };
  return {
    mesh,
    arrivo,
    azzera(): void {
      eta = -1;
      attesa = 0;
      seguita = 1;
      arrivo.chiama = false;
      mesh.visible = false;
    },
    /** Restituisce quanto è in alto, da 1 a 0, per la camera. */
    update(dt: number, w: number): number {
      if (eta < 0) {
        seguita += (1 - seguita) * Math.min(1, dt * 1.8);
        attesa -= dt;
        if (w < 0.75 || attesa > 0) return seguita;
        eta = 0;
        toccato = false;
      }
      eta += dt;
      const { x, z } = META;
      const suolo = blocco.position.y;
      const q = clamp(eta / DISCESA, 0, 1);
      const aTerra = eta - DISCESA;
      if (aTerra > 0 && !toccato) {
        toccato = true;
        // Il blocco sente il colpo: un punto lontano dai lumi, così non se ne spegne nessuno.
        dove.set(x, suolo, z).applyMatrix4(isola.matrixWorld);
        rig.onPartClick('isola', rig.root.worldToLocal(dove));
        emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 0.6 });
      }
      const dondola = (1 - q) * 0.32;
      posa.position.set(x + sin(eta * 1.7) * dondola * 3.4, suolo + (QUOTA * (1 - q)) ** 1.02 * (q < 1 ? 1 : 0), z + cos(eta * 1.3) * dondola * 1.6);
      posa.rotation.set(cos(eta * 1.3) * dondola * 0.5, 0.35 + eta * 0.1 * (1 - q), -sin(eta * 1.7 - 0.5) * dondola * 0.8);
      const floscio = clamp(aTerra / 0.9, 0, 1);
      cade.value = floscio * floscio * (3 - 2 * floscio);
      const via = clamp((aTerra - RESTA) / 0.35, 0, 1);
      arrivo.chiama = aTerra > -ANTICIPO && via === 0 && w > 0.5;
      const entra = clamp(eta / 0.4, 0, 1);
      const schiaccia = aTerra > 0 && aTerra < 0.3 ? sin((aTerra / 0.3) * PI) * 0.18 : 0;
      posa.scale.set((1 + schiaccia) * entra * (1 - via), (1 - schiaccia) * entra * (1 - via), (1 + schiaccia) * entra * (1 - via));
      posa.updateMatrix();
      mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
      mesh.matrixWorld.multiplyMatrices(isola.matrixWorld, posa.matrix);
      mesh.visible = w > 0.05 && via < 1;
      if (via >= 1 || w < 0.05) {
        eta = -1;
        attesa = PAUSA;
      }
      seguita += (1 - q - seguita) * Math.min(1, dt * 2.4);
      return seguita;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
