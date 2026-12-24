import * as THREE from 'three/webgpu';
import { attribute, dot, exp, float, Fn, max, mix, normalize, normalMap, normalView, positionLocal, positionViewDirection, pow, reflect, smoothstep, step, texture, transformNormalToView, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Tinte } from './tinte';

/**
 * La luce sulla luna è quella del gioco: una sola fonte in alto a sinistra, il mare di nuvole che rimanda freddo,
 * il sangue della pietra sul confine dell'ombra. Con la paura diventa brace, con la pace diventa mattino.
 */
export function creaLuna(mappe: { pelle: THREE.MeshStandardMaterial; palpebre: THREE.MeshStandardMaterial; occhio: THREE.MeshStandardMaterial }, tinte: Tinte) {
  const paura = uniform(0);
  const pace = uniform(0);
  /** Quanto oro è già colato nella crepa di stanotte, 0-1. */
  const oro = uniform(0);
  const sole = vec3(-0.586, 0.557, 0.588);
  const calda = mix(mix(vec3(1.24, 1.08, 0.82), vec3(1, 0.375, 0.2), paura), vec3(1.36, 1.13, 0.88), pace);
  const fredda = mix(mix(vec3(0.105, 0.19, 0.235), vec3(0.12, 0.03, 0.062), paura), vec3(0.265, 0.285, 0.375), pace);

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
    const intorno = C.mul(su.mul(0.45).add(0.55)).add(mix(mix(vec3(0.08, 0.05, 0.075), vec3(0.44, 0.095, 0.038), paura), vec3(0.3, 0.2, 0.16), pace).mul(dietro).mul(paura.mul(0.3).add(0.7)));
    const c = alb.mul(calda.mul(k).mul(mix(0.55, 0.82, ao)).add(intorno.mul(pow(ao, 3))).add(mix(vec3(0.06, 0.03, 0.022), vec3(0.1, 0.02, 0.012), paura).mul(float(1).sub(ao)).mul(fo))).toVar();
    const confine = ma.sub(0.04).div(0.23);
    c.addAssign(alb.mul(vec3(0.34, 0.105, 0.075)).mul(k.mul(float(1).sub(k)).mul(1.05).add(exp(confine.mul(confine).negate()).mul(ombra.mul(0.22).add(0.1)).mul(ao.mul(0.6).add(0.4)))));
    const H = normalize(L.add(V));
    const nh = max(dot(n, H), 0).toVar();
    c.addAssign(calda.mul(pow(nh, 26)).mul(ombra).mul(lustro).mul(step(0, a)));
    // L'oro c'è solo dove qualcosa si è rotto e qualcuno l'ha riparato.
    const R = reflect(V.negate(), n);
    const cielo = smoothstep(-0.35, 0.9, R.y.mul(0.55).sub(R.x.mul(0.62)).add(R.z.mul(0.35)));
    const lamina = vec3(0.66, 0.355, 0.1).mul(cielo.mul(1.35).add(0.12)).mul(calda).mul(ao.mul(0.6).add(0.45)).add(vec3(1, 0.7, 0.34).mul(pow(nh, 36).mul(0.9).add(pow(nh, 150).mul(2.4))).mul(ombra.mul(0.7).add(0.3)));
    c.assign(mix(c, lamina, dorata));
    const nv = max(dot(n, V), 0);
    c.addAssign(pow(float(1).sub(nv), 3.2).mul(0.42).mul(mix(mix(vec3(0.17, 0.29, 0.35), vec3(0.75, 0.2, 0.1), paura), vec3(0.5, 0.42, 0.36), pace)).mul(ao.mul(0.6).add(0.4)));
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
    const c = illumina(alb as unknown as Vec3Node, n as unknown as Vec3Node, d as unknown as Vec3Node, dati.r as unknown as FloatNode, dati.g as unknown as FloatNode, dorata as unknown as FloatNode, 0.035).toVar();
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
    return vec4(illumina(texture(mappe.palpebre.map!, uv()).rgb as unknown as Vec3Node, n as unknown as Vec3Node, d as unknown as Vec3Node, float(0.8) as unknown as FloatNode, float(0.85) as unknown as FloatNode, float(0) as unknown as FloatNode, 0.12), 1);
  })() as unknown as Vec4Node;

  const denti = base();
  denti.colorNode = vec4(texture(mappe.palpebre.map!, uv()).rgb.mul(calda).mul(0.34), 1) as unknown as Vec4Node;

  /** Un occhio è bagnato: il riflesso non gira con l'iride, resta dov'è la luce. */
  const occhi = base();
  occhi.colorNode = Fn(() => {
    const alb = texture(mappe.occhio.map!, uv()).rgb;
    const n = normalize(normalView).toVar();
    const L = normalize(transformNormalToView(sole));
    // La palpebra di sopra fa ombra sul bulbo.
    const ombra = smoothstep(0.62, 0.1, n.y);
    const k = dot(n, L).add(0.28).div(1.28).clamp(0, 1);
    const c = alb.mul(calda.mul(k).mul(0.8).mul(ombra.mul(0.75).add(0.25)).add(fredda.mul(0.95))).toVar();
    const lampo = smoothstep(0.075, 0.03, n.xy.sub(vec2(-0.17, 0.2)).mul(vec2(1, 0.7)).length());
    const secondo = smoothstep(0.07, 0.02, n.xy.sub(vec2(0.2, -0.2)).mul(vec2(0.6, 1.2)).length());
    c.addAssign(calda.mul(lampo).mul(1.5).add(fredda.mul(secondo).mul(1.1)));
    c.addAssign(fredda.mul(pow(float(1).sub(max(n.z, 0)), 3)).mul(0.6));
    return vec4(c, 1);
  })() as unknown as Vec4Node;

  const cantiere = base();
  cantiere.colorNode = vec4(attribute<'vec4'>('color', 'vec4').rgb.mul(calda.mul(max(dot(normalize(normalView), normalize(transformNormalToView(sole))), 0.12)).add(fredda)), 1) as unknown as Vec4Node;

  const lume = base();
  lume.colorNode = vec4(vec3(1, 0.467, 0.135).mul(4.6), 1) as unknown as Vec4Node;

  return { materiali: { pelle, palpebre, denti, occhi, cantiere, lume }, paura, pace, oro };
}
