import * as THREE from 'three/webgpu';
import {
  abs, dot, float, fract, hash, instanceIndex, length, mix, mx_noise_float, normalView, positionLocal, positionViewDirection,
  pow, sin, smoothstep, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { beamGeometry, LENS } from './booth';
import { linear } from './film';

/** Dove sta la polvere quando si guarda il leggio: attorno all'oggetto, nella luce del telo. */
const AROUND = { at: new THREE.Vector3(0, 1.7, -3), size: new THREE.Vector3(9, 4.6, 10) };
/** Volume di polvere davanti alla camera quando si va in giro per la sala. */
const ALOFT = new THREE.Vector3(9, 6, 8);

/** L'aria della sala: il fascio del proiettore che passa sopra le teste, e la polvere che ci nuota dentro. */
export class Air {
  readonly beam: THREE.Mesh;
  readonly dust: THREE.Sprite;
  /** Quanto si è vicini alla cabina: lì il fascio si vede nascere. */
  private readonly near = uniform(0);
  private readonly home = uniform(AROUND.at.clone());
  private readonly size = uniform(AROUND.size.clone());
  /** La polvere si spegne, cambia posto con la camera, si riaccende. */
  private readonly veil = uniform(1);
  private readonly trash: { dispose(): void }[] = [];

  constructor(time: FloatNode, rec: FloatNode, arc: FloatNode, isCalm: boolean) {
    const haze = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const facing = abs(dot(normalView, positionViewDirection));
    const p = positionLocal;
    const run = float(LENS.z + 0.4).sub(p.z);
    // Nel fascio passano le figure del film: chiari e scuri che partono tutti dalla lente e si muovono con loro.
    const aim = p.xy.sub(vec2(LENS.x, LENS.y)).div(run);
    const rays = mx_noise_float(vec3(aim.mul(34), time.mul(0.42))).mul(0.55).add(0.8);
    const smoke = mx_noise_float(vec3(p.xy.mul(0.7), p.z.mul(0.16).add(time.mul(0.1)))).mul(0.35).add(0.75);
    const overhead = pow(facing, 2.2).mul(smoothstep(12, -6, p.z)).mul(mix(0.085, 0.03, rec));
    const born = pow(facing, 1.15).mul(smoothstep(26, 0, run).mul(0.62).add(0.06)).mul(this.near);
    haze.colorNode = vec4(mix(linear('#F2C48C'), linear('#A9C4C8'), 0.35).mul(smoke).mul(rays).mul(overhead.add(born)).mul(arc), 1);
    const cone = beamGeometry();
    this.beam = new THREE.Mesh(cone, haze);
    this.beam.renderOrder = 5;

    const motes = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(7.13).add(n * 91.7)) as unknown as FloatNode;
    const wander = (n: number): FloatNode => sin(time.mul(seed(n).mul(0.16).add(0.05)).add(seed(n + 1).mul(6.28))) as unknown as FloatNode;
    const spread = vec3(seed(1).sub(0.5).add(wander(4).mul(0.05)), fract(seed(2).add(time.mul(0.006))).sub(0.5).add(wander(6).mul(0.04)), seed(3).sub(0.5));
    motes.positionNode = spread.mul(this.size).add(this.home) as unknown as Vec3Node;
    motes.scaleNode = seed(8).mul(seed(9)).mul(0.028).add(0.008);
    const speck = smoothstep(0.5, 0, length(uv().sub(0.5))).mul(wander(10).mul(0.5).add(0.6));
    motes.colorNode = vec4(linear('#FFDDAE').mul(speck).mul(0.5).mul(mix(float(1), float(0.35), rec)).mul(this.veil), 1);
    this.dust = new THREE.Sprite(motes);
    this.dust.count = isCalm ? 60 : 150;
    this.dust.frustumCulled = false;
    this.trash.push(haze, cone, motes);
  }

  /** `aloft`: il punto davanti alla camera quando si è in giro per la sala, `null` se si sta al leggio. */
  update(dt: number, atBooth: number, aloft: THREE.Vector3 | null): void {
    this.near.value = atBooth;
    const goal = aloft ?? AROUND.at;
    const isHome = this.home.value.distanceToSquared(goal) < 0.01;
    this.veil.value += ((isHome ? 1 : 0) - this.veil.value) * Math.min(1, dt * (isHome ? 1.6 : 7));
    if (isHome || this.veil.value > 0.03) return;
    this.home.value.copy(goal);
    this.size.value.copy(aloft ? ALOFT : AROUND.size);
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}
