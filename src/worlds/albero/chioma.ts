import * as THREE from 'three/webgpu';
import { attribute, cos, cross, dot, Fn, length, max, mix, normalize, sin, smoothstep, step, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough, linear } from './aria';
import { FOOT, frontDelay, SCALE, WIND } from './ripresa';

/** Le foglie dell'ulivo originale: posizioni, assi e luce sono quelli del suo generatore, qui stanno in un solo mesh. */

/** Quante si staccano nel culmine, come nella ripresa. */
const LOOSE = 48;
const BYTES = 20;
/** Un numero primo: saltando di tanto si passa una volta sola da ogni foglia. */
const STRIDE = 7919;
/** I vertici di una coppia di foglie opposte: lungo la foglia, di traverso, da che parte. Punta e picciolo smussati, come una foglia d'ulivo. */
const BLADE = 6;
const CORNERS = [-1, 1].flatMap((side) => [[0, 0, side], [0.28, 1, side], [0.28, -1, side], [0.74, 0.8, side], [0.74, -0.8, side], [1, 0, side]] as const);
const FACES = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4];

export interface Sway {
  /** Piega dell'albero lungo il vento. */
  tree: { value: number };
  hover: { value: number };
}

/** Il movimento del legno e delle foglie è lo stesso campo, calcolato dalla posizione a riposo: così niente si stacca. */
export function treeBend(rest: Vec3Node, air: Aria, sway: Sway): Vec3Node {
  const from = rest.sub(vec3(FOOT.x, FOOT.y, FOOT.z));
  const h = max(from.y, 0).div(2.55);
  const out = length(from.xz);
  const main = (sway.tree as unknown as FloatNode).mul(h.pow(1.7)).mul(0.26);
  // Rami maggiori a 0,62 Hz, secondari a 1,15: ognuno con la sua fase.
  const phase = rest.x.mul(1.9).add(rest.z.mul(2.3));
  const force = (sway.tree as unknown as FloatNode).abs().mul(0.8).add(0.22);
  const limb = sin(air.timeNode.mul(3.9).add(phase)).mul(0.016).add(sin(air.timeNode.mul(7.2).add(phase.mul(2.7))).mul(0.007)).mul(out).mul(force);
  const push = main.add(limb);
  return rest.add(vec3(push.mul(WIND.x), main.mul(main).mul(-0.5).add(limb.mul(0.45)), push.mul(WIND.y))) as unknown as Vec3Node;
}

