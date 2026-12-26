import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  attribute,
  clamp,
  cos,
  exp,
  float,
  Fn,
  length,
  max,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { hex, K, KEY, type Light, matteMaterial, PANE, RIGHT, rgb, toView, UP, WALL_Z } from './luce';

/** Dove sta il pavimento quando non deve vedersi. */
export const NO_FLOOR = -9;
const [TOP, NEAR_EDGE, HALF] = [60, 18, 90];
/** Quanta parte della carta fa la parete, e dove finisce la curva. */
const [WALL_END, BEND_END] = [0.28, 0.5];

/**
 * Il fondale: un foglio solo che scende dalla parete, curva e diventa pavimento.
 * Dove serve una pianura si stende, dove serve una sala si raddrizza: sono tre numeri, e tra un posto e l'altro scorrono.
 */
export function createBackdrop(light: Light, words: THREE.Texture) {
  const back = uniform(WALL_Z);
  const floor = uniform(NO_FLOOR);
  const bend = uniform(1.5);
  /** Larghezza del chiarore dietro al marchio: 1 a riposo, di più quando la parete è lontana. */
  const spread = uniform(1);

  const facing = varyingProperty('vec3', 'vFondaleNormale');
  const place = Fn(() => {
    const at = attribute<'vec3'>('position', 'vec3');
    const down = clamp(at.y.div(WALL_END), 0, 1);
    const turn = clamp(at.y.sub(WALL_END).div(BEND_END - WALL_END), 0, 1).mul(Math.PI / 2).toVar();
    const out = clamp(at.y.sub(BEND_END).div(1 - BEND_END), 0, 1);
    facing.assign(vec3(0, sin(turn), cos(turn)));
    const height = mix(TOP, floor.add(bend), down).sub(sin(turn).mul(bend));
    const depth = back.add(cos(turn).oneMinus().mul(bend)).add(out.mul(float(NEAR_EDGE).sub(back).sub(bend)));
    return vec3(at.x, height, depth);
  });

  const n = normalize(facing) as unknown as Vec3Node;
  const material = matteMaterial({});
  material.positionNode = place() as unknown as Vec3Node;
  material.normalNode = toView(n);
  // La fibra si vede solo da vicino; da lontano la sfuma la mipmap.
  const fibre = texture(words, vec2(positionWorld.x, positionWorld.y.add(positionWorld.z)).mul(0.11)).b;
  const albedo = light.day(hex('#DCE2D5'), hex('#0B1C1A')).mul(fibre.mul(0.22).add(0.955)) as unknown as Vec3Node;
  material.colorNode = vec4(albedo, 1);
  const away = length(positionWorld.sub(light.halo)).div(spread.mul(K));
  const alone = exp(away.mul(away).div(-11));
  const corner = smoothstep(16, 3, away).mul(0.12).add(0.9);
  material.emissiveNode = albedo
    .mul(light.ambient(n))
    .mul(corner)
    .add(light.glare.mul(alone).mul(mix(0.5, 0.34, light.night)))
    .add(light.mint.mul(light.wave).mul(0.16)) as unknown as Vec3Node;

  const geometry = new THREE.PlaneGeometry(HALF * 2, 1, 8, 64).translate(0, 0.5, 0);
  // Il piano di Three va dal basso all'alto: qui il primo bordo è la cima della parete.
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  material.side = THREE.DoubleSide;
  return { mesh, uniforms: { back, floor, bend, spread }, dispose: () => (geometry.dispose(), material.dispose()) };
}

/** Quanto dista la finestra dal marchio, lungo la luce. */
const WINDOW_FAR = 14;

/**
 * La finestra da cui entra la luce, vera: un lucernario da studio inclinato verso la stanza.
 * Dalla posa di riposo sta dietro a chi guarda; la si vede passando dietro la carta.
 */
export function createWindow(light: Light) {
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  // I vetri combaciano con la chiazza di luce disegnata in `luce.ts`.
  const center = KEY.clone().multiplyScalar(WINDOW_FAR).addScaledVector(RIGHT, -0.35).addScaledVector(UP, -0.1);
  group.matrix.makeBasis(RIGHT.clone().negate(), UP, KEY.clone().negate()).setPosition(center);

  const [paneW, paneH] = PANE;
  const [w, h] = [paneW * 2, paneH * 3];
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.BufferGeometry => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
  const bars = mergeGeometries([
    ...[-1, 1].map((side) => box((side * (w + 0.3)) / 2, 0, 0.1, 0.34, h + 0.9, 0.5)),
    ...[-1, 1].map((side) => box(0, (side * (h + 0.3)) / 2, 0.1, w + 0.9, 0.34, 0.5)),
    box(0, 0, 0.06, 0.2, h, 0.34),
    ...[-0.5, 0.5].map((side) => box(0, side * paneH, 0.04, w, 0.13, 0.22)),
    ...[-1, 1].flatMap((side) => [-1, 0, 1].map((row) => box((side * paneW) / 2, row * paneH, 0.02, 0.06, paneH, 0.1))),
    // Il davanzale.
    box(0, -h / 2 - 0.52, 0.34, w + 1.5, 0.16, 0.9),
  ]);
  const room = matteMaterial({});
  const shade = light.day(rgb([0.3, 0.27, 0.21]), rgb([0.012, 0.024, 0.024]));
  room.colorNode = vec4(0, 0, 0, 1);
  room.emissiveNode = shade.mul(light.lit) as unknown as Vec3Node;

  const sky = new THREE.MeshBasicNodeMaterial();
  const at = positionLocal;
  const high = smoothstep(-h / 2, h / 2, at.y);
  const haze = sin(at.x.mul(1.3).add(at.y.mul(0.7))).mul(sin(at.y.mul(1.9).sub(at.x.mul(0.6)))).mul(0.06);
  const bright = mix(rgb([1.62, 1.5, 1.25]), rgb([1.35, 1.45, 1.42]), high).mul(haze.add(1));
  const moon = mix(rgb([0.05, 0.12, 0.13]), rgb([0.13, 0.25, 0.29]), high);
  sky.colorNode = vec4(light.day(bright as unknown as Vec3Node, moon as unknown as Vec3Node).mul(light.lit), 1);
  // La stanza attorno: in ombra, perché la luce viene tutta da lì; calda accanto ai vetri, salvia lontano.
  const wall = new THREE.MeshBasicNodeMaterial();
  const off = max(positionLocal.x.abs().sub(w / 2), positionLocal.y.abs().sub(h / 2)) as unknown as FloatNode;
  const near = exp(max(off, 0).mul(-0.3));
  const sunny = mix(rgb([0.2, 0.245, 0.215]), rgb([0.88, 0.82, 0.64]), near);
  const gloomy = mix(rgb([0.004, 0.011, 0.011]), rgb([0.018, 0.045, 0.046]), near);
  wall.colorNode = vec4(light.day(sunny, gloomy).mul(light.lit), 1);

  const panes = new THREE.PlaneGeometry(w, h);
  const plaster = new THREE.PlaneGeometry(90, 70);
  const frame = new THREE.Mesh(bars, room);
  const glass = new THREE.Mesh(panes, sky);
  const around = new THREE.Mesh(plaster, wall);
  around.position.z = -0.12;
  group.add(around, glass, frame);
  group.updateMatrixWorld(true);
  return { group, dispose: () => [bars, panes, plaster, room, sky, wall].forEach((thing) => thing.dispose()) };
}
