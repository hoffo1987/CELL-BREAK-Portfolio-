import * as THREE from 'three/webgpu';
import {
  cos,
  float,
  fract,
  hash,
  interleavedGradientNoise,
  length,
  max,
  min,
  mix,
  neutralToneMapping,
  screenCoordinate,
  screenSize,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers, WorldWipe } from '../../engine/worlds/types';
import { PITCH, type Pt, waveRow } from './shapes';

/** Ciò che succede dopo la scena: la lente della macro, la stampa e il passaggio con le onde. */

export interface Lens {
  /** Distanza a fuoco, in unità mondo. */
  focus: THREE.UniformNode<'float', number>;
  /** Quanto cresce la sfocatura fuori da lì: 1 = posa di riposo. */
  blur: THREE.UniformNode<'float', number>;
  /** Quanto è spessa la zona nitida oltre quel punto, in unità mondo. */
  sharp: THREE.UniformNode<'float', number>;
  /** E prima di quel punto: si allunga fino al cartiglio appeso davanti, senza mettere a fuoco lo sfondo. */
  close: THREE.UniformNode<'float', number>;
}

export const createLens = (): Lens => ({ focus: uniform(8), blur: uniform(1), sharp: uniform(1.1), close: uniform(1.1) });

/** Raggio massimo della sfocatura, in pixel su un quadro alto 720. */
const WIDEST = 7;
const TAPS = 22;
const PROBES = 5;

export function compose({ uv: at, color, depth }: WorldBuffers, { focus, blur, sharp, close }: Lens): Vec3Node {
  // In verticale la scena sta in una striscia larga quanto lo schermo: la misura del quadro è quella, non l'altezza.
  const pixel = vec2(1).div(screenSize).mul(min(screenSize.y, screenSize.x.mul(1.25)).div(720));
  const blurOf = (d: FloatNode): FloatNode =>
    min(max(d.sub(focus).sub(sharp), focus.sub(d).sub(close), 0).div(d).mul(blur).mul(8.5), WIDEST) as unknown as FloatNode;
  const here = depth(at).toVar();
  const own = blurOf(here).toVar();
  const turn = interleavedGradientNoise(screenCoordinate.xy).mul(6.2832).toVar();
  const around = (r: number | FloatNode, a: number): Vec2Node => at.add(vec2(cos(turn.add(a)), sin(turn.add(a))).mul(pixel).mul(r)) as unknown as Vec2Node;
  /** 1 se quel punto sta davanti a questo. */
  const isNearer = (d: FloatNode): FloatNode => step(d, here.mul(0.985)) as unknown as FloatNode;
  // Quanto lontano serve cercare: la sfocatura di questo punto, o quella di chi gli sta davanti e gli sbava sopra.
  let reach = own as unknown as FloatNode;
  for (let i = 0; i < PROBES; i++) {
    const d = depth(around(WIDEST * 0.62, (i / PROBES) * Math.PI * 2));
    reach = max(reach, blurOf(d).mul(isNearer(d))) as unknown as FloatNode;
  }
  const radius = reach.add(0.4).clamp(1, WIDEST).toVar();
  // Due conti separati, chi sta davanti e chi sta dietro: il primo copre il secondo per la parte di cerchio che occupa.
  let front = vec4(0, 0, 0, 0) as unknown as Vec4Node;
  let back = vec4(color(at).rgb, 1) as unknown as Vec4Node;
  for (let i = 0; i < TAPS; i++) {
    const r = radius.mul(Math.sqrt((i + 0.5) / TAPS));
    const spot = around(r as unknown as FloatNode, i * 2.39996);
    const d = depth(spot);
    const near = isNearer(d);
    const weight = smoothstep(r.sub(0.7), r.add(0.7), mix(own, blurOf(d), near));
    const tap = vec4(color(spot).rgb.mul(weight), weight);
    front = front.add(tap.mul(near)) as unknown as Vec4Node;
    back = back.add(tap.mul(near.oneMinus())) as unknown as Vec4Node;
  }
  // Uno spago fuori fuoco lo trovano uno o due campioni su ventidue: invece di sfilacciarsi, svanisce.
  const cover = front.a.div(TAPS).clamp(0, 1);
  const lit = mix(back.rgb.div(back.a), front.rgb.div(front.a.max(0.001)), cover.mul(smoothstep(0, 0.26, cover)));
  const q = squareUv(at);
  const vignette = smoothstep(1.5, 0.35, length(q.mul(vec2(0.7, 1)))).mul(0.3).add(0.72);
  const noise = hash(screenCoordinate.x.add(screenCoordinate.y.mul(1913))).sub(0.5).mul(0.02).add(1);
  return neutralToneMapping(lit.mul(vignette).mul(noise), float(1)) as unknown as Vec3Node;
}

