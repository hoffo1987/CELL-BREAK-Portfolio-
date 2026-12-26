import * as THREE from 'three/webgpu';
import {
  abs,
  acos,
  atan,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  floor,
  fract,
  int,
  length,
  max,
  min,
  mix,
  mod,
  normalLocal,
  normalWorld,
  pmremTexture,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  uniform,
  uniformArray,
  userData,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { SLOTS } from '../../engine/palette';
import { slotInputs, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, WorldSurface } from '../../engine/worlds/types';
import { fractureOf, type Side, SLAB, type VersusState } from './lastra';
import { buildDial, heldLeaf, lensGlow, roundedRing } from './quadrante';
import { hairline, inlay, Vec } from './vault/light';

/**
 * La materia della consolle: leghe spazzolate, lastre a rilievo riparate con l'oro, il disco inciso, la targa d'ottone.
 * Ricette e valori sono quelli del gioco (`studio.ts`, `slabMaterials.ts`).
 */

const PALETTE: WorldPalette = {
  body: '#222C39',
  chalk: '#CFC7B8',
  accent: '#B4200F',
  secondary: '#1746CC',
  steel: '#C4C6C8',
  gunmetal: '#333A45',
  rubber: '#0C0D10',
  copper: '#B06A3C',
  tint1: '#D8B374',
  tint2: '#4F6C92',
  tint3: '#C9BFAC',
  glow: '#FFD7A0',
  signal: '#FF3A26',
  glass: '#0A0D12',
  cream: '#A39A87',
  board: '#1C1D22',
};

/** Com'è lavorato un pezzo: di piatto, al tornio, o lamella del diaframma. Lo scrive la scena in `userData.work`. */
export const WORK = { flat: 0, turned: 1, leaf: 2 } as const;

/** Metallo e ruvidità di ogni slot; il terzo numero dice i generi con un trattamento loro (lastra, ottone, gomma, luce). */
const [PLAIN, SLAB_EDGE, BRASS, RUBBER, LIGHT] = [0, 1, 2, 3, 4];
const TRAITS: Partial<Record<keyof WorldPalette, readonly [metal: number, rough: number, kind: number]>> = {
  body: [0.75, 0.42, PLAIN],
  gunmetal: [0.88, 0.36, PLAIN],
  steel: [1, 0.27, PLAIN],
  copper: [1, 0.3, PLAIN],
  tint1: [1, 0.25, BRASS],
  tint2: [0.92, 0.3, PLAIN],
  tint3: [0, 0.24, PLAIN],
  cream: [0, 0.42, PLAIN],
  rubber: [0, 0.6, RUBBER],
  accent: [0.7, 0.32, SLAB_EDGE],
  secondary: [0.7, 0.32, SLAB_EDGE],
  glass: [0, 0.1, PLAIN],
  glow: [0, 0.5, LIGHT],
};

export const TINT = { rossa: '#FF2E1C', blu: '#2A66FF' } as const satisfies Record<Side, string>;
const ENAMEL = { rossa: '#D8230F', blu: '#1A4BE0' } as const satisfies Record<Side, string>;

/** Le texture del gioco che servono alla scena. */
export type Textures = Record<'colore' | 'rilievo' | 'materia' | 'acciaio' | 'cemento' | 'ottone' | 'rosso' | 'blu', THREE.Texture>;

/** Riflessi da studio fotografico, la ricetta di `studio.ts`: due softbox ai lati, una lama alta dietro, una bassa davanti. In basso, il rosso e il blu dei due lati. */
export function studioReflections(): THREE.DataTexture {
  const [w, h] = [256, 128];
  const data = new Uint16Array(w * h * 4);
  const boxes: readonly { at: [number, number, number]; size: [number, number]; color: [number, number, number]; power: number }[] = [
    { at: [0, 0.72, -0.82], size: [0.95, 0.13], color: [1, 0.9, 0.78], power: 7 },
    { at: [0, 0.2, -1], size: [1.05, 0.055], color: [1, 0.76, 0.46], power: 4.2 },
    { at: [-1, 0.5, 0.25], size: [0.13, 0.62], color: [1, 0.83, 0.65], power: 6.4 },
    { at: [1, 0.5, 0.25], size: [0.13, 0.62], color: [0.8, 0.88, 1], power: 6 },
    { at: [0, 0.95, 0.62], size: [0.5, 0.16], color: [1, 0.92, 0.8], power: 5 },
    { at: [0, -0.2, 1], size: [0.95, 0.06], color: [1, 0.86, 0.7], power: 2.6 },
    { at: [-1, -0.22, 0.7], size: [0.4, 0.2], color: [1, 0.09, 0.03], power: 1.2 },
    { at: [1, -0.22, 0.7], size: [0.4, 0.2], color: [0.05, 0.2, 1], power: 1.7 },
  ];
  const dir = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const soft = (value: number, edge: number): number => 1 - THREE.MathUtils.smoothstep(Math.abs(value), edge * 0.86, edge * 1.14);
  const frames = boxes.map(({ at }) => {
    axis.set(...at).normalize();
    right.set(0, 1, 0).cross(axis).normalize();
    up.copy(axis).cross(right);
    return { axis: axis.clone(), right: right.clone(), up: up.clone() };
  });
  for (let y = 0; y < h; y++) {
    const polar = (y / (h - 1) - 0.5) * Math.PI;
    for (let x = 0; x < w; x++) {
      const around = (x / w) * Math.PI * 2 - Math.PI;
      dir.set(Math.cos(polar) * Math.cos(around), Math.sin(polar), Math.cos(polar) * Math.sin(around));
      const climb = THREE.MathUtils.smoothstep(dir.y, -0.4, 0.9);
      const warm = 0.5 - dir.x * 0.5;
      const rgb = [0.05 + climb * 0.1 * (0.7 + warm * 0.6), 0.052 + climb * 0.09, 0.062 + climb * 0.1 * (1.3 - warm * 0.6)];
      boxes.forEach(({ size, color, power }, i) => {
        const frame = frames[i]!;
        const front = dir.dot(frame.axis);
        if (front <= 0.05) return;
        const lit = soft(dir.dot(frame.right) / front, size[0]) * soft(dir.dot(frame.up) / front, size[1]) * power;
        for (let k = 0; k < 3; k++) rgb[k]! += color[k]! * lit;
      });
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = THREE.DataUtils.toHalfFloat(rgb[k]!);
      data[i + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapS = THREE.RepeatWrapping;
  map.needsUpdate = true;
  return map;
}

/** Distanza da ogni frattura (rosso) e momento in cui l'oro ci arriva (verde), sulla faccia della lastra. */
function fractureMap(side: Side): THREE.DataTexture {
  const { seams, reach } = fractureOf(side);
  const [w, h] = [320, 512];
  const near = new Float32Array(w * h).fill(REACH);
  const when = new Float32Array(w * h);
  const px = SLAB.w / w;
  for (const { a, b, ra, rb } of seams) {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const span = dx * dx + dy * dy || 1;
    const cell = (value: number, size: number): number => Math.round((value + size / 2) / px);
    const [x0, x1] = [cell(Math.min(a[0], b[0]) - REACH, SLAB.w), cell(Math.max(a[0], b[0]) + REACH, SLAB.w)];
    const [y0, y1] = [cell(Math.min(a[1], b[1]) - REACH, SLAB.h), cell(Math.max(a[1], b[1]) + REACH, SLAB.h)];
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
        const [u, v] = [(x + 0.5) * px - SLAB.w / 2, (y + 0.5) * px - SLAB.h / 2];
        const t = THREE.MathUtils.clamp(((u - a[0]) * dx + (v - a[1]) * dy) / span, 0, 1);
        const d = Math.hypot(u - a[0] - dx * t, v - a[1] - dy * t);
        const i = y * w + x;
        if (d < near[i]!) {
          near[i] = d;
          when[i] = (ra + (rb - ra) * t) / reach;
        }
      }
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = Math.round((1 - near[i]! / REACH) * 255);
    data[i * 4 + 1] = Math.round(when[i]! * 255);
    data[i * 4 + 3] = 255;
  }
  const map = new THREE.DataTexture(data, w, h);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
/** Oltre questa distanza la frattura non si vede più. */
const REACH = 0.07;

/** L'incisione sul dorso di una lastra: 1 dove c'è ottone. Coordinate della lastra, centro in (0, 0). */
function slabBack(p: Vec2Node): FloatNode {
  const [w, h] = [SLAB.w / 2, SLAB.h / 2];
  const q = abs(p);
  // Distanza dal bordo, contando gli angoli tagliati.
  const inset = max(max(q.x.sub(w), q.y.sub(h)), q.x.add(q.y).sub(w + h - SLAB.cut).div(Math.SQRT2)).negate() as unknown as FloatNode;
  const border = max(inlay(inset.sub(0.05) as unknown as FloatNode, 0.009), inlay(inset.sub(0.082) as unknown as FloatNode, 0.0025));
  // Otto lamelle: i lati tangenti al foro, chiusi fra due cerchi.
  const d = length(p);
  const EIGHTH = Math.PI / 4;
  const tangent = atan(p.y, p.x).sub(acos(float(0.15).div(d.max(0.151))));
  const blade = mod(tangent, EIGHTH).mul(d);
  const within = smoothstep(0.15, 0.155, d).mul(smoothstep(0.4, 0.395, d));
  const blades = min(blade, float(EIGHTH).mul(d).sub(blade));
  const ring = (radius: number, half: number): FloatNode => inlay(d.sub(radius) as unknown as FloatNode, half);
  const emblem = max(max(ring(0.4, 0.009), ring(0.43, 0.0025)), smoothstep(0.009, 0.004, blades).mul(within));
  // Attorno, il guilloché a losanghe fitte dei dorsi di carta.
  const lattice = (s: number): FloatNode => inlay(abs(fract(p.x.add(p.y.mul(s)).mul(11)).sub(0.5)).div(11) as unknown as FloatNode, 0.0016);
  const field = max(lattice(0.62), lattice(-0.62)).mul(smoothstep(0.47, 0.475, d)).mul(smoothstep(0.115, 0.12, inset)).mul(0.55);
  return max(max(border, emblem), field).clamp(0, 1) as unknown as FloatNode;
}

/** Ciò che cambia su una lastra mentre si gioca. */
export interface SlabLook {
  shown: THREE.UniformNode<'float', number>;
  gold: THREE.UniformNode<'float', number>;
  broken: THREE.UniformNode<'float', number>;
  pulse: THREE.UniformNode<'float', number>;
}

export interface Surfaces {
  solid: THREE.MeshStandardNodeMaterial;
  surface(surface: WorldSurface): THREE.NodeMaterial;
  slabs: Record<Side, SlabLook>;
  /** I riflessi già attenuati, per gli altri metalli della consolle. */
  studio: THREE.MeshStandardNodeMaterial['envNode'];
  dispose(): void;
}

interface SurfaceInputs {
  state: VersusState;
  maps: Textures;
  charge: FloatNode;
  /** Apertura del diaframma: la lente illumina il disco che le sta attorno. */
  iris: FloatNode;
  /** Quanto contano i riflessi dello studio: calano quando la scena abbassa le luci. */
  ambient: FloatNode;
  reflections: THREE.Texture;
}

export function buildSurfaces({ state, maps, charge, iris, ambient, reflections }: SurfaceInputs): Surfaces {
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };
  const scalar = (node: unknown): FloatNode => node as FloatNode;
  // Legati ai materiali e non alla scena: durante la compilazione a fette la scena è già tornata quella di base,
  // e i metalli compilati in quel momento resterebbero senza riflessi.
  const studio = pmremTexture(reflections).mul(ambient) as unknown as THREE.MeshStandardNodeMaterial['envNode'];
  const look = (side: Side): SlabLook => ({ shown: uniform(state.shown[side]), gold: uniform(0), broken: uniform(0), pulse: uniform(0) });
  const slabs: Record<Side, SlabLook> = { rossa: look('rossa'), blu: look('blu') };

  const slots = slotInputs(PALETTE);
  // Viaggiano in un passaggio solo: fra vertice e pixel WebGPU ne ammette sedici, uno per ogni domanda sullo slot non ci starebbe.
  const traits = uniformArray(
    SLOTS.map((slot) => new THREE.Vector3(...(TRAITS[slot] ?? [0, 0.5, PLAIN]))),
    'vec3',
  );
  const trait = varying(traits.element(int(attribute<'vec4'>('aCel', 'vec4').x.add(0.5))) as unknown as Vec3Node) as unknown as Vec3Node;
  const is = (kind: number): FloatNode => scalar(step(abs(trait.z.sub(kind)), 0.5));
  const face = abs(normalLocal);
  // La spazzolatura segue la faccia del pezzo, come se fosse stata data prima del montaggio.
  const lie = face.z.greaterThan(0.6).select(positionLocal.xy, face.y.greaterThan(0.6).select(positionLocal.xz, positionLocal.zy)) as unknown as Vec2Node;
  // Quadrante e diaframma sono al tornio: lì i graffi girano, e la normale segue il cerchio vero, o da un palmo si conterebbero le sfaccettature.
  const work = userData('work', 'float') as unknown as FloatNode;
  const lathe = scalar(step(abs(work.sub(WORK.turned)), 0.5));
  const r = scalar(length(positionLocal.xy));
  const brush = hairline(maps.acciaio, mix(lie, vec2(lie.x, r), lathe).mul(vec2(0.13, 1.1)).add(slots.seed.mul(0.37)) as unknown as Vec2Node);
  const solid = keep(new THREE.MeshStandardNodeMaterial());
  solid.envNode = studio;
  solid.positionNode = mix(positionLocal, heldLeaf(iris), step(WORK.leaf - 0.5, work)) as unknown as Vec3Node;
  const metalness = scalar(trait.x);
  // Il dorso delle lastre si vede girandoci dietro: una cornice d'ottone e il diaframma a otto lamelle inciso.
  const isBack = is(SLAB_EDGE)
    .mul(step(normalLocal.z, -0.6))
    .mul(step(abs(positionLocal.z.add(SLAB.t / 2)), 0.004));
  const engraved = scalar(slabBack(positionLocal.xy as unknown as Vec2Node).mul(isBack));
  const alloy = slots.color.mul(mix(float(1), brush.mul(3.6).add(1), metalness)).mul(slots.glow.mul(0.8).oneMinus());
  const sanded = trait.y.sub(brush.mul(metalness).mul(1.8)).clamp(0.12, 1);
  solid.metalnessNode = scalar(mix(metalness, float(1), engraved));
  const corner = abs(positionLocal.xy).sub(vec2(SLAB.w / 2, SLAB.h / 2)) as unknown as Vec2Node;
  const toEdge = max(max(corner.x, corner.y), corner.x.add(corner.y).add(SLAB.cut).div(Math.SQRT2));
  const thread = smoothstep(0.011, 0.004, abs(toEdge.add(0.03))).mul(isBack);
  // Girandole dietro, l'ottone inciso raccoglie il chiarore che la porta lascia sul pavimento: una fascia che scorre con lo sguardo.
  const eye = cameraPosition.sub(positionWorld).normalize();
  const bounce = reflect(eye.negate(), normalWorld as unknown as Vec3Node).y.add(0.2).div(0.17);
  const sheen = exp(bounce.mul(bounce).negate()).mul(isBack).mul(engraved.mul(0.85).add(0.025));
  const out = positionLocal.xy.div(r.max(1e-3)) as unknown as Vec2Node;
  const lean = length(normalLocal.xy);
  const facing = dot(normalLocal.xy, out).div(lean.max(1e-3));
  const isRound = step(0.99, abs(facing)).mul(lathe);
  // L'anello attorno alla lente è piatto, ma la luce ci deve girare sopra come su un tubo.
  const swell = roundedRing(r).mul(is(BRASS)).mul(lathe).mul(step(0.9, normalLocal.z)).mul(0.95);
  const rounded = mix(normalLocal, vec3(out.mul(facing.sign()).mul(lean), normalLocal.z), isRound).add(vec3(out.mul(swell), 0));
  solid.normalNode = transformNormalToView(rounded.normalize() as unknown as Vec3Node);
  // Sotto le lamelle, dove l'oggetto ha un tappo di gomma, qui c'è la lente.
  const isLens = lathe.mul(is(RUBBER).add(is(LIGHT))).mul(step(r, 0.199)).mul(step(0.4, normalLocal.z));
  const burn = smoothstep(0.15, 1, iris).mul(0.8).add(0.3);
  const lens = lensGlow(positionLocal.xy as unknown as Vec2Node, iris);
  // L'anello d'ottone che la circonda ne prende il chiarore sullo smusso interno.
  const lip = max(facing.negate(), 0).mul(lean).mul(is(BRASS)).mul(lathe).mul(step(r, 0.15));
  solid.emissiveNode = slots.color
    .mul(is(LIGHT).mul(isLens.oneMinus()))
    .mul(slots.glow)
    .mul(1.7)
    .add(lens.mul(isLens))
    .add(Vec('#FFB45A').mul(lip).mul(burn).mul(0.55))
    .add(slots.color.mul(thread).mul(charge.mul(3.4).add(1.9)))
    .add(Vec('#FFC98A').mul(sheen))
    .add(slots.color.mul(slots.hover).mul(0.16)) as unknown as Vec3Node;
  solid.colorNode = vec4(mix(mix(alloy, Vec('#D8B374').mul(brush.mul(3).add(1)), engraved), Vec('#0B0616'), isLens), 1);
  solid.roughnessNode = scalar(mix(sanded, float(0.07), isLens));

  const slabMaterial = (side: Side): THREE.MeshStandardNodeMaterial => {
    const { shown, gold, broken, pulse } = slabs[side];
    const material = new THREE.MeshStandardNodeMaterial();
    const at = uv() as unknown as Vec2Node;
    // Le quattro lastre stanno in un foglio 2 x 2: si sceglie il quarto giusto.
    const corner = vec2(mod(shown, 2), floor(shown.div(2)).oneMinus());
    const inSheet = (p: Vec2Node): Vec2Node => p.add(corner).mul(0.5) as unknown as Vec2Node;
    const RELIEF = 0.085;
    const raised = scalar(texture(maps.rilievo, inSheet(at)).level(float(0)).r).sub(0.3).max(0).mul(RELIEF);
    material.positionNode = positionLocal.add(vec3(0, 0, raised)) as unknown as Vec3Node;

    const crack = texture(keep(fractureMap(side)), at).rg;
    const distance = crack.r.oneMinus().mul(REACH);
    const wide = mix(0.018, 0.0085, crack.g);
    const reached = smoothstep(crack.g.sub(0.02), crack.g.add(0.02), gold.mul(1.08));
    const seam = smoothstep(wide, wide.mul(0.72), distance).mul(reached);

    const [ex, ey] = [1 / 1280, 1 / 2048];
    const lift = (dx: number, dy: number): FloatNode => scalar(texture(maps.rilievo, inSheet(at).add(vec2(dx, dy))).r);
    const slope = vec2(lift(ex, 0).sub(lift(-ex, 0)).div(ex * 4 * SLAB.w), lift(0, ey).sub(lift(0, -ey)).div(ey * 4 * SLAB.h)).mul(RELIEF * 1.5);
    material.normalNode = transformNormalToView(vec3(slope.mul(seam.oneMinus()).negate(), 1).normalize());

    const sheet = texture(maps.colore, inSheet(at)).rgb;
    const code = texture(maps.materia, inSheet(at)).r;
    const isMetal = smoothstep(0.72, 0.95, code);
    const isEnamel = smoothstep(0.28, 0.06, code);
    const enamel = Vec(ENAMEL[side]).mul(pow(sheet, vec3(1.15))).mul(1.9);
    const plain = mix(sheet, enamel, isEnamel);
    const kintsugi = Vec('#F0BE58');
    material.colorNode = vec4(mix(plain, kintsugi, seam), 1);
    material.metalnessNode = scalar(max(isMetal, isEnamel.mul(0.62)).max(seam));
    material.roughnessNode = scalar(mix(mix(mix(float(0.36), float(0.29), isMetal), 0.24, isEnamel), 0.2, seam));

    // Il filo acceso lungo il bordo dice di chi è la lastra; si carica prima dell'urto.
    const p = abs(at.sub(0.5)).mul(vec2(SLAB.w, SLAB.h));
    const half = vec2(SLAB.w / 2, SLAB.h / 2);
    const edge = max(max(p.x.sub(half.x), p.y.sub(half.y)), p.x.add(p.y).sub(SLAB.w / 2 + SLAB.h / 2 - SLAB.cut).div(Math.SQRT2));
    const line = smoothstep(0.011, 0.004, abs(edge.add(0.03)));
    const front = smoothstep(0.16, 0, abs(gold.mul(1.08).sub(crack.g))).mul(step(0.004, gold)).mul(step(gold, 0.985));
    const frost = smoothstep(0.02, 0.002, distance).mul(broken);
    material.emissiveNode = Vec(TINT[side])
      .mul(line)
      .mul(float(1.5).add(charge.mul(3.4)).add(pulse.mul(2.6)))
      .add(kintsugi.mul(seam).mul(front.mul(5).add(0.4)))
      .add(vec3(1, 0.96, 0.9).mul(frost).mul(0.9))
      .add(enamel.mul(isEnamel).mul(charge.mul(0.5).add(pulse.mul(0.35)).add(0.05))) as unknown as Vec3Node;
    return material;
  };

  const seatMaterial = (side: Side, map: THREE.Texture): THREE.MeshStandardNodeMaterial => {
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.16, metalness: 0 });
    const texel = texture(map).rgb;
    const tracks = texture(side === 'rossa' ? maps.rosso : maps.blu, uv()).rgb;
    const dark = smoothstep(0.03, 0.005, max(texel.r, max(texel.g, texel.b)));
    material.colorNode = vec4(texel.mul(0.3), 1);
    material.emissiveNode = pow(texel, vec3(1.25)).mul(slabs[side].pulse.mul(0.35).add(0.5)).add(tracks.mul(dark).mul(0.85)) as unknown as Vec3Node;
    return material;
  };

  /** Ottone inciso, avorio smaltato e tasti: la stampa dice dove c'è inchiostro. */
  const plateMaterial = (map: THREE.Texture, isBrass: boolean): THREE.MeshStandardNodeMaterial => {
    const material = new THREE.MeshStandardNodeMaterial();
    const texel = texture(map).rgb;
    if (!isBrass) {
      material.colorNode = vec4(texel.mul(0.62), 1);
      material.roughnessNode = scalar(mix(float(0.5), float(0.22), smoothstep(0.1, 0.4, texel.g)));
      return material;
    }
    const bare = smoothstep(0.08, 0.28, texel.r.min(texel.g));
    const worn = texture(maps.ottone, uv().mul(vec2(1, 0.9))).rgb;
    const depth = (dx: number, dy: number): FloatNode => {
      const t = texture(map, uv().add(vec2(dx, dy))).rgb;
      return scalar(smoothstep(0.05, 0.4, t.r.min(t.g)));
    };
    const slope = vec2(depth(0.0014, 0).sub(depth(-0.0014, 0)), depth(0, 0.0085).sub(depth(0, -0.0085)));
    material.normalNode = transformNormalToView(vec3(slope.mul(-0.75), 1).normalize());
    material.colorNode = vec4(mix(texel.mul(0.55), worn.mul(vec3(1.75, 1.6, 1.4)), bare), 1);
    material.metalnessNode = bare;
    material.roughnessNode = scalar(mix(float(0.55), float(0.34).sub(worn.r.sub(0.35).mul(0.35)), bare));
    return material;
  };

  /** Il retro della targa: nella stampa è un cartellino chiaro, qui è smalto blu notte a losanghe come il dorso delle lastre, con le lettere d'ottone. */
  const enamelMaterial = (map: THREE.Texture): THREE.MeshStandardNodeMaterial => {
    const material = new THREE.MeshStandardNodeMaterial();
    const raised = (dx: number, dy: number): FloatNode => {
      const t = texture(map, uv().add(vec2(dx, dy))).rgb;
      // L'inchiostro è quasi nero e la cornice è la sola cosa gialla: tutti e due diventano ottone.
      return scalar(max(smoothstep(0.3, 0.1, t.g), smoothstep(0.42, 0.6, t.r.sub(t.b).div(t.r.max(0.05)))));
    };
    const at = uv().sub(0.5).mul(vec2(1.9, 0.31));
    // Attorno alla scritta il campo resta liscio, fra due coppie di barre inclinate come nel marchio.
    const aside = scalar(abs(at.x.sub(at.y.mul(0.37))).sub(0.55));
    const lattice = (s: number): FloatNode => inlay(scalar(abs(fract(at.x.add(at.y.mul(s)).mul(24)).sub(0.5)).div(24)), 0.0009);
    const net = max(lattice(0.62), lattice(-0.62)).mul(step(0.06, aside)).mul(0.42);
    const bars = max(inlay(aside, 0.007), inlay(scalar(aside.sub(0.032)), 0.007)).mul(step(abs(at.y), 0.085));
    const brass = max(max(raised(0, 0), bars), net).clamp(0, 1);
    const slope = vec2(raised(0.0014, 0).sub(raised(-0.0014, 0)), raised(0, 0.0085).sub(raised(0, -0.0085)));
    // Il pezzo è ribaltato attorno all'asse lungo: qui la faccia guarda indietro e la v scende.
    material.normalNode = transformNormalToView(vec3(slope.mul(vec2(-0.75, 0.75)), -1).normalize());
    // Smalto trasparente su metallo: anche il fondo riflette, ma di blu.
    material.colorNode = vec4(mix(Vec('#1B3172'), Vec('#EBC07A'), brass), 1);
    material.metalness = 1;
    material.roughnessNode = scalar(mix(float(0.24), float(0.3), brass));
    return material;
  };

  const dress = (map: THREE.Texture): THREE.MeshStandardNodeMaterial => {
    if (map.name === 'lastra-rossa') return slabMaterial('rossa');
    if (map.name === 'lastra-blu') return slabMaterial('blu');
    if (map.name === 'sedi-rossa') return seatMaterial('rossa', map);
    if (map.name === 'sedi-blu') return seatMaterial('blu', map);
    if (map.name === 'quadrante') return keep(buildDial({ steel: maps.acciaio, iris, ambient })).material;
    if (map.name === 'targa-retro') return enamelMaterial(map);
    return plateMaterial(map, map.name === 'targa');
  };
  // Le otto schegge di una lastra sono la stessa faccia: un materiale solo.
  const dressed = new Map<THREE.Texture, THREE.MeshStandardNodeMaterial>();
  const surface = ({ map }: WorldSurface): THREE.NodeMaterial => {
    const material = dressed.get(map) ?? dress(map);
    material.envNode = studio;
    dressed.set(map, material);
    return material;
  };

  return {
    solid,
    surface,
    slabs,
    studio,
    dispose() {
      for (const thing of trash) thing.dispose();
    },
  };
}
