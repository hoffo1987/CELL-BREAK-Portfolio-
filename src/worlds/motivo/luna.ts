import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraViewMatrix, dot, exp, float, Fn, fract, max, mix, normalize, normalMap, normalView, positionLocal, positionViewDirection, pow,
  reflect, smoothstep, step, texture, transformNormalToView, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Tinte } from './tinte';

type Mappe = Readonly<Record<'pelle' | 'palpebre' | 'occhio', THREE.MeshStandardMaterial>>;

/**
 * La luce sulla luna è quella del gioco: una sola fonte in alto a sinistra, il mare di nuvole che rimanda freddo,
 * il sangue della pietra sul confine dell'ombra. Con la paura diventa brace, con la pace diventa mattino.
 */
export function creaLuna(mappe: Mappe, orbite: readonly [THREE.Vector3, THREE.Vector3], tinte: Tinte) {
  const paura = uniform(0);
  const pace = uniform(0);
  /** Quanto oro è già colato nella crepa di stanotte, 0-1. */
  const oro = uniform(0);
  /** Verso la corona, visto dalla luna; quanto ha girato, in giri; quante candele sono accese, 0-1. Le si specchia negli occhi. */
  const versoCorona = uniform(new THREE.Vector3(0, 0, 1));
  const girata = uniform(0);
  const candele = uniform(1);
  const sole = vec3(-0.586, 0.557, 0.588);
  /** Quanto un punto è lontano dal centro dell'occhio più vicino. */
  const dallOcchio = positionLocal.distance(vec3(...orbite[0].toArray())).min(positionLocal.distance(vec3(...orbite[1].toArray())));
  const calda = mix(mix(vec3(1.24, 1.08, 0.82), vec3(1, 0.375, 0.2), paura), vec3(1.02, 0.85, 0.74), pace);
  const fredda = mix(mix(vec3(0.105, 0.19, 0.235), vec3(0.12, 0.03, 0.062), paura), vec3(0.32, 0.29, 0.42), pace);

  /** `d` è il punto sulla sfera: il peso di una testa si vede da lì, non dalle rughe. */
  const illumina = (alb: Vec3Node, n: Vec3Node, d: Vec3Node, ao: FloatNode, ombra: FloatNode, dorata: FloatNode, lustro: number): Vec3Node => {
    const L = normalize(transformNormalToView(sole)).toVar();
    const V = positionViewDirection;
    const a = dot(n, L).toVar();
    const k = a.add(0.1).div(1.1).clamp(0, 1).mul(ombra).toVar();
    k.assign(k.mul(float(1.35).sub(k.mul(0.35))));
    const ma = dot(d, sole).toVar();
    const fo = smoothstep(-0.34, 0.56, ma).toVar();
    k.mulAssign(mix(0.3, 1.04, fo));
    const C = fredda.mul(mix(0.7, 1, fo));
    const su = n.y.mul(0.5).add(0.5);
    const dietro = max(dot(n, vec3(0.62, -0.62, 0.48)), 0);
    const rimando = mix(mix(vec3(0.08, 0.05, 0.075), vec3(0.44, 0.095, 0.038), paura), vec3(0.3, 0.2, 0.16), pace);
    const intorno = C.mul(su.mul(0.45).add(0.55)).add(rimando.mul(dietro).mul(paura.mul(0.3).add(0.7)));
    const nelleRughe = mix(vec3(0.06, 0.03, 0.022), vec3(0.1, 0.02, 0.012), paura).mul(float(1).sub(ao)).mul(fo);
    const c = alb.mul(calda.mul(k).mul(mix(0.55, 0.82, ao)).add(intorno.mul(pow(ao, 3))).add(nelleRughe)).toVar();
    const confine = ma.sub(0.04).div(0.23);
    const alConfine = exp(confine.mul(confine).negate()).mul(ombra.mul(0.22).add(0.1)).mul(ao.mul(0.6).add(0.4));
    c.addAssign(alb.mul(vec3(0.34, 0.105, 0.075)).mul(k.mul(float(1).sub(k)).mul(1.05).add(alConfine)));
    const H = normalize(L.add(V));
    const nh = max(dot(n, H), 0).toVar();
    c.addAssign(calda.mul(pow(nh, 26)).mul(ombra).mul(lustro).mul(step(0, a)));
    // L'oro c'è solo dove qualcosa si è rotto e qualcuno l'ha riparato.
    const R = reflect(V.negate(), n);
    const cielo = smoothstep(-0.35, 0.9, R.y.mul(0.55).sub(R.x.mul(0.62)).add(R.z.mul(0.35)));
    const scintilla = vec3(1, 0.7, 0.34).mul(pow(nh, 36).mul(0.9).add(pow(nh, 150).mul(2.4))).mul(ombra.mul(0.7).add(0.3));
    const lamina = vec3(0.66, 0.355, 0.1).mul(cielo.mul(1.35).add(0.12)).mul(calda).mul(ao.mul(0.6).add(0.45)).add(scintilla);
    c.assign(mix(c, lamina, dorata));
    const nv = max(dot(n, V), 0);
    // All'alba il sole le sta dietro, a destra: da quella parte il bordo s'indora.
    const mattino = mix(vec3(0.5, 0.36, 0.42), vec3(5.2, 2.5, 0.8), smoothstep(0.1, 0.9, d.x.add(d.y.mul(0.3))));
    const orlo = mix(mix(vec3(0.17, 0.29, 0.35), vec3(0.75, 0.2, 0.1), paura), mattino, pace);
    c.addAssign(pow(float(1).sub(nv), mix(3.2, 2.3, pace)).mul(0.42).mul(orlo).mul(ao.mul(0.6).add(0.4)));
    // Il cielo della notte sporca appena anche lei.
    const caldo = c.mul(vec3(1.05, 0.99, 0.92));
    return mix(caldo, tinte.mezzo.mul(1.4), 0.045) as unknown as Vec3Node;
  };

  const base = (): THREE.MeshBasicNodeMaterial => new THREE.MeshBasicNodeMaterial();

  const pelle = base();
  pelle.colorNode = Fn(() => {
    const dati = texture(mappe.pelle.aoMap!, uv()).toVar();
    const crepa = texture(mappe.pelle.emissiveMap!, uv()).toVar();
    const d = normalize(positionLocal).toVar();
    const alb = texture(mappe.pelle.map!, uv()).rgb.toVar();
    const numero = crepa.g.mul(16).round().toVar();
    const vicino = smoothstep(0.02, 0.3, dati.b);
    // Una crepa a notte: le prime due sono già ricucite, la terza è di stanotte. La nona è più vecchia del gioco.
    const antica = step(8.5, numero).mul(step(numero, 9.5)).add(step(0.5, numero).mul(step(numero, 2.5)));
    const diStanotte = step(2.5, numero).mul(step(numero, 3.5));
    const cola = antica.add(diStanotte.mul(step(crepa.r, oro))).add(step(0.5, numero).mul(step(crepa.r, pace.mul(1.1).sub(0.1))).mul(step(0.05, pace))).clamp(0, 1);
    const dorata = vicino.mul(cola).mul(step(0.01, dati.b)).toVar();
    const n = normalize(normalMap(texture(mappe.pelle.normalMap!, uv()), vec2(1.15))).toVar();
    // Dove le palpebre entrano nella pietra c'è una piega scura: senza, sembrano appoggiate.
    const piega = smoothstep(0.268, 0.176, dallOcchio).toVar();
    alb.mulAssign(mix(vec3(1), vec3(0.4, 0.27, 0.22), piega.mul(piega)));
    const c = illumina(
      alb as unknown as Vec3Node,
      n as unknown as Vec3Node,
      d as unknown as Vec3Node,
      dati.r.mul(float(1).sub(piega.mul(0.45))) as unknown as FloatNode,
      dati.g.mul(float(1).sub(piega.mul(0.35))) as unknown as FloatNode,
      dorata as unknown as FloatNode,
      0.035,
    ).toVar();
    // Quando ha paura, nelle crepe ancora aperte si vede la brace.
    const dentro = exp(crepa.b.mul(-0.1).div(0.006)).mul(float(1).sub(dorata)).mul(smoothstep(0.42, 0.95, paura));
    c.addAssign(mix(vec3(0.42, 0.045, 0.012), vec3(2, 0.52, 0.1), dentro).mul(dentro).mul(step(0.02, dati.b)));
    // Appena colato è ancora caldo.
    const fresco = exp(oro.sub(crepa.r).max(0).mul(-7)).mul(step(crepa.r, oro)).mul(diStanotte).mul(dorata).mul(float(1).sub(smoothstep(0.9, 1, oro)));
    c.addAssign(vec3(3.1, 1.18, 0.22).mul(fresco));
    return vec4(c, 1);
  })() as unknown as Vec4Node;

  const palpebre = base();
  palpebre.colorNode = Fn(() => {
    const d = normalize(positionLocal);
    const n = normalize(normalMap(texture(mappe.palpebre.normalMap!, uv())));
    // Più ci si allontana dalla rima, più la palpebra affonda. E agli angoli dell'occhio si chiude nel buio.
    const angolo = smoothstep(0.105, 0.158, abs(positionLocal.x.sub(orbite[0].x)).min(abs(positionLocal.x.sub(orbite[1].x))));
    const affonda = max(smoothstep(0.862, 0.79, positionLocal.z), angolo);
    const c = illumina(
      texture(mappe.palpebre.map!, uv()).rgb.mul(mix(vec3(1.06, 1.02, 0.98), vec3(0.4, 0.27, 0.22), affonda)) as unknown as Vec3Node,
      n as unknown as Vec3Node,
      d as unknown as Vec3Node,
      float(0.8) as unknown as FloatNode,
      float(0.85) as unknown as FloatNode,
      float(0) as unknown as FloatNode,
      0.12,
    );
    return vec4(c, 1);
  })() as unknown as Vec4Node;

  const denti = base();
  denti.colorNode = vec4(texture(mappe.palpebre.map!, uv()).rgb.mul(calda).mul(0.34), 1) as unknown as Vec4Node;

  /** Un occhio è bagnato: il riflesso non gira con l'iride, resta dov'è la luce. */
  const occhi = base();
  occhi.colorNode = Fn(() => {
    const alb = texture(mappe.occhio.map!, uv()).rgb;
    const n = normalize(normalView).toVar();
    const L = normalize(transformNormalToView(sole));
    // La palpebra di sopra fa ombra sul bulbo, e agli angoli la luce non arriva.
    const ombra = smoothstep(0.62, 0.1, n.y).mul(smoothstep(0.98, 0.62, abs(n.x)).mul(0.6).add(0.4));
    const k = dot(n, L).add(0.28).div(1.28).clamp(0, 1);
    const c = alb.mul(calda.mul(k).mul(0.8).mul(ombra.mul(0.75).add(0.25)).add(fredda.mul(0.95))).toVar();
    const lampo = smoothstep(0.075, 0.03, n.xy.sub(vec2(-0.17, 0.2)).mul(vec2(1, 0.7)).length());
    const secondo = smoothstep(0.07, 0.02, n.xy.sub(vec2(0.2, -0.2)).mul(vec2(0.6, 1.2)).length());
    c.addAssign(calda.mul(lampo).mul(1.5).add(fredda.mul(secondo).mul(1.1)));
    c.addAssign(fredda.mul(pow(float(1).sub(max(n.z, 0)), 3)).mul(0.6));
    // Quello che guarda le si vede dentro: la corona, piccola, con le sue candele e chi ci sta in mezzo.
    const centro = normalize(positionViewDirection.add(cameraViewMatrix.transformDirection(versoCorona)));
    const q = n.xy.sub(centro.xy).div(vec2(0.2, 0.082)).toVar();
    const r = q.length();
    const cerchio = exp(r.sub(1).div(0.13).pow(2).negate());
    const a = q.y.atan(q.x).div(Math.PI * 2).add(girata);
    const punti = smoothstep(0.24, 0.05, abs(fract(a.mul(8)).sub(0.5))).mul(exp(r.sub(1).div(0.2).pow(2).negate()));
    const figura = smoothstep(0.24, 0.16, abs(q.x).add(q.y.sub(0.3).max(0).mul(0.16))).mul(smoothstep(-0.5, -0.3, q.y)).mul(smoothstep(1.9, 1.3, q.y));
    c.mulAssign(float(1).sub(figura.mul(0.62)));
    c.addAssign(vec3(1, 0.52, 0.17).mul(cerchio.mul(0.2).add(punti.mul(1.25))).mul(candele.mul(0.9).add(0.1)));
    return vec4(c, 1);
  })() as unknown as Vec4Node;

  const cantiere = base();
  cantiere.colorNode = vec4(
    attribute<'vec4'>('color', 'vec4').rgb.mul(calda.mul(max(dot(normalize(normalView), normalize(transformNormalToView(sole))), 0.12)).add(fredda)),
    1,
  ) as unknown as Vec4Node;

  const lume = base();
  lume.colorNode = vec4(vec3(1, 0.467, 0.135).mul(4.6), 1) as unknown as Vec4Node;

  return { materiali: { pelle, palpebre, denti, occhi, cantiere, lume }, paura, pace, oro, versoCorona, girata, candele };
}

