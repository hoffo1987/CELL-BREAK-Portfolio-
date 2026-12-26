import * as THREE from 'three/webgpu';
import {
  abs,
  acos,
  atan,
  attribute,
  cameraPosition,
  cos,
  dot,
  exp,
  float,
  instanceIndex,
  interleavedGradientNoise,
  length,
  max,
  mix,
  mod,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionWorld,
  screenCoordinate,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../../engine/worlds/types';
import { RARITIES } from '../lastra';
import { BACK, DOOR, FLOOR, GOLD, type HallLight, inSheet, NAVE_Z, Vec } from './light';
import { ALLOY, dressed, pack, plate, TAU, turned } from './shape';

/**
 * Dietro alla porta: la navata dove stanno le 602 lastre dell'archivio, sette file per lato lungo la volta.
 * La luce viene dal fondo, da un diaframma a otto lamelle grande quanto la porta, e dagli anelli che la incorniciano.
 */

const LENGTH = 30;
const RADIUS = 4.6;
const ROWS = 7;
const PER_ROW = 43;
/** Schede per rarità nell'archivio del gioco: gufo Cult, volpe Rare, falena Epic, leone Mythic. */
const HELD = [165, 206, 164, 67] as const;
const RINGS = 9;
const RING_STEP = LENGTH / RINGS;
/** Gli strati d'aria illuminata fra la porta e chi guarda. */
const SLICES = 12;
/** Fra questi due valori di `wake` si apre il diaframma in fondo. */
export const DAWN = [0.86, 0.995] as const;

function tunnelGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const shell = new THREE.CylinderGeometry(RADIUS, RADIUS, LENGTH, 48, 12, true).rotateX(Math.PI / 2).translate(0, 0, -LENGTH / 2);
  shell.scale(-1, 1, 1);
  pieces.push(dressed(shell, { hex: '#2A2520', light: 0.5 }));
  for (let i = 0; i < RINGS; i++) {
    const z = -0.5 - i * RING_STEP;
    const ring = (profile: readonly (readonly [number, number])[], hex: string, light: number, lamp = 0): void => {
      pieces.push(dressed(turned(profile, 72).translate(0, 0, z), { hex, light, lamp }));
    };
    ring([[RADIUS, 0.2], [4.24, 0.2], [4.18, 0.14], [4.18, -0.14], [4.24, -0.2], [RADIUS, -0.2]], ALLOY.iron, 0.9);
    ring([[4.26, 0.225], [4.21, 0.225], [4.21, 0.19]], ALLOY.brass, 1.6);
    // Il filo acceso dell'anello: `lamp` porta il numero d'ordine, si accendono uno dopo l'altro.
    ring([[4.17, 0.05], [4.13, 0.03], [4.13, -0.03], [4.17, -0.05]], '#FFC98A', 1, i + 1);
  }
  // Le mensole: quattordici guide d'ottone che corrono fino in fondo.
  for (const s of [-1, 1]) {
    for (let row = 0; row <= ROWS; row++) {
      const a = rowAngle(row - 0.5);
      const rail = plate(0.05, 0.035, LENGTH - 0.6, 0.006).rotateZ(a).translate(s * 3.98 * Math.cos(a), 3.98 * Math.sin(a), -LENGTH / 2);
      pieces.push(dressed(rail, { hex: ALLOY.brass, light: 1.3 }));
    }
  }
  return pack(pieces);
}

/** Angolo di una fila sulla volta, dal pavimento verso l'alto. */
const rowAngle = (row: number): number => -0.42 + row * 0.285;

/** L'ordine delle rarità sugli scaffali: mescolate, ma nel numero vero. */
function shelve(): number[] {
  const chance = (n: number): number => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
  const order = HELD.flatMap((count, rarity) => Array.from({ length: count }, (_, i) => ({ rarity, key: chance(i * 7 + rarity * 131) })));
  return order.sort((a, b) => a.key - b.key).map(({ rarity }) => rarity);
}

export interface Nave {
  group: THREE.Group;
  /** L'aria illuminata, nelle coordinate della sala. */
  shaft: THREE.Mesh;
  /** Quanto è sveglia la navata, 0-1: gli anelli si accendono dalla porta al fondo. */
  wake: { value: number };
  /** Gira la navata attorno alla porta: chi guarda la vede sempre d'infilata. */
  turn(angle: number): void;
  dispose(): void;
}

