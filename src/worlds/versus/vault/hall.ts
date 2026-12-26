import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cos,
  dot,
  float,
  fract,
  length,
  max,
  mix,
  normalView,
  normalWorld,
  pmremTexture,
  positionViewDirection,
  positionWorld,
  pow,
  reflect,
  smoothstep,
  step,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../../engine/worlds/types';
import { BACK, BAYS, DOOR, FLOOR, FOOTLAMP, hairline, type HallLight, MOON, NAVE_Z, SKY, Vec, WING } from './light';
import { ALLOY, dressed, LIT, pack, plate, TAU, turned } from './shape';

/**
 * La sala: cemento a vista con i fori dei casseri, travi, pilastri, le carcasse d'acciaio che tengono i cassetti,
 * i fili di luce sotto le cornici, il lucernario. Tutto fermo, quindi due sole geometrie, il cemento e il resto, più il fascio che scende.
 */

/** Imposta delle travi e soffitto. */
export const CEILING = 11.2;
/** I muri entrano nel solaio: fra gli uni e l'altro non deve restare aria. */
export const WALL_TOP = CEILING + 0.8;
/** Le misure dello schedario: 20 colonne per ala, a gruppi di cinque, e 16 file. */
export const RACK = { cols: 20, rows: 16, w: 0.86, h: 0.462, bay: 5, gap: 0.35, base: FLOOR + 0.42 } as const;
export const RACK_TOP = RACK.base + RACK.rows * RACK.h;

/** Dal bordo interno di un'ala: metri lungo la fila di cassetti fino al centro di una colonna. */
export const columnAt = (col: number): number => 0.35 + (col + 0.5) * RACK.w + Math.floor(col / RACK.bay) * RACK.gap;

/** Porta nella sala una cosa disegnata nelle coordinate di un'ala: x lungo la fila, y in alto, z verso chi guarda. */
export function wingMatrix(side: 1 | -1): THREE.Matrix4 {
  // Per l'ala sinistra la fila corre all'indietro: così i cassetti restano di faccia e le scritte dritte.
  return new THREE.Matrix4().makeRotationY(-side * WING.turn).setPosition(side * WING.x, 0, WING.z);
}

/** Coordinate della stampa in metri, prese dalla faccia: il cassero ha lo stesso passo ovunque. */
export function metric(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = plain.getAttribute('position');
  const normal = plain.getAttribute('normal');
  const at = plain.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const isSide = Math.abs(normal.getX(i)) > 0.5;
    const isLevel = Math.abs(normal.getY(i)) > 0.5;
    at.setXY(i, isSide ? position.getZ(i) : position.getX(i), isLevel ? position.getZ(i) : position.getY(i));
  }
  return plain;
}

/** Dove stanno i pilastri dello schedario, in metri lungo un'ala. */
const PILLARS = Array.from({ length: BAYS.count }, (_, k) => BAYS.from + k * BAYS.pitch);

const block = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry => metric(new THREE.BoxGeometry(w, h, d).translate(x, y, z));

function concreteGeometry(): THREE.BufferGeometry {
  const height = WALL_TOP - FLOOR;
  const middle = FLOOR + height / 2;
  const pieces: THREE.BufferGeometry[] = [];
  // Il muro della porta, con il vano tondo.
  const face = new THREE.Shape([new THREE.Vector2(-8, FLOOR), new THREE.Vector2(8, FLOOR), new THREE.Vector2(8, WALL_TOP), new THREE.Vector2(-8, WALL_TOP)]);
  face.holes.push(new THREE.Path().absarc(0, DOOR.y, DOOR.outer - 0.2, 0, Math.PI * 2, true));
  pieces.push(metric(new THREE.ShapeGeometry(face, 64)).translate(0, 0, BACK));
  for (const side of [-1, 1] as const) {
    const wing = wingMatrix(side);
    const along = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => geometry.applyMatrix4(wing);
    const run = side * (WING.length / 2);
    // Sopra i cassetti il cemento riprende fino al soffitto; dietro chiude la carcassa.
    pieces.push(along(block(WING.length + 0.6, WALL_TOP - RACK_TOP - 0.7, 0.5, run, (WALL_TOP + RACK_TOP + 0.7) / 2, -0.16)));
    pieces.push(along(block(1.15, height, 1.3, side * -0.42, middle, 0.36)));
    for (const [at, wide] of [...PILLARS.map((x) => [x, 0.62] as const), [WING.length + 0.55, 1.3] as const]) {
      pieces.push(along(block(wide, CEILING - RACK_TOP, 0.7, side * at, (CEILING + RACK_TOP) / 2 + 0.6, 0.24)));
    }
    pieces.push(along(block(1.3, height, 1.3, side * (WING.length + 0.7), middle, 0.36)));
    // Le pareti lunghe, dietro a chi guarda.
    pieces.push(block(0.6, height, 26, side * 22.3, middle, 12.4));
    for (const z of [3.6, 8.2, 12.8]) pieces.push(block(1.1, height, 1.1, side * 21.7, middle, z));
  }
  pieces.push(block(46, 0.4, 42, 0, CEILING + 0.9, 5));
  for (let z = -11.6; z < 14; z += 4.6) pieces.push(block(46, 0.95, 0.62, 0, CEILING + 0.3, z));
  for (const x of [-13.8, -6.9, 0, 6.9, 13.8]) pieces.push(block(0.5, 0.6, 40, x, CEILING + 0.45, 5));
  return pack(pieces);
}

