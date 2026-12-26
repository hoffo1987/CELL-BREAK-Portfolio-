import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, cos, exp, fract, length, max, min, mix, modelWorldMatrix, mx_noise_float, normalize, positionGeometry, positionWorld,
  pow, reflect, smoothstep, step, uniform, userData, vec2, vec3, vec4,
} from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { mintShapes, toIcon } from './icona';
import { col, FILM, gel, ink, type Lume, MINT, slab } from './luce';
import type { Scritte } from './scritte';

/**
 * Le pellicole: fogli sottili che si piegano dove li si prende, con gli angoli che non stanno mai del tutto giù.
 * Il foglio è uno solo, da un'unità di lato: misura, tinta e piega sono di ogni pezzo, in `userData`.
 */

/** Ciò che la materia legge da ogni pezzo. */
export interface Foglio {
  tint: THREE.Color;
  size: THREE.Vector2;
  /** Un angolo che si solleva: verso (x, z), altezza, quanto è lungo il pezzo piegato. */
  curl: THREE.Vector4;
  /** Dove la mano lo tiene (x, z, dal centro) e di quanto lo solleva. */
  grip: THREE.Vector3;
}

const sheetGeometry = (): THREE.PlaneGeometry => {
  const geometry = new THREE.PlaneGeometry(1, 1, 22, 22);
  geometry.rotateX(-Math.PI / 2);
  // La piega esce dal piano: senza questo margine il foglio sparirebbe con l'angolo ancora in vista.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.9);
  return geometry;
};

/** Il posto di un punto sul foglio, in unità del banco, quanto è sollevato dal vetro e quanto pende. */
export function bend(): { p: Vec2Node; rise: FloatNode; slope: Vec2Node; position: Vec3Node } {
  const size = userData('size', 'vec2') as unknown as Vec2Node;
  const curl = userData('curl', 'vec4') as unknown as THREE.Node<'vec4'>;
  const grip = userData('grip', 'vec3') as unknown as Vec3Node;
  const p = positionGeometry.xz.mul(size) as unknown as Vec2Node;
  const reach = p.mul(curl.xy).dot(vec2(1)).sub(size.x.add(size.y).mul(0.5)).div(curl.w).add(1).max(0);
  const fold = reach.mul(reach).mul(curl.z);
  const held = exp(length(p.sub(grip.xy)).div(0.85).pow(2).negate()).mul(grip.z);
  const rise = fold.add(held) as unknown as FloatNode;
  // Presa dalle facce, la pendenza mostrerebbe i triangoli.
  const slope = curl.xy.mul(reach.mul(curl.z).mul(2).div(curl.w)).sub(p.sub(grip.xy).mul(held).mul(2 / 0.85 ** 2)) as unknown as Vec2Node;
  // Piegandosi, l'angolo rientra.
  const inward = curl.xy.mul(fold).mul(-0.42).div(size);
  return { p, rise, slope, position: vec3(positionGeometry.x.add(inward.x), rise, positionGeometry.z.add(inward.y)) as unknown as Vec3Node };
}

/** La luce della stanza che scivola su un foglio curvo, 0-1: dove riflette, la tinta si slava. */
export function sheen(slope: Vec2Node): FloatNode {
  const across = (x: number, z: number): Vec3Node => normalize(modelWorldMatrix.mul(vec4(x, 0, z, 0)).xyz) as unknown as Vec3Node;
  const n = normalize(vec3(0, 1, 0).sub(across(1, 0).mul(slope.x)).sub(across(0, 1).mul(slope.y)));
  const sight = normalize(positionWorld.sub(cameraPosition));
  const mirror = reflect(sight, n).toVar();
  const lift = abs(mirror.y);
  const bar = smoothstep(0.12, 0.2, lift).mul(smoothstep(0.34, 0.46, lift).oneMinus());
  const graze = pow(abs(n.dot(sight)).oneMinus(), 4).mul(0.5);
  return max(bar.mul(0.55), graze) as unknown as FloatNode;
}

