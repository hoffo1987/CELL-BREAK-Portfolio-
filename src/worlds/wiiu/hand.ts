import * as THREE from 'three/webgpu';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { WorldHand, WorldTarget } from '../../engine/worlds/types';
import { ISLE, LANE } from './props';
import type { Riders } from './riders';
import { WHEEL } from './sea';
import type { Slip } from './slip';
import type { Stage } from './stage';
import { NOTICE } from './notice';
import type { Wind } from './wind';

/**
 * Le mani. Trascinando nell'aria si soffia; un tocco preme un'onda, apre l'isola, spinge la barca, tira lo spago.
 * Sulla lente e sulla ruota il trascinamento muove quelle.
 */

type Thing = 'lente' | 'ruota' | 'spago' | 'isola' | 'barca' | 'onda' | 'aria';

export interface HandParts {
  camera: THREE.PerspectiveCamera;
  stage: Stage;
  slip: Slip;
  riders: Riders;
  wind: Wind;
  /** Distanza di ciò che si è venuti a guardare: la raffica nasce poco più vicina. */
  subject(): number;
  /** Quanto è inclinato il teatro. */
  lean(): number;
  /** Le ruote si vedono solo da dietro le quinte. */
  isBackstage(): boolean;
  /** Mette a fuoco un punto del teatro per un momento. */
  attend(x: number, y: number, z: number): void;
  /** Il puntatore è accanto alla scheda: il nome di ciò che tocca deve stare dall'altra parte. */
  hug(isByPanel: boolean): void;
  emit(event: ArtifactEvent): void;
}

export interface Reach {
  hand: WorldHand;
  /** Una raffica da un lato all'altro di ciò che si vede. `force` con segno. */
  blowAcross(force: number): void;
}

