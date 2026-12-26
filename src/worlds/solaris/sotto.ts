import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dot, fract, length, max, mix, mrt, normalize, normalWorld, positionWorld, pow, smoothstep, step, uniformArray, vec3, vec4 } from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node, WorldFrame } from '../../engine/worlds/types';
import { dice, Heap } from './heap';
import { HOT, paint, weave } from './pixel';
import { BRIDGE, onBridge, PIERS, SEA } from './ponte';
import type { Corner, Tools, Touch } from './posto';

/** Sotto il ponte, nella navata fra i due muri di arcate: quarzo cresciuto ai piedi delle pile. Toccato si accende e suona. */

/** Grappoli che si possono suonare, da chi guarda verso il fondo: posto, grandezza, intonazione. */
const CLUSTERS = [
  { s: 10.6, w: -1.05, size: 0.8, rate: 1.12 },
  { s: 8.4, w: 1.15, size: 1, rate: 1 },
  { s: 3.4, w: -1.1, size: 1.15, rate: 0.84 },
  { s: -2.7, w: 1.05, size: 1.3, rate: 0.75 },
  { s: -9.2, w: -0.95, size: 1.5, rate: 0.67 },
] as const;

export class Sotto implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  private readonly glows = CLUSTERS.map(() => new Spring({ stiffness: 26, damping: 7 }, 0));
  /** Un posto in più per il quarzo che non suona, sempre spento. */
  private readonly lit = Array.from({ length: CLUSTERS.length + 1 }, () => new THREE.Vector4());

  constructor(private readonly tools: Tools) {
    const { keep } = tools;
    this.group.add(new THREE.Mesh(keep(crystals()), keep(this.quartz())));
    this.touches = CLUSTERS.map(({ s, w, size, rate }, i) => {
      const [x, , z] = onBridge(s, 0, w);
      const at = new THREE.Vector3(x, SEA + size * 0.9, z);
      return {
        id: `quarzo-${i}`,
        label: 'Suona il quarzo',
        at,
        radius: size * 0.95,
        reach: 24,
        act: () => {
          this.glows[i]!.kick(9);
          tools.emit({ type: 'sfx', id: 'glass_clink', gain: 0.75, rate });
          tools.sparks.spray(at, 12, { kind: 'quartz', speed: 1.3, lift: 2.6, spread: [size * 0.3, size * 0.4, size * 0.3] });
        },
      };
    });
  }

  /** Facce piatte di due colori: lilla dove il sole ci passa attraverso, verde dove resta in ombra. In `aData.y` il grappolo, che si illumina quando suona. */
  private quartz(): THREE.MeshBasicNodeMaterial {
    const { light } = this.tools;
    const data = attribute<'vec3'>('aData', 'vec3') as unknown as Vec3Node;
    const N = normalWorld;
    const view = normalize(cameraPosition.sub(positionWorld));
    const glow = (uniformArray(this.lit, 'vec4').element(data.y.add(0.5).floor().toInt()) as unknown as THREE.Node<'vec4'>).x;
    const edge = pow(max(dot(N, view), 0).oneMinus(), 2);
    // Le punte prendono più luce del piede.
    const rise = smoothstep(SEA - 0.3, SEA + 2.6, positionWorld.y);
    // Il sole viene da nord e li attraversa: accende le facce da quella parte, le altre hanno la luce verde di dentro.
    const sun = max(dot(N, normalize(vec3(0.2, 0.3, -0.9))), 0).mul(light.sun).mul(light.beams().mul(0.5).add(0.62));
    const inner = max(dot(N, normalize(vec3(0.62, 0.36, 0.7))), 0);
    const warm = sun.mul(0.62).add(rise.mul(0.26)).add(edge.mul(0.12)).add(0.16).mul(data.z);
    const cool = inner.mul(0.36).add(rise.mul(0.24)).add(edge.mul(0.16)).add(0.17).mul(light.sun.mul(0.45).add(0.55)).add(glow.mul(0.6)).mul(data.z);
    // Da lontano un grappolo è tre pixel: se restasse verde sembrerebbe un cespuglio.
    const away = length(positionWorld.sub(cameraPosition));
    const isWarm = step(weave(), sun.mul(1.9).sub(0.25).add(smoothstep(27, 36, away)).sub(glow.mul(2)));
    const material = new THREE.MeshBasicNodeMaterial();
    const color = mix(paint('verderame', cool as unknown as FloatNode, 0.4), paint('viola', warm as unknown as FloatNode, 0.4), isWarm);
    material.colorNode = vec4(color.mul(mix(1, HOT, step(0.8, glow))), 1);
    const isNear = step(away, 24);
    material.mrtNode = mrt({ partId: vec4(vec3(fract(data.y.mul(0.37).add(data.z)), 0.7, 0.3).mul(isNear), 1) });
    return material;
  }

  update(frame: WorldFrame): void {
    if (frame.shot('sotto') < 0.02) return;
    this.glows.forEach((glow, i) => {
      this.lit[i]!.x = Math.max(0, glow.step(frame.dt));
    });
  }

  reset(): void {
    this.glows.forEach((glow, i) => {
      glow.snap(0);
      this.lit[i]!.x = 0;
    });
  }
}

/** Un cristallo: prisma a sei facce con la punta storta. */
function crystal(radius: number, height: number, twist: number): THREE.BufferGeometry {
  const geometry = new THREE.LatheGeometry([[radius * 0.7, 0], [radius, height * 0.66], [0, height]].map(([r, y]) => new THREE.Vector2(r, y)), 6).toNonIndexed();
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    if (y > height * 0.9) position.setX(i, radius * 0.35 * Math.sin(twist * 5));
  }
  return geometry.rotateY(twist);
}

function crystals(): THREE.BufferGeometry {
  const heap = new Heap();
  const random = dice(808);
  const cluster = (x: number, z: number, size: number, part: number): void => {
    const count = 6 + Math.floor(random() * 4);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + random();
      const out = i === 0 ? 0 : 0.3 + random() * 0.55;
      const height = size * (i === 0 ? 2.1 : 0.7 + random() * 0.95);
      const geometry = crystal(size * (0.2 + random() * 0.14), height, random() * 6);
      geometry.computeVertexNormals();
      // Ognuno pende verso fuori, da dove è nato.
      const [dx, dz] = [Math.sin(a) * out, Math.cos(a) * out];
      heap.add('viola', geometry, { at: [x + dx * size, SEA - 0.3, z + dz * size], turn: [dz * 0.75, 0, dx * -0.75], part, shade: 0.8 + random() * 0.4 });
    }
  };
  CLUSTERS.forEach(({ s, w, size }, i) => {
    const [x, , z] = onBridge(s, 0, w);
    cluster(x, z, size, i);
  });
  // Quello cresciuto fuori, addosso alle pile, solo da guardare.
  for (const s of PIERS) {
    for (const w of [BRIDGE.side + 0.6, -BRIDGE.side - 0.7]) {
      if (random() < 0.25) continue;
      const [x, , z] = onBridge(s + (random() - 0.5) * 2.4, 0, w);
      cluster(x, z, 0.4 + random() * 0.5, CLUSTERS.length);
    }
  }
  return heap.merge();
}
