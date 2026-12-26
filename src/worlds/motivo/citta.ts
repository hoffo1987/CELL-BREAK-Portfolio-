import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, dot, float, Fn, int, mix, normalLocal, positionLocal, pow, sin, smoothstep, step, texture, uniformArray, userData, uv,
  varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { COLMO, FOGLIA, preparaCasa, type CasaPronta, type Finestra } from './case';
import { LIVELLO, type creaCielo } from './cielo';
import { creaQuadri, type Vista } from './lumi';
import type { Officina } from './officina';
import { solidiConMisure, soloFacce } from './pezzi';
import { creaStrade } from './strade';
import type { Tinte } from './tinte';

/**
 * Quando si vede una casa: a riposo con lo schermo largo o in verticale, sempre (è il quartiere che si va a trovare),
 * oppure solo guardando giù dalla corona, che è il lampadario di una piazza.
 */
const QUADRI = ['largo', 'alto', 'quartiere', 'piazza'] as const;
export type Quadro = (typeof QUADRI)[number];
interface Casa {
  readonly nome: 'torre_orologio' | 'casa_nonna' | 'isolato_arco' | 'isolato_lampione';
  readonly at: readonly [number, number, number];
  readonly giro: number;
  readonly storta: number;
  readonly scala: number;
  /** Il mare le copre il cortile: l'albero affiorerebbe da solo, staccato dalla casa. */
  readonly senzaCortile?: true;
}
/** Le case della piazza stanno in tondo come le candele, una per passo, e guardano verso il centro. */
const inTondo = (gradi: number, raggio: number, nome: Casa['nome'], scala: number, storta: number): Casa => {
  const a = (gradi * Math.PI) / 180;
  return { nome, at: [Math.cos(a) * raggio, -5 + scala, Math.sin(a) * raggio], giro: Math.atan2(-Math.cos(a), -Math.sin(a)) + storta * 1.6, storta, scala };
};
/**
 * Niente è dritto: ogni casa pende verso la luna, e il mare se ne mangia una parte. A riposo si vedono piccole e lontane:
 * dietro la corona resta solo mare, o la manovella si perde. In verticale lo spazio libero è un altro e la città è un'altra.
 */
const CITTA: Readonly<Record<Quadro, readonly Casa[]>> = {
  quartiere: [
    { nome: 'torre_orologio', at: [9.1, -3.6, -14], giro: -0.34, storta: 0.1, scala: 0.7 },
    { nome: 'casa_nonna', at: [7.9, -3.2, -18], giro: -0.4, storta: 0.12, scala: 0.62 },
    { nome: 'isolato_arco', at: [9, -2.6, -25], giro: -0.35, storta: 0.08, scala: 0.95 },
    { nome: 'isolato_lampione', at: [7.9, -4.2, -7.6], giro: -0.62, storta: 0.13, scala: 0.66 },
  ],
  piazza: [
    inTondo(-68, 4.5, 'casa_nonna', 0.6, 0.07),
    inTondo(-22, 4.4, 'isolato_arco', 0.72, -0.06),
    inTondo(20, 4.6, 'torre_orologio', 0.52, 0.05),
    inTondo(64, 4.3, 'isolato_lampione', 0.7, 0.06),
    inTondo(112, 4.4, 'isolato_arco', 0.7, -0.05),
    inTondo(156, 4.6, 'casa_nonna', 0.58, 0.08),
    inTondo(202, 4.4, 'isolato_lampione', 0.74, -0.07),
    inTondo(247, 4.5, 'torre_orologio', 0.5, -0.05),
  ],
  largo: [
    { nome: 'casa_nonna', at: [-2.9, -4.85, -9.6], giro: 0.5, storta: -0.12, scala: 0.6 },
    { nome: 'isolato_lampione', at: [-4.6, -3.4, -17], giro: 0.4, storta: -0.09, scala: 0.8 },
    // Dietro la scheda: si indovinano appena.
    { nome: 'casa_nonna', at: [-7.6, -4.1, -4.9], giro: 0.5, storta: -0.11, scala: 0.98, senzaCortile: true },
    { nome: 'isolato_lampione', at: [-10.4, -3.1, -8.6], giro: 0.72, storta: -0.12, scala: 1.4 },
    { nome: 'torre_orologio', at: [-14.4, -3.6, -14.5], giro: 0.4, storta: -0.1, scala: 1.35 },
    { nome: 'isolato_arco', at: [-6.5, -3.45, -0.9], giro: 0.95, storta: -0.2, scala: 0.86 },
  ],
  alto: [
    { nome: 'torre_orologio', at: [4.3, -3.2, -18], giro: -0.3, storta: 0.1, scala: 0.62 },
    { nome: 'casa_nonna', at: [3.2, -2.6, -25], giro: -0.35, storta: 0.1, scala: 0.62 },
    { nome: 'isolato_lampione', at: [4.2, -4.4, -9], giro: -0.6, storta: 0.14, scala: 0.56 },
    { nome: 'casa_nonna', at: [-4.4, -4.9, -8.6], giro: 0.55, storta: -0.13, scala: 0.6 },
    { nome: 'isolato_arco', at: [-5.6, -3, -20], giro: 0.4, storta: -0.08, scala: 0.8 },
  ],
};
/** Bocche dei camini, nelle misure di ogni modello. */
const CAMINI: Readonly<Record<Casa['nome'], readonly THREE.Vector3Tuple[]>> = {
  torre_orologio: [],
  casa_nonna: [[0.55, 4.24, -0.35]],
  isolato_arco: [[-0.53, 2.54, -0.29], [0.82, 2.18, -0.25]],
  isolato_lampione: [[0.14, 2.44, -0.35], [-1.51, 2.42, -0.3], [1.23, 2.4, -0.16]],
};
const OROLOGIO = { x: 0.14, y: 2.58, z: 0.86, raggio: 0.86 } as const;
const TAU = Math.PI * 2;
/** Da qui in là, nelle misure della casa della nonna, comincia il cortile. */
const CORTILE = 1.25;