/**
 * La luna, in unità dell'oggetto viste dalla camera di riposo: lontana e all'ultimo passo. Sta di lato alla figura, come nel gioco:
 * si devono vedere il cerchio intero e la bocca, che dicono tutto quello che pensa.
 */
const LUNA = {
  largo: { lontana: { x: -1.1, y: 1, raggio: 1.22 }, addosso: { x: -1, y: 1.2, raggio: 1.88 } },
  alto: { lontana: { x: -0.62, y: 1.2, raggio: 1.5 }, addosso: { x: -0.6, y: 1.3, raggio: 2.15 } },
} as const;
const DIETRO = 9;
/** Quanto la camera arretra quando i pezzi si aprono. */
const ARRETRA = { largo: 0.17, alto: 0.6 } as const;
/** Cadendo esita (`quotaCaduta`): in quel momento la faccia sta appena dietro la corona, e il resto lo fa tutto nel cedere. O la si vedrebbe trapassarla. */
const ESITA = { quota: 0.89, qui: 0.42 } as const;
const scende = (f: number): number => (f < ESITA.quota ? (f / ESITA.quota) * ESITA.qui : 1 - ((1 - f) / (1 - ESITA.quota)) * (1 - ESITA.qui));

/**
 * Dove sta la luna. Il posto si calcola dalla camera di riposo e resta quello: quando la camera se ne va in giro a leggere,
 * le si può girare attorno, darle le spalle, arrivarle davanti alla faccia.
 */
