import * as THREE from 'three/webgpu';
import { abs, attribute, clamp, cos, float, floor, int, max, min, mix, sign, sin, uniform, uniformArray, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { corner, CubeList, placeCube, type Turn } from './cubes';
import { CELL } from './grid';
import type { Sky } from './sky';

/** Le gru: cinque in formazione. Girano larghe attorno all'isola, e sopra le carpe di stoffa stanno controvento, quasi ferme. */

const FLOCK = [
  { back: 0, side: 0 },
  { back: 0.13, side: -0.3 },
  { back: 0.14, side: 0.3 },
  { back: 0.27, side: -0.6 },
  { back: 0.28, side: 0.62 },
] as const;
const SPAN = 9;
/** Il lato di un loro cubo, in unità, e quanto stanno inclinate in virata, in radianti. */
const SIZE = CELL * 1.12;
const BANK = 0.34;

function carve(): CubeList {
  const cubes = new CubeList();
  const [white, black, red] = ['fbfaf6', '1d1e26', 'dc3a2c'];
  FLOCK.forEach((_, bird) => {
    const add = (x: number, y: number, z: number, hex: string, size = 1): void => cubes.add(x, y, z, hex, bird, size);
    for (let x = -3; x <= 3; x++) for (const z of [-0.5, 0.5]) for (const y of [0, 1]) if (!(y === 1 && x === 3)) add(x, y, z, white);
    // Collo lungo in avanti, testa con la macchia rossa, becco.
    for (let i = 0; i < 5; i++) add(4 + i, 0.6 + i * 0.12, 0, i < 3 ? white : black, 0.92);
    add(9, 1.3, 0, white, 1.1);
    add(9.1, 2, 0, red, 0.86);
    add(10, 1.1, 0, 'b8a878', 0.7);
    for (const z of [-0.6, 0.6]) add(-4, 0.4, z, black);
    for (let i = 0; i < 9; i++) for (const z of [-0.35, 0.35]) add(-4.5 - i * 0.5, -0.1 - i * 0.03, z, black, 0.5);
    // Le ali: bianche, con le remiganti nere in punta e sul bordo dietro.
    for (const side of [-1, 1])
      for (let u = 1; u <= SPAN; u++) {
        const chord = u < 4 ? 4 : u < 7 ? 3 : 2;
        for (let k = 0; k < chord; k++) add(1.6 - k - Math.max(0, u - 4) * 0.42, 1, side * (u + 0.5), u >= 7 || (k === chord - 1 && u < 7) ? black : white, 0.98);
      }
  });
  return cubes;
}

export function createCranes(sky: Sky, time: FloatNode, keep: <T extends { dispose(): void }>(thing: T) => T) {
  /** Di ogni gru: posto e direzione. */
  const places = FLOCK.map(() => new THREE.Vector4());
  const beat = uniform(1);
  /** Quanto sono inclinate in virata, in radianti: controvento stanno in piano. */
  const bank = uniform(BANK);
  const at = attribute<'vec4'>('at', 'vec4');
  const paint = attribute<'vec4'>('paint', 'vec4');
  const who = floor(paint.w.add(0.5));
  const place = uniformArray(places, 'vec4').element(int(who)) as unknown as Vec4Node;
  // Ognuna batte un po' dopo quella che ha davanti.
  const phase = time.mul(4.4).sub(who.mul(0.85));
  const flap = sin(phase).mul(beat);
  const out = max(abs(at.z).sub(1), 0);
  const isWing = clamp(out.mul(4), 0, 1);
  // Due ossa: la punta arriva sempre dopo.
  const inner = flap.mul(0.42).add(0.12);
  const outer = inner.add(sin(phase.sub(0.9)).mul(beat).mul(0.34)).sub(0.1);
  const [near, far] = [min(out, 4), max(out.sub(4), 0)];
  const wing = vec3(at.x, at.y.add(sin(inner).mul(near)).add(sin(outer).mul(far)), sign(at.z).mul(cos(inner).mul(near).add(cos(outer).mul(far)).add(1)));
  const bone = mix(vec3(at.x, at.y.sub(flap.mul(0.35)), at.z), wing, isWing) as unknown as Vec3Node;
  // Prima si inclina in virata, poi si gira nella direzione del volo.
  const [cr, sr, cy, sy] = [cos(bank), sin(bank), cos(place.w), sin(place.w)];
  const flown: Turn = (way) => {
    const [up, side] = [way.y.mul(cr).sub(way.z.mul(sr)), way.y.mul(sr).add(way.z.mul(cr))];
    return vec3(way.x.mul(cy).sub(side.mul(sy)), up, way.x.mul(sy).add(side.mul(cy))) as unknown as Vec3Node;
  };
  const material = keep(new THREE.MeshLambertNodeMaterial());
  placeCube(material, place.xyz.add(flown(bone).mul(SIZE)) as unknown as Vec3Node, at.w.mul(SIZE) as unknown as FloatNode, flown);
  material.colorNode = vec4(varying(paint.rgb), 1) as unknown as Vec4Node;
  material.emissiveNode = varying(paint.rgb).mul(sky.u.air).mul(float(0.3)) as unknown as Vec3Node;
  const mesh = new THREE.Mesh(keep(carve().geometry({}, corner())), material);
  mesh.frustumCulled = false;

  const [here, way] = [new THREE.Vector3(), new THREE.Vector3()];
  let lead = 3.9;

  return {
    mesh,
    /**
     * Tutto da 0 a 1: `upwind` è quanto stanno sopra le carpe di stoffa, `call` quanto rispondono a chi le indica, `swell` la folata.
     * Con `dt` zero ci arrivano di colpo.
     */
    update(dt: number, now: number, upwind: number, call: number, swell: number): void {
      lead += dt * 0.16;
      // Tengono il posto contro il vento: vanno avanti piano, chi le chiama le fa remare, la folata le porta indietro.
      const gained = Math.sin(now * 0.31) * 0.14 + call * 0.12 - swell * 0.34;
      for (let i = 0; i < FLOCK.length; i++) {
        const { back, side } = FLOCK[i]!;
        circle(lead - back, side, here);
        circle(lead - back + 0.03, side, way).sub(here).setY(0).normalize();
        const behind = gained - back * UPWIND.back;
        here.x += (UPWIND.x + AHEAD.x * behind - AHEAD.z * side * UPWIND.spread - here.x) * upwind;
        here.y += (UPWIND.y + back * UPWIND.rise + side * UPWIND.lower - here.y) * upwind + Math.sin(now * 0.9 + i) * 0.03;
        here.z += (UPWIND.z + AHEAD.z * behind + AHEAD.x * side * UPWIND.spread - here.z) * upwind;
        way.lerp(AHEAD, upwind);
        const place = places[i]!;
        const off = Math.atan2(way.z, way.x) - place.w;
        // Passando dal giro alla formazione si voltano, non scattano.
        place.set(here.x, here.y, here.z, place.w + Math.atan2(Math.sin(off), Math.cos(off)) * (dt > 0 ? Math.min(1, dt * 4) : 1));
      }
      bank.value = BANK * (1 - upwind);
      // Planano per un po', poi ripartono.
      beat.value = 0.25 + 0.75 * Math.min(1, Math.max(0, Math.sin(now * 0.55) * 1.6 + 0.9) + call + swell);
    },
  };
}

/** Il giro largo attorno all'isola: raggi, quota, e di quanto si alza il lato verso chi guarda, così passano nel cielo e non davanti ai tetti. */
const WIDE = { rx: 3.15, rz: 2.75, y: 1.5, tilt: 0.62 };
/**
 * Controvento: dove sta la prima, quanto sono rade per lungo e di lato, quanto sale chi sta dietro e quanto scende il braccio della V più
 * vicino a chi guarda (da sotto sembrerebbe altissimo). Volano verso la bocca delle carpe, un poco incontro alla camera.
 */
const UPWIND = { x: 0.5, y: 1.52, z: -1.79, back: 3.2, spread: 0.95, rise: 0.62, lower: 0.26 };
const AHEAD = new THREE.Vector3(-0.9, 0, 0.436);

const circle = (a: number, side: number, to: THREE.Vector3): THREE.Vector3 =>
  to.set(Math.cos(a) * (WIDE.rx + side), WIDE.y + Math.sin(a) * WIDE.tilt + Math.sin(a * 2 + 0.4) * 0.2, Math.sin(a) * (WIDE.rz + side));