/** Anelli di Newton: dove pellicola e vetro quasi si toccano la luce interferisce, e si vedono cerchi appena colorati. */
export function newton(p: Vec2Node, rise: FloatNode): Vec3Node {
  const gap = mx_noise_float(p.mul(1.15).add(userData('seed', 'float') as unknown as FloatNode)).mul(0.5).add(0.5).add(rise.mul(9));
  const rings = cos(gap.mul(46).add(vec3(0, 1.1, 2.3))).mul(exp(rise.mul(-26))).mul(0.018);
  return rings.add(1) as unknown as Vec3Node;
}

export interface Lastra extends Foglio {
  /** 0 = petrolio col disegno in negativo, 1 = menta, 2 = solo i segni. */
  plate: number;
  seed: number;
}

export function createSheets(lume: Lume, words: Scritte) {
  const geometry = sheetGeometry();

  // ---------------------------------------------------------------- pellicola qualsiasi
  const film = gel(new THREE.MeshBasicNodeMaterial());
  {
    const { p, rise, slope: lean, position } = bend();
    const size = userData('size', 'vec2') as unknown as Vec2Node;
    const tint = userData('tint', 'color') as unknown as Vec3Node;
    /** Quanto retino c'è: 0 = pellicola piena. */
    const screen = userData('screen', 'float') as unknown as FloatNode;
    film.positionNode = position;
    const outline = slab(p, size.x as unknown as FloatNode, size.y as unknown as FloatNode, 0.05).toVar();
    // Due fori per i perni del registro, sul lato di dietro.
    const holes = length(vec2(abs(p.x).sub(0.7), p.y.add(size.y.mul(0.5)).sub(0.2))).sub(0.065);
    const body = lume.inside(max(outline, holes.negate()) as unknown as FloatNode).toVar();
    const hem = max(lume.line(outline.add(0.008) as unknown as FloatNode, 0.007), lume.line(outline.add(0.075) as unknown as FloatNode, 0.0028).mul(0.5));
    const slope = smoothstep(-0.5, 0.46, p.y.div(size.y).add(p.x.div(size.x).mul(0.24))).oneMinus();
    const field = step(abs(p.x), size.x.mul(0.5).sub(0.24)).mul(step(abs(p.y), size.y.mul(0.5).sub(0.34)));
    const dots = lume.halftone(p, 0.125, Math.PI / 4, slope.mul(field).mul(screen).mul(0.82) as unknown as FloatNode);
    const shine = sheen(lean);
    const inked = max(hem.mul(0.55), dots.mul(0.82));
    const colour = mix(tint.mul(ink(inked as unknown as FloatNode)), vec3(1), shine).mul(newton(p, rise));
    const rim = lume.rim(max(hem, dots.mul(0.05)) as unknown as FloatNode);
    film.colorNode = vec4(mix(vec3(1), colour.mul(rim), body.mul(lume.veil.mul(0.8).oneMinus())), 1);
  }

  // ---------------------------------------------------------------- lastre del registro
  /** Lampo dei crocini quando una lastra si aggancia, 1 → 0. */
  const flash = uniform(0);
  const plate = gel(new THREE.MeshBasicNodeMaterial());
  {
    const { p, rise, slope: lean, position } = bend();
    const size = userData('size', 'vec2') as unknown as Vec2Node;
    const kind = userData('plate', 'float') as unknown as FloatNode;
    plate.positionNode = position;
    const outline = slab(p, size.x as unknown as FloatNode, size.y as unknown as FloatNode, 0.05).toVar();
    // Un foro tondo e un'asola: il perno tondo tiene fermo il foglio, l'altro lascia respirare la pellicola.
    const pins = vec2(p.x, p.y.add(PLATE.pinZ));
    const holes = min(length(pins.sub(vec2(-PLATE.pinX, 0))).sub(0.075), slab(pins.sub(vec2(PLATE.pinX, 0)) as unknown as Vec2Node, 0.27, 0.15, 0.075));
    const body = lume.inside(max(outline, holes.negate()) as unknown as FloatNode).toVar();
    const hem = lume.line(outline.add(0.008) as unknown as FloatNode, 0.007);
    const isPetrol = step(kind, 0.5);
    const isMint = step(0.5, kind).mul(step(kind, 1.5));
    const isMarks = step(1.5, kind);
    const icon = toIcon(p.sub(vec2(0, PLATE.iconZ)) as unknown as Vec2Node, PLATE.icon).toVar();
    const shapes = lume.inside(mintShapes(icon).mul(PLATE.icon / 48) as unknown as FloatNode).toVar();
    const ground = lume.inside(slab(p.sub(vec2(0, PLATE.iconZ)) as unknown as Vec2Node, PLATE.icon, PLATE.icon));
    const marks = vec2(abs(p.x).sub(PLATE.crossX), abs(p.y.sub(PLATE.iconZ)).sub(PLATE.crossZ)) as unknown as Vec2Node;
    const crosses = lume.cross(marks, 0.085, 0.006);
    // La scaletta al piede: dodici tacche, dal chiaro allo scuro.
    const foot = vec2(p.x.div(PLATE.icon).add(0.5), p.y.sub(PLATE.iconZ + PLATE.crossZ + 0.17)) as unknown as Vec2Node;
    const notch = foot.x.mul(12);
    const wedge = step(abs(foot.y), 0.06).mul(step(0, foot.x)).mul(step(foot.x, 1)).mul(step(0.08, fract(notch))).mul(notch.floor().add(1).div(12)).mul(0.9);
    const label = words.write('registro', p.sub(vec2(-0.55, -PLATE.pinZ)) as unknown as Vec2Node, 0.13);
    const frame = lume.line(slab(p.sub(vec2(0, PLATE.iconZ)) as unknown as Vec2Node, PLATE.icon + 0.09, PLATE.icon + 0.09), 0.003);
    const petrol = max(ground.mul(shapes.oneMinus()).mul(isPetrol).mul(0.97), max(crosses.mul(0.9), hem.mul(0.5)));
    const extra = max(max(label, frame.mul(0.7)), wedge).mul(isMarks).mul(0.85);
    const pulse = lume.line(length(marks).sub(flash.oneMinus().mul(0.42)) as unknown as FloatNode, 0.012).mul(flash);
    const mint = mix(vec3(1), col(MINT), shapes.mul(isMint));
    const base = mix(col(FILM.clear), vec3(1), isMarks.mul(0.35));
    const inked = base.mul(ink(max(petrol, extra) as unknown as FloatNode)).mul(mint).mul(mix(vec3(1), col(MINT), pulse.mul(isMarks)));
    const seen = mix(inked, vec3(1), sheen(lean).mul(petrol.oneMinus())).mul(newton(p, rise));
    plate.colorNode = vec4(mix(vec3(1), seen.mul(lume.rim(max(hem, crosses.mul(0.6)) as unknown as FloatNode)), body), 1);
  }

  return {
    geometry,
    film,
    plate,
    flash,
    /** Un foglio nuovo, ancora da posare. */
    make(material: THREE.Material, w: number, h: number, hex: string, own: Partial<Lastra> & { screen?: number } = {}): THREE.Mesh {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.set(w, 1, h);
      Object.assign(mesh.userData, {
        tint: new THREE.Color(...hexToLinear(hex)),
        size: new THREE.Vector2(w, h),
        curl: new THREE.Vector4(1, 1, 0.12, 1.1),
        grip: new THREE.Vector3(),
        screen: 0,
        plate: 0,
        seed: 0,
        ...own,
      });
      return mesh;
    },
    dispose() {
      for (const thing of [geometry, film, plate]) thing.dispose();
    },
  };
}
export type Sheets = ReturnType<typeof createSheets>;

/** Le misure di una lastra del registro, dal suo centro. */
export const PLATE = { w: 2.7, h: 3, icon: 1.9, iconZ: 0.12, crossX: 1.14, crossZ: 1.14, pinX: 0.72, pinZ: 1.3 } as const;

