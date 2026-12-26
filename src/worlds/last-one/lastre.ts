import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cross,
  distance,
  dot,
  exp2,
  float,
  floor,
  Fn,
  fract,
  log2,
  max,
  mix,
  modelWorldMatrix,
  normalize,
  normalView,
  normalWorld,
  output,
  positionLocal,
  positionView,
  positionWorld,
  select,
  sin,
  smoothstep,
  step,
  transformNormalToView,
  uniform,
  uniformArray,
  userData,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import { writeCelAttribute } from '../../engine/celPipeline';
import type { SlotName } from '../../engine/palette';
import { slotInputs, slotValue } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { S, SOLE } from './isola';

/**
 * Le due lastre. Ogni materiale del mondo scrive qui: `x` è il nero, `y` la tinta, `z` dice dove il nero è pieno, `w` di chi è il pixel.
 * Un tono va da 0 a 4: 0 nero, 2 tinta piena, 4 carta. In mezzo si scava, da 0 a 2 nel nero e da 2 a 4 nella tinta.
 */

type Mat4Node = THREE.Node<'mat4'>;

/** Larghezza di un solco, in pixel di uno schermo alto 800. */
export const LARGO = 7;
/** I solchi cambiano misura a gradini: scorrere mentre la camera si avvicina li farebbe sembrare acqua. */
const GRADINO = Math.log2(1.3);

const LUCE = { chalk: 4, secondary: 4, steel: 4, tint1: 2, tint2: 4, tint3: 1.1, glow: 4, board: 2 } as const;
const OMBRA = { chalk: 2, secondary: 2, steel: 2, tint1: 0.8, tint2: 2, tint3: 0.35, glow: 4, board: 0.5 } as const;
/** Serve solo a leggere pezzo, luce propria e puntatore: i colori vengono dalla tavolozza dell'arena. */
const MUTA = {
  body: '#000000', chalk: '#000000', accent: '#000000', secondary: '#000000', steel: '#000000', gunmetal: '#000000', rubber: '#000000', copper: '#000000',
  tint1: '#000000', tint2: '#000000', tint3: '#000000', glow: '#000000', signal: '#000000', glass: '#000000', cream: '#000000', board: '#000000',
};

export const sorte = (cella: FloatNode): FloatNode => fract(sin(cella.mul(12.9898)).mul(43758.5453)) as unknown as FloatNode;

export interface Colpi {
  /** 0 al centro del solco, 1 sulla cresta. */
  solco: FloatNode;
  /** Un numero diverso per ogni colpo. */
  caso: FloatNode;
}

/**
 * Colpi di sgorbia: strisce affiancate lungo `lungo`, a punta in cima e in fondo.
 * Dove il colpo finisce resta una scheggia in rilievo, come sul linoleum vero. Va usata dentro una `Fn`.
 */
export function solchi(largo: FloatNode, lungo: FloatNode): Colpi {
  const u = largo.add(sin(lungo.mul(4).add(largo.mul(0.35))).mul(0.18)).toVar();
  const fila = floor(u) as unknown as FloatNode;
  const l = lungo.add(sorte(fila)).toVar();
  const punta = fract(l).mul(2).sub(1);
  return {
    solco: abs(fract(u).sub(0.5)).mul(2).div(float(1.02).sub(punta.mul(punta))).min(1) as unknown as FloatNode,
    caso: sorte(fila.mul(3.17).add(floor(l).mul(7.31)) as unknown as FloatNode),
  };
}

/** Un tono e un disegno di solchi diventano due lastre. `morbido` è circa un pixel, in frazioni di solco. */
export function incidi(tono: FloatNode, solco: FloatNode, morbido: FloatNode): Vec4Node {
  const taglia = (v: FloatNode): FloatNode => {
    const soglia = v.clamp(0, 1).mul(morbido.mul(2).add(1));
    return smoothstep(soglia.sub(morbido.mul(2)), soglia, solco) as unknown as FloatNode;
  };
  const nero = taglia(tono.mul(0.5) as unknown as FloatNode);
  const tinta = taglia(tono.mul(0.5).sub(1) as unknown as FloatNode).mul(step(0.05, tono));
  return vec4(nero, tinta, step(tono, 0.05), 0) as unknown as Vec4Node;
}

