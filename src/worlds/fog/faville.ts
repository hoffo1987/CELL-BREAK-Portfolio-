import * as THREE from 'three/webgpu';
import { exp, float, hash, instanceIndex, mix, sin, smoothstep, step, uniform, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Aria, Tieni } from './aria';

const QUANTE = 34;
const DURA = 1.9;

/** Scintille da un fuoco attizzato o dal Faro che prende: quadratini, come la cenere. Una manciata sola, che si riusa. */
export class Faville {
  readonly mesh: THREE.Sprite;
  private readonly da = uniform(new THREE.Vector3());
  private readonly eta = uniform(DURA);
  private readonly tinta = uniform(new THREE.Color());

  constructor(aria: Aria, tieni: Tieni) {
    const materiale = tieni(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
    const { eta } = this;
    const caso = (n: number): FloatNode => hash(float(instanceIndex).mul(5.13).add(n * 31.7)) as unknown as FloatNode;
    // Schizzano in fuori, l'aria le frena, il caldo le tira su; poi ballano e si spengono, ognuna a suo tempo.
    const giro = caso(1).mul(6.283);
    const slancio = exp(eta.mul(-3.1)).oneMinus();
    const fuori = caso(2).mul(1.1).add(0.25).mul(slancio);
    const ballo = sin(eta.mul(caso(3).mul(5).add(3)).add(giro)).mul(eta).mul(0.16);
    const su = caso(4).mul(1.7).add(0.5).mul(slancio).add(eta.mul(caso(5).mul(0.7).add(0.15)));
    materiale.positionNode = this.da.add(vec3(sin(giro).mul(fuori).add(ballo), su, sin(giro.add(1.571)).mul(fuori))) as unknown as Vec3Node;
    const vita = smoothstep(caso(6).mul(0.5).add(0.5).mul(DURA), 0, eta);
    materiale.scaleNode = caso(7).mul(caso(7)).mul(0.07).add(0.035).mul(step(0.12, vita));
    materiale.colorNode = vec4(mix(this.tinta, vec3(1, 0.94, 0.86), smoothstep(0.6, 1, vita)).mul(vita.mul(2.4).add(0.3)), 1);
    materiale.outputNode = aria.nebbia;
    this.mesh = new THREE.Sprite(materiale);
    this.mesh.count = QUANTE;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** `dove` in blocchi. */
  schizza(dove: THREE.Vector3, tinta: string): void {
    this.da.value.copy(dove);
    this.tinta.value.set(tinta);
    this.eta.value = 0;
  }

  update(dt: number): void {
    this.eta.value = Math.min(DURA, this.eta.value + dt);
    this.mesh.visible = this.eta.value < DURA;
  }
}
