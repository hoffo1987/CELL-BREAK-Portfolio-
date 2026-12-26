import * as THREE from 'three/webgpu';
import { modelWorldMatrix, mrt, positionLocal, uniform, vec2, vec4 } from 'three/tsl';
import type { Vec2Node } from '../../engine/worlds/types';
import { packMotion } from './accumulate';

interface Track {
  object: THREE.Object3D;
  now: THREE.Matrix4;
  before: THREE.Matrix4;
}

/**
 * I vettori di movimento tra gli ultimi due passi della scena. Quelli già pronti di three misurano tra due disegni:
 * su una macchina che ne salta qualcuno direbbero che tutto corre.
 */
export class Motion {
  /** Da dare a `mrtNode`: chi si sposta e basta… */
  readonly moving: THREE.MRTNode;
  /** …chi cambia disegno restando al suo posto… */
  readonly changing: THREE.MRTNode;
  /** …e chi si disegna dopo la ricostruzione, a piena risoluzione: menu, scritte, HUD. */
  readonly crisp: THREE.MRTNode;
  private readonly now = uniform(new THREE.Matrix4());
  private readonly before = uniform(new THREE.Matrix4());
  private readonly tracks: Track[] = [];
  private readonly spot = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    const wasAt = uniform(new THREE.Matrix4()).onObjectUpdate(({ object }) => (object?.userData.wasAt as THREE.Matrix4 | undefined) ?? object?.matrixWorld);
    const here = this.now.mul(modelWorldMatrix).mul(vec4(positionLocal, 1));
    const there = this.before.mul(wasAt).mul(vec4(positionLocal, 1));
    const shift = here.xy.div(here.w).sub(there.xy.div(there.w)) as unknown as Vec2Node;
    this.moving = mrt({ partId: packMotion(shift) });
    this.changing = mrt({ partId: packMotion(shift, true) });
    // Il canale delle normali qui non lo legge nessuno, e il bianco non è la normale di niente: vuol dire «dopo».
    // Senza vettore: una scritta non si ricompone, e chi le sta accanto non deve prendere il suo.
    this.crisp = mrt({ partId: packMotion(vec2(0) as unknown as Vec2Node), normal: vec4(1) });
  }

  /** Da ora i vettori di `object` contano anche quanto si sposta lui, non solo la camera. */
  track(object: THREE.Object3D): void {
    const track = { object, now: object.matrixWorld.clone(), before: object.matrixWorld.clone() };
    object.userData.wasAt = track.before;
    this.tracks.push(track);
  }

  /** Una volta per passo, quando camera e oggetti sono già al loro posto. */
  step(): void {
    for (const { object, now, before } of this.tracks) {
      before.copy(now);
      now.copy(object.matrixWorld);
    }
    this.before.value.copy(this.now.value);
    this.now.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
  }

  /** Quanto si è spostato sullo schermo, da un passo all'altro, un punto che era in `from` e ora è in `to`: metà schermo = 1, y verso il basso. */
  shift(from: THREE.Vector3, to: THREE.Vector3, out: THREE.Vector2): THREE.Vector2 {
    const { spot } = this;
    spot.copy(to).applyMatrix4(this.now.value);
    out.set(spot.x, spot.y);
    spot.copy(from).applyMatrix4(this.before.value);
    return out.set(out.x - spot.x, spot.y - out.y);
  }

  dispose(): void {
    for (const { object } of this.tracks) delete object.userData.wasAt;
  }
}
