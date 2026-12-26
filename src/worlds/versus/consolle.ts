import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  atan,
  attribute,
  cos,
  dot,
  float,
  int,
  length,
  max,
  mix,
  normalLocal,
  normalView,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  pow,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { FloatNode, Vec2Node, Vec3Node, WorldSurface } from '../../engine/worlds/types';
import { SIDES } from './lastra';
import { hairline, Vec } from './vault/light';
import { ALLOY, type Dress, dressed, pack, plate, stud, turned } from './vault/shape';

/**
 * Ciò che la consolle ha solo qui, dove le si gira intorno e la si guarda da un palmo: i quattordici tasti delle sedi con lo
 * spessore, la corsa e la luce dentro, il pannello di servizio sul retro, il fascio che sale dalla lente. Seguono i pezzi dell'oggetto.
 */

/** Le sedi sul pannello, in frazioni della sua larghezza e altezza (y verso il basso): le stesse del disegno. */
const SEATS: readonly (readonly [x: number, y: number, w: number, h: number])[] = [
  ...Array.from({ length: 6 }, (_, i) => [0.27 + (i % 2) * 0.46, 0.4 + Math.floor(i / 2) * 0.225, 0.4, 0.19] as const),
  [0.5, 0.16, 0.86, 0.2],
];
const PANEL = { w: 0.82, h: 1.2, u: 1.165, n: 0.049 } as const;
const CUT = PANEL.w * 0.05;
/** Quanto sporge un tasto e quanto scende. */
const CAP = { rise: 0.05, travel: 0.03 } as const;
export const KEYS = SEATS.length;

/** Il contorno di un tasto: due spigoli opposti tagliati, allargato di `grow`. */
function outline([x, y, w, h]: (typeof SEATS)[number], grow: number): THREE.Vector2[] {
  const [left, right] = [(x - w / 2 - 0.5) * PANEL.w - grow, (x + w / 2 - 0.5) * PANEL.w + grow];
  const [top, bottom] = [(0.5 - y + h / 2) * PANEL.h + grow, (0.5 - y - h / 2) * PANEL.h - grow];
  const cut = CUT + grow * 0.4;
  return [[left + cut, top], [left, top - cut], [left, bottom], [right - cut, bottom], [right, bottom + cut], [right, top]].map(([a, b]) => new THREE.Vector2(a, b));
}

/** Tutti i tasti e le loro cornici in una geometria: `seat` dice quale tasto, da che lato e se è cornice, `within` dove cade il punto dal centro (0) al bordo (1). */
function keysGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, index: number, side: number, isFrame: number): void => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = plain.getAttribute('position');
    const [x, y, w, h] = SEATS[index]!;
    const seat = new Float32Array(position.count * 3);
    const within = new Float32Array(position.count * 2);
    for (let i = 0; i < position.count; i++) {
      seat.set([side * KEYS + index, side, isFrame], i * 3);
      within.set([(position.getX(i) - (x - 0.5) * PANEL.w) / ((w / 2) * PANEL.w), (position.getY(i) - (0.5 - y) * PANEL.h) / ((h / 2) * PANEL.h)], i * 2);
    }
    plain.setAttribute('seat', new THREE.BufferAttribute(seat, 3));
    plain.setAttribute('within', new THREE.BufferAttribute(within, 2));
    plain.deleteAttribute('uv');
    pieces.push(plain.translate(side ? PANEL.u : -PANEL.u, 0, PANEL.n));
  };
  SIDES.forEach((_, side) => {
    SEATS.forEach((seat, i) => {
      const rounded = { bevelEnabled: true, bevelSize: 0.011, bevelOffset: -0.011, bevelThickness: 0.012, bevelSegments: 3 };
      add(new THREE.ExtrudeGeometry(new THREE.Shape(outline(seat, 0)), { depth: CAP.rise - 0.012, ...rounded }), i, side, 0);
      const frame = new THREE.Shape(outline(seat, 0.014));
      frame.holes.push(new THREE.Path(outline(seat, 0.003)));
      const thin = { bevelEnabled: true, bevelSize: 0.003, bevelOffset: -0.003, bevelThickness: 0.004, bevelSegments: 1 };
      add(new THREE.ExtrudeGeometry(frame, { depth: 0.016, ...thin }), i, side, 1);
    });
  });
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  return merged;
}