/** Un chiodo a testa tonda: ce ne sono duecento, basta la calotta. */
function rivet(x: number, y: number, z: number, radius: number): THREE.BufferGeometry {
  const cap = new THREE.SphereGeometry(radius, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.6);
  return dressed(cap.translate(x, y, z), { hex: ALLOY.navy, light: 1.9 });
}

function steelGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const wing = wingMatrix(side);
    const run = side * (WING.length / 2);
    const put = (w: number, h: number, d: number, x: number, y: number, z: number, hex: string, light: number, lamp = 0): void => {
      pieces.push(dressed(plate(w, h, d, Math.min(w, h, d) * 0.12).translate(x, y, z).applyMatrix4(wing), { hex, light, lamp }));
    };
    const { length } = WING;
    // Fondo della carcassa, zoccolo e cornice con la gola di luce.
    put(length, RACK_TOP - FLOOR + 0.6, 0.06, run, (RACK_TOP + FLOOR + 0.6) / 2, 0.04, ALLOY.ink, 0.35);
    put(length, 0.4, 0.62, run, FLOOR + 0.2, 0.3, '#181C22', 1);
    put(length, 0.035, 0.05, run, FLOOR + 0.385, 0.62, ALLOY.brass, 1);
    put(length, 0.05, 0.05, run, FLOOR + 0.05, 0.66, '#FFC98A', 1, LIT.thread);
    put(length, 0.52, 0.94, run, RACK_TOP + 0.38, 0.43, '#1B2028', 1);
    put(length, 0.05, 0.05, run, RACK_TOP + 0.09, 0.84, '#FFC98A', 1, LIT.thread);
    put(length, 0.05, 0.04, run, RACK_TOP + 0.62, 0.9, ALLOY.brass, 1.1);
    put(length, 0.04, 0.04, run, RACK_TOP + 0.14, 0.9, ALLOY.brass, 1.1);
    // La rotaia della scala.
    put(length, 0.07, 0.035, run, RACK_TOP + 0.02, 0.985, '#C6975A', 1.5);
    for (let k = 0; k <= 8; k++) put(0.06, 0.13, 0.1, side * (0.4 + (k * (length - 0.8)) / 8), RACK_TOP + 0.05, 0.93, ALLOY.iron, 1);
    // Fra un gruppo di cassetti e l'altro un pilastro d'acciaio blu: anima, ala chiodata, capitello, base d'ottone col suo faretto.
    const tall = RACK_TOP - FLOOR;
    for (const at of PILLARS) {
      const x = side * at;
      put(0.24, tall, 0.62, x, FLOOR + tall / 2, 0.38, ALLOY.navy, 0.75);
      put(0.34, tall, 0.07, x, FLOOR + tall / 2, 0.72, ALLOY.navy, 1.25);
      put(0.045, tall, 0.03, x, FLOOR + tall / 2, 0.762, ALLOY.brass, 1);
      for (let y = RACK.base + RACK.h / 2; y < RACK_TOP; y += RACK.h) for (const s of [-1, 1]) pieces.push(rivet(x + s * 0.115, y, 0.755, 0.024).applyMatrix4(wing));
      put(0.56, 0.62, 0.9, x, RACK_TOP + 0.34, 0.48, ALLOY.navy, 1.1);
      put(0.6, 0.06, 0.94, x, RACK_TOP + 0.05, 0.47, ALLOY.brass, 1.1);
      put(0.74, 0.3, 1.06, x, FLOOR + 0.15, 0.62, ALLOY.navy, 1.3);
      put(0.6, 0.09, 0.98, x, FLOOR + 0.345, 0.6, ALLOY.brass, 1.2);
      put(0.76, 0.03, 1.09, x, FLOOR + 0.045, 0.62, ALLOY.brass, 1.2);
      put(0.32, 0.03, 0.1, x, FOOTLAMP.y + FLOOR - 0.03, FOOTLAMP.out, '#FFD3A0', 1, LIT.thread);
    }
    // Basi d'ottone dei pilastri e i faretti che li bagnano dal basso.
    for (const x of [-0.42, length + 0.7]) {
      put(1.42, 0.2, 1.5, side * x, FLOOR + 0.1, 0.42, ALLOY.brass, 0.8);
      put(0.62, 0.05, 0.12, side * x, FLOOR + 0.225, 1.14, '#FFC98A', 1, LIT.thread);
    }
    pieces.push(dressed(plate(0.5, 0.06, 0.13).translate(side * 5.3, FLOOR + 0.06, BACK + 0.3), { hex: '#FFC98A', light: 1, lamp: LIT.thread }));
    for (const z of [3.6, 8.2, 12.8]) {
      pieces.push(dressed(plate(1.3, 0.2, 1.3).translate(side * 21.7, FLOOR + 0.1, z), { hex: ALLOY.brass, light: 0.8 }));
      pieces.push(dressed(plate(0.08, 0.05, 0.6).translate(side * 21.06, FLOOR + 0.23, z), { hex: '#FFC98A', light: 1, lamp: LIT.thread }));
    }
  }
  // Il lucernario: un tamburo d'ottone fra due travi, col vetro acceso di freddo.
  const [skyX, skyY, skyZ] = SKY.top;
  const drum = (profile: readonly (readonly [number, number])[], hex: string, lamp = 0): void => {
    pieces.push(dressed(turned(profile, 48).rotateX(Math.PI / 2).translate(skyX, skyY, skyZ), { hex, light: 1.2, lamp }));
  };
  drum([[SKY.mouth + 0.1, -0.7], [SKY.mouth + 0.1, 0], [SKY.mouth, 0.02], [SKY.mouth, -0.5]], ALLOY.brass);
  drum([[SKY.mouth, -0.3], [0, -0.3]], '#C9DDFF', SKYLIGHT);
  // La piastra dietro ai battenti chiude l'intercapedine in cui rientrano.
  pieces.push(dressed(new THREE.RingGeometry(DOOR.inner + 0.12, DOOR.outer + 3, 72, 1).translate(0, DOOR.y, NAVE_Z), { hex: ALLOY.ink, light: 0.3 }));
  return pack(pieces);
}

