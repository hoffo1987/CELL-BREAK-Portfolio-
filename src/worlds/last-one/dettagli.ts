import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, distance, float, mix, positionGeometry, step, vec3, vec4 } from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { SlotName } from '../../engine/palette';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { blocchi, caso, cella, type Faccia, geometria, type P3, prisma, S } from './isola';
import { dati, type Lastre, matriciDi, pezzoDi, SENZA_FILO } from './lastre';

/**
 * Ciò che sull'isola si vede solo arrivandoci: crepe, sassi, ciuffi, il bordo tratteggiato delle zone, i ponti di assi, le armi piantate;
 * sotto, le radici, le catene e una scala rimasta appesa. Una mesh sola: ogni vertice sa di quale blocco è e lo segue quando trema.
 */

type P2 = readonly [number, number];

const { sin, cos, PI, hypot, atan2 } = Math;

export type Dettagli = ReturnType<typeof preparaDettagli>;

export function preparaDettagli(rig: ArtifactRig, lastre: Lastre) {
  const perni = blocchi().map(({ perno }) => perno);
  const gruppi = perni.map((_, i) => rig.root.getObjectByName(`blocco-${i}`)!);
  const r = caso('dettagli');
  const pezzi: THREE.BufferGeometry[] = [];
  let seme = 800;
  let qui = 0;
  /** Le coordinate sono quelle del blocco: x e z dal suo centro, y dalla cima. */
  const metti = (slot: SlotName, facce: Faccia[], sposta: P3 = [0, 0, 0], gira: P3 = [0, 0, 0]): void => {
    const g = geometria(facce).rotateZ(gira[2]).rotateX(gira[0]).rotateY(gira[1]).translate(...sposta);
    pezzi.push(pezzoDi(g, slot, seme++, { blocco: qui }));
  };
  const scatola = (l: number, h: number, p: number): Faccia[] => {
    const [x, y, z] = [l / 2, h / 2, p / 2];
    const v = (a: number, b: number, c: number): P3 => [a * x, b * y, c * z];
    return [
      [v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)], [v(1, -1, -1), v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1)],
      [v(1, -1, 1), v(1, -1, -1), v(1, 1, -1), v(1, 1, 1)], [v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1)],
      [v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)], [v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)],
    ];
  };
  /** Un segno piatto sulla cima, tagliato a punta: un colpo di sgorbia nella pietra. */
  const segno = (a: P2, b: P2, largo: number, slot: SlotName): void => {
    const l = hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [nx, nz] = [(-(b[1] - a[1]) / l) * largo, ((b[0] - a[0]) / l) * largo];
    const [mx, mz] = [a[0] + (b[0] - a[0]) * 0.36, a[1] + (b[1] - a[1]) * 0.36];
    metti(slot, [[[a[0], 0.014, a[1]], [mx + nx, 0.014, mz + nz], [b[0], 0.014, b[1]], [mx - nx, 0.014, mz - nz]]]);
  };
  /** Un'asta tra due punti, a tre facce. */
  const asta = (slot: SlotName, a: P3, b: P3, da: number, fino: number): void => {
    const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    metti(slot, prisma(3, da, fino, hypot(dx, dy, dz)), a, [Math.acos(dy / (hypot(dx, dy, dz) || 1)), atan2(dx, dz), 0]);
  };

  perni.forEach(([px, , pz], i) => {
    qui = i;
    const cima = cella(i).map(([x, z]): P2 => [x! - px, z! - pz]);
    const scala = (q: P2, f: number): P2 => [q[0] * f, q[1] * f];
    const lungo = (f: number, t: number): P2 => {
      const k = Math.floor(t) % cima.length;
      const [a, b] = [cima[k]!, cima[(k + 1) % cima.length]!];
      const q = t % 1;
      return scala([a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q], f);
    };
    const chiaro = i % 4 !== 1;

    // Il bordo della zona, tratteggiato, come sulle mappe del gioco.
    cima.forEach((a, k) => {
      const b = cima[(k + 1) % cima.length]!;
      const lato = hypot(b[0] - a[0], b[1] - a[1]);
      const tratti = Math.max(1, Math.round((lato * 0.8) / 0.82));
      for (let n = 0; n < tratti; n++) {
        if (r() < 0.14) continue;
        segno(lungo(0.79, k + (n + 0.18) / tratti), lungo(0.79, k + (n + 0.72) / tratti), 0.045, chiaro ? 'body' : 'chalk');
      }
    });
    // Crepe: entrano dall'orlo e si perdono.
    for (let n = 0; n < 3; n++) {
      let a = lungo(0.95, r() * cima.length);
      let largo = r.tra(0.07, 0.12);
      for (let p = 0; p < 3; p++) {
        const b: P2 = [a[0] * r.tra(0.68, 0.82) + r.tra(-0.3, 0.3), a[1] * r.tra(0.68, 0.82) + r.tra(-0.3, 0.3)];
        segno(a, b, largo, 'body');
        a = b;
        largo *= 0.62;
      }
    }
    for (let n = 0; n < 7; n++) {
      const [x, z] = lungo(r.tra(0.5, 0.92), r() * cima.length);
      const g = r.tra(0.07, 0.2);
      metti((['steel', 'tint1', 'board'] as const)[n % 3]!, prisma(3 + (n % 3), g, g * r.tra(0.45, 0.8), g * r.tra(0.6, 1.2)), [x, 0, z], [0, r() * 6, r.tra(-0.2, 0.2)]);
    }
    // Ciuffi: tre o quattro lame d'erba nere, mai in mezzo al passo.
    for (let n = 0; n < 3; n++) {
      const [x, z] = lungo(r.tra(0.72, 0.93), r() * cima.length);
      for (let k = 0; k < 4; k++) {
        metti('body', prisma(3, 0.045, 0, r.tra(0.3, 0.66)), [x + r.tra(-0.12, 0.12), 0, z + r.tra(-0.1, 0.1)], [r.tra(-0.4, 0.4), r() * 6, r.tra(-0.5, 0.5)]);
      }
    }

    // Sotto: radici che cercano nel vuoto, schegge di roccia, catene.
    for (let n = 0; n < 5; n++) {
      const [x, z] = lungo(r.tra(0.42, 0.72), r() * cima.length);
      let a: P3 = [x, r.tra(-3.4, -2.2), z];
      let grosso = r.tra(0.07, 0.13);
      for (let k = 0; k < 4; k++) {
        const b: P3 = [a[0] + r.tra(-0.34, 0.34), a[1] - r.tra(0.35, 0.8), a[2] + r.tra(-0.34, 0.34)];
        asta(n % 2 ? 'tint1' : 'board', a, b, grosso, grosso * 0.6);
        a = b;
        grosso *= 0.6;
      }
    }
    for (let n = 0; n < 4; n++) {
      const [x, z] = lungo(r.tra(0.3, 0.66), r() * cima.length);
      const l = r.tra(0.6, 1.5);
      const slot = (['tint3', 'board', 'steel'] as const)[n % 3]!;
      metti(slot, prisma(4, 0, r.tra(0.16, 0.34), l, -l), [x, r.tra(-3.6, -2.4), z], [r.tra(-0.2, 0.2), r() * 6, r.tra(-0.2, 0.2)]);
    }
  });

  const catena = (blocco: number, x: number, z: number, da: number, anelli: number): void => {
    qui = blocco;
    for (let k = 0; k < anelli; k++) {
      const y = da - k * 0.3;
      // Un anello è un rombo vuoto: quattro asticelle, girate di un quarto rispetto al vicino.
      const punti: P3[] = [[0, 0.21, 0], [0.12, 0, 0], [0, -0.21, 0], [-0.12, 0, 0]].map(([a, b]): P3 => (k % 2 ? [x, y + b!, z + a!] : [x + a!, y + b!, z]));
      punti.forEach((p, n) => asta(k % 3 ? 'steel' : 'board', p, punti[(n + 1) % 4]!, 0.035, 0.035));
    }
  };
  catena(9, 0.6, 1.3, -1.6, 13);
  catena(6, -0.9, 0.9, -1.5, 9);
  catena(8, 0.9, 1, -1.3, 7);

  // Una scala di corda rimasta appesa al bordo davanti.
  qui = 8;
  for (const x of [-0.34, 0.34]) asta('steel', [x - 0.5, 0.02, 1.62], [x - 0.36, -4.1, 1.95], 0.04, 0.03);
  for (let k = 0; k < 8; k++) {
    if (k !== 4) metti('chalk', scatola(0.86, 0.07, 0.1), [-0.47 + k * 0.014, -0.45 - k * 0.48, 1.66 + k * 0.04], [0, 0, k === 5 ? 0.4 : r.tra(-0.06, 0.06)]);
  }

  // I ponti: assi legate da un blocco all'altro, sopra il vuoto.
  for (const [da, a] of [[5, 6], [3, 7], [4, 9], [8, 9], [2, 11], [1, 5]] as const) {
    qui = da;
    const [A, B] = [perni[da]!, perni[a]!];
    const l = hypot(B[0] - A[0], B[2] - A[2]);
    const [ux, uz] = [(B[0] - A[0]) / l, (B[2] - A[2]) / l];
    const giro = atan2(ux, uz);
    const [prima, dopo] = [l / 2 - 1, l / 2 + 1];
    for (let k = 0; k < 7; k++) {
      const q = k / 6;
      const d = prima + (dopo - prima) * q;
      const alto = (B[1] - A[1]) * q + 0.09 - sin(q * PI) * 0.12;
      if (k !== 4) metti(k % 2 ? 'chalk' : 'steel', scatola(0.94, 0.06, 0.2), [ux * d, alto, uz * d], [0, giro + r.tra(-0.1, 0.1), r.tra(-0.05, 0.05)]);
    }
    for (const lato of [-0.4, 0.4]) {
      asta('body', [ux * prima + uz * lato, 0.05, uz * prima - ux * lato], [ux * dopo + uz * lato, B[1] - A[1] + 0.05, uz * dopo - ux * lato], 0.035, 0.035);
    }
  }

  // Le armi rimaste piantate: una lancia, un'ascia, tre frecce, uno scudo spaccato.
  qui = 5;
  metti('board', prisma(4, 0.05, 0.04, 2.5), [0.5, -0.1, -0.5], [0.12, 0.3, -0.24]);
  metti('steel', prisma(4, 0.16, 0, 0.6), [1.08, 2.29, -0.21], [0.12, 0.3, -0.24]);
  qui = 9;
  metti('board', prisma(5, 0.07, 0.06, 1.5), [-0.7, -0.1, 0.6], [0, 0.5, 0.5]);
  const sporge = scatola(0.2, 0.66, 0.06).map((f): Faccia => f.map(([x, y, z]): P3 => [x + 0.36, y, z]));
  metti('chalk', [...scatola(0.62, 0.5, 0.07), ...sporge], [-1.28, 1.06, 0.92], [0, 0.5, 0.5]);
  qui = 8;
  for (const [x, z, gx, gz] of [[-0.9, 0.5, 0.3, 0.4], [-0.62, 0.72, 0.1, 0.62], [-1.1, 0.86, 0.5, 0.2]] as const) {
    metti('body', prisma(3, 0.025, 0.025, 0.95), [x, -0.06, z], [gx, 0.4, gz]);
    metti('chalk', scatola(0.17, 0.24, 0.02), [x - sin(gz) * 0.84, 0.76, z + sin(gx) * 0.8], [gx, 0.4, gz]);
  }
  qui = 11;
  metti('tint1', prisma(6, 0.62, 0.56, 0.12), [0.2, 0.42, -0.2], [1.05, 0.5, 0.1]);
  metti('steel', prisma(6, 0.2, 0.06, 0.16, 0.12), [0.2, 0.42, -0.2], [1.05, 0.5, 0.1]);
  // Una torcia caduta e i pioli dell'accampamento, sul blocco davanti a sinistra.
  qui = 7;
  for (let k = 0; k < 5; k++) {
    const a = k * 1.26;
    metti(k % 2 ? 'board' : 'body', prisma(4, 0.07, 0.05, 0.9), [cos(a) * 0.34 - 0.5, 0.04, sin(a) * 0.34 + 0.3], [0.9, PI / 2 - a, 0]);
  }

  const geometry = mergeGeometries(pezzi);
  for (const pezzo of pezzi) pezzo.dispose();
  const segue = matriciDi(gruppi, attribute<'float'>('blocco', 'float') as unknown as FloatNode);
  // Da lontano sassi, erba e crepe sarebbero solo rumore sulla pietra: restano sotto la cima e spuntano arrivandoci.
  const spunta = lastre.daVicino(distance(cameraPosition, segue.mul(vec4(0, 0, 0, 1)).xyz) as unknown as FloatNode);
  const p = positionGeometry;
  const material = lastre.materia({
    segue,
    posizione: vec3(p.x, mix(p.y, p.y.mul(spunta).sub(float(1).sub(spunta).mul(0.14)), step(-0.2, p.y)), p.z) as unknown as Vec3Node,
    buio: float(SENZA_FILO) as unknown as FloatNode,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'dettagli';
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  Object.assign(mesh.userData, dati(S));
  return {
    mesh,
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
