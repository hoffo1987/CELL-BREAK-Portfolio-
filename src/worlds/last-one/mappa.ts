import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { atan, attribute, Discard, dot, float, floor, Fn, fract, length, log2, min, positionWorld, sin, step, uniform, varying, vec2, vec4 } from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import { clamp } from '../../engine/physics';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { blocchi, type Faccia, geometria, ORLO, type P3, quota, S } from './isola';
import { sorte } from './lastre';

/**
 * «Stesso seme»: vista dall'alto l'isola è una carta geografica. Attorno, il mare a linee di costa; sopra, la partita già scritta:
 * i giri di chi cade finiscono con una croce, l'ultimo arriva in cima. Poi si cancella tutto e si ridisegna identico: stesso seme, stesso finale.
 */

/** I giri, dal lume di partenza alla fine, nelle misure del gioco. L'ultimo è di chi vince. */
const GIRI: readonly (readonly (readonly [number, number])[])[] = [
  [[8.1, 3.4], [6.4, 2.7], [5.3, 1.2], [4.1, 0.5], [2.9, -0.9]],
  [[-8.2, 2.6], [-6.4, 1.7], [-4.6, 0.4], [-3.4, -0.4], [-1.9, 0.9]],
  [[-5.6, 6.1], [-4.4, 5.6], [-2.5, 6], [-1.2, 4.4], [-2.4, 2.9]],
  [[5.9, 6.4], [4.6, 5.5], [3.6, 3.9], [5.4, 3.2], [7, 1.1]],
  [[-3.4, 7.6], [-0.9, 7.2], [1.2, 6.5], [2.2, 4.9], [1.5, 3.1], [2.4, 1.7], [0.9, 0.5]],
];
const TEMPI = { disegna: 5.4, resta: 2.4 };
const MARE = -1.05;
/** Da quanto sotto risalgono i blocchi caduti, nelle misure del gioco: più giù l'oggetto non li disegna. */
const FONDO = 22;

export type Mappa = ReturnType<typeof preparaMappa>;

