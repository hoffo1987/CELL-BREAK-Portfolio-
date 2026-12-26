import * as THREE from 'three/webgpu';
import { abs, float, Fn, max, mix, normalLocal, positionLocal, positionWorld, pow, sin, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node, Vec4Node, WorldContext } from '../../engine/worlds/types';
import { arredo, bollitore, gomitolo, GOMITOLO, LUME, lume, SALA, SEDIA, sedia, STUFA } from './arredo';
import { creaCasa } from './casa';
import { fondi, type Pezzetto, posa, rilievo, sposta } from './ferramenta';
import type { Officina } from './officina';
import { soloFacce, solidiConMisure } from './pezzi';

const { sin: seno } = Math;
const { terra, alto } = SALA;

/** La sedia, dal posto dove è stata modellata a quello dove sta. */
const POSTO_SEDIA = posa(SEDIA.x, terra + 0.0072, SEDIA.z, 0, SEDIA.voltata, 0);
/** Il centro dell'arco dei pattini: la sedia ci rotola attorno. */
const ARCO = SEDIA.raggio + 0.0068;
/** Dove si lega il filo, nelle misure della sedia. */
const TRAVERSO = new THREE.Vector3(0.135, 0.389, 0);
/** La cima del manico e la punta del beccuccio. */
const MANICO = new THREE.Vector3(STUFA.x - 0.052, terra + 0.424, STUFA.z + 0.04);
const BECCUCCIO = new THREE.Vector3(STUFA.x - 0.117, terra + 0.364, STUFA.z + 0.076);

/**
 * Le quattro cose che si possono togliere. Il gioco è stato provato così: una cosa in meno alla volta, per vedere se serviva davvero.
 * Senza bollitore non c'è più vapore; senza lume la stanza si spegne. `presa`: quanto è grande sotto il dito.
 */
const COSE = [
  { etichetta: 'Togli il bollitore', pezzi: bollitore, presa: 0.08 },
  { etichetta: 'Togli il gomitolo', pezzi: gomitolo, presa: 0.06 },
  { etichetta: 'Togli il lume', pezzi: lume, presa: 0.09 },
  { etichetta: 'Togli la sedia', pezzi: () => sposta(sedia(), POSTO_SEDIA), presa: 0.17 },
] as const satisfies readonly { etichetta: string; pezzi: () => Pezzetto[]; presa: number }[];
const [IL_BOLLITORE, IL_GOMITOLO, IL_LUME, LA_SEDIA] = [0, 1, 2, 3] as const;
/** Quanto una cosa resta via, e quanto si aspetta prima di toglierne un'altra. */
const TEMPI = { via: 1.35, tra: 2.1, dopo: 9 } as const;
/** Quello che nel modello c'era già dentro la stanza, stipite compreso, e il palo che la attraversava: al suo posto c'è l'arredo. */
const VECCHIO = [
  new THREE.Box3(new THREE.Vector3(-0.408, -0.976, -0.021), new THREE.Vector3(0.408, -0.23, 0.504)),
  new THREE.Box3(new THREE.Vector3(-0.021, -1.11, -0.021), new THREE.Vector3(0.021, -0.03, 0.021)),
];

interface Cosa {
  readonly mesh: THREE.Mesh;
  readonly centro: THREE.Vector3;
  /** Di quanto deve salire per uscire dal soffitto. */
  readonly corsa: number;
  /** 0 = al suo posto, 1 = fuori scena. */
  readonly molla: Spring;
  /** Secondi che deve ancora restare via. */
  resta: number;
}

