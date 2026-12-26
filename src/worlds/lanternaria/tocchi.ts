import { float, length, smoothstep, uniform, uv, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { cylinder } from '../../engine/artifacts/kit';
import type { FloatNode, WorldContext } from '../../engine/worlds/types';
import { lightSprite } from './aria';
import { Vec } from './forest';
import type { Target } from './mano';
import { Bench } from './materia';

/** Le cose piccole che rispondono: le finestre delle case e il pozzo della piazza. */
const WELL = { x: -0.091, z: 0.109, mouth: 0.125 } as const;
const TOSS = 0.62;

export interface Touches {
  /** Va col borgo. */
  group: THREE.Group;
  targets: readonly Target[];
  update(dt: number, ground: THREE.Object3D, isOn: boolean): void;
  reset(): void;
  dispose(): void;
}

/** `lids[casa]` sono i pezzi che si accendono; `isLit()` dice se la lanterna è accesa. */
export function buildTouches(lids: readonly (readonly THREE.Mesh[])[], material: THREE.Material, { emit, reducedMotion }: WorldContext, isLit: () => boolean): Touches {
  const group = new THREE.Group();
  let isOn = false;

  // ---------------------------------------------------------------- finestre
  const windows = lids.map((meshes, house) => {
    const panes = meshes.filter((mesh) => /^vetri(-nord)?\d/.test(mesh.name));
    const state = { wanted: -1, value: -1 };
    const isBright = (): boolean => (state.wanted < 0 ? isLit() : state.wanted > 0);
    // Un bersaglio per finestra, un interruttore per casa.
    const spots = centresOf(panes).map((centre, i) => ({
      centre,
      target: {
        id: `finestra${house}-${i}`,
        get label() {
          return isBright() ? 'Spegni le finestre' : 'Accendi le finestre';
        },
        at: new THREE.Vector3(),
        radius: 0.06,
        isOn: () => isOn && (panes[0]?.userData.gone ?? 0) < 0.1,
        tap() {
          const wasBright = isBright();
          state.wanted = wasBright ? 0 : 1;
          if (state.value < 0) state.value = wasBright ? 1 : 0;
          emit({ type: 'sfx', id: 'mic_switch', rate: wasBright ? 0.8 : 1.1, gain: 0.7 });
        },
      } satisfies Target,
    }));
    return { panes, spots, state };
  });

  // ---------------------------------------------------------------- pozzo: una moneta, un guizzo in fondo
  const bench = new Bench();
  bench.add(cylinder(0.019, 0.019, 0.006, 18, 0.001), '#F0BE55', { kind: 'ottone' });
  bench.add(cylinder(0.0125, 0.0125, 0.008, 14, 0.001), '#FFD98A', { kind: 'ottone' });
  const coinShape = bench.finish();
  const coin = new THREE.Mesh(coinShape, material);
  coin.visible = false;
  const splash = uniform(1);
  const glowMaterial = lightSprite();
  const r = length(uv().sub(0.5)).mul(2);
  const wave = smoothstep(0.16, 0, r.sub(splash.mul(0.9)).abs()).mul(splash.oneMinus());
  glowMaterial.colorNode = vec4(Vec('#7FD0FF').mul(wave.mul(1.6).add(smoothstep(1, 0, r).pow(3).mul(splash.oneMinus()).mul(0.9))), 1);
  glowMaterial.scaleNode = float(0.42) as unknown as FloatNode;
  const glow = new THREE.Sprite(glowMaterial);
  glow.position.set(WELL.x, WELL.mouth + 0.03, WELL.z);
  glow.visible = false;
  group.add(coin, glow);
  let toss = -1;
  const well: Target = {
    id: 'pozzo',
    label: 'Getta una moneta',
    at: new THREE.Vector3(),
    radius: 0.12,
    isOn: () => isOn,
    tap() {
      if (toss >= 0) return;
      toss = 0;
      emit({ type: 'sfx', id: 'medal_ring', rate: 1.7, gain: 0.35 });
    },
  };

  return {
    group,
    targets: [...windows.flatMap(({ spots }) => spots.map(({ target }) => target)), well],
    update(dt, ground, on) {
      isOn = on;
      for (const { panes, spots, state } of windows) {
        for (const { centre, target } of spots) target.at.copy(centre).applyMatrix4(ground.matrixWorld);
        if (state.value === state.wanted) continue;
        const step = reducedMotion ? 1 : dt / 0.28;
        state.value = state.wanted > state.value ? Math.min(state.wanted, state.value + step) : Math.max(state.wanted, state.value - step);
        for (const mesh of panes) mesh.userData.lamp = state.value;
      }
      well.at.set(WELL.x, WELL.mouth, WELL.z).applyMatrix4(ground.matrixWorld);
      if (toss < 0) return;
      toss += dt;
      const t = Math.min(1, toss / TOSS);
      coin.visible = t < 1 && !reducedMotion;
      // Lanciata da chi guarda, entra sotto il tettuccio.
      coin.position.set(WELL.x + (1 - t) * 0.12, WELL.mouth + (1 - t) * 0.06 + Math.sin(t * Math.PI) * 0.16, WELL.z + (1 - t) * 0.55);
      coin.rotation.set(toss * 23, toss * 5, 0);
      const after = toss - TOSS - 0.32;
      if (after >= 0 && after - dt < 0) emit({ type: 'sfx', id: 'glass_clink', rate: 0.62, gain: 0.6 });
      glow.visible = after > 0;
      splash.value = Math.min(1, Math.max(0, after / 0.9));
      if (after > 0.9) {
        toss = -1;
        glow.visible = false;
      }
    },
    reset() {
      toss = -1;
      coin.visible = glow.visible = false;
      for (const { panes, state } of windows) {
        state.wanted = state.value = -1;
        for (const mesh of panes) mesh.userData.lamp = -1;
      }
    },
    dispose() {
      coinShape.dispose();
      glowMaterial.dispose();
    },
  };
}

/** Il centro di ogni finestra, nel sistema del borgo: i vetri di una casa sono una geometria sola. */
function centresOf(panes: readonly THREE.Mesh[]): THREE.Vector3[] {
  const groups: { sum: THREE.Vector3; first: THREE.Vector3; count: number }[] = [];
  const local = new THREE.Matrix4();
  for (const mesh of panes) {
    mesh.updateWorldMatrix(true, false);
    let root: THREE.Object3D = mesh.parent!;
    while (root.parent && root.name !== 'tetti') root = root.parent;
    local.copy(root.matrixWorld).invert().multiply(mesh.matrixWorld);
    const position = mesh.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(local);
      const near = groups.find(({ first }) => first.distanceTo(p) < 0.12);
      if (near) {
        near.sum.add(p);
        near.count++;
      } else groups.push({ sum: p.clone(), first: p, count: 1 });
    }
  }
  return groups.map(({ sum, count }) => sum.divideScalar(count));
}
