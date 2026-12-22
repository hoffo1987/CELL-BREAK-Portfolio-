import * as THREE from 'three/webgpu';
import {
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  float,
  Fn,
  fract,
  hash,
  If,
  instancedArray,
  instanceIndex,
  max,
  mix,
  mrt,
  normalize,
  positionGeometry,
  select,
  sin,
  sqrt,
  step,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { CelMaterials } from './celPipeline';
import { slotIndex } from './palette';

/**
 * Scintille da impatto e speedline.
 * WebGPU: 2048 particelle in compute shader, anello di emissione su storage buffer.
 * WebGL2: 192 istanze aggiornate dalla CPU, senza allocazioni per frame.
 */

const GPU_COUNT = 2048;
const CPU_COUNT = 192;
/** Vita massima in secondi: oltre, il sistema si spegne e non costa nulla. */
const MAX_LIFE = 0.62;
/** Una scintilla su cinque è una speedline: sottile, lunga e più veloce. */
const LINE_SHARE = 0.2;
const DRAG = 5.2;
const GRAVITY = -2.6;

export interface ParticleSystem {
  readonly object: THREE.Object3D;
  /** Particelle utilizzabili con il budget attuale. */
  readonly count: number;
  burst(origin: THREE.Vector3, strength: number): void;
  setColors(materials: CelMaterials): void;
  /** 0-1: densità delle emissioni quando il sistema è sotto carico. */
  setBudget(scale: number): void;
  update(dt: number, time: number): void;
  dispose(): void;
}

/** Rombo allungato: la punta avanti è più lunga della coda. */
function sparkGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0.62, 0, 0, 0, 0.5, 0, -1, 0, 0, 0.62, 0, 0, -1, 0, 0, 0, -0.5, 0], 3),
  );
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: 6 }, () => [0, 0, 1]).flat(), 3));
  return geometry;
}

export function createParticles(renderer: THREE.WebGPURenderer, isWebGPU: boolean): ParticleSystem {
  if (isWebGPU) {
    try {
      return new GpuParticles(renderer);
    } catch (error) {
      console.warn('[cell-break] particelle compute non disponibili, uso le istanze CPU', error);
    }
  }
  return new CpuParticles();
}

// ------------------------------------------------------------------ WebGPU

