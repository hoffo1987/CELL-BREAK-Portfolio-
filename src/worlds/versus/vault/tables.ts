import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  int,
  length,
  max,
  mix,
  normalView,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  positionWorld,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../../engine/worlds/types';
import { SLAB } from '../lastra';
import type { Field } from './field';
import { MIRRORED } from './floor';
import { CEILING, metric, sheenOf, WALL_TOP } from './hall';
import { END_WALL, FLOOR, inSheet, PILASTER, Vec, WASH } from './light';
import { ALLOY, type Dress, dressed, pack, plate, turned } from './shape';

/**
 * La metà della sala alle spalle di chi entra: gli altri tredici tavoli del gioco, al buio sotto le loro lampade.
 * Quando se ne legge si accendono una fila dopo l'altra, fino alle due barre del marchio sul muro in fondo.
 * Coordinate del mondo: i tavoli sono allineati alla consolle, non al portale.
 */

/** Tre file da quattro con il corridoio in mezzo; il tredicesimo sta in fondo, sotto le barre. */
const PLACES: readonly (readonly [x: number, z: number, order: number])[] = [
  ...[7.8, 13.4, 19].flatMap((z, row) => [-5.6, 5.6, -11.4, 11.4].map((x) => [x, z, row + (Math.abs(x) > 6 ? 0.3 : 0)] as const)),
  [0, 21.6, 3],
];
/** Con `awake` a questo valore è tutto acceso. */
export const ALL_AWAKE = 4.6;
/** Altezza della bocca delle lampade. */
const LAMP_Y = 4.6;
/** Raggio attorno alla campana in cui il dito la prende. */
const REACH = 1.05;

/** Il centro delle barre sul muro in fondo. */
const MARK_Y = 6.5;

/** Codici di `finish.w`: ciò che è acceso di suo. */
const KEY = 1;
const WARM = 2;
const BULB = 3;
const NEON = 4;
const BRASS = { hex: ALLOY.brass, light: 1.4 } as const;

/** Rifinisce un pezzo e gli lascia il posto per la stampa: u, v e lato (1 rosso, 2 blu, 0 = niente stampa). */
function piece(geometry: THREE.BufferGeometry, look: Dress, side = 0): THREE.BufferGeometry {
  const plain = dressed(geometry, look);
  const position = plain.getAttribute('position');
  const data = new Float32Array(position.count * 3);
  if (side) for (let i = 0; i < position.count; i++) data.set([position.getX(i) / SLAB.w + 0.5, position.getY(i) / SLAB.h + 0.5, side], i * 3);
  plain.setAttribute('print', new THREE.BufferAttribute(data, 3));
  return plain;
}

const polygon = (points: readonly (readonly [number, number])[]): THREE.Shape => new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
const slab = (shape: THREE.Shape, depth: number, bevel: number): THREE.BufferGeometry =>
  new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1 });
/** Una delle due barre del marchio, con la sua pendenza: `half` è mezza larghezza, `end` mezza altezza. */
const bar = (x: number, half: number, end: number): THREE.Shape => {
  const lean = end * 0.37;
  return polygon([[x - half - lean, -end], [x + half - lean, -end], [x + half + lean, end], [x - half + lean, end]]);
};

