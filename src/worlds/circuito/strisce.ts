import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  attribute,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  If,
  instanceIndex,
  mat3,
  max,
  min,
  mix,
  mod,
  normalize,
  normalView,
  positionViewDirection,
  positionWorld,
  pow,
  select,
  sign,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { ROW_ASPECT, ROWS } from './filigrana';
import { hex, K, type Light, matteMaterial, mirror, toView } from './luce';

/**
 * Il fascio di strisce della Filigrana, con le formule del sito (`src/filigrana/wgsl.ts`): `accesso`, `podio`, `festa`.
 * Lì le calcola un compute shader, qui il vertex shader: così va anche in WebGL2.
 */

export const STRIPS = 72;
const SEGMENTS = 150;
const THICK = 0.012;
const PULSES = 7;
const TAU = Math.PI * 2;
/** I nastri delle stelle filanti. */
const STREAMERS = 12;

const hash1 = (n: FloatNode): FloatNode => fract(sin(n.mul(127.1).add(11.7)).mul(43758.5453)) as unknown as FloatNode;
const F = (n: unknown): FloatNode => n as FloatNode;
const V = (n: unknown): Vec3Node => n as Vec3Node;

export interface Pulse {
  u: number;
  s: number;
  energy: number;
  tone: 0 | 1;
  age: number;
}

