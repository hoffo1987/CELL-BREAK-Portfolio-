import * as THREE from 'three/webgpu';
import { abs, attribute, exp, float, fract, mix, positionLocal, pow, sin, smoothstep, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { asta, fondi, type Pezzetto, posa, sposta } from './ferramenta';
import type { Officina } from './officina';

const { cos, PI, sin: seno } = Math;

/** Un punto dei camini di «isolato_lampione», nel mondo: tra l'uno e l'altro ci si stende. */
const TETTI = posa(7.9, -4.2, -7.6, 0.03, -0.62, 0.13, 0.66);
const sulTetto = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyMatrix4(TETTI);

/** Il pavimento della piazza, sotto la corona. */
const SUOLO = -4.98;
const LAMPIONI = { quanti: 8, raggio: 2.95, scala: 1.25 } as const;

/** Un lume che resta acceso nella nebbia: dove, quanto è largo il suo alone, in quale quadro si vede. */
interface Lume {
  dove: THREE.Vector3;
  largo: number;
  quadro: 'quartiere' | 'piazza';
}

/** Quello che sta tra le case: il ponte, i panni, i lumi appesi, e la piazza che la corona illumina dall'alto. */
export function creaStrade(officina: Officina, nuvole: THREE.Texture, tempo: THREE.UniformNode<'float', number>, metallo: THREE.Material) {
  const { keep } = officina;
  const lumi: Lume[] = [];
  const quartiere = new THREE.Group();
  const piazza = new THREE.Group();

  // ---------------------------------------------------------------- quartiere
  const dalPonte = posa(8.7, -3.5, -10.9, 0, -1.36, 0.05);
  const [comignoloSx, comignoloAl, comignoloDx] = [sulTetto(-1.5, 2.1, -0.3), sulTetto(0.14, 2.12, -0.35), sulTetto(1.23, 2.1, -0.16)];
  const lampadine = festone(comignoloSx, comignoloAl, 9, 0.2);
  for (const { x, y, z } of lampadine.punti) lumi.push({ dove: new THREE.Vector3(x, y, z), largo: 0.07, quadro: 'quartiere' });
  const corda = Array.from({ length: 11 }, (_, i) => appeso(comignoloAl, comignoloDx, i / 10, 0.07));
  const stendi: Pezzetto[] = corda.slice(1).map((punto, i) => [asta(corda[i]!.toArray(), punto.toArray(), 0.0032, 4), 'corda']);
  const ponticello = ponte(3.4, 2);
  for (const { x, y, z } of ponticello.lumi) lumi.push({ dove: new THREE.Vector3(x, y, z).applyMatrix4(dalPonte), largo: 0.16, quadro: 'quartiere' });
  quartiere.add(new THREE.Mesh(keep(fondi([...sposta(ponticello.pezzetti, dalPonte), ...lampadine.pezzetti, ...stendi])), metallo));
  const panni = new THREE.Mesh(keep(panniStesi(comignoloAl, comignoloDx)), keep(materiaPanni(tempo)));
  panni.frustumCulled = false;
  quartiere.add(panni);

  // ---------------------------------------------------------------- piazza
  const pietre: Pezzetto[] = [];
  const teste = Array.from({ length: LAMPIONI.quanti }, (_, i) => {
    const a = (i / LAMPIONI.quanti) * PI * 2;
    const dove = posa(cos(a) * LAMPIONI.raggio, SUOLO, seno(a) * LAMPIONI.raggio, 0, PI - a, 0, LAMPIONI.scala);
    pietre.push(...sposta(lampione(), dove));
    const lume = new THREE.Vector3(...LUME_DEL_LAMPIONE).applyMatrix4(dove);
    lumi.push({ dove: lume, largo: 0.34, quadro: 'piazza' });
    return lume;
  });
  // Da un lampione all'altro corre una fila di lampadine: vista da su è un'altra corona, più grande.
  teste.forEach((testa, i) => {
    const { pezzetti, punti } = festone(testa, teste[(i + 1) % teste.length]!, 7, 0.34, 1.7);
    pietre.push(...pezzetti);
    for (const dove of punti) lumi.push({ dove, largo: 0.11, quadro: 'piazza' });
  });
  piazza.add(new THREE.Mesh(keep(fondi(pietre)), metallo));
  const suolo = new THREE.Mesh(keep(new THREE.CircleGeometry(7.4, 64).rotateX(-PI / 2)), keep(materiaSuolo(nuvole)));
  suolo.position.y = SUOLO;
  // Dopo il mare e prima dei ciuffi: dove finiscono i ciottoli si vedono le nuvole di sotto.
  suolo.renderOrder = 0.5;
  piazza.add(suolo);

  return { quartiere, piazza, lumi };
}

/** Un punto di una corda che pende tra due altri. */
const appeso = (da: THREE.Vector3, a: THREE.Vector3, t: number, cala: number): THREE.Vector3 =>
  da.clone().lerp(a, t).setY(da.y + (a.y - da.y) * t - 4 * cala * t * (1 - t));

/** Una fila di lampadine appese: la corda, e una goccia di luce a ogni nodo. */
function festone(da: THREE.Vector3, a: THREE.Vector3, quante: number, cala: number, grandi = 1): { pezzetti: Pezzetto[]; punti: THREE.Vector3[] } {
  const passi = (quante + 1) * 2;
  const punti = Array.from({ length: passi + 1 }, (_, i) => appeso(da, a, i / passi, cala));
  const pezzetti: Pezzetto[] = punti.slice(1).map((punto, i) => [asta(punti[i]!.toArray(), punto.toArray(), 0.0032 * grandi, 4), 'corda']);
  const accese = punti.filter((_, i) => i % 2 === 0 && i > 0 && i < passi).map((punto) => punto.setY(punto.y - 0.024 * grandi));
  for (const { x, y, z } of accese) {
    pezzetti.push([new THREE.SphereGeometry(0.0135 * grandi, 8, 6), 'lume', posa(x, y, z, 0, 0, 0, 1, 1.25, 1)]);
    pezzetti.push([new THREE.CylinderGeometry(0.0055 * grandi, 0.0065 * grandi, 0.016 * grandi, 6), 'brunito', posa(x, y + 0.018 * grandi, z)]);
  }
  return { pezzetti, punti: accese };
}

/** Un ponte che scavalca le nuvole, coi parapetti e i lampioni. Asse X, piano di sopra a quota 0. */
function ponte(lungo: number, archi: number): { pezzetti: Pezzetto[]; lumi: THREE.Vector3[] } {
  const alto = 1.5;
  const sagoma = new THREE.Shape();
  const gobba = (x: number): number => 0.16 * (1 - (x / (lungo / 2)) ** 2);
  const passi = 16;
  sagoma.moveTo(-lungo / 2, -alto);
  for (let i = 0; i <= passi; i++) {
    const x = -lungo / 2 + (lungo * i) / passi;
    sagoma.lineTo(x, gobba(x));
  }
  sagoma.lineTo(lungo / 2, -alto);
  const luce = lungo / archi;
  for (let i = archi - 1; i >= 0; i--) {
    const cx = -lungo / 2 + luce * (i + 0.5);
    const r = luce * 0.39;
    sagoma.lineTo(cx + r, -alto);
    for (let k = 0; k <= 10; k++) {
      const a = (k / 10) * PI;
      sagoma.lineTo(cx + cos(a) * r, -0.62 + seno(a) * r * 0.86);
    }
    sagoma.lineTo(cx - r, -alto);
  }
  const pezzetti: Pezzetto[] = [[new THREE.ExtrudeGeometry(sagoma, { depth: 0.46, bevelEnabled: false }).translate(0, 0, -0.23), 'sasso']];
  const conci = Math.round(lungo / 0.17);
  for (const z of [-0.22, 0.22]) {
    for (let i = 0; i < conci; i++) {
      const x = -lungo / 2 + (lungo * (i + 0.5)) / conci;
      const caso = seno(i * 12.9 + z * 40) * 0.5;
      pezzetti.push([
        new THREE.BoxGeometry(lungo / conci - 0.012, 0.13 + caso * 0.02, 0.075),
        'sassoChiaro',
        posa(x, gobba(x) + 0.06, z, 0, caso * 0.09, -x * 0.02 + caso * 0.05),
      ]);
    }
    // I cunei attorno agli archi: da vicino un ponte si riconosce da lì.
    for (let arco = 0; arco < archi; arco++) {
      const cx = -lungo / 2 + luce * (arco + 0.5);
      const r = luce * 0.39 + 0.045;
      for (let k = 0; k < 13; k++) {
        const a = ((k + 0.5) / 13) * PI;
        pezzetti.push([
          new THREE.BoxGeometry(0.1, 0.125, 0.03),
          k === 6 ? 'sasso' : 'sassoChiaro',
          posa(cx + cos(a) * r, -0.62 + seno(a) * r * 0.86, z * 1.07, 0, 0, a + seno(k * 5.1) * 0.05),
        ]);
      }
    }
  }
  const lumi = [-lungo * 0.27, lungo * 0.24].map((x) => {
    const dove = posa(x, gobba(x) + 0.12, 0.22, 0, 0, x * 0.05);
    pezzetti.push(...sposta(lampione(), dove));
    return new THREE.Vector3(...LUME_DEL_LAMPIONE).applyMatrix4(dove);
  });
  return { pezzetti, lumi };
}

const LUME_DEL_LAMPIONE = [0.13, 0.56, 0] as const;
function lampione(): Pezzetto[] {
  const [x, y, z] = LUME_DEL_LAMPIONE;
  return [
    [asta([0, 0, 0], [0, 0.62, 0], 0.017, 7), 'brunito'],
    [new THREE.CylinderGeometry(0.022, 0.034, 0.05, 8), 'brunito', posa(0, 0.025, 0)],
    [asta([0, 0.6, 0], [x, 0.66, 0], 0.011, 6), 'brunito'],
    [new THREE.CylinderGeometry(0.012, 0.062, 0.05, 6), 'brunito', posa(x, 0.63, z)],
    [new THREE.CylinderGeometry(0.046, 0.032, 0.085, 6), 'lume', posa(x, y, z)],
    [new THREE.CylinderGeometry(0.036, 0.028, 0.014, 6), 'brunito', posa(x, 0.512, z)],
  ];
}

/**
 * Lenzuolo, camicia, canovaccio, calzini. `aPanno`: quanto si è in giù (0 alla molletta, 1 all'orlo), di quale panno, quanto è di traverso.
 */
function panniStesi(da: THREE.Vector3, a: THREE.Vector3): THREE.BufferGeometry {
  const PANNI = [
    { dove: 0.13, largo: 0.17, lungo: 0.27, tinta: [0.66, 0.6, 0.5], fianco: () => 1 },
    { dove: 0.38, largo: 0.19, lungo: 0.21, tinta: [0.5, 0.13, 0.12], fianco: (v: number) => (v < 0.34 ? 1 : 0.62) },
    { dove: 0.6, largo: 0.09, lungo: 0.15, tinta: [0.2, 0.3, 0.42], fianco: () => 1 },
    { dove: 0.74, largo: 0.045, lungo: 0.12, tinta: [0.6, 0.45, 0.2], fianco: (v: number) => (v > 0.72 ? 1.35 : 0.8) },
    { dove: 0.83, largo: 0.045, lungo: 0.12, tinta: [0.6, 0.45, 0.2], fianco: (v: number) => (v > 0.72 ? 1.35 : 0.8) },
  ] as const;
  const posizioni: number[] = [];
  const colori: number[] = [];
  const dati: number[] = [];
  const indici: number[] = [];
  const verso = a.clone().sub(da).setY(0).normalize();
  const [COLONNE, RIGHE] = [6, 9];
  PANNI.forEach(({ dove, largo, lungo, tinta, fianco }, quale) => {
    const primo = posizioni.length / 3;
    const cima = appeso(da, a, dove, 0.07);
    for (let j = 0; j <= RIGHE; j++) {
      for (let i = 0; i <= COLONNE; i++) {
        const u = i / COLONNE - 0.5;
        const v = j / RIGHE;
        const x = u * largo * fianco(v);
        posizioni.push(cima.x + verso.x * x, cima.y - v * lungo + (v === 0 ? 0 : seno(u * 9) * 0.004), cima.z + verso.z * x);
        colori.push(...tinta);
        dati.push(v, quale, u);
        if (i < COLONNE && j < RIGHE) {
          const k = primo + j * (COLONNE + 1) + i;
          indici.push(k, k + COLONNE + 1, k + 1, k + 1, k + COLONNE + 1, k + COLONNE + 2);
        }
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(posizioni, 3));
  geometry.setAttribute('aTinta', new THREE.Float32BufferAttribute(colori, 3));
  geometry.setAttribute('aPanno', new THREE.Float32BufferAttribute(dati, 3));
  geometry.setIndex(indici);
  geometry.computeVertexNormals();
  return geometry;
}

/** Il vento li gonfia dal basso; controluce lasciano passare la luna. */
function materiaPanni(tempo: THREE.UniformNode<'float', number>): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, side: THREE.DoubleSide });
  const dati = attribute<'vec3'>('aPanno', 'vec3');
  const fase = tempo.mul(1.7).add(dati.y.mul(1.3));
  const gonfia = sin(fase.add(dati.x.mul(2.4)).add(dati.z.mul(3))).mul(0.5).add(sin(tempo.mul(0.63).add(dati.y)).mul(0.5)).add(0.55).toVar();
  const libero = dati.x.mul(dati.x);
  m.positionNode = positionLocal.add(vec3(gonfia.mul(0.05), libero.mul(gonfia).mul(0.026), gonfia.mul(0.085)).mul(libero)) as unknown as Vec3Node;
  const pieghe = varying(sin(dati.z.mul(21).add(fase)).mul(0.13).add(gonfia.mul(0.12)).add(0.9));
  const tinta = varying(attribute<'vec3'>('aTinta', 'vec3'));
  m.colorNode = vec4(tinta.mul(pieghe), 1);
  m.emissiveNode = tinta.mul(pieghe).mul(vec3(0.16, 0.22, 0.26)) as unknown as Vec3Node;
  return m;
}

/** Ciottoli in cerchio come i denti della corona, lucidi dove passano i piedi; attorno a ogni lampione una pozza di luce. */
function materiaSuolo(nuvole: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true });
  const p = positionLocal.xz;
  const r = p.length().toVar();
  const giro = p.y.atan(p.x).div(PI * 2).add(0.5).toVar();
  const FILA = 0.115;
  const fila = r.div(FILA).floor().toVar();
  const quanti = fila.mul(4.6).floor().max(5).toVar();
  const lungo = giro.mul(quanti).add(fila.mul(0.37)).toVar();
  const q = abs(vec2(fract(lungo), fract(r.div(FILA))).sub(0.5));
  const sasso = smoothstep(0.5, 0.36, q.x.max(q.y)).toVar();
  const caso = fract(sin(fila.mul(12.9898).add(lungo.floor().mod(quanti).mul(78.233))).mul(4375.85)).toVar();
  const grande = texture(nuvole, p.mul(0.21)).toVar();
  // L'orlo se lo mangia la nebbia, a lingue.
  m.opacityNode = smoothstep(7.2, 5.3, r.add(grande.r.sub(0.5).mul(2.6))) as unknown as FloatNode;
  // Due cerchi chiari e ventiquattro raggi, come le tacche: la piazza è il quadrante della corona.
  const raggi = smoothstep(0.035, 0.02, abs(fract(giro.mul(24)).sub(0.5)).mul(r).mul(0.26)).mul(smoothstep(1.7, 1.75, r)).mul(smoothstep(2.48, 2.43, r));
  const cerchi = smoothstep(0.06, 0.045, abs(r.sub(1.62))).max(smoothstep(0.075, 0.06, abs(r.sub(2.56))));
  const chiaro = raggi.max(cerchi).toVar();
  const base = mix(vec3(0.065, 0.085, 0.1), vec3(0.17, 0.2, 0.21), caso.mul(0.55).add(grande.r.mul(0.45)));
  m.colorNode = vec4(mix(vec3(0.02, 0.03, 0.036), mix(base, vec3(0.42, 0.4, 0.34), chiaro.mul(0.75)), sasso), 1);
  m.roughnessNode = float(0.92).sub(grande.b.mul(0.42)) as unknown as FloatNode;
  const lobo = pow(giro.mul(LAMPIONI.quanti * PI * 2).cos().mul(0.5).add(0.5), 5);
  const pozza = exp(r.sub(LAMPIONI.raggio - 0.15).div(0.52).pow(2).negate()).mul(lobo);
  const dalleCase = exp(r.sub(3.55).div(0.5).pow(2).negate()).mul(0.16);
  // La corona è un lampadario: in mezzo alla piazza ne arriva il chiarore.
  const dallaCorona = exp(r.mul(r).mul(-0.16)).mul(0.13);
  const chiarore = pozza.mul(0.75).add(dalleCase).add(dallaCorona);
  m.emissiveNode = vec3(1, 0.5, 0.17).mul(chiarore).mul(sasso.mul(0.7).add(0.12)).mul(caso.mul(0.5).add(0.5)) as unknown as Vec3Node;
  return m;
}
