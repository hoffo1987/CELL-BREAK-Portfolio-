import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, clamp, distance, float, fract, int, mix, positionLocal, pow, rotate, select, sin, smoothstep, step, uniform, uniformArray, varying,
  vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { FIREFLIES, FLAKES, LEAVES, PETALS } from './colors';
import { corner, manyCubes, perCube, placeCube } from './cubes';
import { CELL } from './grid';
import { randomFrom } from './noise';
import type { Sky } from './sky';

/**
 * Ciò che vola: petali, lucciole, foglie e fiocchi, tutti cubetti. Due terzi riempiono l'aria attorno all'isola, gli altri stanno
 * in una scatola che segue l'occhio e rientra dal lato opposto: ce n'è sempre qualcuno vicino, dovunque arrivi la camera.
 */

/** Tinte, misura in cubi, velocità di caduta e quanti se ne vedono, stagione per stagione. */
const KINDS = [
  { colors: PETALS, size: 0.9, fall: 0.075, share: 1 },
  { colors: FIREFLIES, size: 0.55, fall: 0.012, share: 0.32 },
  { colors: LEAVES, size: 1.1, fall: 0.11, share: 0.72 },
  { colors: FLAKES, size: 0.62, fall: 0.14, share: 1 },
] as const;
const SHADES = 6;
/** La scatola che segue l'occhio, in unità. */
const NEARBY = [3.4, 2.4, 3.4] as const;
/** Entro questa distanza dall'occhio i cubetti non sembrano più grandi di così, in unità. */
const ARM = 1.1;
const CHIPS = 96;
/** Quante ne saltano da un cubo toccato. */
const FEW = 22;
/** Secondi di volo delle schegge. */
const LONGEST = 1.5;

