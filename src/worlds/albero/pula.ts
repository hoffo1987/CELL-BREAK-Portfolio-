import * as THREE from 'three/webgpu';
import { attribute, cos, cross, distance, exp, float, Fn, hash, length, mix, normalize, sin, smoothstep, step, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough } from './aria';
import type { Keep } from './posa';
import type { Ground } from './prato';
import { WIND } from './ripresa';

/** La pula che il fronte strappa al prato: corre in testa alla raffica, e in controluce è l'aria stessa che si vede arrivare. */

const STRAWS = 1500;
/** Sbuffi di polvere, larghi e quasi trasparenti. */
const PUFFS = 120;
/** Il pezzo di prato da cui parte, sul set. */
const FIELD = { x: [-6.5, 5.5], z: [-5.5, 6] } as const;
/** Secondi dopo i quali il fronte ha finito il prato e anche l'ultima pagliuzza è posata. */
const OVER = 8.5;

export class Pula {
  readonly mesh: THREE.Mesh;

  constructor(
    private readonly air: Aria,
    ground: Ground,
    keep: Keep,
  ) {
    const geometry = keep(new THREE.InstancedBufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    let seed = 41;
    const random = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    /** Dove parte ognuna, e un numero a caso: negativo per gli sbuffi. */
    const home = new Float32Array((STRAWS + PUFFS) * 4);
    for (let i = 0; i < STRAWS + PUFFS; i++) {
      const x = FIELD.x[0] + random() * (FIELD.x[1] - FIELD.x[0]);
      const z = FIELD.z[0] + random() * (FIELD.z[1] - FIELD.z[0]);
      home.set([x, ground.heightAt(x, z) + 0.1, z, (0.01 + random()) * (i < STRAWS ? 1 : -1)], i * 4);
    }
    geometry.setAttribute('aCasa', new THREE.InstancedBufferAttribute(home, 4));
    geometry.instanceCount = STRAWS + PUFFS;

    const glow = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide };
    const material = keep(new THREE.MeshBasicNodeMaterial(glow));
    const vLight = varying(vec2(0), 'vPula') as unknown as Vec2Node;
    const corner = attribute<'vec3'>('position', 'vec3');
    material.positionNode = Fn(() => {
      const from = attribute<'vec4'>('aCasa', 'vec4') as unknown as Vec4Node;
      const isPuff = step(from.w, 0).toVar();
      const own = (n: number): FloatNode => hash(from.w.abs().mul(7919).add(n * 37.7)) as unknown as FloatNode;
      const t = air.gustAt(from.xz as unknown as Vec2Node).since.sub(own(1).mul(0.4)).max(0).toVar();
      const life = mix(own(2).mul(0.9).add(0.9), own(2).mul(0.7).add(1.3), isPuff).toVar();
      const shown = step(1e-4, t).mul(step(t, life)).toVar();
      // Sale di scatto e poi plana: la spinta del fronte si spegne in un secondo.
      const run = exp(t.mul(-0.9)).oneMinus().mul(own(3).mul(0.7).add(1));
      const lift = exp(t.mul(-2.6)).oneMinus().mul(mix(own(4).pow(2.2).mul(0.62).add(0.05), own(4).mul(0.16).add(0.06), isPuff)).sub(t.mul(t).mul(0.035));
      const curl = t.mul(own(5).mul(5).add(3)).add(own(6).mul(6.28)).toVar();
      const loose = isPuff.oneMinus().mul(0.05).mul(t);
      const spot = from.xyz.add(vec3(run.mul(WIND.x), lift, run.mul(WIND.y))).add(vec3(sin(curl), cos(curl.mul(1.3)), sin(curl.mul(0.8).add(1))).mul(loose)).toVar();
      const away = distance(spot, air.eyeNode).toVar();
      const toEye = air.eyeNode.sub(spot).div(away).toVar();
      // Una pagliuzza si stira nel verso in cui corre, come fa davvero su un fotogramma da un quarantottesimo.
      const heading = normalize(vec3(WIND.x, sin(curl).mul(0.7).add(own(7).sub(0.3)), WIND.y)) as unknown as Vec3Node;
      const across = normalize(cross(heading, toEye)) as unknown as Vec3Node;
      const straw = heading.mul(corner.x.mul(own(8).mul(0.026).add(0.014))).add(across.mul(corner.y.mul(away.mul(0.001).max(0.0028))));
      const side = normalize(cross(vec3(0, 1, 0), toEye)) as unknown as Vec3Node;
      const puff = side.mul(corner.x).add(cross(toEye, side).mul(corner.y).mul(0.55)).mul(own(8).mul(0.35).add(0.3)).mul(t.mul(0.5).add(0.7));
      const fading = smoothstep(0, 0.18, t.div(life)).mul(smoothstep(0.45, 1, t.div(life)).oneMinus());
      const near = smoothstep(mix(0.5, 1.4, isPuff), mix(1.4, 3, isPuff), away);
      vLight.assign(vec2(fading.mul(near).mul(mix(own(9).mul(0.8).add(0.6), 0.04, isPuff)), isPuff));
      return spot.add(mix(straw, puff, isPuff).mul(shown));
    })() as unknown as Vec3Node;
    const soft = float(1).sub(length(varying(corner.xy))).max(0);
    const shape = mix(smoothstep(0, 0.6, soft), soft.mul(soft).mul(soft.mul(-2).add(3)), vLight.y);
    // Paglia, non neve: il blu si perde attraversandola.
    material.colorNode = vec4(air.color.sun.mul(vec3(1.25, 0.86, 0.45)).mul(glowThrough(air, 5).mul(1.9).add(0.08)).mul(shape).mul(vLight.x), 1);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  update(): void {
    this.mesh.visible = this.air.age.value < OVER;
  }
}