/** Codice di `finish.w` per ciò che nel pannello è acceso. */
const LIT = 1;
/** Il giro di un cavo, dal pressacavo al pozzetto. */
const CABLE: readonly (readonly [x: number, y: number, z: number])[] = [
  [1.06, -1.32, 0.02],
  [1.06, -1.36, 0.22],
  [1.05, -1.6, 0.36],
  [1.0, -1.79, 0.62],
  [0.86, -1.815, 1.1],
  [0.7, -1.815, 1.62],
  [0.7, -1.88, 1.86],
];

/** Il retro: lamiera avvitata, feritoie, una presa a otto lamelle e i due cavi, uno per squadra, che scendono nel pavimento. */
function rearGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  // Si disegna di faccia, poi si gira: davanti a chi sta alla porta.
  const put = (geometry: THREE.BufferGeometry, look: Dress): void => void pieces.push(dressed(geometry, look));
  const brass = { hex: '#C6975A', light: 1 };
  const [low, high] = [-1.6, -0.36];
  const middle = (low + high) / 2;
  put(plate(3.2, high - low, 0.03, 0.008).translate(0, middle, 0.015), { hex: '#3E4650', light: 1 });
  for (const y of [low + 0.06, high - 0.06]) put(plate(3.06, 0.014, 0.014, 0.003).translate(0, y, 0.036), brass);
  for (const x of [-1.5, -0.62, 0.62, 1.5]) for (const y of [low + 0.13, high - 0.13]) pieces.push(...stud(x, y, 0.03, 0.026));
  // La presa centrale: anello, otto lamelle socchiuse, fondo nero.
  const port = (geometry: THREE.BufferGeometry, look: Dress): void => put(geometry.translate(0, middle, 0.03), look);
  port(turned([[0.4, 0], [0.39, 0.035], [0.35, 0.045], [0.32, 0.03], [0.32, 0]], 64), brass);
  port(turned([[0.44, 0], [0.435, 0.012], [0.425, 0.012], [0.42, 0]], 64), brass);
  port(new THREE.CircleGeometry(0.33, 48).translate(0, 0, 0.004), { hex: '#090B10', light: 1 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const leaf = new THREE.Shape([new THREE.Vector2(0.09, -0.1), new THREE.Vector2(0.31, -0.13), new THREE.Vector2(0.315, 0.12), new THREE.Vector2(0.1, 0.055)]);
    const blade = new THREE.ExtrudeGeometry(leaf, { depth: 0.004, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.003, bevelSegments: 1 });
    port(blade.rotateY(-0.09).rotateZ(a).translate(0, 0, 0.018), { hex: '#4F6C92', light: 1 });
    const pin = new THREE.CylinderGeometry(0.012, 0.012, 0.012, 8).rotateX(Math.PI / 2);
    port(pin.translate(Math.cos(a + 0.2) * 0.368, Math.sin(a + 0.2) * 0.368, 0.048), { hex: ALLOY.pale, light: 1 });
  }
  for (const s of [-1, 1]) {
    // Feritoie: lamelle d'ottone inclinate su un vano scuro.
    put(plate(0.62, 0.5, 0.012, 0.003).translate(s * 1.06, middle + 0.12, 0.034), { hex: '#0B0D12', light: 1 });
    for (let i = 0; i < 8; i++) put(plate(0.034, 0.5, 0.03, 0.008).rotateY(0.5).translate(s * 1.06 + (i - 3.5) * 0.078, middle + 0.12, 0.046), brass);
    // Il cavo esce da un pressacavo d'ottone, tocca terra e finisce in un pozzetto.
    const cable = new THREE.CatmullRomCurve3(CABLE.map(([x, y, z]) => new THREE.Vector3(x * s, y, z)));
    put(new THREE.TubeGeometry(cable, 40, 0.042, 10), { hex: s < 0 ? '#1233A8' : '#A31C0C', light: 1 });
    put(turned([[0.1, 0], [0.1, 0.05], [0.08, 0.09], [0.05, 0.1]], 24).translate(s * 1.06, -1.32, 0.03), brass);
    put(plate(0.36, 0.36, 0.03, 0.008).rotateX(-Math.PI / 2).translate(s * 0.7, -1.85, 1.86), brass);
    put(turned([[0.1, 0.015], [0.09, 0.04], [0.06, 0.04]], 24).rotateX(-Math.PI / 2).translate(s * 0.7, -1.85, 1.86), { hex: ALLOY.iron, light: 1 });
  }
  put(plate(3, 0.022, 0.03, 0.004).translate(0, -1.752, -0.06), { hex: '#FFD7A0', light: 1, lamp: LIT });
  return pack(pieces).rotateY(Math.PI).translate(0, 0, -0.962);
}

