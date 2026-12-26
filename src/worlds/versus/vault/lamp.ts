import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  float,
  length,
  max,
  mix,
  normalView,
  normalWorld,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  smoothstep,
  step,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../../engine/worlds/types';
import { CEILING, sheenOf } from './hall';
import { FLOOR, Vec } from './light';
import { ALLOY, dressed, pack, plate, stud, turned } from './shape';

/**
 * Il faro della consolle: una campana d'acciaio e ottone appesa al soffitto. È lei la luce che fa le ombre,
 * quindi se dondola dondolano anche loro.
 */

/** Il gancio al soffitto e quanto pende la lampada. */
const HOOK = new THREE.Vector3(1.1, CEILING, 4.6);
const DROP = 2;

function lampGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  /** Pezzo al tornio lungo l'asse della lampada: la bocca guarda in basso, verso -Z. */
  const spin = (profile: readonly (readonly [number, number])[], hex: string, light: number, lamp = 0): void => {
    pieces.push(dressed(turned(profile, 48), { hex, light, lamp }));
  };
  spin([[0, 0.78], [0.16, 0.78], [0.2, 0.74], [0.2, 0.56], [0.24, 0.52], [0.24, 0.4]], ALLOY.slate, 1);
  spin([[0.24, 0.4], [0.46, 0.28], [0.56, 0.12], [0.6, -0.08], [0.62, -0.1], [0.62, -0.16], [0.585, -0.16]], '#2A2F36', 1.2);
  spin([[0.63, -0.03], [0.645, -0.05], [0.645, -0.1], [0.625, -0.12]], '#D0A05C', 1.4);
  spin([[0.21, 0.66], [0.225, 0.65], [0.225, 0.62], [0.21, 0.61]], '#D0A05C', 1.4);
  // Dentro: la parabola d'ottone e la lente accesa.
  spin([[0.585, -0.16], [0.55, -0.02], [0.42, 0.14], [0.2, 0.24]], '#C99048', 1, 2);
  spin([[0.36, 0.06], [0.2, 0.02], [0, 0]], '#FFE9C6', 1, 1);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const fin = plate(0.016, 0.1, 0.09, 0.003).rotateZ(a + Math.PI / 2);
    pieces.push(dressed(fin.translate(0.215 * Math.cos(a), 0.215 * Math.sin(a), 0.47), { hex: ALLOY.iron, light: 1 }));
  }
  for (const s of [-1, 1]) pieces.push(...stud(0, 0, 0, 0.05).map((piece) => piece.rotateY((s * Math.PI) / 2).translate(s * 0.6, 0, 0.08)));
  return pack(pieces);
}

/** Forcella, asta e rosone: pendono dritti anche se la campana è inclinata. */
function hangerGeometry(): THREE.BufferGeometry {
  const steel = { hex: ALLOY.iron, light: 1.1 };
  const brass = { hex: '#D0A05C', light: 1.3 };
  const pieces = [
    dressed(new THREE.CylinderGeometry(0.022, 0.022, DROP - 0.72, 10).translate(0, -(DROP - 0.72) / 2, 0), steel),
    dressed(new THREE.CylinderGeometry(0.2, 0.26, 0.08, 28).translate(0, -0.04, 0), brass),
    dressed(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 16).translate(0, -(DROP - 0.72), 0), brass),
    dressed(new THREE.TorusGeometry(0.68, 0.028, 8, 28, Math.PI).translate(0, -DROP, 0), steel),
  ];
  return pack(pieces);
}

export interface Lamp {
  group: THREE.Group;
  key: THREE.SpotLight;
  meshes: THREE.Mesh[];
  /** Il pendolo, in radianti: di lato e in avanti. */
  swing(side: number, ahead: number): void;
  dispose(): void;
}

export function buildLamp({ room, reflections }: { room: FloatNode; reflections: THREE.Texture }): Lamp {
  const group = new THREE.Group();
  const arm = new THREE.Group();
  arm.position.copy(HOOK);
  group.add(arm);
  const head = new THREE.Group();
  head.position.y = -DROP;
  // La campana guarda la consolle.
  const aim = new THREE.Vector3(-HOOK.x, DROP - HOOK.y, -HOOK.z).normalize();
  head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), aim);
  arm.add(head);

  const metal = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const normal = normalWorld as unknown as Vec3Node;
  const eye = cameraPosition.sub(positionWorld).normalize();
  const rim = pow(max(dot(normal, eye), 0).oneMinus(), 3);
  // Dall'alto si vede contro il pavimento: lo stacca il filo di luce sui bordi.
  const gloss = sheenOf(reflections, normal, float(0.3) as unknown as FloatNode).mul(0.75);
  const body = alloy.mul(gloss.add(rim.mul(0.5)).add(max(normal.y.negate(), 0).mul(0.3))).mul(finish.x);
  // Quasi sempre la lampada è fuori campo: nello specchio resta un alone, o sul pavimento ci sarebbe una macchia bianca senza padrone.
  const isMirrored = step(cameraPosition.y, FLOOR);
  const bulb = mix(alloy.mul(mix(float(9), float(0.7), isMirrored)), alloy.mul(mix(float(1.9), float(0.35), isMirrored)), step(1.5, finish.w));
  metal.colorNode = vec4(mix(body, bulb, step(0.5, finish.w)).mul(room), 1);
  const meshes = [new THREE.Mesh(lampGeometry(), metal), new THREE.Mesh(hangerGeometry(), metal)] as const;
  head.add(meshes[0]);
  arm.add(meshes[1]);

  const key = new THREE.SpotLight('#FFE3BC', 0, 0, 0.36, 0.55, 2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 4;
  key.shadow.camera.far = 16;
  key.shadow.radius = 5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.position.y = -DROP;
  key.target.position.copy(aim).multiplyScalar(10).add(key.position);
  arm.add(key, key.target);

  // Il fascio: denso al centro, si perde prima di toccare terra.
  const SPAN = 12.4;
  const haze = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const facing = abs(dot(normalView, positionViewDirection));
  const near = smoothstep(0, -SPAN, positionLocal.z).oneMinus();
  const ground = smoothstep(FLOOR, FLOOR + 1.4, positionWorld.y);
  // Quando la camera ci passa dentro il fascio si dirada, o velerebbe tutto.
  const clear = smoothstep(0, 1.5, length(cameraPosition.sub(positionWorld)));
  const dense = near.pow(1.5).mul(0.13).add(0.012);
  haze.colorNode = vec4(Vec('#FFE2B8').mul(pow(facing, 2.6)).mul(dense).mul(ground).mul(clear).mul(room), 1);
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 0.52, SPAN, 64, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -SPAN / 2), haze);
  head.add(cone);

  return {
    group,
    key,
    meshes: [...meshes],
    swing(side, ahead) {
      arm.rotation.set(ahead, 0, side);
    },
    dispose() {
      for (const mesh of [...meshes, cone]) mesh.geometry.dispose();
      metal.dispose();
      haze.dispose();
      key.dispose();
    },
  };
}
