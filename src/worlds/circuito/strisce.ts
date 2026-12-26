import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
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
  int,
  mat3,
  max,
  min,
  mix,
  normalize,
  normalView,
  positionViewDirection,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  uniformArray,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { withNodes } from './calcolo';
import { ROW_ASPECT, ROWS } from './filigrana';
import { CHANCES, FOIL, type Form, isWire, LENGTHS, PAGE, PAGE_HALF, SHAPES, SKIN, type Stage, type Strand, type StripCalc, STRIPS, VEIL, WHOLE } from './forme';
import { hex, K, type Light, matteMaterial, mirror, toView, WARM } from './luce';
import type { Seal } from './sigillo';
import { PAGE_ROWS } from './stampa';
import { inksOf } from './tinte';
import { legOf, LIFT } from './viaggio';

/**
 * Il fascio di strisce della Filigrana. Nel sito le calcola un compute shader (`src/filigrana/wgsl.ts`), qui il vertex shader:
 * così va anche in WebGL2. Le formule stanno in `forme.ts`.
 */

const SEGMENTS = 150;
const THICK = 0.012;
const PULSES = 7;
/** Una riga di scritte non è mai più alta di così: le strisce larghe ne portano diverse. */
const LINE = 1.5;
/** Una pagina scritta è larga quanto quella del libro, in proporzione alla sua altezza. */
const PAGE_RATIO = (PAGE * 1.1) / (PAGE_HALF * 2);

const F = (n: unknown): FloatNode => n as FloatNode;
const V = (n: unknown): Vec3Node => n as Vec3Node;

/**
 * Due tabelle di vec4, una riga per striscia, messe una dietro l'altra: un vertice può leggere solo una dozzina di blocchi di dati,
 * quindi le tabelle vanno in pochi blocchi.
 */
const tables = (first: (i: number) => readonly number[], second: (i: number) => readonly number[]) =>
  uniformArray(Array.from({ length: STRIPS * 2 }, (_, i) => new THREE.Vector4(...(i < STRIPS ? first(i) : second(i - STRIPS)))), 'vec4');
type Tables = ReturnType<typeof tables>;
const rowOf = (list: Tables, i: FloatNode, which: 0 | 1): Vec4Node => list.element(int(i.add(0.5 + which * STRIPS))) as unknown as Vec4Node;
const column = (row: Vec4Node, channel: number): FloatNode => F([row.x, row.y, row.z, row.w][channel]);

export interface Pulse {
  u: number;
  s: number;
  energy: number;
  tone: 0 | 1;
  age: number;
}

/** Ciò che sta scritto sulla carta: la filigrana, le pagine del libro, il segno che si vede in controluce. */
interface Writing {
  words: THREE.Texture;
  pages: THREE.Texture;
  seal: Seal;
}

