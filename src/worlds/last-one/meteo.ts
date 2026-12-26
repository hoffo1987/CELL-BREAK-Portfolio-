import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cross, float, Fn, mix, normalize, positionGeometry, select, sin, smoothstep, step, uniform, varying, vec3, vec4 } from 'three/tsl';
import { clamp } from '../../engine/physics';
import type { Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Partita } from './arene';
import { caso } from './isola';

/**
 * Il tempo che fa, a colpi di sgorbia: ogni goccia, fiocco o foglio è una scheggia a due punte tolta dalla lastra.
 * Cambia con l'arena. Una parte delle schegge aspetta la folata: quando soffia attraversano il quadro di traverso.
 */

interface Tempo {
  /** Unità al secondo. */
  va: readonly [number, number, number];
  /** Mezza lunghezza e mezza larghezza di una scheggia. */
  forma: readonly [number, number];
  /** Quanto ondeggia e quanto si gira su se stessa. */
  sbanda: number;
  gira: number;
  /** Parte delle schegge in volo, 0-1. */
  fitto: number;
  /** Quante di carta e quante di tinta; le altre sono nere. */
  carta: number;
  tinta: number;
}

const CORIANDOLI: Tempo = { va: [0.05, 0.34, 0], forma: [0.042, 0.034], sbanda: 0.22, gira: 1, fitto: 0.3, carta: 0.45, tinta: 0.25 };
const PIOGGIA: Tempo = { va: [-1.5, -7.4, 0.5], forma: [0.32, 0.012], sbanda: 0, gira: 0, fitto: 1, carta: 0.72, tinta: 0 };
const NEVE: Tempo = { va: [-0.18, -0.55, 0.06], forma: [0.04, 0.036], sbanda: 0.3, gira: 0.25, fitto: 1, carta: 1, tinta: 0 };
const CENERE: Tempo = { va: [0.3, 0.4, 0.1], forma: [0.045, 0.019], sbanda: 0.34, gira: 0.7, fitto: 0.85, carta: 0.12, tinta: 0.2 };
const VENTO: Tempo = { va: [-4.6, -0.35, 0.4], forma: [0.46, 0.0095], sbanda: 0.12, gira: 0, fitto: 0.4, carta: 0.6, tinta: 0.1 };
const FOGLI: Tempo = { va: [-0.35, -0.5, 0.1], forma: [0.09, 0.062], sbanda: 0.42, gira: 0.9, fitto: 0.24, carta: 1, tinta: 0 };
/** Un tempo per arena, nell'ordine di `ARENE`. Nel gioco ognuna ne ha tanti: qui se n'è scelto uno che la racconti. */
const TEMPI = [CORIANDOLI, CORIANDOLI, NEVE, VENTO, CENERE, PIOGGIA, PIOGGIA, VENTO, CORIANDOLI, FOGLI, CENERE] as const;

/** Contando le condizioni meteo passano uno dopo l'altro, dal più lieve al più violento. */
const PROVA = [NEVE, PIOGGIA, CENERE, VENTO, FOGLI] as const;
const OGNI = 1.5;

const QUANTE = 420;
/** Le prime si alzano solo col vento. */
const RAFFICA = 54;
const SCATOLA = { x: 5.4, y: 3.7, z: 3.4 };