// ------------------------------------------------------------------ passaggio

/** Larghezza su altezza della tessera di `waveMask`. */
const MASK_ASPECT = 1.6;

/** La sagoma di una sola onda, da ripetere sullo schermo durante il passaggio. R = cartone, G = spuma. */
export function waveMask(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 320 * MASK_ASPECT;
  canvas.height = 320;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const k = canvas.width / PITCH;
  const trace = (points: readonly Pt[]): void => {
    ctx.beginPath();
    // La base della cresta sta a tre quarti: sotto è tutto cartone.
    for (const [x, y] of points) ctx.lineTo((x + PITCH / 2) * k, canvas.height * 0.94 - y * k);
    ctx.fill();
  };
  const { body, foam } = waveRow(5, 1, -1);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = '#F00';
  trace(body);
  ctx.fillStyle = '#0F0';
  for (const crest of foam) trace(crest);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  return map;
}

const ink = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Tre fogli di onde salgono dal basso, uno davanti all'altro; dietro all'ultimo c'è già il teatro. */
export function waveWipe(at: Vec2Node, progress: FloatNode, mask: THREE.Texture, grain: THREE.Texture): WorldWipe {
  const TALL = 0.26;
  const GAP = 0.2;
  const up = at.y.oneMinus();
  const across = at.x.mul(screenSize.x.div(screenSize.y));
  const lead = progress.mul(1 + TALL + GAP * 3 + 0.04).sub(TALL + 0.02);
  const sheet = (index: number, lift = 0): Vec4Node => {
    const y = up.sub(lead.sub(index * GAP)).add(lift).div(TALL);
    const x = across.div(TALL * MASK_ASPECT).add(index * 0.37).add(progress.mul(index % 2 === 0 ? 0.6 : -0.5));
    const cut = texture(mask, vec2(fract(x), y.clamp(0.002, 0.998)));
    const inside = step(y, 1).mul(max(step(y, 0.02), step(0.5, cut.r)));
    return vec4(inside, step(0.5, cut.g).mul(step(0.02, y)).mul(step(y, 1)), 0, 0) as unknown as Vec4Node;
  };
  const colors = [ink('#0B4C86'), ink('#1E93C2'), ink('#2EAAB0')];
  let paint = vec4(0, 0, 0, 0) as unknown as Vec4Node;
  const layers = [0, 1, 2, 3].map((i) => sheet(i));
  colors.forEach((tint, i) => {
    const { x: body, y: foam } = layers[i] as unknown as { x: FloatNode; y: FloatNode };
    // Il foglio dietro riceve l'ombra di quello che gli sale davanti.
    const shade = (sheet(i + 1, -0.018) as unknown as { x: FloatNode }).x.mul(0.35).oneMinus();
    const filled = mix(tint, ink('#FCF2D6'), foam).mul(shade).mul(texture(grain, at.mul(vec2(3, 1.7))).r.sub(0.5).mul(0.3).add(1));
    paint = mix(paint, vec4(filled, 1), max(body, foam)) as unknown as Vec4Node;
  });
  const world = (layers[3] as unknown as { x: FloatNode }).x;
  return { mask: world, front: paint.mul(world.oneMinus()) as unknown as Vec4Node };
}