export function createStrips(light: Light, { words, pages, seal }: Writing) {
  const time = uniform(0);
  const flow = uniform(0);
  /** Occhio di chi guarda la posa di riposo, in unità del sito con il marchio nell'origine. */
  const eye = uniform(new THREE.Vector3(0, 0, 14.5));
  const wide = uniform(9);
  const core = uniform(4);
  const age = uniform(9);
  const roll = uniform(0);
  const bore = uniform(new THREE.Vector4());
  const leaf = uniform(0);
  const loud = uniform(new THREE.Vector4());
  const bare = uniform(new THREE.Vector2());
  /** Centro e raggio delle tre coccarde, e quanto sono girate. */
  const medals = [0, 1, 2].map(() => uniform(new THREE.Vector4(0, 0, -2.6, 6.6)));
  const turns = uniform(new THREE.Vector3());
  /** Il connettore dietro la piastra: posto, traverso, indietro. */
  const plug = uniform(new THREE.Vector3());
  const side = uniform(new THREE.Vector3(1, 0, 0));
  const back = uniform(new THREE.Vector3(0, 0, -1));
  const from = uniform(0);
  const to = uniform(0);
  /** Secondi dall'inizio del viaggio tra due forme. */
  const morph = uniform(9);
  const pulses = uniformArray(Array.from({ length: PULSES }, () => new THREE.Vector4(0, -9, 0, 0)), 'vec4');
  const fixed = tables((i) => CHANCES[i]!, (i) => VEIL[i]!);
  /** Tinta e quanto copre, nella forma che si lascia e in quella dove si va. */
  const inks = tables(() => [1, 1, 1, 0], () => [1, 1, 1, 0]);
  /**
   * Prima tabella, la presa: spostamento e punto. Seconda, il riflesso che ne parte (quanto è lontano, quanto è forte),
   * poi il ritardo di partenza e filo di rame, 0/1.
   */
  const strings = tables(() => [0, 0, 0, 0.5], (i) => [0, 0, 0, isWire(i) ? 1 : 0]);
  /** Forma per forma: i fili di rame sono larghi, com'è lavorata la carta, lunghezza di una striscia, i fili larghi sono lamina. */
  const traits = uniformArray(SHAPES.map((_, form) => new THREE.Vector4(WHOLE[form], SKIN[form], LENGTHS[form], FOIL[form])), 'vec4');

  // ---------------------------------------------------------------- le formule, con i nodi
  const calc: StripCalc<FloatNode> = {
    ...withNodes,
    chance: (i, channel) => column(rowOf(fixed, i, 0), channel),
    veil: (i, channel) => column(rowOf(fixed, i, 1), channel),
  };
  const axis = (v: typeof plug) => [F(v.x), F(v.y), F(v.z)] as const;
  const stage: Stage<FloatNode> = {
    time: F(time),
    flow: F(flow),
    eyeX: F(eye.x),
    eyeY: F(eye.y),
    eyeZ: F(eye.z),
    wide: F(wide),
    core: F(core),
    age: F(age),
    roll: F(roll),
    bore: [F(bore.x), F(bore.y), F(bore.z), F(bore.w)],
    leaf: F(leaf),
    loud: [F(loud.x), F(loud.y), F(loud.z), F(loud.w)],
    bare: [F(bare.x), F(bare.y)],
    plug: axis(plug),
    side: axis(side),
    back: axis(back),
    medals: medals.map((medal, k) => ({ x: F(medal.x), y: F(medal.y), z: F(medal.z), r: F(medal.w), turn: F([turns.x, turns.y, turns.z][k]) })),
  };
  /** Centro, direzione della larghezza e mezza larghezza di un punto: tre colonne. */
  const strand = Fn(([form, i, s]: [FloatNode, FloatNode, FloatNode]) => {
    const p = vec3(0).toVar();
    const w = vec3(1, 0, 0).toVar();
    const hw = float(0).toVar();
    const lay = (shape: (typeof SHAPES)[number]) => () => {
      const out = {} as Strand<FloatNode>;
      shape(calc, stage, i, s, out);
      p.assign(vec3(out.x, out.y, out.z));
      w.assign(normalize(vec3(out.wx, out.wy, out.wz)));
      hw.assign(float(out.hw as number));
    };
    const [first, ...others] = SHAPES;
    let chain = If(form.lessThan(0.5), lay(first!));
    others.forEach((shape, k) => {
      chain = chain.ElseIf(form.lessThan(k + 1.5), lay(shape));
    });
    return mat3(p, w, vec3(hw, 0, 0));
  }).setLayout({
    name: 'striscia',
    type: 'mat3',
    inputs: [
      { name: 'form', type: 'float' },
      { name: 'i', type: 'float' },
      { name: 's', type: 'float' },
    ],
  }) as unknown as (form: FloatNode, i: FloatNode, s: FloatNode) => THREE.Node<'mat3'>;

  const traitsOf = (form: typeof from): Vec4Node => traits.element(int(form.add(0.5))) as unknown as Vec4Node;

  // ---------------------------------------------------------------- vertici
  const vNormal = varyingProperty('vec3', 'vStripNormal');
  const vWidth = varyingProperty('vec3', 'vStripWidth');
  /** Traverso −1..1, lungo 0..1, mezza larghezza, taglio di rame 0/1. */
  const vStrip = varyingProperty('vec4', 'vStrip');
  const vId = varyingProperty('float', 'vStripId');
  const vInk = varyingProperty('vec4', 'vStripInk');
  /** Presa, distanza e forza del riflesso, com'è lavorata: vedi `SKIN`. */
  const vString = varyingProperty('vec4', 'vStripString');
  const id = F(float(instanceIndex));

  const position = Fn(() => {
    const corner = attribute<'vec3'>('position', 'vec3');
    const face = attribute<'vec2'>('lato', 'vec2');
    const s = F(corner.x);
    const ds = 0.004;
    const pull = rowOf(strings, id, 0).toVar();
    const string = rowOf(strings, id, 1).toVar();
    const k = legOf(withNodes, F(morph), F(string.z), s);
    const part = (m: THREE.Node<'mat3'>, c: number): Vec3Node => V((m as unknown as { element(i: number): unknown }).element(c));
    const [a, b] = [strand(F(from), id, s).toVar(), strand(F(to), id, s).toVar()];
    const [a1, b1] = [strand(F(from), id, F(s.add(ds))), strand(F(to), id, F(s.add(ds)))];
    const trait = mix(traitsOf(from), traitsOf(to), k).toVar();
    // Tirata, la striscia fa la pancia attorno alla presa. Lasciata, la pancia si allarga col riflesso che corre via.
    // La radice segue la mano, tranne nel cavo di lamina: lì è stretta nel connettore.
    const span = clamp(string.x, 0, 1).mul(0.24).add(0.13).toVar();
    const belly = (at: FloatNode) => pull.xyz.mul(exp(at.sub(pull.w).div(span).pow2().negate())).mul(mix(1, smoothstep(0, 0.03, at), trait.w));
    const center = mix(part(a, 0), part(b, 0), k).add(belly(s)).toVar();
    const next = mix(part(a1, 0), part(b1, 0), k).add(belly(F(s.add(ds))));
    const along = normalize(next.sub(center)).toVar();
    const rough = mix(part(a, 1), part(b, 1), k);
    const w = normalize(rough.sub(along.mul(dot(rough, along)))).toVar();
    const n = cross(along, w).toVar();
    const full = mix(part(a, 2).x, part(b, 2).x, k);
    const thin = string.w.mul(trait.x.oneMinus()).toVar();
    const hw = mix(full, min(full.mul(0.2), 0.036), thin).toVar();
    const depth = mix(THICK, hw, thin);
    // Dietro al riflesso resta un tremito che si spegne.
    const behind = string.x.sub(abs(s.sub(pull.w)));
    const shiver = sin(behind.mul(95)).mul(exp(behind.mul(behind).mul(-90))).mul(string.y).mul(0.05);
    vNormal.assign(normalize(mix(w.mul(face.x).add(n.mul(face.y)), w.mul(corner.y).add(n.mul(corner.z)), thin)));
    vWidth.assign(w);
    vStrip.assign(vec4(corner.y, s, hw, max(abs(face.x), max(thin, string.w.mul(trait.w)))));
    vId.assign(id);
    vInk.assign(mix(rowOf(inks, id, 0), rowOf(inks, id, 1), k));
    vString.assign(vec4(pull.w, string.x, string.y, trait.y));
    return center
      .add(vec3(0, 0, sin(k.mul(Math.PI)).mul(LIFT)))
      .add(w.mul(hw).mul(corner.y))
      .add(n.mul(depth.mul(corner.z).add(shiver)))
      .mul(K);
  });

  // ---------------------------------------------------------------- carta
  const i = floor(vId.add(0.5));
  const across = vStrip.x;
  const half = vStrip.z;
  const long = mix(traitsOf(from).z, traitsOf(to).z, smoothstep(0.2, 1.4, morph));
  const along = vStrip.y.mul(long);
  const folded = F(max(vString.w, 0));
  const written = F(max(vString.w.negate(), 0));

  // Le pieghe di una coccarda finiscono tonde, e il taglio di rame gira attorno a tutta la striscia, capi compresi.
  const tip = float(1).sub(sqrt(max(across.mul(across).oneMinus(), 0)).oneMinus().mul(0.075).mul(folded));
  const cap = max(smoothstep(0.05, 0.03, along), smoothstep(0.05, 0.03, tip.sub(vStrip.y).mul(long)));
  /** Due filetti di lamina attorno alla coccarda. */
  const foil = max(smoothstep(0.011, 0.006, abs(vStrip.y.sub(0.8))), smoothstep(0.006, 0.002, abs(vStrip.y.sub(0.828)))).mul(folded);
  const copperEdge = F(max(max(vStrip.w, cap), foil));
  // Appena bombata di traverso: la luce non resta piatta. Nella coccarda ogni faccia ha una piega in più.
  const crease = smoothstep(-0.07, 0.07, across).sub(0.5).mul(folded);
  const n = V(normalize(vNormal.add(vWidth.mul(across.mul(0.2).mul(copperEdge.oneMinus()).add(crease)))));

  const chance = rowOf(fixed, F(i), 0);
  const h = chance.x;
  const inkA = light.day(hex('#0B7F70'), hex('#33D1BA').mul(0.5));
  const inkB = light.day(hex('#D99000'), hex('#F4B73F').mul(0.55));
  const paper = light.day(hex('#F6F3E9'), hex('#2C544D'));
  const copper = light.day(hex('#C77A3E'), hex('#E39A5E'));
  const black = light.day(hex('#13211E'), hex('#A9E4D6'));
  const ink = select(h.lessThan(0.94), inkA, inkB);
  const own = select(h.lessThan(0.74), paper.mul(h.mul(0.12).add(0.94)), select(h.lessThan(0.86), mix(paper, inkA, 0.3), ink));

  const fibre = texture(words, vec2(along.mul(0.075).add(i.mul(0.137)), across.mul(half).mul(0.22).add(i.mul(0.311)))).b;
  // Le parole si leggono sempre da sinistra a destra, comunque giri la striscia.
  const gx = vec2(dFdx(along), dFdx(across));
  const gy = vec2(dFdy(along), dFdy(across));
  const run = normalize(vec2(gx.x, gy.x).add(1e-6)) as unknown as Vec2Node;
  const forward = select(run.x.greaterThanEqual(0), 1, -1);
  const upright = select(dot(vec2(gx.y, gy.y), vec2(run.y, run.x.negate()).mul(forward)).greaterThanEqual(0), 1, -1);
  const lines = max(floor(half.mul(2 / LINE).add(0.4)), 1);
  const page = across.mul(upright).mul(0.5).add(0.5);
  const line = clamp(floor(page.mul(lines)), 0, lines.sub(1));
  const row = fract(floor(chance.y.mul(ROWS)).add(line.mul(3)).div(ROWS)).add(0.5 / ROWS);
  const letterX = along.mul(forward).div(max(half.div(lines).mul(2 * ROW_ASPECT), 0.05)).add(chance.z).add(line.mul(0.23));
  const at = vec2(letterX, row.add(page.mul(lines).sub(line).sub(0.5).div(ROWS)));
  // Dove è quasi verticale la scritta si gira: lì sfuma.
  const level = smoothstep(0.12, 0.34, abs(run.x));
  const letters = texture(words, at).r.mul(level);

  // A inchiostro. Nel libro ogni foglio è una pagina intera; nel rullo ogni striscia è una riga sola, e le pagine fanno colonne lungo il giro.
  const isLeaf = step(PAGE_HALF * 0.5, half);
  const start = select(run.x.greaterThanEqual(0), along, long.sub(along));
  const lap = start.div(half.mul(2 * PAGE_ROWS * PAGE_RATIO));
  const order = select(upright.greaterThan(0), i, float(STRIPS - 1).sub(i));
  const folio = floor(mix(floor(lap).add(floor(order.div(PAGE_ROWS)).mul(2)), chance.z.mul(4), isLeaf).add(0.01)).mod(4);
  const spot = vec2(mix(fract(lap), start.div(long), isLeaf), mix(order.mod(PAGE_ROWS).add(page).div(PAGE_ROWS), page, isLeaf)).clamp(0.004, 0.996);
  const typeset = texture(pages, spot.add(vec2(folio.mod(2), floor(folio.div(2)))).mul(0.5)).r.mul(level);
  const print = typeset.mul(written).mul(copperEdge.oneMinus());
  const mark = letters.mul(abs(vString.w).oneMinus()).mul(seal.inside.mul(0.9).oneMinus());
  const thin = mark.mul(mix(0.9, 1.7, light.night)).add(1);

  const dyed = mix(select(vInk.a.lessThan(0), paper, own), vInk.rgb.mul(mix(1, 0.72, light.night)), abs(vInk.a));
  const rim = mix(dyed, vInk.rgb.mul(mix(1, 0.72, light.night)), smoothstep(0.836, 0.842, vStrip.y).mul(folded).mul(0.9));
  const printed = mix(rim, black, print.mul(0.86));

  // La corrente: un fronte netto davanti, una scia dietro.
  const u = i.add(0.5).div(STRIPS).mul(2).sub(1);
  let current = V(vec3(0));
  let energy = F(float(0));
  for (let p = 0; p < PULSES; p++) {
    const pulse = pulses.element(p) as unknown as Vec4Node;
    const gap = abs(u.sub(pulse.x));
    const du = min(gap, float(2).sub(gap)).div(0.16);
    const lag = vStrip.y.sub(pulse.y).div(0.07);
    const e = exp(du.mul(du).add(lag.mul(lag).mul(select(lag.greaterThan(0), 5, 1))).negate()).mul(pulse.z);
    energy = F(energy.add(e));
    current = V(current.add(mix(light.mint, light.amber, pulse.w).mul(e)));
  }
  const strength = mix(0.42, 2, light.night).mul(light.lit);
  // Il riflesso di una striscia pizzicata: sta sotto alla mano finché la tiene, poi corre verso i due capi.
  const run2 = vString.y.sub(abs(vStrip.y.sub(vString.x)));
  const flash = exp(run2.mul(run2).mul(select(run2.greaterThan(0), -160, -2600))).mul(vString.z);
  // Di notte è luce; di giorno la carta è già chiara e un'altra luce non si vedrebbe: si tinge d'oro.
  const tint = mix(printed, inkB, min(flash, 1).mul(light.night.oneMinus()).mul(0.8));
  const lit = V(current.mul(strength).add(light.amber.mul(flash).mul(mix(0.06, 0.75, light.night))).add(light.mint.mul(light.wave).mul(0.5)));
  const hot = smoothstep(0.35, 1.15, energy.add(flash.mul(0.25)));
  const lum = dot(lit, vec3(0.3, 0.55, 0.15));
  const glow = mix(lit, vec3(1.25, 1.12, 0.95).mul(lum).mul(1.5).add(lit.mul(0.5)), hot.mul(0.55))
    .mul(fibre.mul(0.5).add(0.5))
    .mul(across.mul(across).mul(-0.45).add(1))
    .mul(thin);

  // Di notte le strisce tinte portano un filo di corrente anche quando non passa nessuno: se no le quattro onde sarebbero tutte grigie.
  const kept = V(vInk.rgb.mul(smoothstep(0.5, 0.8, vInk.a)).mul(light.night).mul(light.lit).mul(thin).mul(0.55));

  // Nel fondo del vortice arriva meno luce.
  const deep = mix(0.74, 1, smoothstep(-6.5 * K, -1.5 * K, positionWorld.z));
  // In fondo alle pieghe della coccarda c'è ombra: senza, i raggi si impastano.
  const fold = mix(1, smoothstep(-0.75, 0.5, vWidth.z.mul(across)).mul(0.62).add(0.38).mul(exp(across.mul(18).pow2().negate()).mul(-0.28).add(1)), folded);
  const ambient = light.ambient(n).mul(deep).mul(fold);
  const halo = light.fromHalo(n);
  // Le pagine di un libro sono spesse: la luce non passa da una all'altra.
  const through = mix(0.42, 0.8, light.night).mul(thin).mul(written.mul(isLeaf).mul(-0.8).add(1));
  const sheet = tint
    .mul(fibre.mul(0.1).add(0.95))
    .mul(ambient.add(halo.same).add(halo.behind.add(light.ambient(V(n.negate())).mul(deep)).mul(WARM).mul(through)))
    .add(kept.mul(fold))
    .add(glow)
    .add(seal.lit.mul(fibre.mul(0.35).add(0.8)));
  const fresnel = pow(max(float(1).sub(max(dot(normalView, positionViewDirection), 0)), 0), 5);
  const satin = light.studio(mirror(n), 0.4).mul(fresnel.mul(0.9).add(0.04)).mul(mix(0.35, 0.9, light.night));
  const metal = light
    .studio(mirror(n), 0.34)
    // Di giorno la stanza è chiara ovunque: a specchiarla tutta il rame sembrerebbe vernice arancione.
    .add(ambient.mul(mix(0.25, 0.7, light.night)))
    .add(halo.same.add(halo.behind).mul(0.35))
    // Di striscio schiarisce ma resta caldo: verso il bianco, con la luce fredda, diventava rosa.
    .mul(mix(copper, vec3(1, 0.7, 0.44), fresnel))
    .add(lit.mul(1.8))
    .add(vec3(1.9, 1.45, 0.95).mul(min(flash, 1.6)))
    .add(light.mint.add(0.35).mul(light.wave).mul(2.6));

  const material = matteMaterial({ through: F(through), metal: F(copperEdge) });
  material.positionNode = position() as unknown as Vec3Node;
  material.normalNode = toView(n);
  // Il taglio visto quasi di faccia è più sottile di un pixel e farebbe un tratteggio: lì non si disegna.
  const sliver = step(0.999, abs(across)).mul(step(0.05, half)).mul(step(abs(dot(n, normalize(cameraPosition.sub(positionWorld)))), 0.13));
  material.maskNode = vStrip.y.lessThanEqual(tip.add(0.0005)).and(sliver.lessThan(0.5)) as unknown as THREE.Node<'bool'>;
  material.colorNode = vec4(mix(tint.mul(fibre.mul(0.1).add(0.95)), copper, copperEdge), 1);
  material.emissiveNode = V(mix(sheet.add(satin), metal, copperEdge));

  const geometry = stripGeometry();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.count = STRIPS;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const rows = (list: { array: unknown }, which: 0 | 1): THREE.Vector4[] => (list.array as THREE.Vector4[]).slice(which * STRIPS, (which + 1) * STRIPS);
  const [inksFrom, inksTo] = [rows(inks, 0), rows(inks, 1)];
  return {
    mesh,
    uniforms: { time, flow, eye, wide, core, age, roll, bore, leaf, loud, bare, medals, turns, plug, side, back, from, to, morph },
    pulses: pulses.array as unknown as THREE.Vector4[],
    pulls: rows(strings, 0),
    strings: rows(strings, 1),
    /** Le tinte delle due forme tra cui si viaggia. */
    dye(first: Form, second: Form) {
      inksOf(first).forEach((ink, i) => inksFrom[i]!.copy(ink));
      inksOf(second).forEach((ink, i) => inksTo[i]!.copy(ink));
    },
    dispose: () => (geometry.dispose(), material.dispose()),
  };
}

export type Strips = ReturnType<typeof createStrips>;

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
