import * as THREE from 'three/webgpu';
import { abs, attribute, exp, float, fract, max, mix, positionGeometry, step, uniform, vec2, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node } from '../../engine/worlds/types';
import { Innesto } from './innesto';
import { col, type Lume, MINT, opal, PETROL, slab } from './luce';
import { type Pressa, SHEETS as REAL } from './pressa';
import type { Scritte } from './scritte';

/**
 * La pila vista di fianco: ogni foglio alza la sua linguetta col numero, e sopra al sesto si vedono a tratteggio i posti fino a dodici,
 * quanti ne regge l'app. Le linguette fanno una scala, così nessun numero ne copre un altro.
 */

const ALL = 12;
const FLAG = { w: 0.23, h: 0.25 };
/** Il contorno di un posto vuoto, linguetta compresa. */
const SHEET = { w: 2.56, d: 1.96, x: 0.23 };
const TAB_X = 1.5;
const tabZ = (i: number): number => 0.7 - (i % REAL) * 0.27;
/** Distanza tra i posti vuoti. */
const STEP = 0.21;
/** Di quanto è alzata una linguetta, in radianti: partono una dopo l'altra, dal numero 1. */
const liftOf = (i: number, shown: number): number => {
  const t = Math.min(1, Math.max(0, shown * 2.2 - 0.5 - (i % REAL) * 0.12));
  return (t * t * (3 - 2 * t) * Math.PI) / 2;
};

/** `pile`: il gruppo dei fogli della pressa. I numeri gli stanno attaccati anche quando la si gira. */
export function createTorre(lume: Lume, words: Scritte, pile: THREE.Object3D) {
  const mount = new Innesto(pile);
  const { group } = mount;
  // Dopo tutti i fogli, che stampano coprendo, e prima della pressa.
  group.renderOrder = 45;
  const amount = uniform(0);
  const ghost = uniform(0);

  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as unknown as THREE.InstancedBufferGeometry);
  /** Per ognuno: 0 linguetta, 1 posto vuoto; e il suo numero. */
  const roles = Array.from({ length: ALL + ALL - REAL }, (_, i) => (i < ALL ? [0, i + 1] : [1, i - ALL + REAL + 1]));
  geometry.setAttribute('aRole', new THREE.InstancedBufferAttribute(new Float32Array(roles.flat()), 2));
  const material = opal(new THREE.MeshBasicNodeMaterial());
  {
    // Un segno sottile copre già quasi del tutto, come fa l'inchiostro sulle pellicole: con una copertura lineare sbiadirebbe.
    const dense = (amount: FloatNode): FloatNode => exp(amount.mul(-5)).oneMinus() as unknown as FloatNode;
    const role = attribute<'vec2'>('aRole', 'vec2') as unknown as Vec2Node;
    const isFrame = step(0.5, role.x);
    const isEmpty = step(REAL + 0.5, role.y);
    // Linguetta: un numero su un quadretto opalino. Quelle dei posti vuoti sono più chiare.
    const p = positionGeometry.xy.mul(vec2(FLAG.w, -FLAG.h)).toVar() as unknown as Vec2Node;
    const face = slab(p, FLAG.w, FLAG.h, 0.02).toVar();
    // Con due cifre il numero comincia più a sinistra, così resta in mezzo.
    const start = mix(float(0.047), float(0.094), step(9.5, role.y));
    const digits = words.number(role.y as unknown as FloatNode, vec2(p.x.add(start), p.y.add(0.088)) as unknown as Vec2Node, 0.17);
    const edge = lume.line(face.add(0.005) as unknown as FloatNode, 0.005);
    const drawn = dense(max(digits, edge.mul(0.75)).mul(mix(float(0.95), float(0.62), isEmpty)) as unknown as FloatNode).toVar();
    const plate = lume.inside(face).mul(amount).mul(mix(float(1), ghost, isEmpty)).toVar();
    const flag = vec4(mix(col('#D3E4EA'), col(PETROL), drawn), max(drawn, mix(float(0.84), float(0.5), isEmpty)).mul(plate));
    // Posto vuoto: il contorno del foglio, a tratti.
    const q = positionGeometry.xy.mul(vec2(SHEET.w, SHEET.d)).toVar() as unknown as Vec2Node;
    const border = slab(q, SHEET.w, SHEET.d).toVar();
    const isAlong = step(abs(abs(q.y).sub(SHEET.d / 2)), abs(abs(q.x).sub(SHEET.w / 2)));
    const dash = step(fract(mix(q.y, q.x, isAlong).mul(9)), 0.56);
    const fade = float(ALL + 1).sub(role.y).div(ALL - REAL).mul(0.75).add(0.25);
    const outline = lume.line(border.add(0.006) as unknown as FloatNode, 0.0055).mul(dash).mul(fade).mul(ghost).mul(0.8);
    const pale = lume.inside(border).mul(ghost).mul(fade).mul(0.08);
    const frame = vec4(mix(col(MINT), col(PETROL), step(0.001, outline)), max(dense(outline as unknown as FloatNode), pale));
    const drawing = mix(flag, frame, isFrame).toVar();
    material.colorNode = vec4(drawing.rgb.mul(drawing.a), drawing.a.oneMinus());
  }
  const mesh = new THREE.InstancedMesh(geometry, material, ALL + ALL - REAL);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 40;
  mesh.visible = false;
  group.add(mesh);
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';

  return {
    group,
    /** `loose`: 1 = pila aperta, 0 = pressata. Il numero è quello del posto, la linguetta è quella del foglio che ci sta. */
    update(shown: number, loose: number, press: Pressa) {
      mesh.visible = shown > 0.01;
      if (!mesh.visible) return;
      mount.follow();
      amount.value = Math.min(1, shown * 2);
      ghost.value = Math.max(0, shown * 1.6 - 0.6) * Math.max(0, loose * 1.5 - 0.5);
      let high = -9;
      for (let i = 0; i < REAL; i++) {
        const sheet = press.leaf(i);
        const c = Math.cos(sheet.rotation.y);
        const s = Math.sin(sheet.rotation.y);
        const z = tabZ(press.order[i]!);
        const a = liftOf(i, shown) * loose;
        high = Math.max(high, sheet.position.y);
        dummy.position.set(sheet.position.x + TAB_X * c + z * s, sheet.position.y + 0.004 + (Math.sin(a) * FLAG.h) / 2, sheet.position.z - TAB_X * s + z * c);
        dummy.position.x -= (Math.cos(a) * FLAG.h) / 2;
        dummy.rotation.set(a - Math.PI / 2, Math.PI / 2 + sheet.rotation.y, 0);
        dummy.scale.set(FLAG.w, FLAG.h, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      for (let i = REAL; i < ALL; i++) {
        const y = high + (i - REAL + 1) * STEP * loose;
        const a = liftOf(i, shown);
        dummy.position.set(TAB_X - (Math.cos(a) * FLAG.h) / 2, y + (Math.sin(a) * FLAG.h) / 2, tabZ(i));
        dummy.rotation.set(a - Math.PI / 2, Math.PI / 2, 0);
        dummy.scale.set(FLAG.w, FLAG.h, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        dummy.position.set(SHEET.x, y, 0);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(SHEET.w, SHEET.d, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(ALL + i - REAL, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
