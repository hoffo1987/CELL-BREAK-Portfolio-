import * as THREE from 'three/webgpu';
import {
  cameraPosition,
  cameraViewMatrix,
  diffuseColor,
  dot,
  exp,
  float,
  Fn,
  interleavedGradientNoise,
  length,
  max,
  mix,
  normalize,
  normalView,
  positionViewDirection,
  positionWorld,
  pow,
  reflect,
  screenCoordinate,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';

/**
 * La luce della Filigrana (`regia.ts`, `wgsl.ts`): di giorno entra da una finestra, di notte resta la corrente nella carta.
 * Il sito vero misura l'occlusione in un volume calcolato sulla scheda video; qui bastano una mappa d'ombra e un po' di mestiere.
 */

/** Dieci unità del sito sono l'altezza dello schermo sul piano del marchio. */
export const K = 0.489;
export const WALL_Z = -4.2;
export const KEY = new THREE.Vector3(-0.5, 0.4, 0.8).normalize();
/** Il piano della finestra, di faccia alla luce. */
export const RIGHT = new THREE.Vector3(0, 1, 0).cross(KEY).normalize();
export const UP = KEY.clone().cross(RIGHT);
/** Un vetro: largo e alto, in unità mondo. */
export const PANE = [2.5, 1.75] as const;

type Rgb = readonly [number, number, number];
export const rgb = (c: Rgb): Vec3Node => vec3(...c) as unknown as Vec3Node;
export const hex = (value: string): Vec3Node => {
  const c = new THREE.Color(value);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

export function createLight() {
  /** Raggio della notte che si allarga dal nodo ambra, in unità mondo. */
  const front = uniform(0);
  const origin = uniform(new THREE.Vector3());
  /** Centro del chiarore dietro al marchio: sta sulla retta che va dall'occhio al marchio. */
  const halo = uniform(new THREE.Vector3());
  const power = uniform(1);
  /** Dove cade la luce della finestra: ogni posto ha la sua chiazza, la direzione è sempre quella. */
  const aim = uniform(new THREE.Vector3());
  /** Quanto è chiara la stanza e quanto è forte la finestra: 1 a riposo. Per guardare in controluce la stanza si abbassa. */
  const room = uniform(1);
  const beam = uniform(1);
  /** Il buio del primo accesso, 0-1, e il raggio della corrente che lo riaccende partendo dal nodo ambra. */
  const blackout = uniform(0);
  const dawn = uniform(0);

  const away = length(positionWorld.sub(origin));
  const night = smoothstep(0, 1.6, front.sub(away)) as unknown as FloatNode;
  const lit = mix(1, smoothstep(0, 2.4, dawn.sub(away)).mul(0.985).add(0.015), blackout) as unknown as FloatNode;
  /** Il bordo della corrente che avanza nel buio. */
  const wave = exp(away.sub(dawn).div(0.42).pow2().negate()).mul(blackout).mul(smoothstep(0, 0.35, dawn)) as unknown as FloatNode;
  const day = <T>(a: T, b: T): Vec3Node => mix(a as unknown as Vec3Node, b as unknown as Vec3Node, night) as unknown as Vec3Node;

  // Al cielo e al pavimento del sito si aggiunge la luce che rimbalza da un foglio all'altro.
  // Abbassando la stanza quel rimbalzo sparisce e resta il cielo: l'ombra si raffredda e il sole sembra più caldo.
  const shaded = room.oneMinus().clamp(0, 1);
  const sky = day(mix(rgb([0.8, 0.82, 0.77]), rgb([0.64, 0.81, 0.82]), shaded), rgb([0.03, 0.06, 0.07])).mul(lit).mul(room) as unknown as Vec3Node;
  const ground = day(mix(rgb([0.7, 0.65, 0.54]), rgb([0.46, 0.6, 0.6]), shaded), rgb([0.01, 0.022, 0.022])).mul(lit).mul(room) as unknown as Vec3Node;
  const key = day(rgb([1.2, 1.12, 0.98]), rgb([0.17, 0.245, 0.313])).mul(lit).mul(beam) as unknown as Vec3Node;
  const mint = hex('#33D1BA');
  const amber = hex('#F4B73F');
  /** Il chiarore: di giorno luce calda, di notte la corrente. */
  const glare = day(rgb([1, 0.94, 0.82]), mint.mul(0.95).add(amber.mul(0.1)) as unknown as Vec3Node).mul(power).mul(lit) as unknown as Vec3Node;

  const ambient = (n: Vec3Node): Vec3Node => mix(ground, sky, smoothstep(-0.9, 0.9, n.y.add(n.z.mul(0.35)))) as unknown as Vec3Node;

  /** Lo studio: pannelli morbidi che si specchiano nel rame. */
  const studio = (d: Vec3Node, rough: number): Vec3Node => {
    const k = 0.1 + rough * 0.8;
    const panel = (at: Rgb, wide: number, lift: number) => smoothstep(1 - k * wide, 1, dot(d, rgb(at).normalize()).add(lift));
    const base = mix(ground, sky, smoothstep(-0.8, 0.8, d.y));
    return base
      .mul(0.8)
      .add(key.mul(panel([-0.35, 0.8, 0.5], 1.6, 0.12)).mul(mix(1.7, 5, night)))
      .add(mint.mul(panel([0.92, 0.1, 0.38], 1.3, 0.06)).mul(mix(0.05, 1.1, night)).mul(lit))
      .add(amber.mul(panel([-0.5, -0.75, 0.42], 1.2, 0.05)).mul(mix(0.04, 0.8, night)).mul(lit)) as unknown as Vec3Node;
  };

  // La finestra: due ante per tre vetri, proiettati lungo la luce. Fuori dal riquadro resta il chiaro della stanza.
  const hit = positionWorld.sub(aim);
  const across = dot(hit, vec3(RIGHT.x, RIGHT.y, RIGHT.z)).add(0.35);
  const above = dot(hit, vec3(UP.x, UP.y, UP.z)).add(0.1);
  const pane = (at: FloatNode, size: number, count: number) => {
    const cell = at.div(size).add(count % 2 ? 0.5 : 0);
    const inside = smoothstep(0.02, 0.13, cell.fract()).mul(smoothstep(0.98, 0.87, cell.fract()));
    return inside.mul(smoothstep((count / 2) * size, (count / 2) * size - 0.12, at.abs()));
  };
  const window = pane(across as unknown as FloatNode, PANE[0], 2).mul(pane(above as unknown as FloatNode, PANE[1], 3));
  const sun = new THREE.DirectionalLight('#FFFFFF', Math.PI);
  sun.position.copy(KEY).multiplyScalar(16);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8.5, right: 8.5, top: 6.5, bottom: -6.5, near: 4, far: 30 });
  // Uno scarto più spesso di un foglio: la carta non si fa ombra da sola e la luce la può attraversare.
  sun.shadow.bias = -0.0022;
  sun.shadow.intensity = 0.8;
  (sun.shadow as unknown as { filterNode: unknown }).filterNode = softShadow;
  (sun as unknown as { colorNode: Vec3Node }).colorNode = key.mul(mix(window.mul(0.62).add(0.5), 1, night)) as unknown as Vec3Node;

  /** Luce del chiarore che arriva su un punto con normale `n`: davanti e, attraverso la carta, dietro. */
  const fromHalo = (n: Vec3Node): { same: Vec3Node; behind: Vec3Node } => {
    const d = halo.sub(positionWorld).div(K);
    const l2 = dot(d, d);
    const facing = dot(n, d.div(l2.add(0.01).sqrt()));
    const c = glare.mul(float(2.6).div(l2.mul(0.42).add(0.8)));
    return { same: c.mul(max(facing, 0)) as unknown as Vec3Node, behind: c.mul(max(facing.negate(), 0)) as unknown as Vec3Node };
  };

  return { front, origin, halo, power, aim, room, beam, blackout, dawn, night, lit, wave, day, key, mint, amber, glare, ambient, studio, fromHalo, sun };
}

