import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cross, fwidth, mix, normalView, positionLocal, positionView, positionViewDirection, pow, sign, smoothstep, step, texture, varying,
  vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';

/**
 * Ottone, ferro brunito, legno, pietra: tutto quello che si costruisce qui, senza modelli, è fuso in poche geometrie
 * con la materia scritta nei vertici. Un solo materiale le disegna tutte.
 */
type Tinta = readonly [r: number, g: number, b: number, metallo: number, ruvida: number, luce: number];
const TINTE = {
  ottone: [0.68, 0.42, 0.15, 0.95, 0.34, 0],
  ottoneVecchio: [0.36, 0.22, 0.09, 0.85, 0.52, 0],
  oro: [1, 0.66, 0.22, 1, 0.2, 0.05],
  acciaio: [0.5, 0.54, 0.6, 1, 0.28, 0],
  brunito: [0.09, 0.12, 0.2, 0.9, 0.34, 0],
  legno: [0.13, 0.055, 0.035, 0, 0.72, 0],
  asse: [0.2, 0.095, 0.05, 0, 0.8, 0],
  vino: [0.17, 0.022, 0.035, 0, 0.6, 0],
  sasso: [0.16, 0.2, 0.22, 0, 0.94, 0],
  sassoChiaro: [0.26, 0.3, 0.31, 0, 0.92, 0],
  corda: [0.34, 0.25, 0.13, 0, 0.95, 0],
  panno: [0.62, 0.5, 0.34, 0, 0.95, 0],
  pannoBlu: [0.075, 0.12, 0.26, 0, 0.95, 0],
  rubino: [0.5, 0.012, 0.04, 0.1, 0.1, 0.35],
  lume: [1, 0.52, 0.17, 0, 0.6, 4.2],
  goccia: [1, 0.56, 0.2, 0, 0.18, 1.5],
  // Quello che c'è in casa di chi abita la pietra.
  ghisa: [0.045, 0.043, 0.05, 0.7, 0.5, 0],
  noce: [0.17, 0.068, 0.03, 0, 0.55, 0],
  miele: [0.42, 0.19, 0.07, 0, 0.5, 0],
  abete: [0.27, 0.148, 0.082, 0, 0.7, 0],
  salvia: [0.17, 0.215, 0.15, 0, 0.9, 0],
  latte: [0.66, 0.56, 0.41, 0, 0.5, 0],
  smalto: [0.03, 0.115, 0.13, 0, 0.16, 0],
  lana: [0.25, 0.017, 0.024, 0, 0.95, 0],
  lanaBlu: [0.05, 0.075, 0.24, 0, 0.95, 0],
  paralume: [1, 0.62, 0.27, 0, 0.6, 0.85],
  lunetta: [1, 0.5, 0.13, 0, 0.4, 0.42],
} as const satisfies Record<string, Tinta>;

/** Le superfici che da vicino hanno un disegno loro: il numero dice al materiale di casa quale. */
export const TRAME = { liscia: 0, legno: 1, maglia: 2, gomitolo: 3, parato: 4, fuoco: 5, treccia: 6 } as const;
/** La trama e la direzione della fibra, nelle misure del pezzetto prima di metterlo in posa. */
type Trama = readonly [tipo: keyof typeof TRAME, x?: number, y?: number, z?: number];

export type Pezzetto = readonly [geometry: THREE.BufferGeometry, tinta: keyof typeof TINTE, posa?: THREE.Matrix4, trama?: Trama];

