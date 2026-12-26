import * as THREE from 'three/webgpu';
import { abs, atan, exp2, float, floor, Fn, fract, int, length, log2, max, mix, screenCoordinate, smoothstep, step, uniform, uniformArray, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec4Node } from '../../engine/worlds/types';
import type { Partita } from './arene';
import { ANELLO, POSTI, S } from './isola';
import { incidi, solchi, sorte } from './lastre';
import { PONENTE } from './regia';

/**
 * Il cielo ha un raggio per concorrente: quando uno cade il suo si riempie di nero, finché ne resta uno solo.
 * Di norma i raggi escono dall'anello; controluce escono dal sole, che è un tondo di carta appoggiato all'orizzonte.
 */

export const RAGGI = 24;
/** Il sole basso di «Come è andata». */
export const TRAMONTO = new THREE.Vector3(-Math.sin(PONENTE), 0.19, -Math.cos(PONENTE)).normalize();
/** Colpi per raggio ammessi: pochi gradini, così avvicinandosi i raggi non formicolano. */
const COLPI = [2, 3, 4, 6, 8, 11, 15, 20];

export type Cielo = ReturnType<typeof preparaCielo>;

export function preparaCielo(partita: Partita, camera: THREE.PerspectiveCamera, u: { focale: { value: number }; grande: { value: number } }) {
  /** Il soggetto sullo schermo, in pixel veri: i raggi sono ancorati a lui. */
  const centro = uniform(new THREE.Vector2(400, 300));
  const alone = uniform(200);
  const px = screenCoordinate.xy.sub(centro) as unknown as Vec2Node;
  /** Un raggio per lume, in ordine d'angolo: quello di destra sta a destra, quello davanti punta in basso. */
  const ordine = POSTI.map((posto, i) => ({ i, a: posto.angolo })).sort((a, b) => a.a - b.a).map((x) => x.i);
  const accesi = Array.from({ length: RAGGI }, () => 1);
  const raggi = uniformArray(accesi, 'float');
  const ondeggia = uniform(0);
  /** Quando ne restano pochi i loro raggi diventano di carta: alla fine nel nero ce n'è uno solo. */
  const restano = uniform(0);
  const fitti = uniform(6);
  const sole = uniform(0);
  /** 1 = tutto nero, e nero pieno: attorno ai pezzi resta solo il filo che li stacca. */
  const spento = uniform(0);
  /** 1 = tavola smontata: i raggi si allontanano dal centro e dietro ai pezzi resta tinta piena. */
  const tavola = uniform(0);

  const nodo = Fn(() => {
    // Zero in basso, cresce verso destra: lo stesso verso degli angoli in pianta.
    const angolo = fract(atan(px.x, px.y).div(Math.PI * 2).add(0.5).add(ondeggia)).toVar();
    const giro = angolo.mul(RAGGI).toVar();
    const quale = floor(giro);
    const dentro = abs(fract(giro).sub(0.5)).mul(2);
    const lontano = length(px).div(alone).toVar();
    const filo = float(1.4).div(max(length(px).mul((Math.PI * 2) / RAGGI / 2), 1));
    const vivo = float(raggi.element(int(quale)) as unknown as FloatNode);
    const aperto = float(1).sub(smoothstep(vivo.sub(filo), vivo.add(filo), dentro)).mul(step(0.01, vivo));

    // Le giunte tra una fascia e la successiva cadono a distanze diverse, altrimenti si vedrebbe un cerchio.
    const fuga = log2(lontano.div(1.45).max(0.01)).add(sorte(floor(angolo.mul(RAGGI * 3)) as unknown as FloatNode).mul(0.7)).toVar();
    const fascia = floor(fuga).max(0);
    const { solco, caso } = solchi(angolo.mul(RAGGI).mul(fitti).mul(exp2(fascia)) as unknown as FloatNode, fuga.mul(2.3) as unknown as FloatNode);
    // Attorno all'anello c'è il nero; da lì si aprono i raggi, uno nella tinta e uno nel nero. Il sole invece arde fino al bordo.
    const apre = mix(smoothstep(1.5, 2.05, lontano), 1, sole);
    const chiaro = mix(3.2, 2, smoothstep(mix(1.9, 1.1, sole), mix(3.2, 3.6, sole), lontano));
    const scuro = mix(1.25, 0.3, smoothstep(1.8, 4, lontano));
    const tono = mix(mix(chiaro, scuro, quale.mod(2)), 3.7, restano).mul(apre).mul(aperto).toVar();
    tono.assign(tono.add(caso.sub(0.5).mul(0.3).mul(step(0.2, tono)).mul(step(tono, 1.9))));
    // Il tondo del sole è carta pulita, con qualche cresta di tinta verso il bordo.
    tono.assign(mix(tono, mix(float(4), 3.4, smoothstep(0.72, 1, lontano)), step(lontano, 1.02).mul(step(0.5, sole))));
    const sgombro = tavola.mul(14).add(1.4);
    tono.assign(mix(2, tono, smoothstep(sgombro, sgombro.mul(1.3), lontano).max(step(tavola, 0.001))));
    // La z resta a zero: contro il nero del cielo i pezzi si fondono, senza una riga attorno.
    const lastra = incidi(tono.mul(float(1).sub(spento)) as unknown as FloatNode, solco, float(0.12) as unknown as FloatNode);
    return vec4(lastra.xy, step(0.98, spento), 1);
  })() as unknown as Vec4Node;

  const disco = new THREE.Vector3(...ANELLO.centro).multiplyScalar(S);
  const punto = new THREE.Vector3();
  const versoSole = new THREE.Vector3();
  return {
    nodo,
    centro,
    alone,
    ondeggia,
    restano,
    sole,
    spento,
    tavola,
    /** Segue il disco sullo schermo; `tramonto` 0-1 sposta il centro dei raggi sul sole basso, grande quanto permette lo spazio libero. */
    update(anello: THREE.Object3D, dimensioni: THREE.Vector2, tramonto: number, mezzaFinestra: number): void {
      anello.localToWorld(punto.copy(disco));
      const distanza = Math.max(0.4, punto.distanceTo(camera.position));
      punto.project(camera);
      let x = (punto.x * 0.5 + 0.5) * dimensioni.x;
      let y = (0.5 - punto.y * 0.5) * dimensioni.y;
      let raggio = (ANELLO.disco * S * u.focale.value) / distanza;
      if (tramonto > 0) {
        versoSole.copy(camera.position).addScaledVector(TRAMONTO, 80).project(camera);
        x += ((versoSole.x * 0.5 + 0.5) * dimensioni.x - x) * tramonto;
        y += ((0.5 - versoSole.y * 0.5) * dimensioni.y - y) * tramonto;
        raggio += (Math.min(dimensioni.y * 0.235, mezzaFinestra * 0.8) - raggio) * tramonto;
      }
      centro.value.set(x, y);
      alone.value = raggio;
      const voluti = raggio / (24 * u.grande.value);
      let meglio = COLPI[0]!;
      for (const n of COLPI) if (Math.abs(Math.log(n / voluti)) < Math.abs(Math.log(meglio / voluti))) meglio = n;
      fitti.value = meglio;
      sole.value = tramonto > 0.55 ? 1 : 0;
      for (let k = 0; k < RAGGI; k++) accesi[k] = partita.vivi[ordine[k]!]!;
    },
  };
}