export function preparaMappa(rig: ArtifactRig, reducedMotion: boolean) {
  const group = new THREE.Group();
  const isola = rig.parts.find((part) => part.id === 'isola')!.object.children[0]!;
  /** I blocchi e il posto di ognuno, che non è quello in cui sono quando la partita è finita. */
  const rocce = blocchi().map(({ perno }, i) => ({ gruppo: rig.root.getObjectByName(`blocco-${i}`)!, posto: new THREE.Vector3(...perno) }));

  // ---------------------------------------------------------------- mare
  const arriva = uniform(0);
  const piano = new THREE.PlaneGeometry(26, 26).rotateX(-Math.PI / 2).translate(0, MARE, 0);
  const acqua = new THREE.MeshBasicNodeMaterial();
  acqua.outputNode = Fn(() => {
    const p = positionWorld.xz.sub(vec2(0, 0.02)).toVar();
    // Distanza dalla costa: il più vicino dei tredici lati.
    const coste = ORLO.map(([ax, az], i) => {
      const [bx, bz] = ORLO[(i + 1) % ORLO.length]!;
      const lato = vec2((bx! - ax!) * S, (bz! - az!) * S);
      const da = p.sub(vec2(ax! * S, az! * S));
      return length(da.sub(lato.mul(dot(da, lato).div(((bx! - ax!) ** 2 + (bz! - az!) ** 2) * S * S).clamp(0, 1)))) as unknown as FloatNode;
    });
    const d = coste.reduce((a, b) => min(a, b) as unknown as FloatNode).toVar();
    const angolo = atan(p.x, p.y).toVar();
    const mosso = sin(angolo.mul(9)).mul(0.5).add(sin(angolo.mul(23).add(d.mul(3))).mul(0.3));
    const strappo = mosso.mul(0.12).add(sin(angolo.mul(61)).mul(0.05));
    Discard(d.greaterThan(arriva.add(strappo.mul(arriva))));
    // Linee di costa: fitte a riva, poi sempre più rade e più sottili.
    const fuga = log2(d.mul(3.1).add(1)).mul(4.2).add(mosso.mul(d).mul(0.16)).toVar();
    const quale = floor(fuga).toVar();
    const pezzo = floor(angolo.mul(quale.mul(2.4).add(7)).add(sorte(quale as unknown as FloatNode).mul(9)));
    const intera = step(quale.mul(0.055), sorte(pezzo.add(quale.mul(17)) as unknown as FloatNode));
    const linea = step(fract(fuga), float(0.46).sub(quale.mul(0.026)).max(0.12)).mul(intera).toVar();
    // Il fronte che avanza lascia un orlo di carta.
    const schiuma = step(arriva.sub(0.07), d.sub(strappo.mul(arriva)));
    const bianca = step(quale, 1.5).max(schiuma);
    return vec4(float(1).sub(linea.max(schiuma)), linea.mul(float(1).sub(bianca)), 0, 0.31);
  })() as unknown as Vec4Node;
  const mare = new THREE.Mesh(piano, acqua);

  // ---------------------------------------------------------------- giri
  const pezzi: THREE.BufferGeometry[] = [];
  /** Facce con addosso l'ora in cui compaiono, da 0 a 1, e quanto nero e quanta tinta portano. */
  const segnata = (facce: Faccia[], quando: number, nero: number, tinta: number): THREE.BufferGeometry => {
    const g = geometria(facce);
    g.deleteAttribute('uv');
    const n = g.getAttribute('position').count;
    return g.setAttribute('segno', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, k) => [quando, nero, tinta][k % 3]!), 3));
  };
  const alto = (x: number, z: number): number => Math.max(quota(x, z), quota(x + 0.2, z), quota(x, z + 0.2), quota(x - 0.2, z));
  /** Un colpo dritto da `a` a `b`, con le punte tagliate di sbieco; sotto, lo stesso più grande, di carta o di nero. */
  const colpo = (ax: number, az: number, bx: number, bz: number, largo: number, quando: number, isUltimo: boolean): void => {
    const l = Math.hypot(bx - ax, bz - az) || 1;
    const [ux, uz] = [(bx - ax) / l, (bz - az) / l];
    const [ya, yb] = [alto(ax, az), alto(bx, bz)];
    const forma = (w: number, e: number, su: number): Faccia => ([[ax, ya, az, -1, 1], [ax, ya, az, -1.35, -1], [bx, yb, bz, 1, -1], [bx, yb, bz, 1.35, 1]] as const)
      .map(([x, y, z, lungo, lato]): P3 => [x + ux * e * lungo - uz * w * lato, y + su, z + uz * e * lungo + ux * w * lato]);
    pezzi.push(segnata([forma(largo + 0.11, 0.15, 0.08)], quando, isUltimo ? 1 : 0, 0));
    pezzi.push(segnata([forma(largo, 0.03, 0.12)], quando, isUltimo ? 0 : 1, isUltimo ? 1 : 0));
  };
  GIRI.forEach((giro, chi) => {
    const isUltimo = chi === GIRI.length - 1;
    const curva = new THREE.CatmullRomCurve3(giro.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const lunga = curva.getLength();
    const quanti = Math.round(lunga / 0.98);
    // Cadono uno dopo l'altro; chi vince è l'ultimo a finire di camminare.
    const fine = isUltimo ? 1 : 0.42 + chi * 0.13;
    const [da, a] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let n = 0; n < quanti; n++) {
      curva.getPointAt((n + 0.12) / quanti, da);
      curva.getPointAt((n + 0.72) / quanti, a);
      colpo(da.x, da.z, a.x, a.z, isUltimo ? 0.17 : 0.13, (n / quanti) * fine, isUltimo);
    }
    const [x, z] = giro.at(-1)!;
    if (!isUltimo) for (const lato of [1, -1]) colpo(x - 0.52, z - 0.52 * lato, x + 0.52, z + 0.52 * lato, 0.2, fine, false);
    // Un cerchietto dove ognuno è partito.
    const [px, pz] = giro[0]!;
    for (let k = 0; k < 6; k++) {
      const [q, p] = [(k / 6) * Math.PI * 2, ((k + 1) / 6) * Math.PI * 2];
      colpo(px + Math.sin(q) * 0.36, pz + Math.cos(q) * 0.36, px + Math.sin(p) * 0.36, pz + Math.cos(p) * 0.36, isUltimo ? 0.11 : 0.09, 0, isUltimo);
    }
  });
  const segni = mergeGeometries(pezzi);
  for (const pezzo of pezzi) pezzo.dispose();
  const avanza = uniform(0);
  const bulino = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const segno = varying(attribute<'vec3'>('segno', 'vec3')) as unknown as Vec3Node;
  bulino.outputNode = Fn(() => {
    Discard(segno.x.greaterThan(avanza));
    return vec4(segno.y, segno.z, 0, 0.35);
  })() as unknown as Vec4Node;
  const giri = new THREE.Mesh(segni, bulino);
  giri.matrixAutoUpdate = giri.matrixWorldAutoUpdate = false;
  giri.matrixWorld = isola.matrixWorld;

  // ---------------------------------------------------------------- rosa dei venti
  /** Le sue facce con quanto nero e quanta tinta: un tondo pulito tra le linee del mare, le punte, la ghiera. */
  const rosa: [Faccia[], number, number][] = [[[], 1, 0], [[], 0, 0], [[], 0, 1]];
  const sulTondo = (raggio: number, a: number, y: number): P3 => [Math.sin(a) * raggio, y, Math.cos(a) * raggio];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const l = k % 2 ? 0.2 : 0.4;
    rosa[0]![0].push([[0, 0, 0], sulTondo(0.6, a - 0.393, 0), sulTondo(0.6, a, 0), sulTondo(0.6, a + 0.393, 0)]);
    // Ogni punta è metà carta e metà tinta, come le rose vere: si capisce da che parte prende luce.
    rosa[1]![0].push([[0, 0.02, 0], sulTondo(0.11, a - 0.393, 0.02), sulTondo(l, a, 0.02)]);
    rosa[2]![0].push([[0, 0.02, 0], sulTondo(l, a, 0.02), sulTondo(0.11, a + 0.393, 0.02)]);
  }
  for (let k = 0; k < 24; k++) {
    const [da, a] = [(k / 24) * Math.PI * 2, ((k + 0.6) / 24) * Math.PI * 2];
    rosa[1]![0].push([sulTondo(0.47, da, 0.02), sulTondo(0.51, da, 0.02), sulTondo(0.51, a, 0.02), sulTondo(0.47, a, 0.02)]);
  }
  const facce = rosa.map(([gruppo, nero, tinta]) => segnata(gruppo, 0, nero, tinta));
  const tonda = mergeGeometries(facce).rotateY(0.21).translate(1.5, MARE + 0.02, 1.85);
  for (const g of facce) g.dispose();
  const bussola = new THREE.Mesh(tonda, bulino);

  group.add(mare, giri, bussola);
  for (const mesh of [mare, giri, bussola]) mesh.frustumCulled = false;
  group.visible = false;
  const meta = new THREE.Vector3();
  let ora = 0;
  return {
    group,
    update(dt: number, w: number): void {
      group.visible = w > 0.02;
      if (!group.visible) {
        ora = 0;
        return;
      }
      const q = Math.max(0, (w - 0.12) / 0.88);
      arriva.value = q * q * 9;
      // La carta racconta la partita intera: i blocchi già caduti risalgono dal mare e restano finché la si legge. L'oggetto li rimette dov'erano da sé.
      const giu = FONDO * (1 - q) ** 2;
      for (let i = 0; i < rocce.length; i++) {
        const { gruppo, posto } = rocce[i]!;
        const { x, z } = gruppo.rotation;
        const caduto = clamp((posto.y - gruppo.position.y - 1.5) / 2.5, 0, 1);
        if (caduto === 0) continue;
        gruppo.position.lerp(meta.copy(posto).setY(posto.y - giu), caduto);
        gruppo.rotation.set(x * (1 - caduto), 0, z * (1 - caduto) + giu * (i % 2 ? 0.03 : -0.03));
        gruppo.scale.setScalar(1);
      }
      bussola.visible = w > 0.75;
      if (w > 0.6) ora += dt;
      const giro = ora % (TEMPI.disegna + TEMPI.resta);
      avanza.value = reducedMotion ? 2 : giro / TEMPI.disegna;
    },
    dispose(): void {
      for (const geometry of [piano, segni, tonda]) geometry.dispose();
      for (const material of [acqua, bulino]) material.dispose();
    },
  };
}