export interface Materia {
  /** Cambia il tono prima dell'incisione. `luce` vale 0 o 1. */
  ritocca?: (tono: FloatNode, luce: FloatNode) => FloatNode;
  /** Posizione locale, per ciò che si muove da solo. */
  posizione?: Vec3Node;
  /** Una mesh sola che porta tante cose: la matrice mondo di ciascuna. La mesh resta ferma nell'origine. */
  segue?: Mat4Node;
  /** Passo dei solchi in unità mondo. Di norma lo decide la distanza dell'oggetto. */
  passo?: FloatNode;
  /** Dove affonda quando si fa buio: di norma nero con il filo di carta attorno; `SENZA_FILO` per ciò che è troppo minuto. */
  buio?: FloatNode;
}

/** Nero su cui la passata finale non scava il filo tra un pezzo e l'altro. */
export const SENZA_FILO = 0.065;

export type Lastre = ReturnType<typeof preparaLastre>;

export function preparaLastre() {
  const u = {
    /** Pixel per unità mondo a distanza 1. */
    focale: uniform(900),
    /** Pixel veri per ogni pixel di uno schermo alto 800. */
    grande: uniform(1),
    sole: uniform(new THREE.Vector3(...SOLE).normalize()),
    /** Quanto l'ombra scende verso il nero: controluce restano le sagome. */
    controluce: uniform(0),
    /** 1 = resta tinto solo il pezzo che si sta nominando. */
    tenebra: uniform(0),
    /** 1 = nel buio perdono il filo anche le cose di contorno: si sta contando, e il resto non deve distrarre. */
    spoglio: uniform(0),
    /** Guardando da sotto: una luce radente, sempre da destra di chi guarda, dà a ogni masso un fianco di tinta e lascia nero il resto. */
    radente: uniform(0),
  };
  const s = slotInputs(MUTA);
  const inLuce = slotValue(LUCE, 0);
  const inOmbra = slotValue(OMBRA, 0);
  const diSpalle = slotValue({ rubber: 1 }, 0);
  const stoffa = slotValue({ accent: 1 }, 0);
  const fiamma = slotValue({ glow: 1 }, 0);
  const daUtente = (nome: string): FloatNode => userData(nome, 'float') as unknown as FloatNode;
  /** Dove due neri si toccano la passata finale scava una riga: le basta un numero diverso per ogni pezzo. */
  const pezzo = s.partId.x.mul(4).add(s.partId.y.mul(3)).add(inLuce.mul(0.31));

  /** Passo dei solchi, in unità mondo, per una cosa lontana `d`: sullo schermo è sempre qualche pixel. */
  const passoA = (d: FloatNode): FloatNode => exp2(floor(log2(d.mul(LARGO).mul(u.grande).div(u.focale)).div(GRADINO).add(0.5)).mul(GRADINO)) as unknown as FloatNode;
  /** 0 da lontano, 1 da quando un'unità del gioco è larga almeno `da` pixel: da lì in poi le cose piccole si possono lavorare, prima sono sagome. */
  const daVicino = (d: FloatNode, da = 46): FloatNode => smoothstep(da, da * 1.2, u.focale.mul(S).div(u.grande).div(d)) as unknown as FloatNode;
  /** Quanto è morbido il bordo di un solco largo `passo` alla distanza del frammento. */
  const morbidoPer = (passo: FloatNode): FloatNode => positionView.z.negate().mul(0.9).div(passo.mul(u.focale)).clamp(0.03, 0.5) as unknown as FloatNode;

  function materia({ ritocca, posizione, segue, passo, buio }: Materia = {}): THREE.MeshLambertNodeMaterial {
    // Bianco puro sotto un sole di forza pi greco: in uscita resta solo quanto la faccia guarda la luce, ombre comprese.
    const material = new THREE.MeshLambertNodeMaterial({ color: '#ffffff' });
    const locale = posizione ?? (positionLocal as unknown as Vec3Node);
    if (segue) {
      material.positionNode = segue.mul(vec4(locale, 1)).xyz as unknown as Vec3Node;
      material.normalNode = transformNormalToView(varying(normalize(segue.mul(vec4(attribute<'vec3'>('normal', 'vec3'), 0)).xyz)));
    } else if (posizione) material.positionNode = posizione;
    const origine = (segue ?? (modelWorldMatrix as unknown as Mat4Node)).mul(vec4(0, 0, 0, 1)).xyz;
    const largo = varying(passo ?? passoA(distance(cameraPosition, origine) as unknown as FloatNode)) as unknown as FloatNode;
    const misura = daUtente('misura');
    material.outputNode = Fn(() => {
      const d = dot(normalWorld, u.sole).toVar();
      const luce = step(0.5, output.r.div(max(d, 0.02))).mul(step(0.02, d)).toVar();
      // I solchi scendono lungo ogni faccia, nelle misure dell'oggetto: girandolo restano al loro posto.
      const n = attribute<'vec3'>('normal', 'vec3').toVar();
      const p = attribute<'vec3'>('position', 'vec3').mul(misura).div(largo);
      const t = normalize(mix(vec3(n.z, 0, n.x.negate()), vec3(0.93, 0, 0.36), step(0.9, abs(n.y)))).toVar();
      const { solco, caso } = solchi(dot(p, t) as unknown as FloatNode, dot(p, cross(n, t)).div(11) as unknown as FloatNode);

      const tono = mix(inOmbra.mul(float(1).sub(u.controluce.max(u.radente).mul(0.8))), inLuce, luce).toVar();
      // Facce vicine dello stesso materiale non hanno mai lo stesso tono.
      tono.assign(tono.add(sin(dot(n, vec3(9, 5, 13))).mul(0.3).mul(step(0.3, tono)).mul(step(tono, 1.9))));
      // Nessun solco è largo come il vicino, e dove si è pulito resta qualche cresta che ha preso l'inchiostro.
      tono.assign(tono.add(caso.sub(0.5).mul(0.42).mul(step(0.2, tono)).mul(step(tono, 1.9))));
      tono.assign(tono.sub(step(0.93, caso).mul(0.26).mul(step(3.9, tono))));
      // La figura è nera: il sole la scava solo dove la guarda.
      tono.assign(mix(tono, smoothstep(0.45, 1, d).mul(2.2).mul(luce), diSpalle));
      // Sotto, la roccia affonda nel nero.
      tono.assign(tono.mul(float(1).sub(smoothstep(-0.95, -2, positionWorld.y))));
      tono.addAssign(u.radente.mul(dot(normalView, vec3(0.8, 0, 0.35)).mul(5).sub(1.1).clamp(0, 2)).mul(float(1).sub(diSpalle)));
      tono.assign(mix(tono, mix(2, 3.3, luce), daUtente('ultimo')));
      // La sciarpa è sempre contro sole: a disegnarne le pieghe è una luce sua, radente: tinta piena o nero.
      const piega = dot(normalWorld, vec3(-0.35, 0.74, 0.57));
      tono.assign(mix(tono, select(piega.greaterThan(-0.12), float(2), float(0)), stoffa));
      // Una fiamma è di carta, con un fianco di tinta: a staccarla dal resto pensa il filo nero che ha attorno.
      tono.assign(mix(tono, mix(inLuce, 2, fiamma.mul(step(0.2, normalWorld.x))), step(0.5, s.glow)));
      if (ritocca) tono.assign(ritocca(tono as unknown as FloatNode, luce as unknown as FloatNode));
      tono.assign(mix(tono, buio ?? daUtente('sfondo').mul(u.spoglio).mul(SENZA_FILO), u.tenebra.mul(float(1).sub(daUtente('acceso')))));
      const lastre = incidi(tono as unknown as FloatNode, solco, morbidoPer(largo)).toVar();
      // Sotto il puntatore carta e tinta si scambiano.
      lastre.y.assign(mix(lastre.y, float(1).sub(lastre.y), s.hover));
      lastre.w.assign(pezzo);
      return lastre;
    })() as unknown as Vec4Node;
    return material;
  }

  return { u, passoA, daVicino, morbidoPer, materia };
}

