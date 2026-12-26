import * as THREE from 'three/webgpu';
import { dot, length, mix, normalView, positionViewDirection, uv, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { Cutter, type Vec3, type Workshop } from './cutter';
import { GRID } from './frame';

/** La lampadina di chi l'ha costruito, appesa dietro le quinte: si accende quando si va a vedere come funziona. */

const AT: Vec3 = [2.5, 1.3, -6.9];
const BULB = 0.12;
/** Intensità a lampada accesa, in candele: vince sull'ombra dei cartoni, che da dietro hanno la finestra contro. */
const BRIGHT = 36;

/** Restituisce chi la accende: 0 = spenta, 1 = piena. */
export function buildLamp(shop: Workshop, parent: THREE.Object3D, light: THREE.PointLight): (amount: number) => void {
  const [x, y, z] = AT;
  const group = new THREE.Group();
  group.position.set(x, y, z);
  parent.add(group);
  const fitting = new Cutter();
  fitting.rod([0, 0.24, 0], [0.05, GRID - y, 0], 0.014, '#3A2A1C', 'thread', 6);
  fitting.solid(new THREE.CylinderGeometry(0.05, 0.06, 0.16, 16), 'thread', '#2B2420', { at: [0, 0.18, 0] });
  shop.put(fitting, group, [0, 0, 0], false);

  // Il vetro: bianco dove si guarda il filamento, ambra dove lo si vede di taglio.
  const glass = shop.keep(new THREE.MeshBasicNodeMaterial());
  const facing = dot(normalView, positionViewDirection).max(0);
  glass.colorNode = mix(vec3(1, 0.46, 0.13), vec3(1.7, 1.5, 1.12), facing.pow(1.7)) as unknown as Vec3Node;
  group.add(new THREE.Mesh(shop.keep(new THREE.SphereGeometry(BULB, 20, 14)), glass));
  // L'alone che fa nell'occhio: un disco sfumato, sempre di faccia.
  const haze = shop.keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const away = length(uv().sub(0.5)).mul(2).oneMinus().max(0) as unknown as FloatNode;
  haze.colorNode = vec4(1, 0.72, 0.38, away.pow(2.2).mul(0.62));
  const halo = new THREE.Sprite(haze);
  halo.scale.setScalar(2.1);
  group.add(halo);
  // La luce sta un poco sotto al vetro, così non brucia il filo. Resta fuori dal gruppo che si spegne: se in scena cambia
  // il numero di luci il renderer rifà tutti gli oggetti, e il viaggio della camera s'inceppa.
  light.position.set(x, y - 0.1, z);
  parent.add(light);

  return (amount) => {
    group.visible = amount > 0.004;
    light.intensity = BRIGHT * amount;
  };
}
