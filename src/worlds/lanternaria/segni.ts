import { abs, attribute, float, fract, length, max, mix, smoothstep, step, uniform, uv, varying, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode } from '../../engine/worlds/types';
import { CELL, cellCenter } from './borgo';
import { Vec } from './forest';
import { bridgeHeight } from './villaggio';

/** I segni sul prato mentre si porta una miniatura: cella d'arrivo, percorso a puntini, ombra, e la polvere di quando tocca terra. */
export interface Marks {
  readonly group: THREE.Group;
  /** Il riquadro d'arrivo: acceso se lì va bene, con una croce se no. */
  aim(x: number, y: number, z: number, isGood: boolean): void;
  /** Toglie il riquadro. */
  unaim(): void;
  /** Il percorso, un puntino alla volta. Senza passi si cancella. */
  trace(steps: readonly number[] | null): void;
  /** L'ombra di una miniatura che sta a `high` dal prato. */
  cast(x: number, y: number, z: number, high: number): void;
  /** Toglie l'ombra. */
  uncast(): void;
  puff(x: number, y: number, z: number): void;
  update(dt: number, isStill: boolean): void;
  clear(): void;
  dispose(): void;
}

const DOTS = 64;
/** Mezzo passo fra un puntino e l'altro. */
const PER_CELL = 2;