export function createHand({ camera, stage, slip, riders, wind, subject, lean, isBackstage, attend, hug, emit }: HandParts): Reach {
  const forward = new THREE.Vector3();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const ball = new THREE.Sphere();
  const box = new THREE.Box3();

  let held: Thing | null = null;
  let isMoved = false;
  /** Quanto si è spostata la mano da quando è giù, e quanto può tremare un dito che tocca (sei pixel): in altezze di schermo. */
  const drift = new THREE.Vector2();
  let slack = 0;
  let hasBlown = false;
  let lastSound = 0;
  let row = -1;
  /** L'onda su cui la mano è scesa, e dove: `over` continua a cercare anche con la mano giù, e riscrive `row` e `spot`. */
  const pressed = { row: -1, x: 0 };
  let label: WorldTarget | null = null;

  /** Distanza della raffica dalla camera. */
  const near = (): number => subject() * 0.85;
  const heightAt = (distance: number): number => 2 * Math.tan((camera.fov * Math.PI) / 360) * distance;
  /** La scheda comincia a metà schermo. */
  const isByPanel = (ray: THREE.Ray): boolean => camera.aspect > 1 && spot.copy(ray.origin).add(ray.direction).project(camera).x > -0.2;
  const inAir = (ray: THREE.Ray, out: THREE.Vector3): THREE.Vector3 => {
    camera.getWorldDirection(forward);
    return out.copy(ray.origin).addScaledVector(ray.direction, near() / Math.max(0.2, ray.direction.dot(forward)));
  };
  /** Da dietro le quinte la destra dello schermo è la sinistra del teatro. */
  const facing = (): number => (camera.matrixWorld.elements[0]! < 0 ? -1 : 1);
  const touches = (ray: THREE.Ray, x: number, y: number, z: number, radius: number): boolean => {
    ball.center.set(x + lean() * z, y, z);
    ball.radius = radius;
    return ray.intersectsSphere(ball);
  };

  const find = ({ ray }: THREE.Raycaster): Thing => {
    if (riders.touches(ray)) return 'lente';
    if (slip.isHung) {
      const { x, y, z } = slip.group.position;
      box.min.set(x - NOTICE.w / 2 - 0.1, y - NOTICE.h / 2 - 0.1, z - 0.1);
      box.max.set(x + NOTICE.w / 2 + 0.1, y + 3.4, z + 0.2);
      if (ray.intersectsBox(box)) return 'spago';
    }
    if (isBackstage()) return touches(ray, WHEEL.x, WHEEL.y, WHEEL.z, WHEEL.radius * 1.15) ? 'ruota' : 'aria';
    if (touches(ray, stage.boatX, LANE.y + 0.75, LANE.z, 0.85)) return 'barca';
    if (touches(ray, ISLE.x, ISLE.y + 0.35, ISLE.z, 0.85)) return 'isola';
    row = stage.rowAt(ray, spot);
    return row >= 0 ? 'onda' : 'aria';
  };

  const LABELS: Record<Exclude<Thing, 'aria' | 'isola'>, WorldTarget> = {
    lente: { id: 'lente', label: 'Muovi la lente' },
    ruota: { id: 'ruota', label: 'Gira la ruota' },
    spago: { id: 'spago', label: 'Tira lo spago' },
    barca: { id: 'barca', label: 'Spingi la barca' },
    onda: { id: 'onda', label: "Premi l'onda" },
  };
  const ISLES: readonly [WorldTarget, WorldTarget] = [{ id: 'isola', label: "Apri l'isola" }, { id: 'isola', label: "Chiudi l'isola" }];
  const AIR: WorldTarget = { id: 'aria', label: 'Trascina per soffiare' };

  const sound = (id: 'paper_slide' | 'wind_gust' | 'wood_block' | 'dial_click', gain: number, rate = 1): void => {
    emit({ type: 'sfx', id, gain, rate });
  };

  const tap = (thing: Thing): void => {
    switch (thing) {
      case 'onda':
        stage.press(pressed.row, pressed.x, pressed.x > 0 ? -1 : 1);
        sound('wood_block', 0.5, 1.25 - pressed.row * 0.05);
        emit({ type: 'tap', strength: 0.3 });
        break;
      case 'isola':
        stage.toggleIsle();
        attend(ISLE.x, ISLE.y + 0.5, ISLE.z);
        sound('paper_slide', 0.8, stage.isIsleOpen ? 1.1 : 0.9);
        break;
      case 'barca':
        stage.push();
        attend(stage.boatX, LANE.y + 0.75, LANE.z);
        sound('wood_block', 0.6, 0.8);
        break;
      case 'spago':
        slip.pull();
        sound('paper_slide', 0.7, 1.2);
        break;
      case 'ruota':
        wind.crank(1.9);
        sound('dial_click', 0.7, 0.8);
        break;
      default:
    }
  };

  return {
    hand: {
      over(caster) {
        const thing = find(caster);
        hug(isByPanel(caster.ray));
        if (thing === 'aria') label = hasBlown ? null : AIR;
        else label = thing === 'isola' ? ISLES[stage.isIsleOpen ? 1 : 0] : LABELS[thing];
        return label;
      },
      down(caster) {
        held = find(caster);
        pressed.row = row;
        pressed.x = spot.x;
        isMoved = false;
        drift.set(0, 0);
        slack = 6 / innerHeight;
        if (held === 'lente') riders.slide(caster.ray, true);
        return true;
      },
      move({ ray }, dx, dy) {
        if (held === 'lente') {
          riders.slide(ray, false);
          return;
        }
        if (held === 'ruota') {
          wind.crank((dx * facing() - dy) * 5);
          return;
        }
        // Qualunque cosa ci sia sotto, se la mano si sposta è vento.
        if (!isMoved) {
          if (drift.set(drift.x + dx, drift.y + dy).length() <= slack) return;
          isMoved = true;
          hasBlown = true;
          wind.begin(inAir(ray, from), camera.getWorldDirection(forward), heightAt(near()));
          sound('paper_slide', 0.35, 1.3);
        }
        wind.draw(inAir(ray, to), dx * facing());
        const now = performance.now();
        if (Math.abs(dx) > 0.02 && now - lastSound > 420) {
          lastSound = now;
          sound('wind_gust', 0.4 + Math.min(0.5, Math.abs(wind.force) * 0.25), 0.92 + Math.min(0.3, Math.abs(dx) * 3));
        }
      },
      up(_, isTap) {
        if (isMoved) wind.end();
        else if (isTap && held) tap(held);
        held = null;
      },
    },
    blowAcross(force) {
      camera.getWorldDirection(forward);
      const distance = near();
      const height = heightAt(distance);
      const flow = Math.sign(force) * facing();
      // Attraversa da un capo all'altro la parte di scena lasciata libera, un po' sopra il centro.
      const reach = Math.min(0.46 * height, 0.44 * height * camera.aspect);
      spot.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      to.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const middle = camera.aspect > 1 ? -0.255 * height * camera.aspect : 0;
      from.copy(camera.position).addScaledVector(forward, distance).addScaledVector(to, height * 0.17).addScaledVector(spot, middle);
      to.copy(from).addScaledVector(spot, reach * flow);
      from.addScaledVector(spot, -reach * flow);
      wind.blow(from, to, forward, height, force);
      sound('wind_gust', 0.6);
    },
  };
}
