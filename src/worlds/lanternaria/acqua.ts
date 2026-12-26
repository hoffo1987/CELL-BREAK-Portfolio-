import {
  attribute, cameraPosition, cross, dot, exp, length, mix, mx_noise_float, normalize, positionLocal, positionWorld, reflect, smoothstep,
  transformNormalToView, uv, varying, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { Vec } from './forest';
import { FIRE, GROUND, outOf, POND, STREAM } from './pianta';
import { shore } from './villaggio';

/**
 * L'acqua del tavolo: il ruscello, lo stagno e il filo che cade dal beccuccio nel bordo.
 * Fuoco e lanterna ci si specchiano davvero: per ogni punto si calcola quanto il raggio riflesso passa vicino alla luce.
 */

export interface Water {
  group: THREE.Group;
  dispose(): void;
}

const LEVEL = 0.0085;

export function buildWater(time: FloatNode, lit: FloatNode, lampAt: Vec3Node, fire: FloatNode): Water {
  const group = new THREE.Group();
  // Il lustro delle luci è tenuto basso: a piena forza, vista controluna, l'acqua sarebbe una lastra bianca.
  const sheet = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.16, metalness: 0, specularIntensity: 0.08 });
  /** Quanto si è lungo la corrente, e quanto vicini alla riva. */
  const flow = varying(attribute<'vec2'>('uv', 'vec2'));
  const at = positionLocal;
  const drift = time.mul(0.35);
  const wave = (scale: number, speed: number): FloatNode =>
    mx_noise_float(vec3(at.x.mul(scale), at.z.mul(scale).sub(flow.x.mul(3).mul(drift)), time.mul(speed))) as unknown as FloatNode;
  const bend = vec3(wave(26, 0.5).mul(0.085).add(wave(70, 0.8).mul(0.05)), 1, wave(31, 0.45).mul(0.085).add(wave(64, 0.9).mul(0.05)));
  const normal = normalize(bend) as unknown as Vec3Node;
  sheet.normalNode = transformNormalToView(normal);
  const edge = smoothstep(0.72, 1, flow.y);
  sheet.colorNode = vec4(mix(Vec('#0C2A33'), Vec('#2E5D56'), edge.mul(0.8)), 1);

  // La luce riflessa: distanza fra il raggio che rimbalza e la fiamma.
  const ray = reflect(normalize(positionWorld.sub(cameraPosition)), normal);
  const glint = (source: Vec3Node, size: number): FloatNode => {
    const to = source.sub(positionWorld);
    const away = length(cross(ray, to));
    return exp(away.mul(away).negate().div(size * size)).mul(smoothstep(0, 0.02, dot(ray, to))) as unknown as FloatNode;
  };
  const fireAt = vec3(FIRE.x, GROUND + 0.075, FIRE.z) as unknown as Vec3Node;
  const foam = smoothstep(0.86, 1, flow.y).mul(mx_noise_float(vec3(at.x.mul(60), at.z.mul(60), time.mul(0.8))).add(0.2).clamp(0, 1)).mul(0.1);
  sheet.emissiveNode = Vec('#FF9A45').mul(glint(fireAt, 0.05)).mul(fire).mul(3.2)
    .add(Vec('#FFC98A').mul(glint(lampAt, 0.2)).mul(lit).mul(2.2))
    .add(Vec('#B9CBE8').mul(foam)) as unknown as Vec3Node;
  const pool = new THREE.Mesh(waterShape(), sheet);
  pool.receiveShadow = true;

  // Il filo d'acqua: esce piano dal beccuccio, poi cade e si sfilaccia.
  const thread = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const down = uv().y;
  const across = uv().x.sub(0.5).abs().mul(2);
  const strands = mx_noise_float(vec3(uv().x.mul(9), down.mul(7).sub(time.mul(2.6)), time.mul(0.2))).mul(0.5).add(0.5);
  const body = smoothstep(1, 0.35, across.add(down.mul(0.35).mul(strands))).mul(mix(0.55, 1, strands)).mul(smoothstep(1, 0.25, down));
  thread.colorNode = vec4(mix(Vec('#7FA6CF'), Vec('#FFD9A6'), lit.mul(smoothstep(0.35, 0, down)).mul(0.6)).mul(mix(0.35, 0.8, strands)), 1);
  thread.opacityNode = body.mul(0.7) as unknown as FloatNode;
  const fall = new THREE.Mesh(fallShape(), thread);
  group.add(pool, fall);

  return {
    group,
    dispose() {
      sheet.dispose();
      thread.dispose();
      pool.geometry.dispose();
      fall.geometry.dispose();
    },
  };
}

/** Stagno a ventaglio più nastro del ruscello. uv: corrente, vicinanza alla riva. */
function waterShape(): THREE.BufferGeometry {
  const position: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const SIDES = 48;
  const RINGS = 5;
  for (let ring = 0; ring <= RINGS; ring++) {
    for (let i = 0; i < SIDES; i++) {
      const a = (i / SIDES) * Math.PI * 2;
      const r = ring / RINGS;
      const [x, z] = outOf(POND, Math.cos(a) * POND.half[0] * shore(a) * r, Math.sin(a) * POND.half[1] * shore(a) * r);
      position.push(x, LEVEL, z);
      uvs.push(0.1, r);
      if (ring === RINGS) continue;
      const [p, q] = [ring * SIDES + i, ring * SIDES + ((i + 1) % SIDES)];
      index.push(p, q, p + SIDES, q, q + SIDES, p + SIDES);
    }
  }
  const path = new THREE.CatmullRomCurve3(STREAM.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const STEPS = 26;
  const start = position.length / 3;
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    path.getPointAt(t, point);
    path.getTangentAt(t, tangent);
    const wide = 0.028 + t * 0.012 + Math.sin(i * 1.7) * 0.004;
    for (const side of [-1, 0, 1]) {
      position.push(point.x + tangent.z * wide * side, LEVEL - 0.0008, point.z - tangent.x * wide * side);
      uvs.push(1, Math.abs(side));
    }
    if (i === STEPS) continue;
    const row = start + i * 3;
    for (const k of [0, 1]) index.push(row + k, row + k + 3, row + k + 1, row + k + 1, row + k + 3, row + k + 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Dove l'acqua scavalca il bordo: raggio a cui esce dal beccuccio. */
const SPOUT = 1.965;

function fallShape(): THREE.BufferGeometry {
  const position: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const [ox, oz] = [Math.sin(POND.turn), Math.cos(POND.turn)];
  // Prima il tratto piano nel beccuccio, poi la caduta.
  const line: [number, number][] = [[1.6, LEVEL], [1.72, LEVEL], [1.86, 0.004], [1.94, -0.001]];
  for (let i = 0; i <= 14; i++) {
    const t = (i / 14) * 0.62;
    line.push([SPOUT + t * 0.16, -0.008 - t * t * 3.2]);
  }
  line.forEach(([r, y], i) => {
    const wide = i < 4 ? 0.024 : 0.022 + (i / line.length) * 0.02;
    for (const side of [-1, 1]) {
      position.push(ox * r + oz * wide * side, y, oz * r - ox * wide * side);
      uvs.push(side * 0.5 + 0.5, i < 4 ? 0 : (i - 3) / (line.length - 4));
    }
    if (i > 0) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