/** La consolle vista da qualche metro: profilo e proporzioni di quella vera, senza le minuterie. */
function tableGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const put = (geometry: THREE.BufferGeometry, look: Dress): void => void pieces.push(piece(geometry, look));
  const profile = (points: readonly (readonly [number, number])[], width: number, x: number, hex: string): void =>
    put(slab(polygon(points), width, 0.018).translate(0, 0, -width / 2).rotateY(-Math.PI / 2).translate(x, 0, 0), { hex, light: 1 });
  profile([[0.8, -1.2], [-0.48, -0.325], [-0.95, -0.325], [-0.95, -1.62], [-0.82, -1.74], [0.68, -1.74], [0.83, -1.62], [0.83, -1.24]], 3.34, 0, '#333A45');
  for (const x of [-1.71, 1.71]) {
    profile([[0.86, -1.18], [-0.47, -0.265], [-1.01, -0.265], [-1.01, -1.64], [-0.86, -1.785], [0.72, -1.785], [0.9, -1.64], [0.9, -1.22]], 0.11, x, '#222C39');
  }
  put(plate(1.98, 0.345, 0.05).translate(0, -1.44, 0.86), { hex: ALLOY.brass, light: 1.15 });
  for (const s of [-1, 1]) {
    put(turned([[0.075, 0], [0.07, 0.03], [0.045, 0.05], [0, 0.055]], 16).translate(s * 1.12, -1.44, 0.845), BRASS);
    put(new THREE.ShapeGeometry(bar(s * 0.048, 0.024, 0.105)).translate(0, -1.44, 0.888), { hex: s < 0 ? '#B3230F' : '#1746CC', light: 1.5 });
  }
  for (const y of [-1.235, -1.655]) put(plate(3.3, 0.016, 0.02).translate(0, y, 0.838), BRASS);
  put(plate(3, 0.03, 0.03).translate(0, -1.752, 0.66), { hex: '#FFD7A0', light: 1, lamp: WARM });

  // Il piano inclinato: due vetri con i sette tasti, il quadrante in mezzo.
  const deck = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => geometry.rotateX(0.6 - Math.PI / 2).translate(0, -0.7625, 0.16);
  for (const s of [-1, 1]) {
    put(deck(plate(0.98, 1.4, 0.06, 0.012).translate(s * 1.165, 0, 0.02)), { hex: '#C9BFAC', light: 0.9 });
    put(deck(plate(0.84, 1.23, 0.04, 0.006).translate(s * 1.165, 0, 0.035)), { hex: '#0A0C10', light: 0.7 });
    for (let i = 0; i < 7; i++) {
      const [x, y, w, h] = i === 6 ? [0, 0.408, 0.7, 0.24] : [(i % 2) * 0.377 - 0.189, 0.12 - Math.floor(i / 2) * 0.27, 0.328, 0.228];
      const key = piece(plate(w, h, 0.04, 0.012), { hex: s < 0 ? '#C4210F' : '#1746CC', light: 1, lamp: KEY });
      // Il tasto porta nella stampa le sue coordinate, da -1 a 1: la luce sta sotto al segno, in mezzo.
      const [position, within] = [key.getAttribute('position'), key.getAttribute('print')];
      for (let k = 0; k < position.count; k++) within.setXYZ(k, position.getX(k) / 0.12, position.getY(k) / 0.12, 0);
      pieces.push(deck(key.translate(s * 1.165 + x, y, 0.07)));
    }
  }
  const dial = (geometry: THREE.BufferGeometry, look: Dress): void => put(deck(geometry.translate(0, 0.17, 0)), look);
  dial(turned([[0.6, 0], [0.575, 0.15], [0.505, 0.15], [0.5, 0.12]], 48), { hex: '#3A4048', light: 1.1 });
  dial(turned([[0.51, 0.15], [0.49, 0.168], [0.472, 0.15]], 48), BRASS);
  dial(turned([[0.476, 0.128], [0.394, 0.129]], 48), { hex: '#0A1228', light: 1 });
  dial(turned([[0.394, 0.129], [0.2, 0.13]], 48), { hex: '#8C8F94', light: 0.8 });
  dial(turned([[0.222, 0.13], [0.222, 0.2], [0.13, 0.2], [0.13, 0.14]], 32), BRASS);
  dial(new THREE.CircleGeometry(0.13, 24).translate(0, 0, 0.142), { hex: '#FFD7A0', light: 1, lamp: WARM });
  put(deck(plate(0.9, 0.19, 0.1, 0.02).translate(0, -0.61, 0.07)), { hex: '#D8CDB6', light: 1 });

  // Le due lastre in piedi, con l'effigie sul davanti.
  const [w, h, cut] = [SLAB.w / 2, SLAB.h / 2, SLAB.cut];
  const outline = polygon([[-w + cut, -h], [w - cut, -h], [w, -h + cut], [w, h - cut], [w - cut, h], [-w + cut, h], [-w, h - cut], [-w, -h + cut]]);
  for (const s of [-1, 1]) {
    const stand = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => geometry.rotateY(-s * 0.36).translate(s * 0.925, h - 0.29, -0.7);
    pieces.push(stand(piece(slab(outline, 0.12, 0.013).translate(0, 0, -0.07), { hex: s < 0 ? '#8E1A0B' : '#12389C', light: 1.1 })));
    pieces.push(stand(piece(new THREE.ShapeGeometry(outline).translate(0, 0, 0.066), { hex: '#FFFFFF', light: 1 }, s < 0 ? 1 : 2)));
    pieces.push(stand(piece(plate(1.06, 0.09, 0.29).translate(0, -h, 0), BRASS)));
  }
  return pack(pieces);
}

