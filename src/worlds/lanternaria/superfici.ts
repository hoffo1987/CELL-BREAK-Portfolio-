import {
  cross, dot, float, floor, luminance, max, mix, mx_noise_float, normalView, normalViewGeometry, positionLocal, positionView, positionViewDirection,
  smoothstep, step, texture, uv, vec2, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec2Node, Vec3Node, WorldSurface } from '../../engine/worlds/types';
import { Vec } from './forest';

/** Le superfici stampate dell'oggetto, con la materia che hanno qui: vetro affumicato, osso inciso, ottone. */

/** Quanto le cifre del dado sono più piccole che nella base: là devono leggersi da lontano, qui toccherebbero gli spigoli. */
const SHRINK = 1.34;
/** Nella stampa ogni faccia sta in un riquadro, con la punta in alto: quanto dista uno spigolo dal centro, in riquadri. */
const REACH = 0.2185;
/** Versi, sulla faccia, verso i tre spigoli. */
const SIDES = [[0, -1], [Math.sqrt(3) / 2, 0.5], [-Math.sqrt(3) / 2, 0.5]] as const;

function glass(map: THREE.Texture): THREE.NodeMaterial {
  const pane = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.12, metalness: 0 });
  const rim = normalView.dot(positionViewDirection).abs().oneMinus();
  pane.colorNode = vec4(Vec('#22304A'), 1);
  pane.opacityNode = texture(map).r.mul(0.35).add(0.05).add(rim.mul(rim).mul(0.3)) as unknown as FloatNode;
  return pane;
}

/**
 * Il dado d'osso. La geometria ha gli spigoli vivi: qui si arrotondano piegando la normale vicino al bordo di ogni faccia,
 * così prendono la luce come quelli di un dado vero, consumato dalle mani.
 */
function bone(map: THREE.Texture): THREE.NodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const grid = vec2(5, 4);
  const cell = floor(uv().mul(grid));
  const at = uv().mul(grid).sub(cell).sub(0.5) as unknown as Vec2Node;
  const reaches = SIDES.map(([x, y]) => dot(at, vec2(x, y)));
  const nearest = max(reaches[0]!, max(reaches[1]!, reaches[2]!));
  /** 0 in mezzo alla faccia, 1 sullo spigolo. */
  const edge = nearest.div(REACH);
  /** Il verso dello spigolo più vicino, l'unico che resta della somma. */
  const [toDown, toRight, toLeft] = SIDES.map(([x, y], i) => vec2(x, y).mul(step(nearest, reaches[i]!)));
  const toEdge = toDown!.add(toRight!).add(toLeft!);
  // Gli assi della faccia visti dalla camera, dalle derivate: la geometria non li ha.
  const [px, py] = [positionView.dFdx(), positionView.dFdy()];
  const [tx, ty] = [at.dFdx(), at.dFdy()];
  const [ax, ay] = [cross(py, normalViewGeometry), cross(normalViewGeometry, px)];
  const across = ax.mul(tx.x).add(ay.mul(ty.x));
  const along = ax.mul(tx.y).add(ay.mul(ty.y));
  const outward = across.mul(toEdge.x).add(along.mul(toEdge.y));
  const round = smoothstep(0.9, 1, edge);
  const bent = outward.div(max(outward.length(), 1e-9)).mul(round.mul(round).mul(0.62));
  material.normalNode = normalViewGeometry.add(bent).normalize() as unknown as Vec3Node;

  const print = texture(map, cell.add(at.mul(SHRINK).clamp(-0.48, 0.48)).add(0.5).div(grid));
  const ink = smoothstep(0.62, 0.24, luminance(print.rgb));
  // Venature e puntini dell'osso; verso gli spigoli è più chiaro e più liscio, dove le dita lo hanno consumato.
  const vein = mx_noise_float(positionLocal.mul(vec3(9, 34, 9))).mul(0.5).add(0.5);
  const pits = smoothstep(0.62, 0.8, mx_noise_float(positionLocal.mul(120)).mul(0.5).add(0.5));
  const ivory = mix(Vec('#CDB98A'), Vec('#F2E5C4'), vein.mul(0.55).add(edge.mul(edge).mul(0.5)).clamp(0, 1)).mul(pits.mul(0.16).oneMinus());
  material.colorNode = vec4(mix(ivory, Vec('#1A1712'), ink), 1);
  material.roughnessNode = mix(mix(float(0.42), 0.26, round), 0.7, ink) as unknown as FloatNode;
  return material;
}

export function surfaceOf({ map, boost }: WorldSurface): THREE.NodeMaterial {
  if (boost === 3) return glass(map);
  if (boost === 2) return bone(map);
  const plate = new THREE.MeshStandardNodeMaterial({ roughness: 0.4, metalness: 0.15 });
  plate.colorNode = vec4(texture(map).rgb, 1);
  return plate;
}