/** Il codice di `lamp` del vetro in cima al lucernario: acceso come gli altri, ma il pavimento lo specchia appena. */
const SKYLIGHT = LIT.thread + 1;

/** Il fascio del lucernario: un tronco di cono storto, dal tamburo al pavimento. In `uv.y` resta quanto si è in alto. */
function shaftGeometry(): THREE.BufferGeometry {
  const cone = new THREE.CylinderGeometry(SKY.mouth, SKY.spread, 1, 64, 1, true).translate(0, 0.5, 0);
  const position = cone.getAttribute('position');
  const [top, foot] = [new THREE.Vector3(...SKY.top), new THREE.Vector3(...SKY.foot)];
  const axis = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    axis.lerpVectors(foot, top, position.getY(i));
    position.setXYZ(i, position.getX(i) + axis.x, axis.y, position.getZ(i) + axis.z);
  }
  return cone;
}

export interface Hall {
  group: THREE.Group;
  /** Cemento, acciaio e il fascio del lucernario: il pavimento li specchia. */
  meshes: THREE.Mesh[];
  /** Il cemento, per il muro in fondo. */
  cement: THREE.MeshBasicNodeMaterial;
  dispose(): void;
}

/**
 * Il riflesso da studio su un metallo della sala. Il nodo si può chiamare più volte: la mappa è una sola.
 * Lo studio ha una luce rossa e una blu per i due lati della consolle: qui se ne tiene solo quanto è chiaro.
 */
export const sheenOf = (reflections: THREE.Texture, normal: Vec3Node, roughness: FloatNode): Vec3Node => {
  const eye = cameraPosition.sub(positionWorld).normalize();
  const probe = pmremTexture(reflections, reflect(eye.negate(), normal), roughness) as unknown as Vec4Node;
  return Vec('#FFF1DE').mul(probe.g) as unknown as Vec3Node;
};

interface HallInputs {
  light: HallLight;
  /** Livello delle luci di sala: il fascio del lucernario cala con loro. */
  room: FloatNode;
  concrete: THREE.Texture;
  steel: THREE.Texture;
  reflections: THREE.Texture;
}

