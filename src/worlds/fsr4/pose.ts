import * as THREE from 'three/webgpu';
import type { Kit, Take } from './kit';

/** Mezzo campo visivo a riposo, come tangente. */
export const REST_TAN = Math.tan((19 * Math.PI) / 180);
/** Quanto la camera si avvicina o si allontana perché, cambiando campo visivo, le cose restino grandi uguali. */
export const lensOf = (fov: number): number => REST_TAN / Math.tan((fov * Math.PI) / 360);

const turn = new THREE.Euler();

/** L'impaginazione su cui le inquadrature sono composte, 1600 per 900 con la scheda a destra: distanza di riposo e quanto la camera sta di lato. */
const DRAFT = { base: 7.1, aside: { x: 0.2351, y: -0.0086 } };
/** Oltre questo campo visivo, o con lo sguardo più di lato di così, si vedrebbe solo la prospettiva: piuttosto si sta un po' più lontani. */
const LIMIT = { lens: 0.24, aslant: 1.25 };

/**
 * La stessa inquadratura con un'altra impaginazione: stesso punto di vista, stesse cose nello spazio libero.
 * In verticale la camera starebbe due volte più lontana e più in basso, dentro la collina: qui resta dov'era, e a cambiare sono campo visivo e verso.
 */
export function framed(kit: Kit, take: Take): Take {
  const from = new THREE.Vector3();
  const pose = { orbit: 0, elevation: 0, lens: 1 };
  const solve = (): typeof pose => {
    const { base, aside } = kit;
    const { orbit = 0, elevation = 0, roll = 0, fov = 38 } = take;
    // Da dove guarda, rispetto al punto guardato e con la distanza come unità.
    from.set(DRAFT.aside.x, DRAFT.aside.y, lensOf(fov)).applyEuler(turn.set(-elevation, orbit, roll, 'YXZ'));
    const side = aside.x * Math.cos(roll) - aside.y * Math.sin(roll);
    const rise = aside.x * Math.sin(roll) + aside.y * Math.cos(roll);
    const away = Math.hypot(side, rise);
    const lens = Math.max(LIMIT.lens, away * LIMIT.aslant, Math.sqrt(Math.max(0, from.lengthSq() * (DRAFT.base / base) ** 2 - away * away)));
    // Prima si alza lo sguardo fino all'altezza giusta, poi si gira attorno.
    const { x, y, z } = from.setLength(Math.hypot(away, lens));
    const tilt = Math.asin(THREE.MathUtils.clamp(y / Math.hypot(rise, lens), -1, 1)) - Math.atan2(rise, lens);
    pose.lens = lens;
    pose.elevation = tilt;
    pose.orbit = Math.atan2(x, z) - Math.atan2(side, lens * Math.cos(tilt) - rise * Math.sin(tilt));
    return pose;
  };
  return {
    ...take,
    get look() {
      return take.look ?? [0, 0, 0];
    },
    get distance() {
      return take.distance ?? 1;
    },
    get fov() {
      return (Math.atan(REST_TAN / solve().lens) * 360) / Math.PI;
    },
    get orbit() {
      return solve().orbit;
    },
    get elevation() {
      return solve().elevation;
    },
  };
}

/** Dove arriva la camera di un'inquadratura con l'impaginazione di adesso: lo stesso conto del motore, fatto prima di arrivarci. */
export function eyeOf({ aside, base }: Kit, { look = [0, 0, 0], distance = 1, orbit = 0, elevation = 0, roll = 0, fov = 38 }: Take, out: THREE.Vector3): THREE.Vector3 {
  const reach = base * distance;
  out.set(aside.x * reach, aside.y * reach, reach * lensOf(fov)).applyEuler(turn.set(-elevation, orbit, roll, 'YXZ'));
  return out.set(out.x + look[0], out.y + look[1], out.z + look[2]);
}