/** La stanza dentro la pietra: qualcuno è in casa. Mentre si legge «Perché?» le cose se ne vanno una alla volta, e tornano. */
export function creaStanza(officina: Officina, nuvole: THREE.Texture, tempo: THREE.UniformNode<'float', number>, { emit }: WorldContext) {
  const { keep, prendi, nodo, materia, gemello, environment } = officina;
  const pietra = prendi('pietra_stanza');
  const faccia = prendi('pietra_stanza_sopra');
  const casa = creaCasa(nuvole, tempo);
  keep(casa.ferma);
  keep(casa.mobile);

  // La pietra attorno: la luce di dentro esce dalla porta e scalda la soglia e l'orlo dei sassi.
  const muri = materia(pietra.material, 'pietra', (m, emette) => {
    const p = positionLocal;
    const n = abs(normalLocal);
    // Ogni faccia legge la grana dal suo lato: su un sasso squadrato non serve mescolarle.
    const grana = (q: Vec3Node): FloatNode => {
      const dove = mix(mix(q.xy, q.zy, step(n.z, n.x)), q.xz, step(max(n.x, n.z), n.y));
      return texture(nuvole, dove.mul(1.35)).r.mul(0.8).add(texture(nuvole, dove.mul(4.3).add(0.3)).g.mul(0.2)) as unknown as FloatNode;
    };
    const colore = texture(pietra.material.map!, uv()).rgb.mul(smoothstep(0.2, 0.8, grana(p as unknown as Vec3Node)).mul(0.85).add(0.5)).toVar();
    m.colorNode = vec4(colore, 1);
    m.normalNode = rilievo(grana, 0.014);
    m.roughnessNode = float(0.94) as unknown as FloatNode;
    const fuori = max(step(-0.985, p.y).mul(step(p.y, -0.2)).mul(step(0.38, p.z)), smoothstep(0.42, 0.47, p.z));
    const calda = colore.mul(casa.luce(p as unknown as Vec3Node, normalLocal as unknown as Vec3Node)).mul(fuori);
    return emette.mul(0.42).add(calda) as unknown as Vec3Node;
  });
  gemello({ segue: 'pietra' }, faccia.geometry, materia(faccia.material, 'pietra-sopra', (_, emette) => emette.mul(0.1) as unknown as Vec3Node));
  gemello(
    { segue: 'pietra' },
    keep(soloFacce(pietra.geometry, solidiConMisure(pietra.geometry).filter(({ scatola }) => !VECCHIO.some((v) => v.containsBox(scatola))))),
    muri,
  );
  gemello({ segue: 'pietra', ombra: false }, keep(fondi(arredo(), true)), casa.ferma);

  // ---------------------------------------------------------------- le cose che si muovono
  const cose = COSE.map(({ pezzi }): Cosa => {
    const geometry = keep(fondi(pezzi(), true));
    geometry.computeBoundingBox();
    const ingombro = geometry.boundingBox!;
    return {
      mesh: gemello({ segue: 'pietra', ombra: false }, geometry, casa.mobile),
      centro: ingombro.getCenter(new THREE.Vector3()),
      corsa: alto + 0.03 - ingombro.min.y,
      molla: new Spring({ stiffness: 34, damping: 8.4 }),
      resta: 0,
    };
  });
  // Ognuna è appesa a un filo, come tutto qui. Quello del lume è il suo.
  const spago = keep(new THREE.MeshStandardNodeMaterial({ color: '#8d7650', roughness: 0.9, alphaTest: 0.5 }));
  spago.opacityNode = step(positionWorld.y, casa.soffitto) as unknown as FloatNode;
  const fili = new THREE.InstancedMesh(keep(new THREE.CylinderGeometry(0.0012, 0.0012, 1, 5).translate(0, 0.5, 0)), spago, 3);
  fili.frustumCulled = false;
  fili.matrixAutoUpdate = false;
  environment.add(fili);
  const attacchi = [
    { quale: IL_BOLLITORE, dove: MANICO },
    { quale: IL_GOMITOLO, dove: new THREE.Vector3(GOMITOLO.centro.x, GOMITOLO.centro.y + GOMITOLO.raggio - 0.002, GOMITOLO.centro.z) },
    { quale: LA_SEDIA, dove: TRAVERSO.clone().applyMatrix4(POSTO_SEDIA) },
  ];

  // ---------------------------------------------------------------- vapore
  const vapore = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  vapore.fog = false;
  const bolle = uniform(1);
  vapore.colorNode = Fn(() => {
    const y = uv().y;
    const x = uv().x.mul(2).sub(1).add(sin(y.mul(7).sub(tempo.mul(1.9))).mul(y).mul(0.4)).toVar();
    // Il canale morbido delle nuvole: quello a cumuli, così da vicino, sembrerebbe stoffa.
    const nebbia = texture(nuvole, vec2(x.mul(0.05).add(0.4), y.mul(0.13).sub(tempo.mul(0.03)))).b;
    const filo = smoothstep(y.mul(0.6).add(0.2), 0, abs(x)).mul(smoothstep(0.3, 0.68, nebbia));
    // Lo accende il lume; quando il lume se ne va resta il rosso della stufa, da sotto.
    const luce = mix(vec3(0.62, 0.2, 0.06).mul(smoothstep(1, 0, y)), vec3(0.95, 0.78, 0.58), casa.chiaro);
    return vec4(luce, filo.mul(smoothstep(0, 0.1, y)).mul(smoothstep(1, 0.4, y)).mul(bolle).mul(0.5));
  })() as unknown as Vec4Node;
  const nuvoletta = gemello(
    { segue: 'pietra', ombra: false },
    keep(new THREE.PlaneGeometry(0.12, 0.3).translate(BECCUCCIO.x + 0.012, BECCUCCIO.y + 0.14, BECCUCCIO.z)),
    vapore,
  );
  nuvoletta.renderOrder = 3;

  // Attorno alla lampadina l'aria si scalda.
  const alone = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  alone.fog = false;
  alone.colorNode = vec4(vec3(1, 0.62, 0.26).mul(pow(smoothstep(1, 0, uv().mul(2).sub(1).length()), 2.6)).mul(casa.chiaro).mul(0.62), 1) as unknown as Vec4Node;
  const caldo = gemello({ segue: 'pietra', ombra: false }, keep(new THREE.PlaneGeometry(0.46, 0.46).translate(LUME.x, LUME.y - 0.02, LUME.z + 0.07)), alone);
  caldo.renderOrder = 4;

  // ---------------------------------------------------------------- tempo
  const segue = nodo('pietra');
  const dallaSedia = POSTO_SEDIA.clone().invert();
  const m = new THREE.Matrix4();
  const dondola = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const inversa = new THREE.Matrix4();
  const raggio = new THREE.Ray();
  /** Dov'è il lume, in coordinate mondo: chi illumina la scena ci mette una luce vera. */
  const centroLume = new THREE.Vector3();
  let attesa = 0;
  let prossima = 0;
  const alzata = (quale: number): number => Math.max(0, cose[quale]!.molla.value) * cose[quale]!.corsa;
  const via = (quale: number): number => Math.min(1, Math.max(0, cose[quale]!.molla.value));

  const togli = (quale: number, forza = 1): void => {
    const cosa = cose[quale]!;
    if (cosa.molla.target === 1) return;
    cosa.molla.target = 1;
    cosa.resta = TEMPI.via;
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.2 * forza, rate: 1.25 });
  };

  /** Dopo che tutti i gemelli hanno copiato la pietra. `quanto` 0-1: quanto si è dentro la parte che ne parla. */
  const aggiorna = (dt: number, quanto: number, isFermo: boolean): void => {
    casa.soffitto.value = p.set(0, alto, 0.2).applyMatrix4(segue.matrixWorld).y;
    if (quanto > 0.85 && !isFermo) {
      attesa -= dt;
      if (attesa <= 0) {
        togli(prossima, 0.5);
        prossima = (prossima + 1) % COSE.length;
        attesa = TEMPI.via + (prossima === 0 ? TEMPI.dopo : TEMPI.tra);
      }
    } else if (quanto < 0.02) {
      // La prossima volta si ricomincia dal bollitore, e con un attimo per guardarsi attorno.
      prossima = 0;
      attesa = 1.3;
    }
    for (let i = 0; i < cose.length; i++) {
      const cosa = cose[i]!;
      const { mesh, molla } = cosa;
      if (molla.target === 1 && molla.value > 0.97) {
        cosa.resta -= dt;
        if (cosa.resta <= 0) {
          molla.target = 0;
          if (quanto > 0.4) emit({ type: 'sfx', id: 'wood_block', gain: 0.16, rate: 0.8 + i * 0.12 });
        }
      }
      if (isFermo) molla.snap(molla.target);
      molla.step(dt);
      const su = alzata(i);
      if (i === LA_SEDIA) {
        // Rotola sui pattini senza strisciare; appesa, ciondola.
        const a = isFermo ? 0 : seno(tempo.value * 2.15) * (0.07 + su * 0.1);
        dondola.makeTranslation(-a * ARCO, ARCO, 0).multiply(m.makeRotationZ(a)).multiply(m.makeTranslation(0, -ARCO, 0));
        dondola.premultiply(POSTO_SEDIA).premultiply(m.makeTranslation(0, su, 0));
        mesh.matrix.multiply(dondola).multiply(dallaSedia);
      } else if (su > 0) mesh.matrix.multiply(m.makeTranslation(0, su, 0));
    }
    for (let i = 0; i < attacchi.length; i++) {
      const { quale, dove } = attacchi[i]!;
      p.copy(dove);
      if (quale === LA_SEDIA) p.copy(TRAVERSO).applyMatrix4(dondola);
      else p.y += alzata(quale);
      // Il filo parte dalla cosa e arriva sempre allo stesso chiodo: chi dondola se lo tira dietro.
      const lungo = Math.max(0.01, alto + 0.02 - p.y);
      const e = m.identity().elements;
      e[4] = dove.x - p.x;
      e[5] = lungo;
      e[6] = dove.z - p.z;
      fili.setMatrixAt(i, m.setPosition(p));
    }
    fili.instanceMatrix.needsUpdate = true;
    fili.matrix.copy(segue.matrixWorld);
    fili.matrixWorldNeedsUpdate = true;
    const { chiaro, posate } = casa;
    chiaro.value = 1 - THREE.MathUtils.smoothstep(via(IL_LUME), 0.25, 0.95);
    posate.value.set(1 - Math.min(1, via(LA_SEDIA) * 3), 1 - Math.min(1, via(IL_GOMITOLO) * 4));
    casa.lume.value.y = LUME.y + alzata(IL_LUME);
    bolle.value = 1 - Math.min(1, via(IL_BOLLITORE) * 3);
    nuvoletta.visible = bolle.value > 0.01 && !isFermo;
    caldo.visible = chiaro.value > 0.01;
    centroLume.copy(casa.lume.value).applyMatrix4(segue.matrixWorld);
  };

  const colpo = { quale: -1, lontano: Infinity };
  /** Quale cosa c'è sotto il dito: quella di cui si è più vicini al centro. Chi è già in viaggio non si tocca. */
  const sotto = (ray: THREE.Ray, isTocco: boolean): typeof colpo => {
    colpo.quale = -1;
    colpo.lontano = Infinity;
    raggio.copy(ray).applyMatrix4(inversa.copy(segue.matrixWorld).invert());
    let meglio = isTocco ? 1.5 : 1;
    for (let i = 0; i < cose.length; i++) {
      const { centro, molla } = cose[i]!;
      if (molla.target === 1 || molla.value > 0.1) continue;
      const quanto = raggio.distanceToPoint(centro) / COSE[i]!.presa;
      if (quanto >= meglio) continue;
      meglio = quanto;
      colpo.quale = i;
      colpo.lontano = raggio.origin.distanceTo(centro) - COSE[i]!.presa;
    }
    return colpo;
  };
  const dimentica = (): void => {
    for (const cosa of cose) cosa.molla.snap(0);
    prossima = 0;
    attesa = 1.3;
  };

  return { aggiorna, sotto, togli, accendi: casa.accendi, etichetta: (quale: number): string => COSE[quale]!.etichetta, dimentica, centroLume, chiaro: casa.chiaro };
}
export type Stanza = ReturnType<typeof creaStanza>;
