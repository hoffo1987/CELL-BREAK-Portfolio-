import * as THREE from 'three/webgpu';
import {
  attribute, exp, float, floor, Fn, fract, hash, instancedBufferAttribute, instanceIndex, length, luminance, mix, mod, mx_noise_float,
  positionView, positionWorld, pow, sin, smoothstep, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Model } from '../../engine/models';
import { Bench, mulberry, tint } from './materia';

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
/** Oltre questa distanza un albero è solo una sagoma nella nebbia: bastano poche facce. */
const FAR = 12;
/** Da dove si guarda a riposo, in pianta. */
const EYE = { x: 2, z: 7.5 } as const;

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
  type Spot = { x: number; z: number; scale: number; turn: number };
  const spots: Spot[] = [];
  /** Punti sparsi, senza toccarsi. `pick` sceglie dove provare. */
  const scatter = (count: number, gap: number, scale: readonly [number, number], pick: () => readonly [x: number, z: number]): Spot[] => {
    const own: Spot[] = [];
    for (let tries = 0; own.length < count && tries < count * 40; tries++) {
      const [x, z] = pick();
      if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < gap)) continue;
      const spot = { x, z, scale: scale[0] + (scale[1] - scale[0]) * random(), turn: random() * Math.PI * 2 };
      spots.push(spot);
      own.push(spot);
    }
    return own;
  };
  /** A ventaglio dietro al tavolo, più fitti lontano. */
  const behind = (near: number, far: number) => (): readonly [number, number] => {
    const z = -(near + (far - near) * random() ** 0.8);
    return [(random() - 0.5) * (14 - z * 2.1), z];
  };
  /** Attorno al tavolo: ai lati e davanti, lasciando libera la strada della camera. */
  const around = (): readonly [number, number] => {
    const side = random() < 0.5 ? -1 : 1;
    return [side * (3.7 + random() * 6.5), random() * 9.5 - 2];
  };
  const matrix = new THREE.Matrix4();
  const place = (geometry: THREE.BufferGeometry, material: THREE.Material, list: readonly Spot[]): void => {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach(({ x, z, scale, turn }, i) => {
      mesh.setMatrixAt(i, matrix.makeRotationY(turn).scale(new THREE.Vector3(scale, scale, scale)).setPosition(x, FLOOR, z));
    });
    mesh.frustumCulled = false;
    disposables.push(mesh);
    group.add(mesh);
  };
  // Uno cadrebbe dietro alle parole del titolo: sta più in basso, dove fa da quinta. È una copia, così gli alberi restano dove sono.
  const caps = scatter(13, 2.2, [3.4, 6], behind(1.5, 24)).map((spot, i) => (i === 2 ? { ...spot, x: -6.8, z: -6.6 } : spot));
  place(geometryOf('fungo'), hat, caps);
  place(geometryOf('fungoLuce'), cap, caps);
  // La luce che i funghi versano nella nebbia e per terra, da sotto la cappella in giù: senza, i gambi sembrano sospesi.
  // Si attenua a mano: sulle luci sommate la nebbia schiarirebbe.
  const pool = smoothstep(0.5, 0, length(uv().sub(0.5)));
  const dim = exp(positionView.z.mul(0.045)).mul(mix(0.3, 0.8, lit));
  const halo = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const lit4 = new Float32Array(caps.flatMap(({ x, z, scale }) => [x, FLOOR + scale * 0.155, z, scale]));
  const spot = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(lit4, 4));
  halo.positionNode = spot.xyz as unknown as Vec3Node;
  halo.scaleNode = spot.w.mul(vec2(0.74, 0.52)) as unknown as FloatNode;
  halo.colorNode = vec4(Vec('#FFC766').mul(pool.mul(pool).mul(pool)).mul(dim).mul(0.8), 1);
  const halos = new THREE.Sprite(halo);
  halos.count = caps.length;
  halos.frustumCulled = false;
  group.add(halos);
  const spill = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  spill.colorNode = vec4(Vec('#E8A548').mul(pool.mul(pool)).mul(dim).mul(0.5), 1);
  place(keep(new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2).translate(0, 0.01, 0)), spill, caps);

  // Nel mobile del tavolo c'è il sotterraneo: lì non cresce niente.
  const isOutside = ({ x, z }: Spot): boolean => Math.hypot(x, z) > 3.4;
  /** Un albero accanto a un fungo ne taglierebbe l'alone con una sagoma netta, come carta: gli passa dietro. */
  const behindGlow = (spot: Spot): Spot => {
    const radius = spot.scale * 0.18;
    for (const { x, z, scale } of caps) {
      const far = Math.hypot(x - EYE.x, z - EYE.z);
      const [ux, uz] = [(x - EYE.x) / far, (z - EYE.z) / far];
      const along = (spot.x - x) * ux + (spot.z - z) * uz;
      const side = Math.abs((spot.x - x) * uz - (spot.z - z) * ux);
      const step = radius + 0.3 - along;
      if (side < scale * 0.34 + radius && along > -3.5 && step > 0) return { ...spot, x: spot.x + ux * step, z: spot.z + uz * step };
    }
    return spot;
  };
  const oaks = scatter(96, 1.5, [4.2, 6.6], behind(0, 34)).filter(isOutside).map(behindGlow);
  const pines = scatter(64, 1.4, [4.6, 8.4], behind(0, 40)).filter(isOutside).map(behindGlow);
  const oaksAround = scatter(9, 1.9, [4.4, 6.2], around);
  const pinesAround = scatter(15, 1.7, [4.8, 7.6], around);
  const shade = keep(new THREE.MeshLambertNodeMaterial());
  shade.colorNode = vec4(tint, 1);
  const isNear = ({ z }: Spot): boolean => z > -FAR;
  place(geometryOf('querciaLontana'), bark, [...oaks.filter(isNear), ...oaksAround]);
  place(geometryOf('pinoLontano'), bark, [...pines.filter(isNear), ...pinesAround]);
  place(keep(addOak(new Bench()).finish()), shade, oaks.filter((spot) => !isNear(spot)));
  place(keep(addPine(new Bench()).finish()), shade, pines.filter((spot) => !isNear(spot)));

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