class GpuParticles implements ParticleSystem {
  readonly object: THREE.Mesh;
  private budget = 1;
  private idle = MAX_LIFE;
  private cursor = 0;
  private readonly uOrigin = uniform(new THREE.Vector3());
  private readonly uDt = uniform(0);
  private readonly uStart = uniform(0, 'uint');
  private readonly uCount = uniform(0, 'uint');
  private readonly uStrength = uniform(1);
  private readonly uSeed = uniform(0);
  private readonly colors = [uniform(new THREE.Vector3(1, 1, 1)), uniform(new THREE.Vector3(1, 1, 1)), uniform(new THREE.Vector3(1, 1, 1))] as const;
  private readonly spawn: THREE.ComputeNode;
  private readonly advance: THREE.ComputeNode;
  private readonly material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });

  constructor(private readonly renderer: THREE.WebGPURenderer) {
    // xyz + vita residua (0 = spenta); xyz + taglia (negativa = speedline).
    const place = instancedArray(GPU_COUNT, 'vec4');
    const motion = instancedArray(GPU_COUNT, 'vec4');

    this.spawn = Fn(() => {
      const slot = instanceIndex.add(uint(GPU_COUNT)).sub(this.uStart).mod(uint(GPU_COUNT));
      If(slot.lessThan(this.uCount), () => {
        const rnd = (n: number) => hash(float(instanceIndex).add(this.uSeed.mul(n * 17.31 + 3.7)).add(n * 101.3));
        const angle = rnd(1).mul(Math.PI * 2);
        const isLine = step(1 - LINE_SHARE, rnd(2));
        // Ventaglio schiacciato verso lo schermo: si legge come un'esplosione disegnata.
        const dir = normalize(vec3(cos(angle), sin(angle), rnd(3).mul(0.7).sub(0.15)));
        const speed = mix(3, 11, sqrt(rnd(4))).mul(mix(0.55, 1.1, this.uStrength)).mul(mix(1, 1.45, isLine));
        const size = mix(0.045, 0.15, rnd(5).mul(rnd(5))).mul(mix(0.8, 1.25, this.uStrength));
        const life = mix(0.24, MAX_LIFE, rnd(6)).mul(mix(1, 0.55, isLine));
        place.element(instanceIndex).assign(vec4(this.uOrigin.add(dir.mul(0.25)), life));
        motion.element(instanceIndex).assign(vec4(dir.mul(speed), mix(size, size.negate(), isLine)));
      });
    })().compute(GPU_COUNT);

    this.advance = Fn(() => {
      const p = place.element(instanceIndex);
      const m = motion.element(instanceIndex);
      const drag = max(float(1).sub(this.uDt.mul(DRAG)), 0);
      const velocity = m.xyz.mul(drag).add(vec3(0, GRAVITY, 0).mul(this.uDt));
      m.assign(vec4(velocity, m.w));
      p.assign(vec4(p.xyz.add(velocity.mul(this.uDt)), max(p.w.sub(this.uDt), 0)));
    })().compute(GPU_COUNT);

    const p = place.element(instanceIndex);
    const m = motion.element(instanceIndex);
    const center = cameraViewMatrix.mul(vec4(p.xyz, 1));
    const heading = cameraViewMatrix.mul(vec4(m.xyz, 0)).xy;
    const speed = max(heading.length(), 0.001);
    const along = heading.div(speed);
    const across = vec2(along.y.negate(), along.x);
    const isLine = m.w.lessThan(0);
    // La taglia cala a gradini, non in dissolvenza.
    const fade = p.w.div(0.2).mul(3).ceil().div(3).clamp(0, 1);
    const size = m.w.abs().mul(fade);
    const length = size.mul(select(isLine, float(2.4).add(speed.mul(0.62)), float(1).add(speed.mul(0.2))));
    const width = size.mul(select(isLine, 0.85, 1.15));
    const corner = along.mul(positionGeometry.x.mul(length)).add(across.mul(positionGeometry.y.mul(width)));
    this.material.vertexNode = cameraProjectionMatrix.mul(vec4(center.xyz.add(vec3(corner, 0)), 1));

    const pick = hash(instanceIndex.add(uint(7)));
    const [a, b, c] = this.colors;
    this.material.colorNode = vec4(mix(mix(a, b, step(0.45, pick)), c, step(0.8, pick)), 1);
    this.material.mrtNode = mrt({ partId: vec4(fract(pick.mul(7.3)), fract(pick.mul(3.1)), 1, 1) });
    this.material.name = 'sparks';

    this.object = new THREE.Mesh(sparkGeometry(), this.material);
    this.object.count = GPU_COUNT;
    this.object.frustumCulled = false;
    this.object.raycast = () => undefined;
    this.object.visible = false;
  }

  get count(): number {
    return Math.round(GPU_COUNT * this.budget);
  }

  burst(origin: THREE.Vector3, strength: number): void {
    const amount = Math.round((34 + 76 * strength) * this.budget);
    if (amount < 1) return;
    this.uOrigin.value.copy(origin);
    this.uStrength.value = strength;
    this.uStart.value = this.cursor;
    this.uCount.value = amount;
    this.uSeed.value = Math.random() * 100;
    this.cursor = (this.cursor + amount) % GPU_COUNT;
    this.renderer.compute(this.spawn);
    this.idle = 0;
    this.object.visible = true;
  }

  setColors(materials: CelMaterials): void {
    applyColors(materials, this.colors.map((c) => c.value) as SparkColors);
  }

  setBudget(scale: number): void {
    this.budget = Math.min(1, Math.max(0, scale));
  }

  update(dt: number): void {
    if (!this.object.visible || dt === 0) return;
    this.idle += dt;
    if (this.idle > MAX_LIFE) {
      this.object.visible = false;
      return;
    }
    this.uDt.value = dt;
    this.renderer.compute(this.advance);
  }

  dispose(): void {
    this.spawn.dispose();
    this.advance.dispose();
    this.object.geometry.dispose();
    this.material.dispose();
    this.object.removeFromParent();
  }
}

// ------------------------------------------------------------------ WebGL2