/** I dati che ogni solido del mondo deve portare con sé. `misura` è quanto vale nel mondo un'unità della sua geometria, `sfondo` = 1 se è di contorno. */
export const dati = (misura: number, sfondo = 0) => ({ glow: 0, hover: 0, ultimo: 0, acceso: 0, misura, sfondo });

/** Le matrici mondo di tanti gruppi, lette così come sono: chi le segue non resta mai indietro di un fotogramma. */
export const matriciDi = (gruppi: readonly THREE.Object3D[], indice: FloatNode): Mat4Node =>
  uniformArray(gruppi.map((gruppo) => gruppo.matrixWorld), 'mat4').element(indice.toInt()) as unknown as Mat4Node;

/** Una geometria con il suo materiale scritto dentro, più un numero per vertice se serve. */
export function pezzoDi(geometry: THREE.BufferGeometry, slot: SlotName, seme: number, numeri: Record<string, number> = {}, luce = 0): THREE.BufferGeometry {
  writeCelAttribute(geometry, slot, seme, luce);
  geometry.deleteAttribute('uv');
  const quanti = geometry.getAttribute('position').count;
  for (const [nome, valore] of Object.entries(numeri)) geometry.setAttribute(nome, new THREE.BufferAttribute(new Float32Array(quanti).fill(valore), 1));
  return geometry.index ? geometry.toNonIndexed() : geometry;
}