/** La lampada di un tavolo: asta dal soffitto e campana bassa, con la bocca accesa. */
function pendantGeometry(): THREE.BufferGeometry {
  const down = (profile: readonly (readonly [number, number])[]): THREE.BufferGeometry => turned(profile, 32).rotateX(-Math.PI / 2).translate(0, LAMP_Y, 0);
  const rod = CEILING - LAMP_Y - 0.45;
  return pack([
    piece(down([[0, 0.5], [0.09, 0.48], [0.1, 0.34], [0.34, 0.2], [0.72, 0], [0.74, -0.05], [0.7, -0.05]]), { hex: '#3B4048', light: 1 }),
    piece(down([[0.745, 0.01], [0.765, -0.02], [0.765, -0.06], [0.74, -0.07]]), { hex: '#D0A05C', light: 1.5 }),
    piece(down([[0.69, -0.03], [0.4, 0.06], [0, 0.08]]), { hex: '#FFE4B8', light: 1, lamp: BULB }),
    piece(new THREE.CylinderGeometry(0.02, 0.02, rod, 6).translate(0, LAMP_Y + 0.45 + rod / 2, 0), { hex: ALLOY.iron, light: 1 }),
  ]);
}

/** Il muro in fondo, con le lesene. */
function wallGeometry(): THREE.BufferGeometry {
  const height = WALL_TOP - FLOOR;
  const block = (w: number, d: number, x: number, z: number): THREE.BufferGeometry => metric(new THREE.BoxGeometry(w, height, d).translate(x, FLOOR + height / 2, z));
  return pack([block(52, 0.6, 0, END_WALL + 0.3), ...[-3, -2, -1, 1, 2, 3].map((k) => block(1.2, 0.7, k * PILASTER, END_WALL - 0.35))]);
}

/** Le due barre del marchio, la rossa e la blu, nella loro cornice d'ottone, e i faretti ai piedi delle lesene. */
function markGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  // Disegnate per chi guarda dalla porta, poi girate verso di lui.
  for (const [x, hex] of [[-1.3, '#E0311C'], [1.3, '#2A5BEE']] as const) {
    // Sottile: vista da trenta metri, una costa più spessa sarebbe un filo scuro largo mezzo pixel, che si spezza in trattini.
    pieces.push(piece(slab(bar(x, 0.72, 2.7), 0.05, 0.015), { hex: '#B98A50', light: 1.2 }));
    pieces.push(piece(new THREE.ShapeGeometry(bar(x, 0.6, 2.56)).translate(0, 0, 0.08), { hex, light: 1, lamp: NEON }));
  }
  for (const mark of pieces) mark.rotateY(Math.PI).translate(0, MARK_Y, END_WALL - 0.04);
  for (const k of [-3, -2, -1, 1, 2, 3]) {
    pieces.push(piece(plate(1.42, 0.2, 0.9).translate(k * PILASTER, FLOOR + 0.1, END_WALL - 0.45), BRASS));
    pieces.push(piece(plate(0.7, 0.05, 0.12).translate(k * PILASTER, FLOOR + 0.23, END_WALL - 0.84), { hex: '#FFC98A', light: 1, lamp: WARM }));
  }
  return pack(pieces);
}

export interface Tables {
  group: THREE.Group;
  /** Ciò che il pavimento specchia. */
  meshes: THREE.Mesh[];
  /** Quante file sono accese, da 0 a `ALL_AWAKE`, con la virgola. */
  awake: { value: number };
  /** La lampada accesa che il raggio tocca, o -1. */
  pick(ray: THREE.Ray): number;
  /** Il dito spinge una lampada: lei va dalla parte opposta e un poco più lontano. */
  push(index: number, ray: THREE.Ray): void;
  /** Le lampade dondolano, e con loro il cono di luce e la macchia sul pavimento. */
  step(dt: number, time: number): void;
  /** Vero se nel campo c'è almeno un tavolo, o il muro in fondo. */
  isAhead(field: Field): boolean;
  /** Al buio il pavimento smette di specchiarli. */
  rest(isAsleep: boolean): void;
  dispose(): void;
}

interface TableInputs {
  cement: THREE.Material;
  concrete: THREE.Texture;
  art: THREE.Texture;
  reflections: THREE.Texture;
}