class CpuParticles implements ParticleSystem {
  readonly object: THREE.InstancedMesh;
  private budget = 1;
  private cursor = 0;
  private alive = 0;
  private readonly material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  private readonly position = new Float32Array(CPU_COUNT * 3);
  private readonly velocity = new Float32Array(CPU_COUNT * 3);
  private readonly life = new Float32Array(CPU_COUNT);
  private readonly size = new Float32Array(CPU_COUNT);
  private readonly isLine = new Uint8Array(CPU_COUNT);
  private readonly palette: SparkColors = [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)];
  private readonly color = new THREE.Color();

  constructor() {
    this.material.name = 'sparks-cpu';
    this.material.mrtNode = mrt({ partId: vec4(0.9, 0.2, 1, 1) });
    this.object = new THREE.InstancedMesh(sparkGeometry(), this.material, CPU_COUNT);
    this.object.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.object.frustumCulled = false;
    this.object.raycast = () => undefined;
    this.object.visible = false;
    for (let i = 0; i < CPU_COUNT; i++) this.object.setColorAt(i, this.color.setRGB(1, 1, 1));
  }

  get count(): number {
    return Math.round(CPU_COUNT * this.budget);
  }

  burst(origin: THREE.Vector3, strength: number): void {
    const amount = Math.round((24 + 48 * strength) * this.budget);
    for (let n = 0; n < amount; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % CPU_COUNT;
      const angle = Math.random() * Math.PI * 2;
      const line = Math.random() < LINE_SHARE;
      const speed = (3 + 8 * Math.sqrt(Math.random())) * (0.55 + 0.55 * strength) * (line ? 1.45 : 1);
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const dz = Math.random() * 0.6 - 0.1;
      this.position[i * 3] = origin.x + dx * 0.25;
      this.position[i * 3 + 1] = origin.y + dy * 0.25;
      this.position[i * 3 + 2] = origin.z + dz * 0.25;
      this.velocity[i * 3] = dx * speed;
      this.velocity[i * 3 + 1] = dy * speed;
      this.velocity[i * 3 + 2] = dz * speed;
      this.life[i] = (0.24 + (MAX_LIFE - 0.24) * Math.random()) * (line ? 0.55 : 1);
      this.size[i] = (0.05 + 0.11 * Math.random() ** 2) * (0.8 + 0.45 * strength);
      this.isLine[i] = line ? 1 : 0;
      const pick = Math.random();
      const tone = this.palette[pick < 0.45 ? 0 : pick < 0.8 ? 1 : 2];
      this.object.setColorAt(i, this.color.setRGB(tone.x, tone.y, tone.z));
    }
    if (this.object.instanceColor) this.object.instanceColor.needsUpdate = true;
    this.alive = amount;
    this.object.visible = amount > 0;
    this.write();
  }

  setColors(materials: CelMaterials): void {
    applyColors(materials, this.palette);
  }

  setBudget(scale: number): void {
    this.budget = Math.min(1, Math.max(0, scale));
  }

  update(dt: number): void {
    if (!this.object.visible || dt === 0) return;
    const drag = Math.max(0, 1 - DRAG * dt);
    this.alive = 0;
    for (let i = 0; i < CPU_COUNT; i++) {
      const life = this.life[i]!;
      if (life <= 0) continue;
      this.life[i] = Math.max(0, life - dt);
      for (let k = 0; k < 3; k++) {
        const j = i * 3 + k;
        this.velocity[j] = this.velocity[j]! * drag + (k === 1 ? GRAVITY * dt : 0);
        this.position[j] = this.position[j]! + this.velocity[j]! * dt;
      }
      this.alive++;
    }
    this.write();
    if (this.alive === 0) this.object.visible = false;
  }

  /** La camera non ruota mai: il cartello è nel piano XY, orientato lungo la velocità. */
  private write(): void {
    const m = this.object.instanceMatrix.array;
    for (let i = 0; i < CPU_COUNT; i++) {
      const life = this.life[i]!;
      const vx = this.velocity[i * 3]!;
      const vy = this.velocity[i * 3 + 1]!;
      const speed = Math.max(0.001, Math.hypot(vx, vy));
      const fade = Math.min(1, Math.ceil((life / 0.2) * 3) / 3);
      const size = this.size[i]! * fade;
      const line = this.isLine[i] === 1;
      const length = size * (line ? 2.4 + speed * 0.62 : 1 + speed * 0.2);
      const width = size * (line ? 0.85 : 1.15);
      const c = vx / speed;
      const s = vy / speed;
      const o = i * 16;
      m[o] = c * length;
      m[o + 1] = s * length;
      m[o + 2] = 0;
      m[o + 3] = 0;
      m[o + 4] = -s * width;
      m[o + 5] = c * width;
      m[o + 6] = 0;
      m[o + 7] = 0;
      m[o + 8] = 0;
      m[o + 9] = 0;
      m[o + 10] = 1;
      m[o + 11] = 0;
      m[o + 12] = this.position[i * 3]!;
      m[o + 13] = this.position[i * 3 + 1]!;
      m[o + 14] = this.position[i * 3 + 2]!;
      m[o + 15] = 1;
    }
    this.object.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.object.dispose();
    this.material.dispose();
    this.object.removeFromParent();
  }
}

type SparkColors = [THREE.Vector3, THREE.Vector3, THREE.Vector3];

function applyColors(materials: CelMaterials, target: SparkColors): void {
  const { lit } = materials.uniforms.bands;
  const boost = materials.uniforms.hdrBoost.value;
  target[0].copy(lit[slotIndex('chalk')]!).multiplyScalar(boost);
  target[1].copy(lit[slotIndex('accent')]!).multiplyScalar(boost);
  target[2].copy(lit[slotIndex('secondary')]!).multiplyScalar(boost);
}