export function buildMarks(): Marks {
  /** Dello stesso piano di prato, sopra di un niente: `rank` dice chi sta sopra a chi. */
  const paint = (rank: number, fog: boolean): THREE.MeshBasicNodeMaterial =>
    new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog, polygonOffset: true, polygonOffsetFactor: -rank });
  const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  const ok = uniform(1);
  const shown = uniform(0);
  const goalMaterial = paint(4, false);
  const p = uv().sub(0.5).abs().mul(2);
  const edge = max(p.x, p.y);
  // Il prato sotto la lanterna è quasi bianco: dentro la cella si scurisce, e il filo è ambra pieno fra due scuri, non luce.
  const thread = smoothstep(0.73, 0.77, edge).mul(smoothstep(0.93, 0.89, edge));
  // Buona o no si capisce dal segno, non solo dal colore: una croce.
  const cross = smoothstep(0.15, 0.1, abs(p.x.sub(p.y))).mul(step(edge, 0.62)).mul(ok.oneMinus());
  const sign = max(thread, cross);
  const signal = mix(Vec('#FF4326'), Vec('#FF9A1C'), ok);
  goalMaterial.colorNode = vec4(mix(mix(Vec('#240603'), Vec('#2C1704'), ok), signal.mul(1.25), sign), 1);
  goalMaterial.opacityNode = max(sign, float(0.52)).mul(smoothstep(1, 0.97, edge)).mul(shown) as unknown as FloatNode;
  const goal = new THREE.Mesh(flat, goalMaterial);
  goal.rotation.y = Math.PI / 4;
  goal.scale.setScalar(CELL * 0.98);
  // Dai lati della cella sale un velo di luce: si vede anche dietro un ciuffo d'erba o di taglio.
  const veilShape = new THREE.CylinderGeometry(CELL * 0.64, CELL * 0.64, 0.12, 4, 1, true).translate(0, 0.06, 0);
  const veilMaterial = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  veilMaterial.colorNode = vec4(signal.mul(uv().y.oneMinus().pow(2.4)).mul(shown).mul(0.6), 1);
  const veil = new THREE.Mesh(veilShape, veilMaterial);

  const drawn = uniform(0);
  const dotShape = new THREE.CircleGeometry(0.02, 14).rotateX(-Math.PI / 2);
  dotShape.setAttribute('aStep', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: DOTS }, (_, i) => i)), 1));
  const dotMaterial = paint(4, false);
  const own = attribute<'float'>('aStep', 'float');
  const core = smoothstep(0.68, 0.54, length(uv().sub(0.5)).mul(2));
  // Un guizzo corre dalla miniatura alla cella: dice da che parte si va.
  const run = varying(fract(drawn.mul(0.4).sub(own).div(14)).oneMinus().pow(5));
  dotMaterial.colorNode = vec4(mix(Vec('#241103'), mix(Vec('#FF9A1C').mul(1.25), Vec('#FFF0C8').mul(2.4), run), core), 1);
  dotMaterial.opacityNode = varying(smoothstep(0, 1.5, drawn.sub(own))).mul(mix(0.78, 1, core)) as unknown as FloatNode;
  const dots = new THREE.InstancedMesh(dotShape, dotMaterial, DOTS);
  dots.count = 0;
  dots.frustumCulled = false;

  const shadeMaterial = paint(3, true);
  const depth = uniform(0);
  shadeMaterial.colorNode = vec4(Vec('#03060A'), 1);
  shadeMaterial.opacityNode = smoothstep(0.5, 0.12, length(uv().sub(0.5))).mul(depth) as unknown as FloatNode;
  const shade = new THREE.Mesh(flat, shadeMaterial);

  const age = uniform(1);
  const dustMaterial = paint(2, true);
  const ring = length(uv().sub(0.5)).mul(2);
  const front = mix(0.35, 0.95, age.oneMinus().pow(3).oneMinus());
  dustMaterial.colorNode = vec4(Vec('#D9C79C').mul(0.7), 1);
  dustMaterial.opacityNode = smoothstep(0.24, 0, abs(ring.sub(front))).mul(age.oneMinus()).mul(0.5) as unknown as FloatNode;
  const dust = new THREE.Mesh(flat, dustMaterial);
  dust.scale.setScalar(0.34);

  const group = new THREE.Group().add(goal, veil, dots, shade, dust);
  goal.visible = veil.visible = shade.visible = dust.visible = false;
  const place = new THREE.Matrix4();

  const trace = (steps: readonly number[] | null): void => {
    const count = steps ? Math.min(DOTS, (steps.length - 1) * PER_CELL) : 0;
    for (let i = 0; i < count; i++) {
      const at = i / PER_CELL;
      const a = cellCenter(steps![Math.floor(at)]!);
      const b = cellCenter(steps![Math.floor(at) + 1]!);
      const t = at % 1;
      const [x, z] = [a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t];
      dots.setMatrixAt(i, place.makeTranslation(x, a.y + bridgeHeight(x, z) + 0.011, z));
    }
    dots.count = count;
    dots.instanceMatrix.needsUpdate = true;
    drawn.value = 0;
  };

  return {
    group,
    aim(x, y, z, isGood) {
      goal.position.set(x, y + 0.013, z);
      veil.position.copy(goal.position);
      goal.visible = veil.visible = true;
      ok.value = isGood ? 1 : 0;
    },
    unaim() {
      goal.visible = veil.visible = false;
    },
    trace,
    cast(x, y, z, high) {
      shade.position.set(x, y + 0.01, z);
      shade.scale.setScalar(0.17 + high * 0.45);
      shade.visible = true;
      depth.value = Math.min(1, high * 9) * 0.62;
    },
    uncast() {
      shade.visible = false;
    },
    puff(x, y, z) {
      dust.position.set(x, y + 0.009, z);
      dust.visible = true;
      age.value = 0;
    },
    update(dt, isStill) {
      if (dust.visible) {
        age.value = Math.min(1, age.value + dt / 0.5);
        dust.visible = age.value < 1;
      }
      if (dots.count > 0) drawn.value = isStill ? DOTS * 2 : drawn.value + dt * 38;
      shown.value += (Number(goal.visible) - shown.value) * (1 - Math.exp(-dt * 16));
    },
    clear() {
      goal.visible = veil.visible = shade.visible = dust.visible = false;
      trace(null);
    },
    dispose() {
      for (const thing of [goalMaterial, veilMaterial, dotMaterial, shadeMaterial, dustMaterial, flat, veilShape, dotShape, dots]) thing.dispose();
    },
  };
}