interface Edificio {
  mesh: THREE.Mesh;
  quadro: Quadro;
  finestre: readonly Finestra[];
  /** Le stesse, dalla prima che si accende all'ultima. */
  ordine: readonly Finestra[];
  /** Quante finestre sono accese, 0-1, e quante ne vuole la notte. */
  luci: number;
  base: number;
  toccate: number;
  aloni: number;
}

export function creaCitta(
  officina: Officina,
  tinte: Tinte,
  vista: Vista,
  nuvole: THREE.Texture,
  { quota, uniformi: { tempo } }: ReturnType<typeof creaCielo>,
  metallo: THREE.Material,
) {
  const { keep, prendi, materia } = officina;
  const gruppi: Readonly<Record<Quadro, THREE.Group>> = {
    largo: new THREE.Group(), alto: new THREE.Group(), quartiere: new THREE.Group(), piazza: new THREE.Group(),
  };
  const strade = creaStrade(officina, nuvole, tempo, metallo);
  gruppi.quartiere.add(strade.quartiere);
  gruppi.piazza.add(strade.piazza);

  const pronta = (nome: Casa['nome']): CasaPronta => preparaCasa(prendi(nome), nome === 'casa_nonna');

  const muro = (nome: Casa['nome']): THREE.MeshStandardNodeMaterial => {
    const { material } = prendi(nome);
    const m = materia(material, material.name, (nodo, emette) => {
      const parte = varying(attribute<'float'>('aParte', 'float'));
      const luci = userData('luci', 'float') as unknown as FloatNode;
      const isVetro = step(0.01, parte);
      const isColmo = step(parte, COLMO + 0.5);
      const isFoglia = step(parte, FOGLIA + 0.5).sub(isColmo);
      const accesa = smoothstep(parte.sub(0.035), parte, luci);
      // Una candela dietro la tenda: non sta mai del tutto ferma.
      const vive = sin(tempo.mul(parte.mul(3).add(2)).add(parte.mul(90))).mul(0.08).add(1);
      const dipinto = texture(material.map!, uv()).rgb.toVar();
      // Gli infissi sono già chiari: alzati come il resto diventerebbero carta.
      const doma = (colore: Vec3Node, da: number): Vec3Node => {
        const eccesso = dot(colore, vec3(0.3, 0.5, 0.2)).sub(da).max(0);
        return colore.mul(eccesso.mul(2.8).add(1).reciprocal()) as unknown as Vec3Node;
      };
      const p = positionLocal;
      const grana = texture(nuvole, mix(p.xy, p.zy, step(abs(normalLocal.z), abs(normalLocal.x))).mul(0.83)).r;
      const fronda = texture(nuvole, p.xz.add(vec2(0.7, 0.9).mul(p.y)).mul(1.7)).r;
      // Il gioco le tiene scure; qui il mare è più chiaro e devono staccarsi. Le tegole del colmo sono di ardesia.
      const muratura = doma(dipinto.mul(mix(float(1.75), float(0.8), isColmo)) as unknown as Vec3Node, 0.3).mul(grana.mul(0.62).add(0.66));
      const foglie = mix(vec3(0.012, 0.04, 0.04), vec3(0.09, 0.16, 0.08), smoothstep(0.35, 0.8, fronda));
      nodo.colorNode = vec4(mix(mix(muratura, dipinto.mul(mix(float(0.35), float(1.1), accesa)), isVetro), foglie, isFoglia), 1);
      return mix(doma(emette, 0.12).mul(0.55).mul(isFoglia.oneMinus()), emette.mul(accesa).mul(vive).mul(1.05), isVetro) as unknown as Vec3Node;
    });
    m.roughness = 0.92;
    m.metalness = 0;
    return m;
  };

  // ---------------------------------------------------------------- lancette: l'ora è quella vera
  const torre = pronta('torre_orologio').geometry;
  const lancette = (() => {
    const solidi = solidiConMisure(torre);
    const { x, y, z, raggio } = OROLOGIO;
    const isLancetta = ({ scatola: { min, max } }: (typeof solidi)[number]): boolean => {
      const dalPerno = Math.hypot((min.x + max.x) / 2 - x, (min.y + max.y) / 2 - y);
      return min.z >= 0.855 && max.z < 1 && dalPerno > 0.12 && dalPerno < raggio * 0.6;
    };
    const mosse = solidi.filter(isLancetta);
    const minuti = mosse.filter(({ scatola }) => scatola.max.x > x + 0.3);
    const ore = mosse.filter((solido) => !minuti.includes(solido));
    /** Il pezzo attorno al suo perno, già girato sulle dodici. */
    const inPiedi = (quali: typeof solidi): THREE.BufferGeometry => {
      const pezzo = soloFacce(torre, quali).toNonIndexed().translate(-x, -y, -z);
      const p = pezzo.getAttribute('position');
      let punta = 0;
      for (let i = 0; i < p.count; i++) if (Math.hypot(p.getX(i), p.getY(i)) > Math.hypot(p.getX(punta), p.getY(punta))) punta = i;
      return keep(pezzo.rotateZ(Math.PI / 2 - Math.atan2(p.getY(punta), p.getX(punta))));
    };
    return { corpo: keep(soloFacce(torre, solidi.filter((solido) => !mosse.includes(solido)))), minuti: inPiedi(minuti), ore: inPiedi(ore) };
  })();
  const orologi: { ore: THREE.Mesh; minuti: THREE.Mesh }[] = [];

  // ---------------------------------------------------------------- case
  const edifici: Edificio[] = [];
  const camini: { bocca: THREE.Vector4; quadro: Quadro }[] = [];
  /** Luci che non dipendono da chi è in casa: quelle della strada e i lampioni sui muri. */
  const lumi: { dove: THREE.Vector3; largo: number; quadro: Quadro }[] = [...strade.lumi];
  let vetri = 0;
  for (const quadro of QUADRI) {
    for (const { nome, at, giro, storta, scala, senzaCortile } of CITTA[quadro]) {
      const { geometry: intera, finestre, lampioni } = pronta(nome);
      const geometry = senzaCortile ? soloFacce(intera, solidiConMisure(intera).filter(({ scatola }) => scatola.min.x < CORTILE)) : intera;
      const materiale = muro(nome);
      const isTorre = nome === 'torre_orologio';
      const casa = new THREE.Mesh(isTorre ? lancette.corpo : keep(geometry), materiale);
      casa.position.set(...at);
      casa.rotation.set(0.03, giro, storta);
      casa.scale.setScalar(scala);
      casa.updateMatrixWorld();
      const base = 0.42 + ((edifici.length * 0.37) % 0.4);
      Object.assign(casa.userData, { hover: 0, luci: base });
      if (isTorre) {
        const [ore, minuti] = [lancette.ore, lancette.minuti].map((forma, i) => {
          const lancetta = new THREE.Mesh(forma, materiale as THREE.Material);
          lancetta.position.set(OROLOGIO.x, OROLOGIO.y, OROLOGIO.z + i * 0.004);
          Object.assign(lancetta.userData, { hover: 0, luci: 1 });
          casa.add(lancetta);
          return lancetta;
        });
        orologi.push({ ore: ore!, minuti: minuti! });
      }
      gruppi[quadro].add(casa);
      for (const bocca of CAMINI[nome]) {
        const p = new THREE.Vector3(...bocca).applyMatrix4(casa.matrixWorld);
        camini.push({ bocca: new THREE.Vector4(p.x, p.y, p.z, scala), quadro });
      }
      for (const lampione of lampioni) lumi.push({ dove: lampione.clone().applyMatrix4(casa.matrixWorld), largo: 0.42 * scala, quadro });
      edifici.push({ mesh: casa, quadro, finestre, ordine: [...finestre].sort((a, b) => a.turno - b.turno), luci: base, base, toccate: 0, aloni: vetri });
      vetri += finestre.length;
    }
  }

  // ---------------------------------------------------------------- la luce che esce dai vetri e resta nella nebbia
  const quantiAloni = vetri + lumi.length;
  const aloni = creaQuadri(quantiAloni);
  const doveAloni = new THREE.InstancedBufferAttribute(new Float32Array(quantiAloni * 4), 4);
  /** Da che parte guarda ogni vetro. Un lampione fa luce da tutte, e resta a zero. */
  const versi = new THREE.InstancedBufferAttribute(new Float32Array(quantiAloni * 3), 3);
  const quantaLuce = new THREE.InstancedBufferAttribute(new Float32Array(quantiAloni), 1).setUsage(THREE.DynamicDrawUsage);
  aloni.setAttribute('dove', doveAloni);
  aloni.setAttribute('verso', versi);
  aloni.setAttribute('luce', quantaLuce);
  lumi.forEach(({ dove, largo }, i) => doveAloni.setXYZW(vetri + i, dove.x, dove.y, dove.z, largo));
  const p = new THREE.Vector3();
  for (const { mesh, finestre, aloni: primo } of edifici) {
    finestre.forEach(({ centro, fuori, larga }, i) => {
      p.copy(centro).addScaledVector(fuori, 0.09).applyMatrix4(mesh.matrixWorld);
      doveAloni.setXYZW(primo + i, p.x, p.y, p.z, larga * mesh.scale.x);
      p.copy(fuori).transformDirection(mesh.matrixWorld);
      versi.setXYZ(primo + i, p.x, p.y, p.z);
    });
  }
  const alone = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  alone.fog = false;
  const at = attribute<'vec4'>('dove', 'vec4');
  const angolo = at.xyz.add(vista.destra.mul(positionLocal.x.mul(at.w).mul(2.1))).add(vista.alto.mul(positionLocal.y.mul(at.w).mul(2.1))).toVar();
  // Un passo incontro a chi guarda, o gronde e ferri ci ritagliano la loro sagoma e la si vede anche sulla nuvola che li copre.
  // Solo se il vetro è voltato di qua, o la luce bucherebbe il muro; e un lampione, visto da su, è coperto dal suo cappello.
  const verso = attribute<'vec3'>('verso', 'vec3');
  const via = cameraPosition.sub(at.xyz).toVar();
  const lontano = via.length().toVar();
  const voltato = smoothstep(0, 0.35, dot(verso, via).div(lontano)).max(step(dot(verso, verso), 0.5).mul(smoothstep(0.5, 0.85, vista.alto.y)));
  alone.positionNode = mix(angolo, cameraPosition, at.w.min(lontano.mul(0.25)).mul(voltato).div(lontano)) as unknown as Vec3Node;
  // Dove entra nel mare si spegne piano: la superficie lo taglierebbe con una riga.
  const affiora = varying(angolo.y.sub(quota(angolo.xz as unknown as THREE.Node<'vec2'>, 5)).sub(LIVELLO));
  alone.colorNode = Fn(() => {
    const r = uv().mul(2).sub(1).length();
    return vec4(
      vec3(1, 0.5, 0.17).mul(smoothstep(1, 0, r).pow(2.4)).mul(varying(attribute<'float'>('luce', 'float'))).mul(smoothstep(0, 0.35, affiora)).mul(0.3),
      1,
    );
  })() as unknown as Vec4Node;
  const luciNellaNebbia = new THREE.Mesh(keep(aloni), alone);
  luciNellaNebbia.frustumCulled = false;
  luciNellaNebbia.renderOrder = 4;

  // ---------------------------------------------------------------- fumo dei camini: un nastro per bocca, che si allarga, si piega e si disfa
  const fumi = creaQuadri(camini.length);
  fumi.setAttribute('bocca', new THREE.InstancedBufferAttribute(new Float32Array(camini.flatMap(({ bocca }) => bocca.toArray())), 4));
  fumi.setAttribute('seme', new THREE.InstancedBufferAttribute(new Float32Array(camini.flatMap(({ quadro }, c) => [(c * 0.618) % 1, QUADRI.indexOf(quadro)])), 2));
  /** Quanto si vede ogni quadro, 0-1. */
  const mostra = QUADRI.map(() => 0);
  const mostrati = uniformArray(mostra, 'float');
  const fumo = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  fumo.fog = false;
  {
    const bocca = attribute<'vec4'>('bocca', 'vec4');
    const seme = attribute<'vec2'>('seme', 'vec2');
    const vede = mostrati.element(int(seme.y.add(0.5))) as unknown as FloatNode;
    // Guardato da su il nastro si accorcia, e resta un pennacchio.
    const alta = bocca.w.mul(2.9);
    const punto = bocca.xyz.add(vista.destra.mul(positionLocal.x.mul(bocca.w).mul(1.15))).add(vec3(0, 1, 0).mul(uv().y.mul(alta)));
    fumo.positionNode = punto.mul(step(0.001, vede)) as unknown as Vec3Node;
    const caso = varying(seme.x);
    const densita = varying(vede);
    fumo.colorNode = Fn(() => {
      const y = uv().y.toVar();
      const x = uv().x.mul(2).sub(1).toVar();
      // Il vento lo porta via piano, e due onde lo attorcigliano.
      x.subAssign(y.mul(y).mul(0.62));
      x.addAssign(sin(y.mul(7).sub(tempo.mul(0.75)).add(caso.mul(9))).mul(y).mul(0.13).add(sin(y.mul(16).sub(tempo.mul(1.3)).add(caso.mul(21))).mul(y).mul(0.05)));
      const trama = texture(nuvole, vec2(x.mul(0.13).add(caso.mul(5.1)), y.mul(0.33).sub(tempo.mul(0.021)))).toVar();
      const largo = pow(y, 0.72).mul(0.3).add(0.055);
      const bordo = abs(x).div(largo).toVar();
      const denso = smoothstep(1, 0.15, bordo.add(trama.r.sub(0.62).mul(y.mul(3.4).min(2)))).toVar();
      const c = mix(tinte.mare.mul(1.3), tinte.cresta.mul(0.7), smoothstep(0.75, -0.75, x.div(largo).add(trama.g.sub(0.6))));
      // Appena fuori dal camino il fumo ha ancora un'ombra del colore del fuoco.
      return vec4(
        c.add(vec3(0.3, 0.12, 0.04).mul(smoothstep(0.06, 0, y))),
        denso.mul(smoothstep(0, 0.025, y)).mul(pow(float(1).sub(y), 1.5)).mul(densita).mul(0.85),
      );
    })() as unknown as Vec4Node;
  }
  const pennacchi = new THREE.Mesh(keep(fumi), fumo);
  pennacchi.frustumCulled = false;
  pennacchi.renderOrder = 3;

  // ---------------------------------------------------------------- ombre dietro le tende: la luce calda vuol dire che qualcuno è in casa
  const passanti = edifici.flatMap((e) =>
    e.quadro === 'quartiere' || e.quadro === 'piazza'
      ? e.finestre.flatMap((finestra, i) => (finestra.fuori.z > 0.8 && finestra.alta > 0.3 && finestra.alta < 1 && i % 3 === 0 ? [{ e, finestra }] : []))
      : [],
  );
  const ombre = creaQuadri(passanti.length);
  const dietro = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const [vetro, versoDestra, versoAlto] = [0, 1, 2].map((colonna) => {
    const dati = new Float32Array(passanti.length * 4);
    passanti.forEach(({ e, finestra: { centro, fuori, larga, alta } }, i) => {
      if (colonna === 0) p.copy(centro).addScaledVector(fuori, 0.012).applyMatrix4(e.mesh.matrixWorld);
      else if (colonna === 1) p.set(fuori.z, 0, -fuori.x).multiplyScalar(larga / 2).transformDirection(e.mesh.matrixWorld).multiplyScalar((larga / 2) * e.mesh.scale.x);
      else p.set(0, 1, 0).transformDirection(e.mesh.matrixWorld).multiplyScalar((alta / 2) * e.mesh.scale.x);
      p.toArray(dati, i * 4);
      dati[i * 4 + 3] = colonna === 0 ? (i * 0.618) % 1 : 0;
    });
    const attributo = new THREE.InstancedBufferAttribute(dati, 4);
    ombre.setAttribute(`vetro${colonna}`, attributo);
    return attribute<'vec4'>(`vetro${colonna}`, 'vec4');
  });
  const quantaOmbra = new THREE.InstancedBufferAttribute(new Float32Array(passanti.length), 1).setUsage(THREE.DynamicDrawUsage);
  ombre.setAttribute('luce', quantaOmbra);
  dietro.positionNode = vetro!.xyz.add(versoDestra!.xyz.mul(positionLocal.x)).add(versoAlto!.xyz.mul(positionLocal.y)) as unknown as Vec3Node;
  dietro.colorNode = Fn(() => {
    const caso = varying(vetro!.w);
    // Va e viene per la stanza, e ogni tanto si ferma.
    const cammina = sin(tempo.mul(0.31).add(caso.mul(40))).add(sin(tempo.mul(0.17).add(caso.mul(17))).mul(0.8));
    const q = uv().mul(2).sub(1).sub(vec2(cammina.mul(1.15), sin(tempo.mul(2.6).add(caso.mul(9))).mul(0.02))).toVar();
    const testa = smoothstep(0.36, 0.22, q.sub(vec2(0, 0.12)).mul(vec2(1, 0.72)).length());
    const spalle = smoothstep(0.78, 0.6, q.sub(vec2(0, -1)).mul(vec2(1, 0.86)).length());
    const orlo = smoothstep(1, 0.82, abs(uv().x.mul(2).sub(1))).mul(smoothstep(1, 0.86, abs(uv().y.mul(2).sub(1))));
    return vec4(vec3(0.2, 0.075, 0.02), testa.max(spalle).mul(orlo).mul(varying(attribute<'float'>('luce', 'float'))).mul(0.72));
  })() as unknown as Vec4Node;
  const tende = new THREE.Mesh(keep(ombre), dietro);
  tende.frustumCulled = false;
  tende.renderOrder = 2;

  const environment = new THREE.Group();
  environment.add(...QUADRI.map((quadro) => gruppi[quadro]), luciNellaNebbia, pennacchi, tende);
  /** Dove ogni casa entra nel mare: il centro della base e quanto è grande. Quelle della piazza poggiano per terra. */
  const piedi = edifici.filter(({ quadro }) => quadro !== 'piazza').map(({ mesh, quadro }) => {
    p.set(0.2, -1, 0).applyMatrix4(mesh.matrixWorld);
    return { dove: new THREE.Vector4(p.x, p.y, p.z, mesh.scale.x), quadro: QUADRI.indexOf(quadro) };
  });

  const segnaLuci = (e: Edificio): void => {
    e.mesh.userData.luci = e.luci;
    const vede = mostra[QUADRI.indexOf(e.quadro)]!;
    for (let i = 0; i < e.finestre.length; i++) {
      quantaLuce.setX(e.aloni + i, vede * THREE.MathUtils.smoothstep(e.luci, e.finestre[i]!.turno - 0.035, e.finestre[i]!.turno));
    }
    for (let i = 0; i < passanti.length; i++) {
      const { e: suo, finestra } = passanti[i]!;
      if (suo === e) quantaOmbra.setX(i, vede * THREE.MathUtils.smoothstep(e.luci, finestra.turno - 0.035, finestra.turno));
    }
    quantaLuce.needsUpdate = quantaOmbra.needsUpdate = true;
  };

  /** L'ora di chi guarda. Il fuso si legge una volta: rifare una data a ogni fotogramma non serve. */
  const fuso = new Date().getTimezoneOffset() * 60;
  const cambiati = QUADRI.map(() => true);

  /**
   * `festa` 0-1: quante finestre in più del solito. `piazza` 0-1: quanto si guarda giù. `spinta`: ore aggiunte dalla corona, che è lo stesso meccanismo.
   */
  const aggiorna = (dt: number, isVerticale: boolean, festa: number, piazza: number, spinta: number, isFermo: boolean): void => {
    let isCambiato = false;
    for (let i = 0; i < QUADRI.length; i++) {
      const quadro = QUADRI[i]!;
      const vede = quadro === 'quartiere' ? 1 : quadro === 'piazza' ? piazza : (quadro === 'alto') === isVerticale ? 1 : 0;
      cambiati[i] = vede !== mostra[i];
      isCambiato ||= cambiati[i]!;
      mostra[i] = vede;
      gruppi[quadro].visible = vede > 0;
      // La piazza sale dal mare mentre si apre: accesa dov'è, una guglia comparirebbe di colpo davanti agli occhi.
      if (quadro === 'piazza') gruppi.piazza.position.y = -2.2 * (1 - vede) ** 3;
    }
    if (isCambiato) {
      for (let i = 0; i < lumi.length; i++) quantaLuce.setX(vetri + i, mostra[QUADRI.indexOf(lumi[i]!.quadro)]! * 1.6);
      quantaLuce.needsUpdate = true;
    }
    for (let i = 0; i < edifici.length; i++) {
      const e = edifici[i]!;
      const quale = QUADRI.indexOf(e.quadro);
      if (mostra[quale] === 0 && !cambiati[quale]) continue;
      // Le case non si accendono insieme: ognuna ha il suo momento.
      const suo = THREE.MathUtils.clamp(Math.max(festa, e.quadro === 'piazza' ? piazza * 0.7 : 0) * 1.7 - ((i * 0.31) % 0.7), 0, 1);
      const meta = Math.min(1, e.base + (1 - e.base) * suo + e.toccate);
      if (!cambiati[quale] && Math.abs(meta - e.luci) < 0.001) continue;
      e.luci = isFermo ? meta : e.luci + THREE.MathUtils.clamp(meta - e.luci, -dt * 0.55, dt * 0.55);
      segnaLuci(e);
    }
    const secondi = Date.now() / 1000 - fuso + spinta * 3600;
    const minuto = secondi / 60;
    // A ogni secondo la lancetta scatta e torna al suo posto.
    const sussulto = isFermo ? 0 : Math.exp(-(secondi % 1) * 9) * Math.sin((secondi % 1) * 60) * 0.03;
    for (const { ore, minuti } of orologi) {
      minuti.rotation.z = -((minuto % 60) / 60) * TAU + sussulto;
      ore.rotation.z = -((minuto % 720) / 720) * TAU;
    }
  };

  // ---------------------------------------------------------------- la mano sulle case
  const raggio = new THREE.Ray();
  const inversa = new THREE.Matrix4();
  const scatole = edifici.map(({ mesh: { geometry } }) => {
    geometry.computeBoundingBox();
    return geometry.boundingBox!;
  });
  const punto = new THREE.Vector3();
  const colpo = { quale: -1, lontano: Infinity };
  /** La casa sotto il dito: quale, e quanto è lontana. */
  const sotto = (ray: THREE.Ray): typeof colpo => {
    colpo.quale = -1;
    colpo.lontano = Infinity;
    for (let i = 0; i < edifici.length; i++) {
      const { mesh, quadro } = edifici[i]!;
      if (!gruppi[quadro].visible) continue;
      raggio.copy(ray).applyMatrix4(inversa.copy(mesh.matrixWorld).invert());
      if (!raggio.intersectBox(scatole[i]!, punto)) continue;
      const lontano = punto.applyMatrix4(mesh.matrixWorld).distanceTo(ray.origin);
      if (lontano < colpo.lontano) {
        colpo.quale = i;
        colpo.lontano = lontano;
      }
    }
    return colpo;
  };
  /** La finestra che si accenderà bussando ancora, se ce n'è una buia. */
  const prossima = (quale: number): Finestra | undefined => {
    const { ordine, luci } = edifici[quale]!;
    return ordine.find(({ turno }) => turno > luci + 0.001);
  };
  const etichetta = (quale: number): string => (prossima(quale) ? 'Accendi una finestra' : 'Spegni le finestre');
  /** Un'altra finestra si accende; quando sono tutte accese la casa va a dormire. Restituisce se si è accesa. */
  const bussa = (quale: number): boolean => {
    const e = edifici[quale]!;
    const finestra = prossima(quale);
    e.toccate = (finestra ? finestra.turno + 0.002 : 0) - e.base;
    return finestra !== undefined;
  };
  const dimentica = (): void => {
    for (const e of edifici) {
      e.toccate = 0;
      e.luci = e.base;
      segnaLuci(e);
    }
  };

  return { environment, piedi, mostrati, aggiorna, sotto, bussa, etichetta, dimentica };
}
export type Citta = ReturnType<typeof creaCitta>;
