import * as THREE from 'three/webgpu';
import { attribute, cos, float, mix, positionViewDirection, normalView, dot, sin, smoothstep, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { linear } from './film';
import { AMBER, BLUE } from './prints';
import { SHAPES, VOICES } from './voices';

const SAMPLES = 256;
const TAU = Math.PI * 2;
const RING = { radius: 0.4, segments: 320, sides: 4, thickness: 0.0046, strands: 4 };

/** La voce che gira attorno alla capsula: un anello di fili che prende undici forme, una per filtro. */
export class VoiceRing {
  readonly mesh: THREE.Mesh;
  /** Quanto è alta l'onda e quanto è accesa. */
  readonly level = uniform(0);
  private readonly from = uniform(0);
  private readonly to = uniform(0);
  private readonly blend = uniform(1);
  private readonly spin = uniform(0);
  private readonly shapes: THREE.DataTexture;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicNodeMaterial;

  constructor() {
    const data = new Float32Array(SAMPLES * VOICES);
    SHAPES.forEach((shape, row) => {
      for (let i = 0; i < SAMPLES; i++) data[row * SAMPLES + i] = shape(i / SAMPLES);
    });
    // Mezza precisione: è quella che ogni scheda sa anche sfumare tra un campione e l'altro.
    const half = Uint16Array.from(data, (v) => THREE.DataUtils.toHalfFloat(v));
    this.shapes = new THREE.DataTexture(half, SAMPLES, VOICES, THREE.RedFormat, THREE.HalfFloatType);
    this.shapes.wrapS = THREE.RepeatWrapping;
    this.shapes.magFilter = this.shapes.minFilter = THREE.LinearFilter;
    this.shapes.needsUpdate = true;
    this.geometry = strands();
    this.material = this.glow();
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  private glow(): THREE.MeshBasicNodeMaterial {
    const { level, from, to, blend, spin, shapes } = this;
    // I fili scrivono anche la profondità: è quella che l'obiettivo guarda, se no prenderebbero la sfocatura di ciò che hanno dietro.
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: true, blending: THREE.AdditiveBlending });
    /** x = giro 0-1, y = quale filo, z = angolo attorno al filo. */
    const strand = attribute<'vec3'>('aStrand', 'vec3');
    const row = (n: FloatNode): FloatNode => n.add(0.5).div(VOICES) as unknown as FloatNode;
    const heightAt = (turn: FloatNode): FloatNode => {
      const t = turn.add(spin.mul(strand.y.mul(0.16).add(1))).add(strand.y.mul(0.013));
      const read = (n: FloatNode): FloatNode => (texture(shapes, vec2(t, row(n))) as unknown as THREE.TextureNode).level(float(0)).r as unknown as FloatNode;
      return mix(read(from as unknown as FloatNode), read(to as unknown as FloatNode), blend).mul(strand.y.mul(-0.17).add(1)) as unknown as FloatNode;
    };
    const height = heightAt(strand.x as unknown as FloatNode);
    const angle = strand.x.mul(TAU);
    // Il filo respira anche in larghezza: dove l'onda è alta si allarga.
    const radius = float(RING.radius).add(strand.y.mul(0.013)).add(height.abs().mul(0.03)).add(cos(strand.z).mul(RING.thickness));
    const y = height.mul(0.2).mul(level).add(sin(strand.z).mul(RING.thickness));
    material.positionNode = vec3(cos(angle).mul(radius), y, sin(angle).mul(radius)) as unknown as Vec3Node;
    const tint = mix(linear(BLUE), linear(AMBER), smoothstep(-0.7, 0.7, height));
    const core = dot(normalView, positionViewDirection).abs();
    material.colorNode = vec4(tint.mul(core.mul(0.5).add(0.7)).mul(strand.y.mul(-0.24).add(1.15)).mul(level.min(1)).mul(0.95), 1);
    return material;
  }

  /** Quale delle undici forme. Si trasforma in poco più di un quarto di secondo. */
  show(shape: number): void {
    if (shape === this.to.value) return;
    this.from.value = this.to.value;
    this.to.value = shape;
    this.blend.value = 0;
  }

  get shape(): number {
    return this.to.value;
  }

  update(dt: number, level: number, isCalm: boolean): void {
    this.blend.value = isCalm ? 1 : Math.min(1, this.blend.value + dt * 3.4);
    this.level.value += (level - this.level.value) * Math.min(1, dt * 9);
    if (!isCalm) this.spin.value = (this.spin.value + dt * 0.11) % 1000;
    this.mesh.visible = this.level.value > 0.005;
  }

  reset(): void {
    this.level.value = 0;
    this.from.value = this.to.value = 0;
    this.blend.value = 1;
  }

  dispose(): void {
    this.shapes.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Fili chiusi ad anello: la posizione la calcola il materiale, qui ci sono solo le coordinate lungo il filo. */
function strands(): THREE.BufferGeometry {
  const { segments, sides, strands: count, radius } = RING;
  const total = count * (segments + 1) * (sides + 1);
  const along = new Float32Array(total * 3);
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const index: number[] = [];
  let v = 0;
  for (let s = 0; s < count; s++) {
    const start = v;
    for (let i = 0; i <= segments; i++) {
      const turn = i / segments;
      const x = Math.cos(turn * TAU);
      const z = Math.sin(turn * TAU);
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * TAU;
        along.set([turn, s, a], v * 3);
        position.set([x * radius, 0, z * radius], v * 3);
        normal.set([x * Math.cos(a), Math.sin(a), z * Math.cos(a)], v * 3);
        if (i < segments && k < sides) {
          const p = start + i * (sides + 1) + k;
          index.push(p, p + 1, p + sides + 1, p + 1, p + sides + 2, p + sides + 1);
        }
        v++;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('aStrand', new THREE.BufferAttribute(along, 3));
  geometry.setIndex(index);
  return geometry;
}