export function preparaMeteo(partita: Partita, reducedMotion: boolean) {
  const r = caso('meteo');
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0.8, -0.3, 0, 1, 0.25, 0, 0, 1, 0, -0.8, 0.3, 0, -1, -0.25, 0], 3));
  geometry.setIndex([0, 1, 5, 1, 2, 4, 1, 4, 5, 2, 3, 4]);
  geometry.instanceCount = QUANTE;
  geometry.setAttribute('seme', new THREE.InstancedBufferAttribute(Float32Array.from({ length: QUANTE * 4 }, () => r()), 4));
  geometry.setAttribute('sorta', new THREE.InstancedBufferAttribute(Float32Array.from({ length: QUANTE * 2 }, (_, k) => (k % 2 ? r() : k / 2 < RAFFICA ? 1 : 0)), 2));

  const u = {
    strada: uniform(new THREE.Vector3()),
    va: uniform(new THREE.Vector3(0, 1, 0)),
    forma: uniform(new THREE.Vector2()),
    sbanda: uniform(0),
    gira: uniform(0),
    fitto: uniform(0),
    carta: uniform(0),
    tinta: uniform(0),
    corsa: uniform(0),
    soffio: uniform(0),
    ora: uniform(0),
  };
  const seme = attribute<'vec4'>('seme', 'vec4');
  const sorta = attribute<'vec2'>('sorta', 'vec2');
  const inRaffica = sorta.x;
  const meta = vec3(SCATOLA.x, SCATOLA.y, SCATOLA.z);

  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  material.positionNode = Fn(() => {
    const svelta = seme.w.mul(0.6).add(0.7);
    const strada = mix(u.strada, vec3(u.corsa, 0, 0), inRaffica);
    const vita = seme.xyz.add(strada.mul(svelta).div(meta.mul(2))).fract().toVar();
    const dove = vita.sub(0.5).mul(2).mul(meta).add(vec3(0.4, 0.3, -0.7)).toVar();
    const onda = u.ora.mul(seme.w.mul(1.2).add(0.6)).add(seme.y.mul(40)).toVar();
    dove.addAssign(vec3(sin(onda), sin(onda.mul(0.7)).mul(0.3), sin(onda.mul(0.83).add(1.4))).mul(mix(u.sbanda, 0.1, inRaffica)));

    const verso = normalize(mix(u.va, vec3(-1, -0.12, 0.1), inRaffica)).toVar();
    const occhio = cameraPosition.sub(dove).toVar();
    const lontano = occhio.length();
    // Chi gira su se stesso si vede ora di piatto ora di taglio, e la punta va dove capita.
    const gira = u.gira.mul(float(1).sub(inRaffica)).toVar();
    const storto = seme.z.mul(6.28).add(onda.mul(gira)).mul(step(0.01, gira));
    const lato0 = normalize(cross(verso, occhio)).toVar();
    const lungo = verso.mul(storto.cos()).add(lato0.mul(storto.sin())).toVar();
    const lato = normalize(cross(lungo, occhio)).toVar();
    const forma = mix(u.forma, vec3(0.62, 0.011, 0).xy, inRaffica).mul(seme.x.mul(0.8).add(0.6));
    const taglio = mix(1, sin(onda.mul(3.1)).abs().mul(0.8).add(0.2), gira.min(1));
    const vivo = mix(step(sorta.y, u.fitto), step(sorta.y, u.soffio), inRaffica);
    // Nasce e muore a punta. Vicino alla camera non cresce più: grande come un pugno sembrerebbe un buco nella stampa.
    const daPresso = smoothstep(0.7, 1.7, lontano).mul(lontano.div(4.2).min(1));
    const grande = vivo.mul(sin(vita.y.mul(Math.PI)).mul(1.8).min(1)).mul(sin(vita.x.mul(Math.PI)).mul(2.5).min(1)).mul(daPresso);
    const p = positionGeometry;
    return dove.add(lungo.mul(p.y).mul(forma.x).mul(grande)).add(lato.mul(p.x).mul(forma.y).mul(grande).mul(taglio));
  })() as unknown as Vec3Node;
  const colore = select(seme.w.lessThan(u.carta), vec4(0, 0, 0, 0.05), select(seme.w.lessThan(u.carta.add(u.tinta)), vec4(0, 1, 0, 0.05), vec4(1, 0, 0, 0.05)));
  material.outputNode = varying(mix(colore, vec4(0, 0, 0, 0.05), inRaffica.mul(step(0.3, seme.z)))) as unknown as Vec4Node;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'meteo';
  mesh.frustumCulled = false;

  let arena = -1;
  let tempo: Tempo = CORIANDOLI;
  /** 0 = niente in aria: tra un tempo e l'altro il cielo si pulisce. */
  let presenza = 0;
  let ora = 0;
  const metti = (nuovo: Tempo): void => {
    tempo = nuovo;
    u.va.value.set(...nuovo.va);
    u.sbanda.value = nuovo.sbanda;
    u.gira.value = nuovo.gira;
    u.carta.value = nuovo.carta;
  };
  metti(CORIANDOLI);
  return {
    mesh,
    /** `festa` 0-1: qualunque tempo faccia, si riempie di coriandoli. `fermo`: smette. `prova`: li fa vedere tutti, a turno. */
    update(dt: number, festa: number, fermo: number, prova: number): void {
      ora = prova > 0.1 ? ora + dt : 0;
      const voluto = prova > 0.1 ? PROVA[Math.floor(ora / OGNI) % PROVA.length]! : festa > 0.4 ? CORIANDOLI : TEMPI[partita.arena]!;
      if (arena < 0 || reducedMotion) {
        arena = partita.arena;
        metti(voluto);
        presenza = 1;
      }
      const giusto = voluto === tempo;
      presenza = clamp(presenza + (giusto ? dt / 0.5 : -dt / 0.25), 0, 1);
      if (!giusto && presenza === 0) metti(voluto);
      const q = presenza * presenza * (3 - 2 * presenza) * (1 - fermo);
      u.forma.value.set(tempo.forma[0] * q, tempo.forma[1] * q);
      u.fitto.value = Math.min(1, tempo.fitto + festa * 0.7 + prova * 0.6);
      // Contando, dietro è tutto nero: le schegge nere passano in tinta, o la cenere non si vedrebbe.
      u.tinta.value = prova > 0.1 ? 1 : tempo.tinta;
      u.soffio.value += (clamp(partita.folata * 1.25, 0, 1) * (1 - fermo) - u.soffio.value) * Math.min(1, dt * 6);
      if (reducedMotion) return;
      const { x, y, z } = u.va.value;
      u.strada.value.x += (x - partita.folata * 2.2) * dt;
      u.strada.value.y += y * dt * (1 + festa * 0.8);
      u.strada.value.z += z * dt;
      u.corsa.value -= (2 + partita.folata * 7) * dt;
      u.ora.value += dt;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