export function posa(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

/** Fonde i pezzetti e scrive in ogni vertice di che materia è. Le geometrie di partenza si consumano qui. `conTrama`: anche `aTrama`, per il materiale di casa. */
export function fondi(pezzetti: readonly Pezzetto[], conTrama = false): THREE.BufferGeometry {
  const pronti = pezzetti.map(([da, tinta, dove, trama], quale) => {
    const solido = da.index ? da.toNonIndexed() : da.clone();
    for (const nome of Object.keys(solido.attributes)) if (nome !== 'position' && nome !== 'normal') solido.deleteAttribute(nome);
    if (dove) solido.applyMatrix4(dove);
    const [r, g, b, metallo, ruvida, luce] = TINTE[tinta];
    const quanti = solido.getAttribute('position').count;
    const colore = new Float32Array(quanti * 3);
    const materia = new Float32Array(quanti * 3);
    for (let i = 0; i < quanti; i++) {
      colore.set([r, g, b], i * 3);
      materia.set([metallo, ruvida, luce], i * 3);
    }
    solido.setAttribute('aTinta', new THREE.BufferAttribute(colore, 3));
    solido.setAttribute('aMateria', new THREE.BufferAttribute(materia, 3));
    if (conTrama) {
      const [tipo, x = 0, y = 0, z = 0] = trama ?? (['liscia'] as const);
      const fibra = new THREE.Vector3(x, y, z);
      if (dove && fibra.lengthSq() > 0) fibra.transformDirection(dove);
      // Dopo la virgola un numero diverso per ogni pezzetto: due assi vicine non hanno mai la stessa vena.
      const segno = TRAME[tipo] + 0.05 + ((quale * 0.618) % 1) * 0.9;
      const fibre = new Float32Array(quanti * 4);
      for (let i = 0; i < quanti; i++) fibre.set([fibra.x, fibra.y, fibra.z, segno], i * 4);
      solido.setAttribute('aTrama', new THREE.BufferAttribute(fibre, 4));
    }
    return solido;
  });
  const fusi = mergeGeometries(pronti);
  for (const [da] of pezzetti) da.dispose();
  for (const uno of pronti) uno.dispose();
  return fusi;
}

/** Usata e mai lucidata: nei punti bassi c'è nero di fumo, dove passa la mano il metallo è vivo. */
export function creaMetallo(nuvole: THREE.Texture, accende?: Vec3Node): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  const tinta = varying(attribute<'vec3'>('aTinta', 'vec3'));
  const materia = varying(attribute<'vec3'>('aMateria', 'vec3'));
  const p = positionLocal;
  const sporco = texture(nuvole, vec2(p.x.add(p.y.mul(0.6)), p.z.sub(p.y.mul(0.8))).mul(0.7)).toVar();
  const isMetallo = step(0.5, materia.x).toVar();
  // Il legno ha la vena lunga. L'ottone no: è liscio, con macchie larghe dove si è ossidato e un'ombra dove lo straccio non arriva.
  const vena = texture(nuvole, vec2(p.x.add(p.z).mul(4.3), p.y.add(p.x.mul(0.22)).mul(0.6))).r;
  const ossido = texture(nuvole, vec2(p.x.sub(p.y.mul(0.9)), p.z.add(p.y.mul(0.5))).mul(1.9).add(0.37)).b;
  const consumo = smoothstep(0.25, 0.8, mix(sporco.r.mul(0.6).add(vena.mul(0.4)), sporco.r.mul(0.5).add(ossido.mul(0.5)), isMetallo)).toVar();
  m.colorNode = vec4(tinta.mul(mix(mix(0.5, 0.66, isMetallo), 1.12, consumo)), 1);
  m.metalnessNode = materia.x as unknown as FloatNode;
  const ruvida = materia.y.add(vena.sub(0.6).mul(isMetallo.oneMinus()).mul(0.26));
  m.roughnessNode = ruvida.sub(consumo.sub(0.5).mul(mix(0.16, 0.24, isMetallo))).clamp(0.12, 1) as unknown as FloatNode;
  // Il vetro acceso è chiaro in mezzo e ambra sull'orlo.
  const fronte = normalView.dot(positionViewDirection).clamp(0, 1).toVar();
  const luce = tinta.mul(fronte.mul(fronte).mul(0.85).add(0.35)).add(vec3(0.5, 0.42, 0.26).mul(pow(fronte, 7))).mul(materia.z);
  m.emissiveNode = (accende ? luce.add(accende) : luce) as unknown as Vec3Node;
  return m;
}

/** Un disegno che si ripete si spegne quando sta per diventare più piccolo di un pixel: da lontano sfarfallerebbe. */
export const distinta = (passo: THREE.Node<'float'>): FloatNode => smoothstep(0.55, 0.2, fwidth(passo)) as unknown as FloatNode;

/**
 * Un rilievo senza una mappa fatta apposta. `alto` dà l'altezza di un punto, nelle misure del pezzo,
 * e deve leggere una texture con le sue mipmap: così da lontano si spegne da solo.
 */