export function creaPostoLuna(inclina: number) {
  const X = new THREE.Vector3(1, 0, 0);
  const Y = new THREE.Vector3(0, Math.cos(inclina), -Math.sin(inclina));
  const Z = new THREE.Vector3(0, Math.sin(inclina), Math.cos(inclina));
  const riposo = new THREE.Quaternion().setFromAxisAngle(X, -inclina);
  const occhio = new THREE.Vector3();
  const euler = new THREE.Euler();
  const centro = new THREE.Vector3();
  const volta = new THREE.Quaternion();
  const fronte = new THREE.Vector3();
  const posto = { centro, volta, raggio: 1, fronte, su: Y, verso: Z };
  /** Distanza della camera di riposo. La si misura quando ci si è davvero: dipende dalla finestra. */
  let distanza = 0;

  /** `misura`: la distanza della camera adesso, se è quella di riposo, altrimenti 0. `f` 0-1: quanto è caduta, coi tempi del gioco. */
  const colloca = (
    misura: number, aside: { x: number; y: number }, isVerticale: boolean, apre: number, passo: number, f: number, dondola: number, respiro: number,
    dt: number,
  ): void => {
    if (misura > 0) distanza = distanza === 0 ? misura : distanza + (misura - distanza) * (1 - Math.exp(-dt * 6));
    const quadro = isVerticale ? 'alto' : 'largo';
    const { lontana, addosso } = LUNA[quadro];
    const cala = scende(f);
    const x = lontana.x + (addosso.x - lontana.x) * passo;
    const y = lontana.y + (addosso.y - lontana.y) * passo - cala * 1.5 + dondola;
    const raggio = lontana.raggio + (addosso.raggio - lontana.raggio) * passo + cala * 1.9;
    const d = (distanza || 7.9) * (1 + apre * ARRETRA[quadro]);
    occhio.set(0, 0, 0).addScaledVector(X, aside.x * d).addScaledVector(Y, aside.y * d).addScaledVector(Z, d);
    // Dal centro dell'oggetto si prolunga la linea di vista: a riposo resta dietro la corona anche se la pagina la sposta.
    const lontano = occhio.length();
    const ingrandisce = (lontano + DIETRO - cala * 5.5) / lontano;
    centro.copy(occhio).negate().addScaledVector(X, x).addScaledVector(Y, y).multiplyScalar(ingrandisce).add(occhio);
    posto.raggio = raggio * ingrandisce;
    volta.setFromEuler(euler.set(0.02 + respiro + cala * 0.14, 0.09 - passo * 0.05, 0.05 + respiro * 0.7)).premultiply(riposo);
    // In cima alla fronte: ci si attaccano la fune e il cartellino.
    fronte.copy(centro).addScaledVector(X, -posto.raggio * 0.3).addScaledVector(Y, posto.raggio * 0.78).addScaledVector(Z, posto.raggio * 0.5);
  };
  return { posto, colloca, dimentica: () => (distanza = 0) };
}