export function buildNave({ light, art, gate, source }: { light: HallLight; art: THREE.Texture; gate: FloatNode; source: THREE.Vector3 }): Nave {
  const group = new THREE.Group();
  group.position.set(0, DOOR.y, NAVE_Z);
  const wake = uniform(0);
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent = group): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(geometry), keep(material));
    mesh.frustumCulled = false;
    parent.add(mesh);
    return mesh;
  };
  const dawn = smoothstep(...DAWN, wake);
  /** Quanto è acceso l'anello `i`, a partire da 0. */
  const awake = (i: FloatNode): FloatNode => smoothstep(0, 1, wake.mul(RINGS + 2).sub(i)) as unknown as FloatNode;
  const normal = normalWorld as unknown as Vec3Node;
  const deep = positionLocal.z as unknown as FloatNode;
  /** Luce lungo la navata: più si va in fondo più è forte, e ogni campata aspetta il suo anello. */
  const goldAt = (z: FloatNode): FloatNode => {
    const near = awake(z.div(-RING_STEP) as unknown as FloatNode);
    return exp(z.add(LENGTH).mul(-0.1)).mul(1.5).add(0.24).mul(near) as unknown as FloatNode;
  };

  // ---------------------------------------------------------------- volta, anelli, guide
  const vault = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const lamp = finish.w;
  const back = max(dot(normal, vec3(0, 0, -1)), 0);
  // Fra un anello e l'altro la volta sfuma: la luce sta vicino agli anelli.
  const nearRing = exp(abs(mod(deep.negate().add(RING_STEP / 2 - 0.5), RING_STEP).sub(RING_STEP / 2)).mul(-1.5));
  const panel = smoothstep(0.02, 0.05, abs(mod(atan(positionLocal.y, positionLocal.x).mul(12 / Math.PI), 1).sub(0.5)));
  const bathed = Vec(GOLD).mul(goldAt(deep)).mul(back.mul(2.4).add(nearRing.mul(1.1)).add(0.3)).mul(finish.x);
  const lit = alloy.mul(bathed).mul(1.7).mul(mix(float(1), panel.mul(0.5).add(0.5), step(4.5, length(positionLocal.xy))));
  vault.colorNode = vec4(mix(lit, alloy.mul(awake(lamp.sub(1) as unknown as FloatNode).mul(4.6).add(0.03)), step(0.5, lamp)), 1);
  add(tunnelGeometry(), vault);

  // ---------------------------------------------------------------- le 602 lastre
  const box = new THREE.BoxGeometry(0.55, 0.884, 0.055);
  const codes = new THREE.InstancedBufferAttribute(new Float32Array(ROWS * PER_ROW * 2 * 2), 2);
  box.setAttribute('slab', codes);
  const slabMaterial = new THREE.MeshBasicNodeMaterial();
  const slab = varying(attribute<'vec2'>('slab', 'vec2')) as unknown as Vec2Node;
  const print = texture(art, inSheet(slab.x, uv())).rgb;
  const isFace = step(0.6, varying(attribute<'vec3'>('normal', 'vec3')).z);
  const eye = cameraPosition.sub(positionWorld).normalize();
  // I bordi di vetro prendono la luce del fondo, la faccia quella dell'anello più vicino.
  const edge = back.mul(3).add(max(dot(normal, eye), 0).oneMinus().pow(3).mul(1.2)).add(0.25);
  const glint = slab.y.mul(0.7).add(0.65);
  slabMaterial.colorNode = vec4(mix(Vec('#FFC46E').mul(edge), print.mul(nearRing.mul(1.5).add(0.62)), isFace).mul(goldAt(deep)).mul(glint), 1);
  const slabs = new THREE.InstancedMesh(keep(box), keep(slabMaterial), ROWS * PER_ROW * 2);
  const [right, up, face, matrix] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4()];
  const TOWARDS = 0.92;
  shelve().forEach((rarity, i) => {
    const s = i % 2 === 0 ? 1 : -1;
    const row = Math.floor(i / 2) % ROWS;
    const column = Math.floor(i / 2 / ROWS);
    const a = rowAngle(row);
    // La faccia guarda l'asse della navata e insieme chi arriva dalla porta, come i libri su uno scaffale obliquo.
    up.set(-s * Math.sin(a), Math.cos(a), 0);
    face.set(-s * Math.cos(a) * Math.cos(TOWARDS), -Math.sin(a) * Math.cos(TOWARDS), Math.sin(TOWARDS));
    right.crossVectors(up, face);
    matrix.makeBasis(right, up, face).setPosition(s * 3.72 * Math.cos(a), 3.72 * Math.sin(a), -0.9 - column * ((LENGTH - 1.6) / PER_ROW));
    slabs.setMatrixAt(i, matrix);
    codes.setXY(i, rarity % RARITIES.length, Math.abs(Math.sin(i * 78.233) * 43758.5453) % 1);
  });
  slabs.frustumCulled = false;
  keep(slabs);
  group.add(slabs);

  // ---------------------------------------------------------------- pavimento della navata
  const lane = new THREE.MeshBasicNodeMaterial();
  const lay = positionLocal.xz as unknown as Vec2Node;
  const polish = exp(abs(lay.x).mul(-0.9)).mul(1.5).add(0.16);
  const seams = smoothstep(0.012, 0.03, abs(mod(lay.y.negate(), RING_STEP / 2).sub(RING_STEP / 4))).mul(0.6).add(0.4);
  const guides = smoothstep(0.035, 0.02, abs(abs(lay.x).sub(1.5))).add(smoothstep(0.02, 0.01, abs(abs(lay.x).sub(1.66))));
  const stone = Vec('#2B2119').mul(polish).mul(seams).add(Vec('#A8763A').mul(guides).mul(0.5));
  lane.colorNode = vec4(stone.mul(Vec(GOLD)).mul(goldAt(lay.y as unknown as FloatNode)).mul(2.6), 1);
  add(new THREE.PlaneGeometry(9, LENGTH).rotateX(-Math.PI / 2).translate(0, FLOOR - DOOR.y, -LENGTH / 2), lane);

  // ---------------------------------------------------------------- il diaframma in fondo
  const sun = new THREE.MeshBasicNodeMaterial();
  const at = positionLocal.xy as unknown as Vec2Node;
  const d = length(at).max(0.001);
  const EIGHTH = TAU / 8;
  // Si apre per ultimo, quando gli anelli sono già accesi: è lui che manda la luce in sala.
  const aperture = dawn.mul(1.55).add(0.015);
  // Come nel quadrante, ogni lamella è un disco che si affaccia sul foro e copre la vicina: il suo bordo è un arco, non una retta.
  const LEAF = 3.2;
  const middleOf = aperture.add(LEAF);
  const around = atan(at.y, at.x);
  const inFace = mod(around.add(EIGHTH / 2), EIGHTH).sub(EIGHTH / 2);
  const isHole = smoothstep(-0.03, 0.03, length(vec2(d.mul(cos(inFace)).sub(middleOf), d.mul(sin(inFace)))).sub(LEAF));
  const arc = acos(d.mul(d).add(aperture.mul(middleOf.add(LEAF))).div(d.mul(middleOf).mul(2)).clamp(-1, 1));
  // Dal bordo della vicina, che le fa ombra, fino al proprio, che prende la luce di taglio.
  const fromShade = mod(around.sub(arc), EIGHTH).mul(d);
  const toEdge = d.mul(EIGHTH).sub(fromShade);
  const steel = smoothstep(0, 1.1, fromShade).mul(0.3).add(0.035).add(smoothstep(0.075, 0.015, toEdge).mul(0.95));
  const HOOP = 2.95;
  const bow = d.sub(HOOP).div(0.2).clamp(-1, 1);
  const hoop = bow.mul(bow).oneMinus().mul(0.8).add(bow.sub(0.3).mul(5).pow2().negate().exp().mul(1.3)).add(0.05);
  const leaves = Vec(GOLD)
    .mul(mix(steel, hoop, smoothstep(HOOP - 0.22, HOOP - 0.18, d)).mul(smoothstep(HOOP + 0.24, HOOP + 0.18, d).mul(0.9).add(0.1)))
    .mul(exp(d.sub(aperture).max(0).mul(-0.9)).mul(dawn).mul(2.4).add(0.8));
  sun.colorNode = vec4(mix(leaves, vec3(1, 0.83, 0.56).mul(6.5), isHole).mul(awake(float(RINGS) as unknown as FloatNode)), 1);
  add(new THREE.CircleGeometry(RADIUS, 64).translate(0, 0, -LENGTH + 0.05), sun);

  // ---------------------------------------------------------------- l'aria illuminata davanti alla porta
  const airMaterial = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  const order = float(instanceIndex).add(0.5).div(SLICES);
  const reach = order.pow(1.35).mul(15);
  const wide = reach.mul(0.42).add(DOOR.inner * 2.1);
  // Porta chiusa: gli strati si riducono a un punto e non costano un pixel.
  const middle = vec2(reach.mul(-0.12).mul(uniform(source).x.div(6)), DOOR.y - 0.2);
  airMaterial.positionNode = vec3(positionGeometry.xy.mul(wide).mul(step(0.004, gate)).add(middle), reach.add(BACK + 0.9)) as unknown as Vec3Node;
  const place = light.place;
  const grain = interleavedGradientNoise(screenCoordinate).sub(0.5);
  const shifted = place.add(vec3(0, 0, grain.mul(1.1))) as unknown as Vec3Node;
  const fade = varying(order.oneMinus().pow(1.6));
  airMaterial.colorNode = vec4(Vec(GOLD).mul(light.through(shifted)).mul(gate).mul(fade).mul(0.011), 1);
  const shaft = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(1, 1)), airMaterial, SLICES);
  for (let i = 0; i < SLICES; i++) shaft.setMatrixAt(i, matrix.identity());
  shaft.frustumCulled = false;
  keep(shaft);

  return {
    group,
    shaft,
    wake: wake as unknown as { value: number },
    turn(angle) {
      group.rotation.y = angle;
    },
    dispose() {
      for (const thing of trash) thing.dispose();
    },
  };
}
