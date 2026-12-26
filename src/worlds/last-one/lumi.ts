import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, distance, float, instanceIndex, mix, normalWorld, positionGeometry, sign, smoothstep, step, uniform, uniformArray, varying,
  vec3, vec4,
} from 'three/tsl';
import type { SlotName } from '../../engine/palette';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { Partita } from './arene';
import { caso, type Faccia, geometria, POSTI, prisma, S } from './isola';
import { dati, type Lastre, matriciDi, pezzoDi } from './lastre';

/**
 * I 24 lumi, disegnati tutti insieme. L'oggetto ne muove gli steli e le fiamme come sempre; qui si legge solo dove sono,
 * e al posto dei suoi pezzi semplici se ne stampano di più lavorati: il piede a gradini, il nodo, la cera che cola, la fiamma a scaglie.
 */

const TUTTI = 24;
/** Altezza dello stelo disegnato: ogni lume la allunga o la accorcia alla sua. */
const NORMA = 1.6;
/** Il filo nero attorno alla fiamma, in pixel di uno schermo alto 800. */
const FILO = 2.6;
/** Quanto si può passare lontano da uno stelo e averlo ancora sotto il puntatore, in unità mondo. */
const PRESA = 0.09;
/** Di quanto si abbassa uno stelo visto dalla mappa. */
const RASO = 0.86;