export interface Consolle {
  group: THREE.Group;
  /** Ciò che anche il pavimento specchia. */
  meshes: THREE.Mesh[];
  /** Quanto è acceso e premuto ogni tasto, 0-1: prima i sette rossi, poi i sette blu. */
  lit: number[];
  /** Mette le aggiunte dove sono adesso i pezzi dell'oggetto. */
  follow(): void;
  dispose(): void;
}

interface ConsolleInputs {
  rig: ArtifactRig;
  /** Riflessi da studio, già attenuati con la luce di sala. */
  studio: THREE.MeshStandardNodeMaterial['envNode'];
  steel: THREE.Texture;
  iris: FloatNode;
  room: FloatNode;
}

const surfaceNamed = (root: THREE.Object3D, name: string): THREE.Texture => {
  let found: THREE.Texture | undefined;
  root.traverse((object) => {
    const surface = object.userData.surface as WorldSurface | undefined;
    if (surface?.map.name === name) found = surface.map;
  });
  if (!found) throw new Error(`la consolle non ha la superficie "${name}"`);
  return found;
};

export function buildConsolle({ rig, studio, steel, iris, room }: ConsolleInputs): Consolle {
  const group = new THREE.Group();
  const scalar = (node: unknown): FloatNode => node as FloatNode;

  // ---------------------------------------------------------------- tasti
  const levels = uniformArray(Array.from({ length: KEYS * 2 }, () => 0), 'float');
  const enamel = new THREE.MeshStandardNodeMaterial();
  enamel.envNode = studio;
  const seat = attribute<'vec3'>('seat', 'vec3');
  const pressed = scalar(levels.element(int(seat.x.add(0.5))));
  const level = scalar(varying(pressed));
  const side = scalar(varying(seat.y));
  const isFrame = scalar(varying(seat.z));
  enamel.positionNode = positionLocal.sub(vec3(0, 0, pressed.mul(CAP.travel).mul(seat.z.oneMinus()))) as unknown as Vec3Node;
  const local = varying(positionGeometry) as unknown as Vec3Node;
  const at = vec2(local.x.sub(mix(float(-PANEL.u), float(PANEL.u), side)).div(PANEL.w).add(0.5), local.y.div(PANEL.h).add(0.5)) as unknown as Vec2Node;
  const texel = mix(texture(surfaceNamed(rig.root, 'sedi-rossa'), at).rgb, texture(surfaceNamed(rig.root, 'sedi-blu'), at).rgb, side);
  const tint = mix(Vec('#D22712'), Vec('#1B4FE0'), side);
  const isTop = smoothstep(0.5, 0.9, normalLocal.z);
  // Il segno è chiaro in tutti e tre i canali, lo smalto in uno solo.
  const isMark = smoothstep(0.3, 0.6, texel.r.min(texel.g).min(texel.b)).mul(isTop);
  enamel.colorNode = vec4(mix(mix(tint.mul(0.16), vec3(0.62, 0.59, 0.54), isMark), Vec('#D9AE68'), isFrame), 1);
  enamel.metalnessNode = isFrame;
  enamel.roughnessNode = scalar(mix(mix(float(0.13), 0.4, isMark), 0.26, isFrame));
  // La lampadina sta sotto al segno: lo smalto è pieno lì attorno e si spegne verso lo spigolo; dai fianchi filtra il resto.
  const within = varying(attribute<'vec2'>('within', 'vec2')) as unknown as Vec2Node;
  // Lo smalto cotto fa la gobba: il riflesso della lampada ci scivola sopra, invece di velare il tasto intero.
  const dome = vec3(within.mul(isTop).mul(isFrame.oneMinus()).mul(0.2), 0);
  enamel.normalNode = transformNormalToView(normalLocal.add(dome).normalize() as unknown as Vec3Node);
  const well = smoothstep(1.25, 0, length(within)).mul(0.85).add(0.15);
  const depth = local.z.sub(PANEL.n).div(CAP.rise).clamp(0, 1);
  const glass = pow(texel, vec3(1.25)).mul(well).mul(level.mul(0.95).add(0.3));
  const face = mix(glass, texel.mul(level.mul(1.15).add(0.5)), isMark);
  const flank = tint.mul(depth.mul(0.5).add(0.12)).mul(level.mul(1.5).add(0.12));
  enamel.emissiveNode = mix(flank, face, isTop).mul(isFrame.oneMinus()).mul(room.mul(0.4).add(0.6)) as unknown as Vec3Node;
  const keys = new THREE.Mesh(keysGeometry(), enamel);
  keys.receiveShadow = true;

  // ---------------------------------------------------------------- retro
  const metal = new THREE.MeshStandardNodeMaterial();
  metal.envNode = studio;
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const isLit = step(0.5, attribute<'vec4'>('finish', 'vec4').w);
  const brush = hairline(steel, vec2(local.x.mul(0.14), local.y.mul(1.1)) as unknown as Vec2Node);
  metal.colorNode = vec4(alloy.mul(brush.mul(4).add(1)).mul(isLit.oneMinus()), 1);
  // I cavi sono tessuto, tutto il resto è metallo: li riconosce la tinta piena.
  const isCloth = smoothstep(0.55, 0.8, max(alloy.r, alloy.b).sub(alloy.g).div(max(alloy.r, alloy.b)));
  metal.metalnessNode = scalar(isCloth.oneMinus().mul(0.95));
  metal.roughnessNode = scalar(mix(float(0.3).sub(brush.mul(1.5)), 0.7, isCloth));
  metal.emissiveNode = alloy.mul(isLit).mul(1.8).mul(room) as unknown as Vec3Node;
  const rear = new THREE.Mesh(rearGeometry(), metal);

  // ---------------------------------------------------------------- il fascio della lente
  const LONG = 3.4;
  const haze = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const climb = varying(positionGeometry.z.div(LONG)) as unknown as FloatNode;
  const open = smoothstep(0.42, 1, iris);
  // Il foro si allarga: la base del fascio lo segue. La luce sale: la cima arriva dopo.
  haze.positionNode = vec3(positionGeometry.xy.mul(iris.mul(0.8).add(0.2)), positionGeometry.z.add(0.05)) as unknown as Vec3Node;
  // Più luce in mezzo che ai lati, come in un raggio vero: il bordo si perde, e del cono non si vede la sagoma.
  const soft = dot(normalView, positionViewDirection).pow2().mul(4).exp().sub(1).div(Math.exp(4) - 1);
  const front = smoothstep(open.mul(1.35), open.mul(1.35).sub(0.35), climb);
  // Il foro ha otto lati: nel fascio restano otto lame appena più chiare.
  const blades = cos(atan(positionGeometry.y, positionGeometry.x).mul(8)).mul(0.14).add(0.86);
  // Comincia un palmo sopra al vetro: più in basso velerebbe le lamelle, che da vicino sono la cosa da guardare.
  const dense = smoothstep(0.01, 0.17, climb).mul(climb.oneMinus().max(0).pow(2.4)).mul(front).mul(open);
  haze.colorNode = vec4(Vec('#FFD9A2').mul(soft).mul(varying(blades)).mul(dense).mul(1.5), 1);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.11, LONG, 40, 6, true).rotateX(Math.PI / 2).translate(0, 0, LONG / 2), haze);

  const body = rig.parts.find(({ id }) => id === 'consolle')!;
  const holders = [rig.root.getObjectByName('piano')!, body.object, rig.root.getObjectByName('lente')!];
  // Il retro è misurato dal pavimento della sala, il pezzo ha il suo zero più in basso.
  rear.geometry.translate(0, -body.base.y, 0);
  const meshes = [keys, rear, beam];
  for (const mesh of meshes) {
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return {
    group,
    meshes: [keys, rear],
    lit: levels.array as number[],
    follow() {
      for (let i = 0; i < meshes.length; i++) meshes[i]!.matrix.copy(holders[i]!.matrixWorld);
    },
    dispose() {
      for (const mesh of meshes) mesh.geometry.dispose();
      for (const material of [enamel, metal, haze]) material.dispose();
    },
  };
}