export function buildHall({ light, room, concrete, steel, reflections }: HallInputs): Hall {
  const group = new THREE.Group();
  const normal = normalWorld as unknown as Vec3Node;

  const cement = new THREE.MeshBasicNodeMaterial();
  const at = uv() as unknown as Vec2Node;
  const formwork = fract(vec2(at.x.div(2.9).add(0.5), at.y.div(2.4).add(0.12)));
  const line = max(smoothstep(0.012, 0.004, abs(formwork.x.sub(0.5))), smoothstep(0.014, 0.005, abs(formwork.y.sub(0.5))));
  const hole = smoothstep(0.075, 0.05, length(fract(vec2(at.x.div(1.45), at.y.div(1.2))).sub(0.5).mul(vec2(1.45, 1.2))));
  // Due grane: le nuvole del getto e la polvere fine, che si vede solo da vicino.
  const cloud = texture(concrete, at.mul(0.19)).r.sub(0.44).mul(1.9);
  const pores = texture(concrete, at.mul(0.93).add(0.37)).r.sub(0.44).mul(0.8);
  // Colature sotto ai fori e umido verso terra.
  const damp = smoothstep(2.4, 0, light.place.y.sub(FLOOR)).mul(texture(concrete, vec2(at.x.mul(0.31), at.y.mul(0.04))).r).mul(0.5);
  const cast = Vec('#83878A').mul(cloud.add(pores).add(1)).mul(max(line, hole).mul(0.62).oneMinus()).mul(damp.oneMinus());
  cement.colorNode = vec4(light.air(cast.mul(light.on(normal)).mul(0.68) as unknown as Vec3Node), 1);

  const metal = new THREE.MeshBasicNodeMaterial();
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const p = light.place;
  // Spazzolato dall'alto in basso sulle facce in piedi, di traverso su quelle piane.
  const isLevel = step(0.6, abs(normal.y));
  const brush = hairline(steel, mix(vec2(p.y.mul(0.11), p.x.add(p.z).mul(0.9)), vec2(p.x.add(p.z).mul(0.11), p.x.sub(p.z).mul(0.9)), isLevel) as unknown as Vec2Node);
  const eye = cameraPosition.sub(positionWorld).normalize();
  const rim = pow(max(dot(normal, eye), 0).oneMinus(), 4);
  const tone = dot(alloy, vec3(0.3, 0.5, 0.2));
  const mirrored = sheenOf(reflections, normal, float(0.34) as unknown as FloatNode).mul(alloy).mul(tone.mul(1.6).add(0.3)).mul(0.62);
  const glow = light.on(normal).add(light.strip(normal).mul(0.85));
  const lit = alloy.mul(glow).mul(1.5).add(mirrored.mul(glow.g.mul(1.5).add(0.12)));
  const body = lit.mul(finish.x).mul(brush.mul(5).add(1)).mul(rim.mul(0.8).add(1));
  // Guardato a piombo il pavimento riflette poco: nello specchio il lucernario resta un chiarore, non una macchia bianca senza padrone.
  const faint = step(SKYLIGHT - 0.5, finish.w).mul(step(cameraPosition.y, FLOOR)).mul(-0.8).add(1);
  metal.colorNode = vec4(light.air(mix(body, alloy.mul(faint).mul(2.6), step(0.5, finish.w)) as unknown as Vec3Node), 1);

  // Otto lame, quante le lamelle del diaframma. Passandoci accanto si dirada, o velerebbe tutto.
  const haze = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const climb = uv().y;
  const soft = pow(abs(dot(normalView, positionViewDirection)), 2.2);
  const blades = cos(uv().x.mul(TAU * 8)).mul(0.22).add(0.78);
  const clear = smoothstep(0.4, 3, length(cameraPosition.sub(positionWorld)));
  const dense = climb.mul(climb).mul(0.3).add(0.055).mul(smoothstep(0, 0.1, climb));
  haze.colorNode = vec4(Vec(MOON).mul(soft).mul(blades).mul(dense).mul(clear).mul(room), 1);

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    // Si guarda da dentro: qualche suo pezzo è sempre in vista.
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const meshes = [add(concreteGeometry(), cement), add(steelGeometry(), metal), add(shaftGeometry(), haze)];
  return {
    group,
    meshes,
    cement,
    dispose() {
      for (const mesh of meshes) mesh.geometry.dispose();
      for (const material of [cement, metal, haze]) material.dispose();
    },
  };
}