export type Light = ReturnType<typeof createLight>;

/** Ombra più larga quanto più il muro è lontano dalla carta, come fa una finestra vera. */
const softShadow = Fn(({ depthTexture, shadowCoord }: { depthTexture: THREE.DepthTexture; shadowCoord: Vec3Node }) => {
  const TAPS = 14;
  const turn = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2);
  const spread = mix(2.4, 30, max(smoothstep(-1.4, WALL_Z + 0.2, positionWorld.z), smoothstep(-1.7, -4, positionWorld.y).mul(0.45))).div(2048);
  let sum = float(0) as unknown as FloatNode;
  for (let i = 0; i < TAPS; i++) {
    const a = turn.add(i * 2.39996);
    const at = shadowCoord.xy.add(vec2(a.cos(), a.sin()).mul(spread.mul(Math.sqrt((i + 0.5) / TAPS))));
    sum = sum.add(texture(depthTexture, at).compare(shadowCoord.z)) as unknown as FloatNode;
  }
  return sum.div(TAPS);
});

/** Attraversando la carta la luce si scalda: per questo in controluce il foglio è dorato. */
export const WARM = rgb([1.12, 0.98, 0.76]);

interface Matte {
  /** Quanta luce passa attraverso, già con la filigrana. */
  through?: FloatNode;
  /** 1 dove è rame. */
  metal?: FloatNode;
}

/** Carta: si illumina anche da dietro. Dove è rame risponde con un lampo stretto. */
class PaperModel extends THREE.LightingModel {
  constructor(private readonly matte: Matte) {
    super();
  }

