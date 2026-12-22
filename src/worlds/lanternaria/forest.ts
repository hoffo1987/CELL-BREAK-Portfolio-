import * as THREE from 'three/webgpu';
import { attribute, exp, float, floor, Fn, fract, hash, instanceIndex, length, luminance, mix, mod, mx_noise_float, positionView, positionWorld, pow, sin, smoothstep, uv, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Model } from '../../engine/models';

/** Il mondo senza bordi sotto il disco: gli alberi che il gioco disegna in lontananza, i funghi della foresta oscura, la nebbia. */

export const Vec = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Da intero a 24 bit a colore lineare. Va calcolato per vertice: interpolare l'intero darebbe colori a caso. */
export const unpackColor = Fn(([packed]: [FloatNode]) => {
  const rgb = vec3(floor(packed.div(65536)), floor(mod(packed, 65536).div(256)), mod(packed, 256)).div(255);
  return pow(rgb, vec3(2.2));
}) as unknown as (packed: FloatNode) => Vec3Node;

/** Quota del suolo del bosco. */
const FLOOR = -5.4;

export interface Forest {
  group: THREE.Group;
  dispose(): void;
}

export function buildForest(model: Model, time: FloatNode, lit: FloatNode): Forest {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const geometryOf = (name: string): THREE.BufferGeometry => [...model.get(name)!.values()][0]!;

  const packed = attribute<'vec2'>('uv', 'vec2').mul(65535).add(0.5);
  const paint = varying(unpackColor(floor(packed.x).mul(256).add(floor(packed.y)) as unknown as FloatNode)) as unknown as Vec3Node;
  const bark = keep(new THREE.MeshLambertNodeMaterial());
  bark.colorNode = vec4(paint, 1);
  // Sotto una luce blu il viola delle cappelle diventerebbe un blu elettrico.
  const hat = keep(new THREE.MeshLambertNodeMaterial());
  hat.colorNode = vec4(mix(vec3(luminance(paint)), paint, 0.45).mul(vec3(0.95, 0.6, 0.5)), 1);
  hat.emissiveNode = paint.add(Vec('#C98F4A')).mul(mix(0.09, 0.24, lit)) as unknown as Vec3Node;
  const cap = keep(new THREE.MeshBasicNodeMaterial());
  // Quando la lanterna si accende rispondono anche i funghi.
  const breath = sin(time.mul(0.7).add(hash(instanceIndex).mul(6.28))).mul(0.12).add(0.88);
  cap.colorNode = vec4(Vec('#FFD98A').mul(breath).mul(mix(0.55, 1.5, lit)), 1);

  const random = mulberry(25);
  const spots: { x: number; z: number; scale: number; turn: number }[] = [];
  /** Punti sparsi a ventaglio, più fitti lontano, senza toccarsi. */
  const scatter = (count: number, near: number, far: number, gap: number, scale: readonly [number, number]): typeof spots => {
    const own: typeof spots = [];
    for (let tries = 0; own.length < count && tries < count * 40; tries++) {
      const z = -(near + (far - near) * random() ** 0.8);
      const x = (random() - 0.5) * (14 - z * 2.1);
      if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < gap)) continue;
      const spot = { x, z, scale: scale[0] + (scale[1] - scale[0]) * random(), turn: random() * Math.PI * 2 };
      spots.push(spot);
      own.push(spot);
    }
    return own;
  };
  const matrix = new THREE.Matrix4();
  const place = (name: string, material: THREE.Material, list: typeof spots): void => {
    const mesh = new THREE.InstancedMesh(geometryOf(name), material, list.length);
    list.forEach(({ x, z, scale, turn }, i) => {
      mesh.setMatrixAt(i, matrix.makeRotationY(turn).scale(new THREE.Vector3(scale, scale, scale)).setPosition(x, FLOOR, z));
    });
    mesh.frustumCulled = false;
    disposables.push(mesh);
    group.add(mesh);
  };
  const caps = scatter(13, 1.5, 24, 2.2, [3.4, 6]);
  place('fungo', hat, caps);
  place('fungoLuce', cap, caps);
  // La luce che i funghi versano nella nebbia. Si attenua a mano: sulle luci sommate la nebbia schiarirebbe.
  const halo = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const pool = smoothstep(0.5, 0, length(uv().sub(0.5)));
  halo.colorNode = vec4(Vec('#FFC766').mul(pool.mul(pool).mul(pool)).mul(exp(positionView.z.mul(0.045))).mul(mix(0.3, 0.8, lit)), 1);
  for (const { x, z, scale } of caps) {
    const sprite = new THREE.Sprite(halo);
    sprite.position.set(x, FLOOR + scale * 0.21, z);
    sprite.scale.set(scale * 0.95, scale * 0.44, 1);
    group.add(sprite);
  }
  place('querciaLontana', bark, scatter(96, 0, 34, 1.5, [4.2, 6.6]));
  place('pinoLontano', bark, scatter(64, 0, 40, 1.4, [4.6, 8.4]));

  const soil = keep(new THREE.MeshLambertNodeMaterial());
  const patches = mx_noise_float(positionWorld.xz.mul(0.35)).mul(0.5).add(0.5);
  soil.colorNode = vec4(mix(Vec('#1B332B'), Vec('#2C4A3A'), patches), 1);
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(220, 150)), soil);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, FLOOR, -50);
  group.add(ground);

  // Banchi di nebbia tra il disco e le chiome.
  const mist = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(5.7).add(n * 37.3)) as unknown as FloatNode;
  const drift = fract(seed(1).add(time.mul(seed(2).mul(0.004).add(0.003))));
  const lift = seed(3).mul(1.5).add(1.2);
  const size = seed(5).mul(4).add(5);
  mist.positionNode = vec3(drift.sub(0.5).mul(30), lift.add(FLOOR), seed(4).mul(-17).add(1)) as unknown as Vec3Node;
  mist.scaleNode = size;
  const soft = smoothstep(0.5, 0, length(uv().sub(0.5)));
  // Dove il banco tocca terra svanisce, altrimenti il suolo lo taglierebbe con una riga netta.
  const height = varying(lift).add(uv().y.sub(0.5).mul(varying(size)));
  const edge = smoothstep(0, 0.12, drift).mul(smoothstep(1, 0.88, drift)).mul(smoothstep(0.2, 2, height));
  mist.colorNode = vec4(mix(Vec('#3D5478'), Vec('#6A6F78'), lit.mul(0.35)), soft.mul(soft).mul(edge).mul(0.2));
  const banks = new THREE.Sprite(mist);
  banks.count = 14;
  banks.frustumCulled = false;
  group.add(banks);

  return {
    group,
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}

/** Numeri casuali sempre uguali: il bosco non deve cambiare a ogni apertura. */
function mulberry(start: number): () => number {
  let state = start;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