export function createAir(sky: Sky, time: FloatNode, count: number, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const u = {
    from: uniform(0),
    to: uniform(0),
    change: uniform(1),
    /** Somma delle cadute: cambiando stagione cambia la velocità, non la posizione. */
    fallen: uniform(0),
    /** Strada fatta col vento, e centro della scatola vicina. */
    blown: uniform(0),
    center: uniform(new THREE.Vector3()),
    eye: uniform(new THREE.Vector3()),
  };
  const random = randomFrom(4242);
  const [one, two, three] = [0, 1, 2].map(() => perCube(Float32Array.from({ length: count * 4 }, random), 4)) as [
    THREE.InstancedBufferAttribute,
    THREE.InstancedBufferAttribute,
    THREE.InstancedBufferAttribute,
  ];
  const a = attribute<'vec4'>('one', 'vec4');
  const b = attribute<'vec4'>('two', 'vec4');
  const c = attribute<'vec4'>('three', 'vec4');

  const season = select(a.x.lessThan(u.change), u.to, u.from);
  const kind = int(season.add(0.5));
  const perSeason = (values: readonly number[]): FloatNode => uniformArray([...values], 'float').element(kind) as unknown as FloatNode;
  const shades = uniformArray(
    KINDS.flatMap(({ colors }) => Array.from({ length: SHADES }, (_, i) => new THREE.Color(`#${colors[i % colors.length]!}`))),
    'color',
  );
  const isFirefly = step(0.5, season).mul(step(season, 1.5));
  const isNear = step(0.66, a.w);
  const swing = (seed: FloatNode, speed: number): FloatNode => sin(time.mul(speed).mul(seed.mul(0.7).add(0.6)).add(seed.mul(43))) as unknown as FloatNode;

  // ---- lontani: un volume fermo attorno all'isola
  const life = fract(a.y.add(u.fallen.mul(a.z.mul(0.6).add(0.7))));
  const far = vec3(
    fract(b.x.add(u.blown.mul(0.1))).sub(0.5).mul(7.4).add(life.sub(0.5).mul(1.2)).add(swing(b.z as unknown as FloatNode, 0.9).mul(0.2)),
    mix(mix(2.9, -2.6, life), life.mul(1.4).sub(1.15).add(swing(b.w as unknown as FloatNode, 0.5).mul(0.12)), isFirefly),
    b.y.sub(0.5).mul(5.8).add(swing(c.x as unknown as FloatNode, 0.7).mul(0.2)),
  );
  // ---- vicini: la stessa caduta, avvolta attorno all'occhio
  const box = vec3(...NEARBY);
  const drift = vec3(b.x.add(u.blown.mul(0.2)), b.w.sub(u.fallen.mul(a.z.mul(0.5).add(1)).mul(mix(1.6, 0.4, isFirefly))), b.y);
  const near = u.center
    .add(
      fract(drift.sub(u.center.div(box)))
        .sub(0.5)
        .mul(box),
    )
    .add(vec3(swing(b.z as unknown as FloatNode, 0.8), swing(c.x as unknown as FloatNode, 0.6).mul(0.5), swing(c.y as unknown as FloatNode, 0.7)).mul(0.07));
  const edge = abs(fract(drift.sub(u.center.div(box))).sub(0.5)).mul(2);
  const inBox = smoothstep(1, 0.8, edge.x).mul(smoothstep(1, 0.8, edge.y)).mul(smoothstep(1, 0.8, edge.z));

  // Una lucciola spenta si fa piccola: nera, contro le nuvole chiare, sembrerebbe polvere.
  const blink = mix(float(1), smoothstep(-0.2, 0.9, swing(c.w as unknown as FloatNode, 1.5)), isFirefly);
  const spot = mix(far, near, isNear);
  // A un palmo dall'occhio un petalo sarebbe una lastra: più si avvicina, più si fa piccolo.
  const inHand = clamp(distance(spot, u.eye).div(ARM), 0, 1);
  const fade = mix(smoothstep(0, 0.05, life).mul(smoothstep(1, 0.93, life)), inBox, isNear).mul(inHand);
  const size = perSeason(KINDS.map((one) => one.size))
    .mul(c.z.mul(0.5).add(0.75))
    .mul(CELL)
    .mul(mix(1.35, 0.62, isNear))
    .mul(step(c.w, perSeason(KINDS.map((one) => one.share))))
    .mul(fade)
    .mul(blink);
  // Petali e foglie sono piatti, fiocchi e lucciole no.
  const flat = mix(1, 0.24, step(0.5, abs(season.sub(1).mul(season.sub(3)))));
  const spin = vec3(swing(c.y as unknown as FloatNode, 2.1).mul(1.1), c.x.mul(6.28).add(time.mul(c.y.sub(0.5)).mul(2)), swing(c.z as unknown as FloatNode, 1.6).mul(1.1));


  const material = keep(new THREE.MeshBasicNodeMaterial());
  placeCube(material, spot as unknown as Vec3Node, vec3(1, flat, 1).mul(size) as unknown as Vec3Node, (way) => rotate(way, spin) as unknown as Vec3Node);
  const paint = shades.element(kind.mul(SHADES).add(int(b.z.mul(SHADES - 0.01)))) as unknown as Vec3Node;
  // Di notte un petalo chiaro quanto le lanterne sembrerebbe neve.
  const glow = pow(sky.u.air, 1.6);
  material.colorNode = vec4(varying(paint.mul(mix(glow, float(2.6), isFirefly))), 1) as unknown as Vec4Node;
  material.fog = false;
  const flying = new THREE.Mesh(keep(manyCubes(corner(), { one, two, three })), material);
  flying.frustumCulled = false;

  // ---- una manciata di cubi che salta via da un colpo, del colore della stagione
  const burst = { origin: uniform(new THREE.Vector3()), age: uniform(9), power: uniform(0), spread: uniform(0), tone: uniform(new THREE.Color()), isPlain: uniform(0) };
  const chips = keep(new THREE.MeshBasicNodeMaterial());
  const way = vec3(b.x.sub(0.5).mul(2.2), b.y.mul(1.6).add(0.5), b.z.sub(0.5).mul(2.2)).mul(b.w.mul(0.6).add(0.5));
  const scattered = vec3(c.x, c.y.mul(0.5), c.z).sub(vec3(0.5, 0.25, 0.5)).mul(burst.spread);
  // Da un colpo saltano via in fretta; da una chioma scossa scendono piano.
  const isShower = step(0.01, burst.spread);
  const flight = way
    .mul(burst.age)
    .mul(burst.power.mul(0.8).add(0.4))
    .mul(isShower.mul(-0.7).add(1))
    .add(vec3(0, burst.age.mul(burst.age).mul(isShower.mul(1.4).sub(1.9)), 0))
    .add(scattered);
  const chipSpot = burst.origin.add(flight);
  const shrink = smoothstep(LONGEST, 0.35, burst.age)
    .mul(c.x.mul(0.6).add(0.5))
    .mul(CELL * 1.2)
    .mul(clamp(distance(chipSpot, cameraPosition).div(ARM), 0, 1));
  chips.positionNode = chipSpot.add(
    rotate(positionLocal.mul(shrink), vec3(c.y.mul(6).add(burst.age.mul(5)), burst.age.mul(4), 0)) as unknown as Vec3Node,
  ) as unknown as Vec3Node;
  const seasonal = shades.element(
    int(u.to.add(0.5))
      .mul(SHADES)
      .add(int(c.w.mul(SHADES - 0.01))),
  ) as unknown as Vec3Node;
  chips.colorNode = vec4(varying(mix(seasonal, burst.tone.mul(c.w.mul(0.5).add(0.7)), burst.isPlain).mul(sky.u.air)), 1) as unknown as Vec4Node;
  chips.fog = false;
  const [first, second] = [two, three].map((from) => perCube((from.array as Float32Array).slice(0, CHIPS * 4), 4)) as [
    THREE.InstancedBufferAttribute,
    THREE.InstancedBufferAttribute,
  ];
  const handful = keep(manyCubes(new THREE.BoxGeometry(1, 1, 1), { two: first, three: second }));
  const chipMesh = new THREE.Mesh(handful, chips);
  chipMesh.frustumCulled = false;
  chipMesh.visible = false;

  return {
    /** Nelle coordinate dell'isola. */
    flying,
    /** Nelle coordinate del mondo: nasce dove si è colpito. */
    chips: chipMesh,
    turn(from: number, to: number, isStill: boolean): void {
      u.from.value = from;
      u.to.value = to;
      u.change.value = isStill ? 1 : 0;
    },
    /** `spread` in unità: da quanto spazio nascono (0 = tutte dal punto toccato). Con una tinta è una manciata di quel colore, non della stagione. */
    throwChips(at: THREE.Vector3, power: number, spread = 0, tone?: string): void {
      if (tone) burst.tone.value.set(`#${tone}`);
      burst.isPlain.value = tone ? 1 : 0;
      handful.instanceCount = tone ? FEW : CHIPS;
      burst.origin.value.copy(at);
      burst.power.value = power;
      burst.spread.value = spread;
      burst.age.value = 0;
      chipMesh.visible = true;
    },
    /** `eye` nelle coordinate dell'isola. */
    update(dt: number, eye: THREE.Vector3, ahead: THREE.Vector3, wind: number, isStill: boolean): void {
      u.change.value = Math.min(1, u.change.value + dt / 2.2);
      if (!isStill) {
        u.fallen.value += dt * KINDS[Math.round(u.to.value)]!.fall;
        u.blown.value += dt * 0.12 * wind;
      }
      u.eye.value.copy(eye);
      u.center.value.copy(eye).addScaledVector(ahead, NEARBY[2] * 0.42);
      if (!chipMesh.visible) return;
      burst.age.value += dt;
      chipMesh.visible = burst.age.value < LONGEST;
    },
    reset(): void {
      burst.age.value = 9;
      chipMesh.visible = false;
    },
  };
}