  override direct({ lightDirection, lightColor, reflectedLight }: Parameters<THREE.LightingModel['direct']>[0]): void {
    const { through = float(0), metal = float(0) } = this.matte;
    const l = lightDirection as unknown as Vec3Node;
    const light = (lightColor as unknown as Vec3Node).div(Math.PI);
    const facing = dot(normalView, l);
    const matte = diffuseColor.rgb.mul(WARM.mul(max(facing.negate(), 0).mul(through)).add(max(facing, 0)));
    const h = normalize(l.add(positionViewDirection));
    const glint = pow(max(dot(normalView, h), 0), 42).mul(3.2).add(max(facing, 0).mul(0.35));
    add(reflectedLight.directDiffuse, light.mul(matte).mul(float(1).sub(metal)));
    add(reflectedLight.directSpecular, light.mul(diffuseColor.rgb).mul(glint).mul(metal));
  }
}

const add = (target: THREE.Node, value: THREE.Node): void => {
  (target as unknown as { addAssign(v: THREE.Node): void }).addAssign(value);
};

/** Materiale opaco con la luce della carta. Il colore va in `colorNode`, tutto ciò che non è luce diretta in `emissiveNode`. */
export function matteMaterial(matte: Matte): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  material.setupLightingModel = () => new PaperModel(matte) as unknown as ReturnType<typeof material.setupLightingModel>;
  // L'ambiente lo calcola la carta: quello di Three illuminerebbe due volte.
  material.setupEnvironment = () => null as unknown as ReturnType<typeof material.setupEnvironment>;
  return material;
}

export const toView = (n: Vec3Node): Vec3Node => normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz) as unknown as Vec3Node;
export const mirror = (n: Vec3Node): Vec3Node => reflect(normalize(positionWorld.sub(cameraPosition)), n) as unknown as Vec3Node;

// ---------------------------------------------------------------- ciò che si specchia nello smalto

/** Pannello luminoso rivolto al centro: [larghezza, altezza, colore, forza, x, y, z], come `STUDIO` nel logo del sito. */
type Panel = readonly [number, number, string, number, number, number, number];
const NIGHT_PANELS: readonly Panel[] = [
  [10, 6, '#ffffff', 1.5, 3.5, 5.5, 6],
  [14, 3.5, '#ffffff', 0.35, 0, -2.5, 9],
  [4.5, 11, '#2dd4bf', 2.6, -8, 1.5, 1.5],
  [11, 1.5, '#fbbf24', 2.8, 4, -6, -2],
  [3, 3, '#ffffff', 4, -4, 7, 5],
];
const DAY_PANELS: readonly Panel[] = [
  [2.3, 5.6, '#fff4dc', 7, -5.9, 4, 6.2],
  [2.3, 5.6, '#fff4dc', 7, -3.3, 4.2, 7.6],
  [16, 7, '#ffffff', 0.9, 0, 9, 3],
  [9, 3, '#fff1da', 0.25, 5, -1.5, 8],
  [5, 9, '#d8efe6', 0.8, 9, 2, 2],
];

/** Un ambiente equirettangolare dipinto a mano: la stanza chiara o il buio con la corrente. */
export function studioMap(isDay: boolean): THREE.DataTexture {
  const [width, height] = [256, 128];
  const data = new Uint16Array(width * height * 4);
  const color = new THREE.Color();
  const panels = (isDay ? DAY_PANELS : NIGHT_PANELS).map(([w, h, tint, force, x, y, z]) => {
    const at = new THREE.Vector3(x, y, z);
    const normal = at.clone().normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(normal).normalize();
    return { w, h, color: new THREE.Color(tint).multiplyScalar(force), distance: at.length(), normal, side, top: normal.clone().cross(side) };
  });
  const [low, middle, high] = isDay
    ? [new THREE.Color('#c9c6b4'), new THREE.Color('#dce2d5'), new THREE.Color('#f2f4ee')]
    : [new THREE.Color('#030807'), new THREE.Color('#06100e'), new THREE.Color('#0a1a18')];
  const d = new THREE.Vector3();
  const soft = (v: number, half: number): number => THREE.MathUtils.smoothstep(half - Math.abs(v), 0, 0.5);
  for (let j = 0; j < height; j++) {
    const lat = ((j + 0.5) / height - 0.5) * Math.PI;
    for (let i = 0; i < width; i++) {
      const lon = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      d.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
      if (d.y > 0) color.copy(middle).lerp(high, d.y);
      else color.copy(middle).lerp(low, -d.y);
      color.multiplyScalar(isDay ? 0.42 : 1);
      for (const panel of panels) {
        const facing = d.dot(panel.normal);
        if (facing <= 0.05) continue;
        const reach = panel.distance / facing;
        const amount = soft(d.dot(panel.side) * reach, panel.w / 2) * soft(d.dot(panel.top) * reach, panel.h / 2);
        color.r += panel.color.r * amount;
        color.g += panel.color.g * amount;
        color.b += panel.color.b * amount;
      }
      const o = (j * width + i) * 4;
      data[o] = THREE.DataUtils.toHalfFloat(color.r);
      data[o + 1] = THREE.DataUtils.toHalfFloat(color.g);
      data[o + 2] = THREE.DataUtils.toHalfFloat(color.b);
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const map = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.colorSpace = THREE.LinearSRGBColorSpace;
  map.needsUpdate = true;
  return map;
}
