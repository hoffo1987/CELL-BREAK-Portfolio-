import * as THREE from 'three/webgpu';
import type { Garden } from './forge';
import { CELL, MID } from './grid';
import { OPAQUE } from './kinds';
import { BLOCK, type Matter } from './matter';

/**
 * Il blocco che salta fuori dall'isola quando lo si tocca, gira in aria e torna al suo posto. Non ha colori suoi: porta con sé
 * il posto da cui viene, e lo shader ci legge gli stessi cubi di prima.
 */

/** Le facce di un blocco pieno; dove ci sono vuoti dentro ce n'è qualcuna in più. */
const MOST = BLOCK * BLOCK * 10;
const JUMP = 1.75;
const FALL = 5.2;

class Facets {
  readonly geometry = new THREE.BufferGeometry();
  private readonly position = new THREE.BufferAttribute(new Float32Array(MOST * 12), 3);
  private readonly normal = new THREE.BufferAttribute(new Int8Array(MOST * 16), 4, true);
  private readonly corner = new THREE.BufferAttribute(new Int8Array(MOST * 16), 4, true);
  private count = 0;

  constructor() {
    const index: number[] = [];
    for (let i = 0; i < MOST; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    this.geometry.setIndex(index);
    this.geometry.setAttribute('position', this.position);
    this.geometry.setAttribute('normal', this.normal);
    this.geometry.setAttribute('corner', this.corner);
  }

  clear(): void {
    this.count = 0;
  }

  /** La faccia di un cubo verso `side` lungo un asse; `isInner` la gira verso il cubo, come la parete di una buca. */
  add(cell: readonly number[], axis: number, side: number, isInner: boolean): void {
    if (this.count === MOST) return;
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    const out = isInner ? -side : side;
    for (let n = 0; n < 4; n++) {
      // Vista da dentro la faccia si percorre al contrario.
      const k = out > 0 ? n : 3 - n;
      const [right, up] = [k === 1 || k === 2, k > 1];
      const at = this.count * 4 + n;
      const p = [0, 0, 0];
      const sign = [0, 0, 0];
      p[axis] = cell[axis]! + (side > 0 ? 1 : 0);
      p[u] = cell[u]! + (right ? 1 : 0);
      p[v] = cell[v]! + (up ? 1 : 0);
      sign[u] = right ? 127 : -127;
      sign[v] = up ? 127 : -127;
      this.position.setXYZ(at, p[0]! * CELL, (p[1]! - MID) * CELL, p[2]! * CELL);
      this.normal.array.set([axis === 0 ? out * 127 : 0, axis === 1 ? out * 127 : 0, axis === 2 ? out * 127 : 0, 0], at * 4);
      this.corner.array.set([sign[0]!, sign[1]!, sign[2]!, 0], at * 4);
    }
    this.count++;
  }

  finish(): void {
    this.geometry.setDrawRange(0, this.count * 6);
    this.position.needsUpdate = this.normal.needsUpdate = this.corner.needsUpdate = true;
  }
}

export function createTurf({ solids, volume }: Garden, matter: Matter, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const group = new THREE.Group();
  const [clod, socket] = [new Facets(), new Facets()];
  const show = (facets: Facets): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(facets.geometry), matter.solid);
    mesh.userData.hover = 0;
    // Meno uno: il blocco che la buca nasconde è proprio questo, e qui si deve vedere.
    mesh.userData.star = -1;
    mesh.frustumCulled = mesh.visible = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const [flying, hole] = [show(clod), show(socket)];
  flying.castShadow = true;
  flying.matrixAutoUpdate = false;
  const { u } = matter;
  const middle = new THREE.Vector3();
  const axis = new THREE.Vector3(0.5, 0, 0.86);
  const [turn, back] = [new THREE.Matrix4(), new THREE.Matrix4()];
  let [height, speed, angle, spin] = [0, 0, 0, 0];

  const isFull = (x: number, y: number, z: number): boolean => OPAQUE[solids.isola.get(x, y, z)] === 1;

  return {
    group,
    get isOut(): boolean {
      return flying.visible;
    },
    /** L'angolo, nella griglia, del blocco che contiene quel cubo: a scacchi sul prato, con un cubo d'aria sopra per i fiori. */
    corner(x: number, y: number, z: number, to: THREE.Vector4): THREE.Vector4 {
      return to.set(Math.floor((x - volume.ox) / BLOCK) * BLOCK, y - volume.oy + 2 - BLOCK, Math.floor((z - volume.oz) / BLOCK) * BLOCK, 1);
    },
    /** Stacca il blocco che contiene quel cubo. */
    pop(x: number, y: number, z: number, power: number): void {
      const corner = this.corner(x, y, z, u.hole.value);
      const low = [corner.x + volume.ox, corner.y + volume.oy, corner.z + volume.oz] as const;
      clod.clear();
      socket.clear();
      for (let i = 0; i < BLOCK ** 3; i++) {
        const cell = [low[0] + (i % BLOCK), low[1] + (Math.floor(i / BLOCK) % BLOCK), low[2] + Math.floor(i / BLOCK ** 2)] as const;
        const isHere = isFull(...cell);
        for (let axis = 0; axis < 3; axis++)
          for (const side of [-1, 1]) {
            const next = [cell[0], cell[1], cell[2]] as [number, number, number];
            next[axis]! += side;
            const isInside = next[axis]! >= low[axis]! && next[axis]! < low[axis]! + BLOCK;
            const isNext = isFull(...next);
            if (isHere && (!isInside || !isNext)) clod.add(cell, axis, side, false);
            if (!isInside && isNext) socket.add(cell, axis, side, true);
          }
      }
      clod.finish();
      socket.finish();
      middle.set((low[0] + BLOCK / 2) * CELL, (low[1] + BLOCK / 2 - MID) * CELL, (low[2] + BLOCK / 2) * CELL);
      flying.visible = hole.visible = true;
      height = 0.001;
      speed = JUMP * (0.6 + power * 0.6);
      angle = 0;
      // Un giro intero nel tempo del volo: ricade dritto.
      spin = (Math.PI * 2 * FALL) / (2 * speed);
      axis.set(Math.sin(x * 7 + z), 0, Math.cos(x * 7 + z));
    },
    /** Vero quando il blocco rientra nella buca. */
    update(dt: number): boolean {
      if (!flying.visible) return false;
      speed -= FALL * dt;
      height += speed * dt;
      angle = Math.min(Math.PI * 2, angle + spin * dt);
      const hasLanded = height <= 0;
      if (hasLanded) {
        flying.visible = hole.visible = false;
        u.hole.value.w = 0;
        height = 0;
      }
      turn.makeRotationAxis(axis, angle);
      flying.matrix.makeTranslation(middle.x, middle.y + height, middle.z).multiply(turn).multiply(back.makeTranslation(-middle.x, -middle.y, -middle.z));
      flying.matrixWorldNeedsUpdate = true;
      return hasLanded;
    },
    reset(): void {
      flying.visible = hole.visible = false;
      u.hole.value.w = 0;
    },
  };
}