export function rilievo(alto: (p: Vec3Node) => FloatNode, quanto: number): Vec3Node {
  const p = positionLocal;
  const qui = alto(p as unknown as Vec3Node).toVar();
  // Quanto cambia l'altezza da un pixel a quello accanto, e a quello sotto.
  const lungoX = alto(p.add(p.dFdx()) as unknown as Vec3Node).sub(qui);
  const lungoY = alto(p.add(p.dFdy()) as unknown as Vec3Node).sub(qui);
  const [dx, dy] = [positionView.dFdx(), positionView.dFdy()];
  const [r1, r2] = [cross(dy, normalView), cross(normalView, dx)];
  const area = dx.dot(r1).toVar();
  return abs(area).mul(normalView).sub(sign(area).mul(r1.mul(lungoX).add(r2.mul(lungoY))).mul(quanto)).normalize() as unknown as Vec3Node;
}

const TAU = Math.PI * 2;

/** Una tavola, una barra, una piastra: con gli orli smussati, che prendono la luce. */
export const tavola = (x: number, y: number, z: number, tondo = 0.004, passi = 1): THREE.BufferGeometry => new RoundedBoxGeometry(x, y, z, passi, tondo);

/** Una ruota dentata, asse Z. `razze`: quanti raggi tra il mozzo e la corona; 0 = piena. */
export function ruotaDentata(raggio: number, denti: number, spessore: number, razze = 0, dente = raggio * 0.11): THREE.BufferGeometry {
  const fondo = raggio - dente;
  const sagoma = new THREE.Shape();
  for (let i = 0; i < denti; i++) {
    for (const [k, r] of [[0.02, fondo], [0.2, raggio], [0.46, raggio], [0.64, fondo]] as const) {
      const a = ((i + k) / denti) * TAU;
      if (i === 0 && k === 0.02) sagoma.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else sagoma.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
  }
  const mozzo = fondo * 0.3;
  const orlo = fondo * 0.8;
  for (let i = 0; i < razze; i++) {
    const [da, a] = [((i + 0.12) / razze) * TAU, ((i + 0.88) / razze) * TAU];
    const buco = new THREE.Path();
    buco.moveTo(Math.cos(da) * orlo, Math.sin(da) * orlo);
    buco.absarc(0, 0, orlo, da, a, false);
    buco.absarc(0, 0, mozzo, a - 0.12, da + 0.12, true);
    sagoma.holes.push(buco);
  }
  const orloVivo = Math.min(spessore * 0.2, 0.006);
  const taglio = { depth: spessore - orloVivo * 2, bevelSize: orloVivo, bevelThickness: orloVivo, bevelSegments: 1, curveSegments: 5 };
  return new THREE.ExtrudeGeometry(sagoma, taglio).translate(0, 0, orloVivo - spessore / 2);
}

/** Un'asta tonda tra due punti. */
export function asta(da: THREE.Vector3Tuple, a: THREE.Vector3Tuple, raggio: number, lati = 8): THREE.BufferGeometry {
  const inizio = new THREE.Vector3(...da);
  const verso = new THREE.Vector3(...a).sub(inizio);
  const lunga = verso.length();
  return new THREE.CylinderGeometry(raggio, raggio, lunga, lati)
    .translate(0, lunga / 2, 0)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), verso.normalize()))
    .translate(...da);
}

/** Una vite a testa tonda, asse Y, col taglio. */
export function vite(raggio: number): Pezzetto[] {
  return [
    [new THREE.CylinderGeometry(raggio * 0.86, raggio, raggio * 0.6, 12), 'acciaio'],
    [new THREE.BoxGeometry(raggio * 1.5, raggio * 0.1, raggio * 0.22).translate(0, raggio * 0.31, 0), 'brunito'],
  ];
}

/** Gli stessi pezzetti, spostati tutti insieme. */
export const sposta = (pezzetti: readonly Pezzetto[], dove: THREE.Matrix4): Pezzetto[] =>
  pezzetti.map(([g, tinta, suo, trama]) => [g, tinta, suo ? dove.clone().multiply(suo) : dove, trama]);