export function createStrips(light: Light, words: THREE.Texture) {
  const time = uniform(0);
  /** Giro in più dato dalle spinte. */
  const flow = uniform(0);
  /** Occhio di chi guarda, in unità del sito con il marchio nell'origine. */
  const eye = uniform(new THREE.Vector3(0, 0, 14.5));
  const wide = uniform(9);
  const core = uniform(4);
  const from = uniform(0);
  const to = uniform(0);
  /** Secondi dall'inizio del viaggio tra due forme. */
  const morph = uniform(9);
  const pulses = uniformArray(Array.from({ length: PULSES }, () => new THREE.Vector4(0, -9, 0, 0)), 'vec4');

  // ---------------------------------------------------------------- le tre forme: centro, direzione della larghezza, mezza larghezza
  const place = Fn(([form, i, u, s]: [FloatNode, FloatNode, FloatNode, FloatNode]) => {
    const p = vec3(0).toVar();
    const w = vec3(1, 0, 0).toVar();
    const hw = float(0).toVar();
    If(form.lessThan(0.5), () => {
      // Il vortice dell'accesso: le strisce escono dal fondo e si aprono attorno al marchio come le lame di un diaframma.
      const e = pow(s, 1.35);
      const an = u.mul(Math.PI).add(pow(s, 0.8).mul(2.5)).add(time.mul(0.045)).add(flow).toVar();
      const z = pow(s, 0.85).mul(8.4).sub(7.2).add(sin(an.mul(2).add(time.mul(0.2))).mul(0.5)).toVar();
      const near = eye.z.sub(z).div(eye.z);
      const r = core.mul(near).add(max(10.5, wide.mul(1.7)).mul(e)).toVar();
      const d = vec3(cos(an), sin(an), 0);
      const tg = vec3(sin(an).negate(), cos(an), 0);
      // La lama sta sempre di traverso alla sua corsa: se le due direzioni coincidono la striscia si strappa.
      const run = atan(float(3.57).div(r));
      const bl = sin(an.mul(3).add(s.mul(4)).sub(time.mul(0.25))).mul(0.28).add(0.9).add(run);
      p.assign(vec3(eye.xy.mul(z).div(eye.z), z).add(d.mul(r)));
      w.assign(normalize(tg.mul(cos(bl)).add(vec3(0, 0, 1).mul(sin(bl))).add(d.mul(0.2))));
      // In fondo nascono a punta: un capo tagliato dritto si vedrebbe attorno al marchio.
      hw.assign(r.mul(0.049).add(0.03).mul(64 / STRIPS).mul(smoothstep(-0.015, 0.2, s)));
    })
      .ElseIf(form.lessThan(1.5), () => {
        // Le coccarde del podio: pieghe a ventaglio. La grande sta dietro al marchio, le piccole ai lati.
        const c1 = 2 * Math.floor(STRIPS * 0.26);
        const c2 = c1 + 2 * Math.floor(STRIPS * 0.13);
        const g = step(c1, i).add(step(c2, i));
        const isFirst = g.lessThan(0.5);
        const isLast = g.greaterThan(1.5);
        const j = i.sub(select(isFirst, 0, select(isLast, c2, c1)));
        const m = F(select(isFirst, c1, select(isLast, STRIPS - c2, c2 - c1)));
        const side = clamp(wide.mul(0.72), 3.4, 6.6);
        const at = select(isFirst, vec3(eye.xy.mul(-2.6).div(eye.z), -2.6), select(isLast, vec3(side, 3.5, -4.2), vec3(side.negate(), -3.5, -1.6)));
        const R = select(isFirst, max(core.mul(1.62), 6.6), select(isLast, 3.6, 2.7));
        const an = j.div(m).mul(TAU).add(time.mul(0.03).add(flow.mul(0.6)).mul(select(g.sub(1).abs().lessThan(0.5), -1, 1))).toVar();
        const r = R.mul(s.mul(0.9).add(0.1)).toVar();
        const zig = mod(j, 2).mul(2).sub(1);
        p.assign(at.add(vec3(cos(an).mul(r), sin(an).mul(r), s.mul(s).mul(0.35).add(sin(time.mul(0.5).add(an.mul(3))).mul(0.05)))));
        w.assign(normalize(vec3(sin(an).negate(), cos(an), zig.mul(0.95))));
        hw.assign(r.mul(Math.PI).div(m).mul(1.36));
      })
      .Else(() => {
        // Le stelle filanti di una consegna: nastri che escono arricciati da dietro il marchio e corrono ai bordi.
        const per = Math.ceil(STRIPS / STREAMERS);
        const b = floor(i.div(per)).toVar();
        const v = i.sub(b.mul(per)).add(0.5).div(per).mul(2).sub(1);
        const h1 = hash1(b.mul(3.7).add(2)).toVar();
        const h2 = hash1(b.mul(5.3).add(4.4)).toVar();
        const h3 = hash1(b.mul(7.9).add(9.1));
        const born = max(morph.sub(0.35).sub(h1.mul(0.3)), 0);
        const e = s.mul(float(1).sub(exp(born.mul(-2.6)).mul(cos(born.mul(3.4))).mul(0.55))).toVar();
        const g = b.add(h1.sub(0.5).mul(0.45)).div(STREAMERS).mul(TAU).add(0.12).add(sin(time.mul(0.21).add(b)).mul(0.04));
        const wheel = h2.mul(0.45).add(0.35);
        const a2 = g.add(wheel.mul(e.sub(0.45))).toVar();
        const long = min(wide.div(max(abs(cos(g)), 0.01)), float(5).div(max(abs(sin(g)), 0.01))).mul(1.12).add(1.8).toVar();
        const r = long.mul(e).add(0.7);
        const z1 = mix(0.2, 2.6, h3);
        const d = vec3(cos(a2), sin(a2), 0);
        const tg = vec3(sin(a2).negate(), cos(a2), 0);
        const c = d.mul(r).add(vec3(0, e.mul(e).mul(-0.8), z1.add(3.4).mul(e).sub(3.8)));
        const axis = normalize(d.mul(long).add(tg.mul(r).mul(wheel)).add(vec3(0, e.mul(-1.6), z1.add(3.4)))).toVar();
        const n1 = normalize(cross(axis, vec3(0, 0, 1))).toVar();
        const n2 = cross(n1, axis);
        const ph = pow(e, 0.82).mul(long).mul(h2.mul(0.24).add(0.66)).mul(TAU).add(b.mul(1.7)).add(time.mul(h1.mul(0.2).add(0.22)).mul(sign(h2.sub(0.5)))).add(flow.mul(2));
        const R = mix(0.16, h1.mul(0.62).add(0.66), smoothstep(0, 0.8, e)).toVar();
        const o = n1.mul(cos(ph)).add(n2.mul(sin(ph))).toVar();
        const band = R.mul(0.36).add(0.13);
        p.assign(c.add(o.mul(R)).add(axis.mul(v).mul(band)));
        w.assign(normalize(axis.add(o.mul(v).mul(0.1))));
        hw.assign(band.div(per).mul(1.36).mul(smoothstep(-0.02, 0.08, s)));
      });
    return mat3(p, w, vec3(hw, 0, 0));
  }).setLayout({
    name: 'striscia',
    type: 'mat3',
    inputs: [
      { name: 'form', type: 'float' },
      { name: 'i', type: 'float' },
      { name: 'u', type: 'float' },
      { name: 's', type: 'float' },
    ],
  }) as unknown as (form: FloatNode, i: FloatNode, u: FloatNode, s: FloatNode) => THREE.Node<'mat3'>;

  const isRosette = (form: typeof from) => step(0.5, form).mul(step(form, 1.5));

  // ---------------------------------------------------------------- vertici
  const vNormal = varyingProperty('vec3', 'vStripNormal');
  const vWidth = varyingProperty('vec3', 'vStripWidth');
  /** Traverso −1..1, lungo 0..1, mezza larghezza, taglio di rame 0/1. */
  const vStrip = varyingProperty('vec4', 'vStrip');
  const vId = varyingProperty('float', 'vStripId');
  const id = float(instanceIndex);
  const isWire = (i: FloatNode): FloatNode => F(step(hash1(F(i.mul(2.3).add(1))), 0.16));

  const position = Fn(() => {
    const corner = attribute<'vec3'>('position', 'vec3');
    const face = attribute<'vec2'>('lato', 'vec2');
    const s = corner.x;
    const u = id.add(0.5).div(STRIPS).mul(2).sub(1);
    const ds = 0.004;
    // Il viaggio da una forma all'altra: ogni striscia parte quando tocca a lei, prima la radice e poi la punta.
    const wait = hash1(F(id.add(5))).mul(0.22).add(s.mul(0.42));
    const x = clamp(morph.sub(wait).div(0.95), 0, 1);
    const k = x.mul(x).mul(x).mul(x.mul(x.mul(6).sub(15)).add(10)).toVar();
    const [a, b] = [place(F(from), F(id), F(u), F(s)).toVar(), place(F(to), F(id), F(u), F(s)).toVar()];
    const [a1, b1] = [place(F(from), F(id), F(u), F(s.add(ds))), place(F(to), F(id), F(u), F(s.add(ds)))];
    const column = (m: THREE.Node<'mat3'>, c: number): Vec3Node => V((m as unknown as { element(i: number): unknown }).element(c));
    const lift = vec3(0, 0, sin(k.mul(Math.PI)).mul(1.1));
    const center = mix(column(a, 0), column(b, 0), k).toVar();
    const along = normalize(mix(column(a1, 0), column(b1, 0), k).sub(center)).toVar();
    const rough = mix(column(a, 1), column(b, 1), k);
    const w = normalize(rough.sub(along.mul(dot(rough, along)))).toVar();
    const n = cross(along, w).toVar();
    const wire = isWire(F(id));
    const full = mix(column(a, 2).x, column(b, 2).x, k);
    // Nelle coccarde le pieghe di rame restano intere.
    const whole = mix(isRosette(from), isRosette(to), k);
    const thin = wire.mul(whole.oneMinus());
    const hw = mix(full, min(full.mul(0.2), 0.036), thin).toVar();
    const depth = mix(THICK, hw, thin);
    vNormal.assign(normalize(mix(w.mul(face.x).add(n.mul(face.y)), w.mul(corner.y).add(n.mul(corner.z)), thin)));
    vWidth.assign(w);
    vStrip.assign(vec4(corner.y, s, hw, max(abs(face.x), thin)));
    vId.assign(id);
    return center.add(lift).add(w.mul(hw).mul(corner.y)).add(n.mul(depth).mul(corner.z)).mul(K);
  });

  // ---------------------------------------------------------------- carta
  const copperEdge = vStrip.w;
  const i = floor(vId.add(0.5));
  const across = vStrip.x;
  const along = vStrip.y.mul(16);
  const half = vStrip.z;
  // Appena bombata di traverso: la luce non resta piatta.
  const n = V(normalize(vNormal.add(vWidth.mul(across).mul(0.2).mul(copperEdge.oneMinus()))));

  const h = hash1(F(i.mul(1.7).add(0.5)));
  const inkA = light.day(hex('#0B7F70'), hex('#33D1BA').mul(0.5));
  const inkB = light.day(hex('#D99000'), hex('#F4B73F').mul(0.55));
  const paper = light.day(hex('#F6F3E9'), hex('#2C544D'));
  const copper = light.day(hex('#C77A3E'), hex('#E39A5E'));
  const ink = select(h.lessThan(0.94), inkA, inkB);
  const tint = select(h.lessThan(0.74), paper.mul(h.mul(0.12).add(0.94)), select(h.lessThan(0.86), mix(paper, inkA, 0.3), ink));

  const fibre = texture(words, vec2(along.mul(0.075).add(i.mul(0.137)), across.mul(half).mul(0.22).add(i.mul(0.311)))).b;
  // Le parole si leggono sempre da sinistra a destra, comunque giri la striscia.
  const gx = vec2(dFdx(along), dFdx(across));
  const gy = vec2(dFdy(along), dFdy(across));
  const run = normalize(vec2(gx.x, gy.x).add(1e-6)) as unknown as Vec2Node;
  const forward = select(run.x.greaterThanEqual(0), 1, -1);
  const upright = select(dot(vec2(gx.y, gy.y), vec2(run.y, run.x.negate()).mul(forward)).greaterThanEqual(0), 1, -1);
  const row = floor(hash1(F(i.mul(3.1).add(7))).mul(ROWS)).add(0.5).div(ROWS);
  const place2 = vec2(along.mul(forward).div(max(half.mul(2 * ROW_ASPECT), 0.05)).add(hash1(F(i.mul(5.7)))), row.add(across.mul(upright).mul(0.5 / ROWS)));
  const mark = texture(words, place2).r.mul(smoothstep(0.12, 0.34, abs(run.x)));
  const thin = mark.mul(mix(0.9, 1.7, light.night)).add(1);

  // La corrente: un fronte netto davanti, una scia dietro.
  const u = i.add(0.5).div(STRIPS).mul(2).sub(1);
  let current = V(vec3(0));
  let energy = F(float(0));
  for (let p = 0; p < PULSES; p++) {
    const pulse = pulses.element(p) as unknown as THREE.Node<'vec4'>;
    const gap = abs(u.sub(pulse.x));
    const du = min(gap, float(2).sub(gap)).div(0.16);
    const ds = vStrip.y.sub(pulse.y).div(0.07);
    const e = exp(du.mul(du).add(ds.mul(ds).mul(select(ds.greaterThan(0), 5, 1))).negate()).mul(pulse.z);
    energy = F(energy.add(e));
    current = V(current.add(mix(light.mint, light.amber, pulse.w).mul(e)));
  }
  const strength = mix(0.42, 2, light.night);
  const lit = V(current.mul(strength));
  const hot = smoothstep(0.35, 1.15, energy);
  const lum = dot(lit, vec3(0.3, 0.55, 0.15));
  const glow = mix(lit, vec3(1.25, 1.12, 0.95).mul(lum).mul(1.5).add(lit.mul(0.5)), hot.mul(0.55))
    .mul(fibre.mul(0.5).add(0.5))
    .mul(across.mul(across).mul(-0.45).add(1))
    .mul(thin);

  // Nel fondo del vortice arriva meno luce.
  const deep = mix(0.74, 1, smoothstep(-6.5 * K, -1.5 * K, positionWorld.z));
  // In fondo alle pieghe della coccarda c'è ombra: senza, i raggi si impastano.
  const folded = mix(isRosette(from), isRosette(to), smoothstep(0.2, 1.4, morph));
  const fold = mix(1, smoothstep(-0.75, 0.5, vWidth.z.mul(across)).mul(0.62).add(0.38), folded);
  const ambient = light.ambient(n).mul(deep).mul(fold);
  const halo = light.fromHalo(n);
  const through = mix(0.42, 0.8, light.night).mul(thin);
  const sheet = tint
    .mul(fibre.mul(0.1).add(0.95))
    .mul(ambient.add(halo.same).add(halo.behind.add(light.ambient(V(n.negate())).mul(deep)).mul(through)))
    .add(glow);
  const fresnel = pow(max(float(1).sub(max(dot(normalView, positionViewDirection), 0)), 0), 5);
  const satin = light.studio(mirror(n), 0.4).mul(fresnel.mul(0.9).add(0.04)).mul(mix(0.35, 0.9, light.night));
  const metal = light
    .studio(mirror(n), 0.34)
    .add(ambient.mul(0.7))
    .add(halo.same.add(halo.behind).mul(0.35))
    .mul(mix(copper, vec3(1), fresnel))
    .add(lit.mul(1.8));

  const material = matteMaterial({ through: F(through), metal: F(copperEdge) });
  material.positionNode = position() as unknown as Vec3Node;
  material.normalNode = toView(n);
  material.colorNode = vec4(mix(tint.mul(fibre.mul(0.1).add(0.95)), copper, copperEdge), 1);
  material.emissiveNode = V(mix(sheet.add(satin), metal, copperEdge));

  const geometry = stripGeometry();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.count = STRIPS;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  return { mesh, uniforms: { time, flow, eye, wide, core, from, to, morph }, pulses: pulses.array as THREE.Vector4[], dispose: () => (geometry.dispose(), material.dispose()) };
}

/** Una striscia distesa: x = lungo 0..1, y = traverso, z = faccia. `lato` dice da che parte guarda ogni faccia. */
function stripGeometry(): THREE.BufferGeometry {
  const corners = [[-1, 1, 0, 1], [1, 1, 0, 1], [1, 1, 1, 0], [1, -1, 1, 0], [1, -1, 0, -1], [-1, -1, 0, -1], [-1, -1, -1, 0], [-1, 1, -1, 0]] as const;
  const position: number[] = [];
  const side: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= SEGMENTS; r++) {
    for (const [v, t, nv, nt] of corners) {
      position.push(r / SEGMENTS, v, t);
      side.push(nv, nt);
    }
    if (r === SEGMENTS) break;
    for (let q = 0; q < 4; q++) {
      const a = r * 8 + q * 2;
      index.push(a, a + 8, a + 1, a + 1, a + 8, a + 9);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(position.length), 3));
  geometry.setAttribute('lato', new THREE.Float32BufferAttribute(side, 2));
  geometry.setIndex(index);
  return geometry;
}