export async function loadLeaves(): Promise<THREE.BufferGeometry> {
  const response = await fetch(`${import.meta.env.BASE_URL}models/albero/foglie.bin`);
  if (!response.ok) throw new Error(`foglie.bin: ${response.status}`);
  const data = new DataView(await response.arrayBuffer());
  const count = data.getUint32(0, true);
  const low = [0, 1, 2].map((k) => data.getFloat32(4 + k * 4, true));
  const high = [0, 1, 2].map((k) => data.getFloat32(16 + k * 4, true));
  const total = count + LOOSE;

  // Un solo mesh già srotolato, dodici vertici per coppia: con istanze così piccole la scheda grafica lavora peggio.
  const root = new Float32Array(total * CORNERS.length * 4);
  const axis = new Int8Array(total * CORNERS.length * 4);
  const plane = new Int8Array(total * CORNERS.length * 4);
  const light = new Uint8Array(total * CORNERS.length * 4);
  const leaf = new Int8Array(total * CORNERS.length * 4);
  const index = new Uint32Array(total * 2 * FACES.length);
  for (let i = 0; i < total; i++) {
    // Prima quelle che volano via, nate da foglie sparse nella chioma senza toglierne nessuna. Poi le altre, mescolate:
    // così la prima metà del mesh è una chioma intera, solo più rada, e dove non serve si disegna quella.
    const loose = i < LOOSE ? i : -1;
    const o = 32 + (loose >= 0 ? (loose * 157) % count : ((i - LOOSE) * STRIDE) % count) * BYTES;
    const byte = (at: number): number => data.getInt8(o + at);
    const place = [0, 1, 2].map((k) => low[k]! + (data.getUint16(o + k * 2, true) / 65535) * (high[k]! - low[k]!));
    CORNERS.forEach((corner, c) => {
      const v = (i * CORNERS.length + c) * 4;
      root.set([place[0]!, place[1]!, place[2]!, loose >= 0 ? 1 + loose / LOOSE : 0], v);
      // Nel quarto numero: lunghezza e apertura della coppia, dimezzate per stare in un byte con segno.
      axis.set([byte(6), byte(7), byte(8), data.getUint8(o + 15) >> 1], v);
      plane.set([byte(9), byte(10), byte(11), data.getUint8(o + 18) >> 1], v);
      light.set([data.getUint8(o + 16), data.getUint8(o + 17), data.getUint8(o + 19), 0], v);
      leaf.set([corner[0] * 127, corner[1] * 127, corner[2] * 127, 0], v);
    });
    for (const leaf of [0, 1]) index.set(FACES.map((c) => (i * 2 + leaf) * BLADE + c), (i * 2 + leaf) * FACES.length);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(root, 4));
  geometry.setAttribute('aAxis', new THREE.BufferAttribute(axis, 4, true));
  geometry.setAttribute('aPlane', new THREE.BufferAttribute(plane, 4, true));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(light, 4, true));
  geometry.setAttribute('aLeaf', new THREE.BufferAttribute(leaf, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

/** Quanta chioma serve da `distance`: da lontano, o sfocata di `melt`, meno foglie e più grandi, così la massa resta quella. */
export function leafShare(distance: number, melt: number): number {
  const { smoothstep } = THREE.MathUtils;
  return (1 - 0.4 * smoothstep(distance, 3, 6.5) - 0.2 * smoothstep(distance, 6.5, 9)) * (1 - 0.4 * smoothstep(melt, 0.03, 0.06));
}

/** Disegna solo una parte delle foglie, 0-1. */
export function thin(leaves: THREE.BufferGeometry, share: number): void {
  leaves.drawRange.count = share >= 1 ? Infinity : Math.floor((leaves.getIndex()!.count * share) / FACES.length) * FACES.length;
}

/** Le foglie vere sono lunghe 5-7 centimetri: da qui sparirebbero, quindi crescono, quanto già nell'originale. */
const GROW = 2.1;

/** `bulk`: quanto ingrandirle, quando se ne disegnano meno. */
export function leafMaterial(air: Aria, sway: Sway, bulk: { value: number }): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const vNormal = varying(vec3(0), 'vFoglia') as unknown as Vec3Node;
  const vLight = varying(vec4(0), 'vLuce') as unknown as Vec4Node;
  const shape = attribute<'vec4'>('aLeaf', 'vec4');
  const root = attribute<'vec4'>('position', 'vec4');
  const axis = attribute<'vec4'>('aAxis', 'vec4');
  const plane = attribute<'vec4'>('aPlane', 'vec4');
  const light = attribute<'vec4'>('aLight', 'vec4');
  const arrival = frontDelay(FOOT.x, FOOT.z);

  material.positionNode = Fn(() => {
    const random = light.z;
    const isLoose = step(0.5, root.w).toVar();
    const T = normalize(axis.xyz).toVar();
    const N = normalize(plane.xyz.sub(T.mul(dot(plane.xyz, T)))).toVar();
    const B = cross(N, T).toVar();
    // Il fremito: 2,3 Hz dei rametti, più uno veloce quando passa la raffica.
    const force = (sway.tree as unknown as FloatNode).abs().toVar();
    const quiver = sin(air.timeNode.mul(random.mul(5).add(12)).add(random.mul(50))).mul(force.mul(0.42).add(0.07)).toVar();
    const opening = plane.w.mul(2 * 1.6).add(quiver.mul(shape.z)).toVar();
    const U = T.mul(cos(opening)).add(B.mul(shape.z).mul(sin(opening))).toVar();
    const V = normalize(cross(N, U)).toVar();
    const roll = quiver.mul(1.3).add(random.sub(0.5).mul(1.1)).toVar();
    const across = V.mul(cos(roll)).add(N.mul(sin(roll))).toVar();
    const normal = normalize(cross(U, across)).toVar();
    // Nel file la lunghezza è in decimetri.
    const size = axis.w.mul(0.1 * SCALE * GROW).mul(bulk as unknown as FloatNode);
    const blade = U.mul(shape.x.mul(size)).add(across.mul(shape.y.mul(size).mul(0.115)));

    const still = treeBend(root.xyz as unknown as Vec3Node, air, sway).toVar();
    // Le 48 staccate partono dopo il fronte e seguono il vento verso valle.
    const wait = root.w.sub(1).mul(1.3);
    const t = max((air.age as unknown as FloatNode).sub(arrival + 0.25).sub(wait), 0).toVar();
    const tumble = t.mul(random.mul(5).add(5));
    const path = vec3(t.mul(1.25).add(t.mul(t).mul(0.16)), t.mul(-0.22).add(sin(tumble).mul(0.07)), t.mul(0.25).add(sin(tumble.mul(0.6)).mul(0.12)));
    const spun = blade.mul(cos(tumble)).add(cross(normalize(vec3(0.4, 0.8, 0.3)), blade).mul(sin(tumble)));
    const flight = root.xyz.add(vec3(path.x.mul(WIND.x).sub(path.z.mul(WIND.y)), path.y, path.x.mul(WIND.y).add(path.z.mul(WIND.x))));
    const shown = step(0.001, t).mul(smoothstep(3.6, 4.4, t).oneMinus());

    vNormal.assign(normal);
    vLight.assign(vec4(light.x, light.y, random, isLoose));
    return mix(still.add(blade), flight.add(spun.mul(shown)), isLoose);
  })() as unknown as Vec3Node;

  // Il set gira insieme all'oggetto: la normale a riposo è già nelle sue coordinate.
  const normal = normalize(vNormal);
  const facingSun = dot(normal, air.sunNode);
  const ray = normalize(air.place.sub(air.eyeNode));
  const random = vLight.z;
  const olive = mix(linear('#3a4224'), linear('#6b6238'), random.mul(random).mul(0.8));
  const pale = linear('#8a8f6a');
  // Si vede il dorso argentato o la pagina scura a seconda di come è girata rispetto a noi.
  const skin = mix(olive, pale, smoothstep(-0.2, 0.5, dot(normal, ray)).mul(0.5));
  // Controluce: passa tanta più luce quanto più la foglia è di faccia al sole e quanto meno chioma ha davanti.
  const open = mix(vLight.x.pow(1.7).mul(1.15), 0.8, vLight.w);
  const through = facingSun.abs().mul(glowThrough(air, 4).mul(2.3).add(0.2)).mul(open);
  const amber = mix(vec3(0.42, 0.13, 0.012), vec3(1, 0.5, 0.1), random);
  const lit = air.color.sun.mul(amber).mul(through).mul(0.86);
  // Il cielo dà alla foglia un verde suo, che se ne va insieme alla luce.
  const fill = air.color.ambient.mul(1.25).add(vec3(0.226, 0.242, 0.097).mul(air.color.ambient.z)).mul(skin).mul(vLight.y.mul(1.7).add(0.3));
  const graze = air.color.sun.mul(skin).mul(max(facingSun, 0)).mul(open).mul(0.35);
  material.colorNode = vec4(lit.add(fill).add(graze).mul((sway.hover as unknown as FloatNode).mul(0.35).add(1)), 1);
  return material;
}