const PINE_TONES = ['#1C342C', '#203C34', '#243C34', '#28483C', '#28483C'] as const;
const OAK_TONES = ['#344C40', '#284034', '#2C4438', '#283C30'] as const;

/** Un pino da lontano: cinque giri di rami sfasati, alti quanto quelli del modello. */
export function addPine(bench: Bench, tones: readonly string[] = PINE_TONES, trunk = '#4C382A'): Bench {
  bench.add(new THREE.CylinderGeometry(0.012, 0.018, 0.16, 5, 1, true), trunk, { at: [0, 0.08, 0] });
  [0.155, 0.13, 0.105, 0.078, 0.05].forEach((radius, i) => {
    const cone = new THREE.ConeGeometry(radius, 0.13, 9, 1, true).toNonIndexed();
    const position = cone.getAttribute('position');
    // I rami alterni sono più corti: la sagoma viene seghettata.
    for (let v = 0; v < position.count; v++) {
      if (position.getY(v) > 0) continue;
      const spike = Math.round((Math.atan2(position.getZ(v), position.getX(v)) / (Math.PI * 2)) * 9);
      const reach = spike % 2 === 0 ? 1.12 : 0.72;
      position.setXYZ(v, position.getX(v) * reach, position.getY(v) - (reach > 1 ? 0.02 : 0), position.getZ(v) * reach);
    }
    cone.computeVertexNormals();
    bench.add(cone, tones[i]!, { at: [0, 0.14 + i * 0.066, 0], rot: [0, i * 0.7, 0] });
  });
  return bench;
}

/** Una quercia da lontano: tronco e quattro masse di foglie. */
export function addOak(bench: Bench, tones: readonly string[] = OAK_TONES, trunk = '#4A3A2C'): Bench {
  bench.add(new THREE.CylinderGeometry(0.018, 0.03, 0.26, 5, 1, true), trunk, { at: [0, 0.13, 0] });
  const masses = [[0, 0.33, 0, 0.1], [0.09, 0.28, 0.03, 0.08], [-0.08, 0.29, 0.05, 0.075], [0.01, 0.27, -0.09, 0.08]] as const;
  masses.forEach(([x, y, z, radius], i) => {
    bench.add(new THREE.IcosahedronGeometry(radius, 0), tones[i]!, { at: [x, y, z], rot: [x * 9, y * 7, z * 11], scale: [1, 0.78, 1] });
  });
  return bench;
}