/** Le facce guardano dall'altra parte: di una forma chiusa si vede l'interno, cioè solo il bordo che sporge da ciò che ha davanti. */
function rovescia(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 3) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    p.setXYZ(i, p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1));
    p.setXYZ(i + 1, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

export type Lumi = ReturnType<typeof preparaLumi>;

export function preparaLumi(rig: ArtifactRig, lastre: Lastre, partita: Partita, reducedMotion: boolean) {
  const trova = (nome: string): THREE.Object3D => rig.root.getObjectByName(nome)!;
  const steli = POSTI.map((_, i) => trova(`stelo-${i}`));
  const fiamme = POSTI.map((_, i) => trova(`fiamma-${i}`));
  /** I pezzi dell'oggetto restano per farsi toccare, ma non si disegnano. */
  const nascosti: THREE.Mesh[] = [];
  rig.parts.find((part) => part.id === 'lumi')!.object.traverse((object) => object instanceof THREE.Mesh && nascosti.push(object));
  const nulla = new THREE.MeshBasicNodeMaterial();
  nulla.visible = false;

  // ---------------------------------------------------------------- forma
  const r = caso('lumi');
  let seme = 700;
  const stelo = (facce: Faccia[], slot: SlotName): THREE.BufferGeometry => pezzoDi(geometria(facce), slot, seme++, { quale: 0, orlo: 0 });
  const goccia = (a: number, da: number, lunga: number, q: number): THREE.BufferGeometry => {
    const g = geometria([...prisma(3, 0.055, 0.075, lunga * 0.7, -lunga * 0.7), ...prisma(3, 0, 0.055, lunga * 0.3, -lunga)]);
    return pezzoDi(g.translate(Math.sin(a) * da, q, Math.cos(a) * da), 'chalk', seme++, { quale: 0, orlo: 0 });
  };
  const fiamma = (): THREE.BufferGeometry[] => {
    const scaglie = geometria([...prisma(5, 0.05, 0.33, 0.4), ...prisma(5, 0.33, 0.21, 0.42, 0.4), ...prisma(5, 0.21, 0, 0.66, 0.82)]);
    // La fiamma si avvita: ogni quota è girata un poco di più, e la punta scarta di lato.
    const p = scaglie.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const giro = y * 0.75;
      p.setXYZ(i, x * Math.cos(giro) + z * Math.sin(giro) + Math.max(0, y - 0.8) * 0.16, y, z * Math.cos(giro) - x * Math.sin(giro));
    }
    scaglie.computeVertexNormals();
    const scintilla = geometria([...prisma(4, 0, 0.07, 0.1, 1.62), ...prisma(4, 0.07, 0, 0.17, 1.72)]).translate(0.2, 0, 0);
    return [
      ...[scaglie, scintilla].map((g) => pezzoDi(g, 'glow', seme++, { quale: 1, orlo: 0 }, 1)),
      // Il filo nero: la stessa fiamma rovesciata, che il materiale allarga di qualche pixel. Se ne vede solo ciò che sporge.
      pezzoDi(rovescia(scaglie.clone()), 'body', seme++, { quale: 1, orlo: 1 }),
    ];
  };
  const pezzi = [
    stelo(prisma(6, 0.47, 0.42, 0.11), 'body'),
    stelo(prisma(6, 0.36, 0.26, 0.13, 0.11), 'board'),
    stelo(prisma(5, 0.2, 0.1, 1.2, 0.24), 'tint3'),
    stelo([...prisma(5, 0.13, 0.21, 0.09, 0.74), ...prisma(5, 0.21, 0.12, 0.1, 0.83)], 'board'),
    stelo(prisma(7, 0.12, 0.42, 0.2, 1.42), 'board'),
    stelo(prisma(7, 0.43, 0.43, 0.07, 1.62), 'steel'),
    stelo(prisma(6, 0.21, 0.16, 0.34, 1.67), 'chalk'),
    stelo(prisma(3, 0.03, 0.02, 0.14, 1.99), 'body'),
    ...[0.4, 1.9, 3.1, 4.6].map((a) => goccia(a, 0.39, r.tra(0.16, 0.42), 1.68)),
    ...fiamma(),
  ];
  const unita = mergeGeometries(pezzi);
  for (const pezzo of pezzi) pezzo.dispose();
  const geometry = new THREE.InstancedBufferGeometry();
  for (const [nome, valori] of Object.entries(unita.attributes)) geometry.setAttribute(nome, valori);
  geometry.instanceCount = TUTTI;
  // L'altezza di ciascuno è quella che gli ha dato l'oggetto: la fiamma sta poco sopra la cima.
  geometry.setAttribute('alto', new THREE.InstancedBufferAttribute(Float32Array.from(fiamme, (gruppo) => gruppo.position.y - 0.24), 1));

  // ---------------------------------------------------------------- materia
  const quale = attribute<'float'>('quale', 'float');
  const indice = float(instanceIndex) as unknown as FloatNode;
  const segue = matriciDi([...steli, ...fiamme], indice.add(quale.mul(TUTTI)) as unknown as FloatNode);
  const radice = matriciDi(steli, indice);
  /** Per ogni lume: l'ultimo in piedi prende la tinta, quello sotto il puntatore si ravviva. */
  const segni = Array.from({ length: TUTTI }, () => new THREE.Vector2());
  const segno = uniformArray(segni, 'vec2').element(instanceIndex) as unknown as THREE.Node<'vec2'>;
  const vampa = uniform(0);
  /** 1 = visti dalla mappa: gli steli si abbassano e la fiamma scende con loro. */
  const piatto = uniform(0);
  const viva = segno.y.max(vampa).mul(quale);
  const p = positionGeometry;
  const orlo = attribute<'float'>('orlo', 'float');
  const lontano = distance(cameraPosition, radice.mul(vec4(0, 1, 0, 1)).xyz) as unknown as FloatNode;
  // Un lume addosso alla camera coprirebbe tutto il quadro, e il vento ce lo piega dentro: anche quello si abbassa.
  const basso = piatto.mul(RASO).max(float(1).sub(smoothstep(0.5, 0.8, lontano)));
  const cresce = orlo.mul(FILO / S).mul(lontano).mul(lastre.u.grande).div(lastre.u.focale);
  const allunga = p.y.sub(0.3).div(NORMA - 0.3).clamp(0, 1).mul(attribute<'float'>('alto', 'float').sub(NORMA)).mul(float(1).sub(quale));
  const material = lastre.materia({
    segue,
    posizione: vec3(
      p.x.mul(viva.mul(0.25).add(1)).add(sign(p.x).mul(cresce).mul(0.8)),
      p.y.add(allunga).mul(viva.mul(0.45).add(1)).mul(float(1).sub(basso)).sub(basso.mul(attribute<'float'>('alto', 'float')).mul(quale))
        .add(smoothstep(0, 1.48, p.y).mul(3.4).sub(1).mul(cresce)),
      p.z.mul(viva.mul(0.25).add(1)).add(sign(p.z).mul(cresce).mul(0.8)),
    ) as unknown as Vec3Node,
    // Piede, stelo e fiamma dello stesso lume hanno lo stesso passo.
    passo: lastre.passoA(lontano),
    ritocca: (tono, luce) => {
      const eStelo = float(1).sub(quale);
      // Da lontano uno stelo lavorato è una macchia: resta un candeliere nero, e si vede la fiamma.
      const nero = eStelo.mul(float(1).sub(lastre.daVicino(lontano))).max(orlo);
      // Ultimo in piedi, sotto la mano, nero: in un vettore solo, perché WebGPU ne fa passare sedici in tutto dai vertici ai frammenti.
      const stati = varying(vec3(segno.x.mul(eStelo), segno.y.mul(eStelo), nero)) as unknown as Vec3Node;
      const acceso = mix(mix(tono, float(0), stati.z), mix(2, 3.3, luce), stati.x);
      // Sotto la mano lo stelo si rovescia: carta dove guarda di lato, tinta altrove.
      return mix(acceso, mix(2, 4, step(0.4, abs(normalWorld.x))), stati.y) as unknown as FloatNode;
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'lumi';
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  Object.assign(mesh.userData, dati(S, 1), { glow: 1 });

  const piede = new THREE.Vector3();
  const cima = new THREE.Vector3();
  const vicino = new THREE.Vector3();
  return {
    mesh,
    vampa,
    piatto,
    /** Il lume più vicino al raggio tra quelli accesi, o -1; `dove` riceve il punto dello stelo che ci passa accanto. */
    sotto(raggio: THREE.Ray, dove: THREE.Vector3): number {
      let scelto = -1;
      let meglio = PRESA * PRESA;
      for (let i = 0; i < TUTTI; i++) {
        if (partita.vivi[i]! < 0.9) continue;
        steli[i]!.getWorldPosition(piede);
        fiamme[i]!.getWorldPosition(cima).addScaledVector(THREE.Object3D.DEFAULT_UP, 0.24);
        const d = raggio.distanceSqToSegment(piede, cima, undefined, vicino);
        if (d >= meglio) continue;
        [scelto, meglio] = [i, d];
        dove.copy(vicino);
      }
      return scelto;
    },
    /** Dov'è adesso la fiamma di un lume, in unità mondo. */
    fiamma: (i: number, dove: THREE.Vector3): THREE.Vector3 => fiamme[i]!.getWorldPosition(dove),
    /** Dove ci si posa su un lume caduto, in unità mondo: l'orlo del piattino, che a stelo sdraiato guarda in su. */
    posa: (i: number, dove: THREE.Vector3): THREE.Vector3 => steli[i]!.localToWorld(dove.set(0, (fiamme[i]!.position.y - 0.2) * (1 - RASO * piatto.value), -0.4)),
    update(dt: number, toccato: number): void {
      // Il motore rimette i suoi materiali ogni volta che mostra il mondo.
      if (nascosti[0]?.material !== nulla) for (const pezzo of nascosti) pezzo.material = nulla;
      for (let i = 0; i < TUTTI; i++) {
        const stelo = steli[i]!.children[0] as THREE.Mesh | undefined;
        segni[i]!.x = (stelo?.userData.ultimo as number | undefined) ?? 0;
        segni[i]!.y += ((i === toccato ? 1 : 0) - segni[i]!.y) * (reducedMotion ? 1 : Math.min(1, dt * 16));
      }
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      nulla.dispose();
    },
  };
}
