import * as THREE from 'three/webgpu';
import type { Kit } from './kit';
import { INK, Print, strip } from './prints';

/** A che punto della strada tra camera e punto guardato sta il foglio: davanti a tutto il resto. */
const NEAR = 0.1;

/**
 * Un foglio attaccato allo schermo, al centro dello spazio libero. Un'unità è un pixel dell'immagine finale, y verso l'alto:
 * ciò che ci sta sopra si disegna dopo la ricostruzione, come l'HUD di un gioco.
 */
export class Overlay {
  readonly group = new THREE.Group();
  private readonly forward = new THREE.Vector3();
  private readonly inverse = new THREE.Matrix4();
  private readonly local = new THREE.Ray();

  constructor(private readonly kit: Kit) {}

  /** Va chiamata a ogni passo, dopo la camera. */
  update(): void {
    const { camera, aim, pane } = this.kit;
    const { group, forward } = this;
    group.position.lerpVectors(camera.position, aim, NEAR);
    group.quaternion.copy(camera.quaternion);
    const depth = forward.set(0, 0, -1).applyQuaternion(camera.quaternion).dot(this.local.origin.copy(group.position).sub(camera.position));
    group.scale.setScalar(depth * pane.pixel);
    group.updateMatrixWorld();
  }

  /** Dove il raggio tocca il foglio, in pixel dal centro. */
  point({ ray }: THREE.Raycaster, out: THREE.Vector2): THREE.Vector2 {
    const { origin, direction } = this.local.copy(ray).applyMatrix4(this.inverse.copy(this.group.matrixWorld).invert());
    const t = -origin.z / direction.z;
    return out.set(origin.x + direction.x * t, origin.y + direction.y * t);
  }
}

/** Una riga del tabellone: che cosa, quanto, e se il valore è buono o cattivo. */
export type BoardLine = readonly [label: string, value: string, tone?: 'green' | 'red' | 'text'];

const BOARD = { w: 800, line: 64 };
/** Quanto le scritte sul foglio stanno dentro dal bordo dello spazio libero. */
export const INSET = 16;
/** L'angolo dello spazio libero: `left` e `right` in basso, `top` in alto a sinistra. Si sceglie quello in cui la scena non c'è. */
type Corner = 'left' | 'right' | 'top';

/**
 * Fino a tre righe con un numero, in un angolo: ciò che un contatore del gioco scriverebbe lì.
 * Che cosa dire lo decide `write` a partire da un numero, chiesto solo quando cambia.
 */
export class Board {
  private readonly print: Print;
  private readonly mesh: THREE.Mesh;
  private lines: readonly BoardLine[] = [];
  /** Quanto è larga la riga più lunga, in pixel della stampa. */
  private wide = 0;
  private shown = NaN;

  constructor(
    private readonly kit: Kit,
    overlay: Overlay,
    private readonly write: (state: number) => readonly BoardLine[],
  ) {
    this.print = new Print(kit, BOARD.w, BOARD.line * 3, (ctx) => {
      const ends = this.lines.map(([label, value, tone = 'text'], i) => {
        const y = BOARD.line * (i + 0.5 + 3 - this.lines.length);
        return strip(ctx, value, strip(ctx, label, 0, y, 44) + 8, y, 44, INK[tone]);
      });
      this.wide = Math.max(0, ...ends);
    });
    this.mesh = this.print.sheet(kit, BOARD.w);
    this.mesh.geometry.translate(BOARD.w / 2, (BOARD.line * 3) / 2, 0);
    overlay.group.add(this.mesh);
  }

  hide(): void {
    this.mesh.visible = false;
  }

  show(state: number, corner: Corner = 'left'): void {
    const { mesh } = this;
    const { pane } = this.kit;
    if (state !== this.shown) {
      this.shown = state;
      this.lines = this.write(state);
      this.print.draw();
    }
    const size = Math.min(0.5, (pane.w - INSET - 8) / (corner === 'top' ? 900 : 760), pane.h / 640);
    mesh.visible = true;
    mesh.scale.setScalar(size);
    mesh.position.set(
      // A destra il doppio: la scheda comincia un poco prima della fine dello spazio libero.
      corner === 'right' ? pane.w / 2 - INSET * 2 - this.wide * size : -pane.w / 2 + INSET,
      corner === 'top' ? pane.h / 2 - 12 - this.lines.length * BOARD.line * size : -pane.h / 2 + 12,
      0,
    );
  }
}