export function buildTables({ cement, concrete, art, reflections }: TableInputs): Tables {
  const group = new THREE.Group();
  const awake = uniform(0);
  const scalar = (node: unknown): FloatNode => node as FloatNode;

  // ---------------------------------------------------------------- materia
  const metal = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const print = varying(attribute<'vec3'>('print', 'vec3')) as unknown as Vec3Node;
  /** Fila del tavolo, quali effigi porta (la rossa e la blu) e quale lampada ha sopra. */
  const place = attribute<'vec4'>('place', 'vec4');
  // Quanto pende ogni lampada, in radianti. L'ultima voce sta sempre ferma: è di chi una lampada non ce l'ha.
  const lamped = PLACES.slice(0, -1);
  const swings = uniformArray(PLACES.map(() => new THREE.Vector2()), 'vec2');
  const swing = swings.element(int(place.w.add(0.5))) as unknown as Vec2Node;
  /** Di quanto si sposta un punto appeso al soffitto, a quell'altezza. */
  const hang = (y: FloatNode): Vec3Node => {
    const below = float(CEILING).sub(y);
    return vec3(swing.x.mul(below), dot(swing, swing).mul(below).mul(0.5), swing.y.mul(below)) as unknown as Vec3Node;
  };
  const since = awake.sub(place.x);
  const lamp = scalar(varying(smoothstep(0, 0.5, since)));
  // Se la lampada si scosta, il tavolo sotto resta un po' in ombra.
  const under = scalar(varying(exp(dot(swing, swing).mul(-9))));
  // Prima la lampada, poi il tavolo sotto si sveglia.
  const power = scalar(varying(smoothstep(0.45, 1.15, since)));
  const normal = normalWorld as unknown as Vec3Node;
  const fromAbove = max(dot(normal, vec3(0, 0.95, -0.31)), 0);
  const mirrored = sheenOf(reflections, normal, float(0.32) as unknown as FloatNode);
  // Un piano di metallo non è mai di un colore solo: spazzolature lunghe e, sulle facce in piedi, meno luce verso terra.
  const brushed = texture(concrete, vec2(positionWorld.x.add(positionWorld.z).mul(0.16), positionWorld.y.mul(0.9))).r.mul(1.5).add(0.36);
  const sunk = mix(smoothstep(-1.9, -1.05, positionWorld.y).mul(0.72).add(0.28), 1, abs(normal.y));
  const lit = alloy.mul(finish.x).mul(brushed).mul(sunk).mul(
    Vec(WASH)
      .mul(fromAbove.mul(0.95).add(max(normal.z.negate(), 0).mul(0.16)).add(0.05))
      .mul(lamp)
      .mul(under)
      .add(mirrored.mul(lamp.mul(0.42).add(0.03)))
      .add(Vec('#2C3A50').mul(0.05)),
  );
  const isPrint = step(0.5, print.z);
  const card = scalar(mix(varying(place.y), varying(place.z), step(1.5, print.z)));
  const effigy = texture(art, inSheet(card, vec2(print.xy))).rgb.mul(mix(vec3(1, 0.62, 0.55), vec3(0.6, 0.72, 1.15), step(1.5, print.z)));
  const face = effigy.mul(Vec(WASH)).mul(lamp.mul(under).mul(0.8).add(0.025));
  const isKind = (kind: number): FloatNode => scalar(step(abs(finish.w.sub(kind)), 0.5));
  // I tasti hanno la luce dentro, attorno al segno, ma restano vetro: sopra ci passa la lampada.
  const fromMark = length(print.xy);
  const sign = smoothstep(0.55, 0.42, fromMark).mul(isKind(KEY));
  const glass = alloy.mul(exp(fromMark.mul(-0.9)).mul(1.1).mul(power).add(fromAbove.mul(lamp).mul(0.35)).add(0.03)).add(mirrored.mul(lamp).mul(0.06));
  const level = isKind(WARM).mul(power.mul(1.1)).add(isKind(BULB).mul(lamp).mul(3.4)).add(isKind(NEON).mul(power).mul(1.35)).add(0.03);
  const burning = mix(alloy.mul(level), mix(glass, vec3(0.8, 0.76, 0.7).mul(power.mul(0.75).add(lamp.mul(0.1)).add(0.02)), sign), isKind(KEY));
  const surface = mix(mix(lit, face, isPrint), burning, step(0.5, finish.w));
  const haze = length(cameraPosition.sub(positionWorld)).mul(-0.012).exp();
  metal.colorNode = vec4(mix(Vec('#1C130A').mul(0.8), surface, haze), 1);
  const hung = metal.clone();
  hung.positionNode = positionLocal.add(hang(positionGeometry.y as unknown as FloatNode)) as unknown as Vec3Node;

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, count = 0): THREE.Mesh => {
    const mesh = count ? new THREE.InstancedMesh(geometry, material, count) : new THREE.Mesh(geometry, material);
    // La visibilità la decide la scena: così gli shader si compilano prima di entrare, anche se all'inizio non si vede niente di tutto questo.
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  // Per ogni tavolo: quando si accende, le due effigi che si guardano, il suo numero.
  const about = PLACES.flatMap(([, , order], i) => [order, (i * 3 + 2) % 4, (i * 3 + 3 + (i % 3 === 0 ? 1 : 0)) % 4, i]);
  const codes = new THREE.InstancedBufferAttribute(new Float32Array(about), 4);
  const matrix = new THREE.Matrix4();
  const everywhere = (geometry: THREE.BufferGeometry, material: THREE.Material, places = PLACES): THREE.InstancedMesh => {
    geometry.setAttribute('place', codes);
    const mesh = add(geometry, material, places.length) as THREE.InstancedMesh;
    places.forEach(([x, z], i) => mesh.setMatrixAt(i, matrix.makeRotationY(Math.PI).setPosition(x, 0, z)));
    return mesh;
  };
  // Il tredicesimo tavolo non ha lampada: sopra ha le barre.
  const tables = everywhere(tableGeometry(), metal);
  const pendants = everywhere(pendantGeometry(), hung, lamped);
  const markShape = markGeometry();
  const count = markShape.getAttribute('position').count;
  markShape.setAttribute('place', new THREE.BufferAttribute(new Float32Array(count * 4).map((_, i) => [3.4, 0, 0, lamped.length][i % 4]!), 4));
  const mark = add(markShape, metal);
  const wall = add(wallGeometry(), cement);

  // ---------------------------------------------------------------- aria e pavimento sotto le lampade
  const row = scalar(varying(smoothstep(0, 0.5, since)));
  const air = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const SPAN = LAMP_Y - FLOOR;
  const height = varying(positionGeometry.y.sub(FLOOR).div(SPAN)) as unknown as FloatNode;
  const softness = abs(dot(normalView, positionViewDirection)).pow(2.2);
  air.positionNode = hung.positionNode;
  air.colorNode = vec4(Vec('#FFDDAE').mul(softness).mul(height.mul(height).mul(0.085).add(0.012)).mul(row), 1);
  const cones = everywhere(new THREE.CylinderGeometry(0.68, 2.5, SPAN, 48, 1, true).translate(0, FLOOR + SPAN / 2, 0), air, lamped);

  const glow = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const at = uv().sub(0.5).mul(2) as unknown as Vec2Node;
  const spot = positionWorld.xz as unknown as Vec2Node;
  const grain = texture(concrete, spot.mul(0.21)).r.mul(1.5).add(0.36);
  const pool = smoothstep(1, 0.12, length(at)).pow(1.6);
  // La macchia segue la lampada, l'ombra della base resta sotto al tavolo.
  const moved = hang(float(FLOOR) as unknown as FloatNode);
  glow.positionNode = positionLocal.add(vec3(moved.x, 0, moved.z)) as unknown as Vec3Node;
  const still = at.add(varying(vec2(moved.x.negate(), moved.z).div(4.5)));
  const base = smoothstep(0.02, 0.14, max(abs(still.x).sub(0.4), abs(still.y).sub(0.22)));
  glow.colorNode = vec4(Vec('#FFCE8D').mul(pool).mul(base.mul(0.92).add(0.08)).mul(grain).mul(0.13).mul(row), 1);
  const pools = everywhere(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2).translate(0, FLOOR + 0.012, 0), glow);

  // L'alone delle barre sul cemento: rosso da una parte, blu dall'altra.
  const halo = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const wide = positionLocal.xy as unknown as Vec2Node;
  const near = (x: number): FloatNode => {
    const across = abs(wide.x.sub(x).add(wide.y.mul(1 / 2.7))).sub(0.7).max(0);
    return scalar(exp(across.mul(-0.95)).mul(exp(abs(wide.y).sub(2.6).max(0).mul(-0.9))));
  };
  const edge = smoothstep(7, 4, abs(wide.x)).mul(smoothstep(5.6, 3.6, abs(wide.y)));
  halo.colorNode = vec4(Vec('#FF3A1E').mul(near(1.3)).add(Vec('#2A5BFF').mul(near(-1.3))).mul(0.16).mul(edge).mul(smoothstep(3.85, 4.55, awake)), 1);
  const aura = add(new THREE.PlaneGeometry(14, 11.2).rotateY(Math.PI), halo);
  aura.position.set(0, MARK_Y, END_WALL - 0.02);

  for (const mesh of [tables, pendants, cones, pools]) mesh.computeBoundingSphere();
  /** Una scatola che va dal soffitto al suo riflesso nel pavimento. */
  const column = (x: number, z: number, halfX: number, halfZ: number): THREE.Box3 =>
    new THREE.Box3(new THREE.Vector3(x - halfX, 2 * FLOOR - CEILING, z - halfZ), new THREE.Vector3(x + halfX, CEILING, z + halfZ));
  const places = [...PLACES.map(([x, z]) => column(x, z, 2.6, 2.6)), column(0, END_WALL, 23, 0.5)];
  let isResting = false;
  const tilts = swings.array as THREE.Vector2[];
  const pushes = lamped.map(() => new THREE.Vector2());
  const bells = lamped.map(() => new THREE.Vector2());
  const sphere = new THREE.Sphere(new THREE.Vector3(), REACH);
  const touch = new THREE.Vector3();
  const bellAt = (i: number, target: THREE.Vector3): THREE.Vector3 =>
    target.set(lamped[i]![0] + bells[i]!.x * (CEILING - LAMP_Y), LAMP_Y + 0.1, lamped[i]![1] + bells[i]!.y * (CEILING - LAMP_Y));
  return {
    group,
    meshes: [tables, mark, wall],
    awake: awake as unknown as { value: number },
    pick(ray) {
      let nearest = -1;
      let least = Infinity;
      for (let i = 0; i < lamped.length; i++) {
        if ((awake.value as number) < lamped[i]![2] + 0.3) continue;
        bellAt(i, sphere.center);
        const far = ray.origin.distanceToSquared(sphere.center);
        if (far >= least || !ray.intersectsSphere(sphere)) continue;
        nearest = i;
        least = far;
      }
      return nearest;
    },
    push(index, ray) {
      // Il punto toccato, visto dal centro della campana: a sinistra la manda a destra, e viceversa.
      const off = ray.closestPointToPoint(bellAt(index, sphere.center), touch).sub(sphere.center);
      const { x, z } = ray.direction;
      const side = off.z * x - off.x * z > 0 ? -0.5 : 0.5;
      pushes[index]!.x += -z * side + x * 0.2;
      pushes[index]!.y += x * side + z * 0.2;
    },
    step(dt, time) {
      if (isResting) return;
      for (let i = 0; i < lamped.length; i++) {
        const bell = bells[i]!;
        const speed = pushes[i]!;
        // Un'asta di sei metri e mezzo: un'oscillazione dura più di tre secondi.
        speed.x += (-bell.x * 3.6 - speed.x * 0.4) * dt;
        speed.y += (-bell.y * 3.6 - speed.y * 0.4) * dt;
        bell.x += speed.x * dt;
        bell.y += speed.y * dt;
        // Anche ferme, l'aria della sala le muove di un niente.
        tilts[i]!.set(bell.x + Math.sin(time * 0.7 + i * 2.1) * 0.003, bell.y + Math.sin(time * 0.53 + i * 1.3) * 0.003);
      }
    },
    isAhead(field) {
      for (const place of places) if (field.sees(place)) return true;
      return false;
    },
    rest(isAsleep) {
      if (isAsleep === isResting) return;
      isResting = isAsleep;
      for (const still of [...bells, ...pushes]) still.set(0, 0);
      for (const mesh of [tables, mark, wall]) mesh.layers[isAsleep ? 'disable' : 'enable'](MIRRORED);
      for (const mesh of [tables, pendants, cones, pools, mark, wall, aura]) mesh.frustumCulled = isAsleep;
    },
    dispose() {
      for (const mesh of [tables, pendants, cones, pools]) mesh.dispose();
      for (const mesh of [tables, pendants, mark, wall, cones, pools, aura]) mesh.geometry.dispose();
      for (const material of [metal, hung, air, glow, halo]) material.dispose();
    },
  };
}
