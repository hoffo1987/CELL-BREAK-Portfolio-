import * as THREE from 'three/webgpu';
import { cameraPosition, dot, mix, normalize, normalWorld, positionWorld, pow, texture, uniform, uv, vec3 } from 'three/tsl';
import type { ProjectEntry } from '../../types/project';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Aria } from './aria';
import { buildCamp, flame, SLATE_SIZE, slateMap } from './arredi';
import { filmCamera, focusRing, monitorMatrix, rigMatrix, RING_AT, SCREEN } from './macchina';
import type { Prop } from './mano';
import { CM, lightMaterial, propMaterial } from './officina';
import { SPOT } from './piani';
import type { Keep } from './posa';
import type { Ground } from './prato';
import type { Schermo } from './schermo';

/** Tutto ciò che sta dietro l'obiettivo e che nel film non si vede: la macchina da presa, la sedia, la cassa, la lanterna, il ciak. */

/** Quanto sta aperta l'asticella del ciak, in radianti, e i tempi della battuta. */
const OPEN = 0.42;
const CLAP = { shut: 0.09, hold: 0.9, lift: 0.5 };
/** Quanti radianti fa la ghiera dal primo soggetto al secondo. */
const THROW = 3.9;
/** Sotto questa distanza l'occhio è dentro la macchina da presa. */
const INSIDE = 0.34;

export interface Troupe {
  group: THREE.Group;
  /** Il ciak: battuto, si chiude di colpo e dopo un momento si riapre. Il monitor: toccandolo gira la ghiera, e il fuoco cambia lì dentro. */
  props: readonly Prop[];
  /** In cima alla sedia del regista. */
  perch: THREE.Vector3;
  /** `isOnSet`: l'inquadratura di adesso guarda anche dietro l'obiettivo. */
  update(dt: number, eye: THREE.Vector3, isOnSet: boolean, focus: number, hour: number, time: number): void;
}

interface Options {
  isCalm: boolean;
  onClap(): void;
  onFocus(): void;
}

export function buildTroupe(air: Aria, ground: Ground, screen: Schermo, project: ProjectEntry, keep: Keep, { isCalm, onClap, onFocus }: Options): Troupe {
  const group = new THREE.Group();
  const paint = keep(propMaterial(air));
  const camp = buildCamp(ground);
  const still = (geometry: THREE.BufferGeometry, material: THREE.Material, matrix?: THREE.Matrix4): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(geometry), material);
    mesh.matrixAutoUpdate = false;
    if (matrix) mesh.matrix.copy(matrix);
    group.add(mesh);
    return mesh;
  };
  still(filmCamera(ground), paint);
  const ring = still(focusRing(), paint);
  // Il vetro sta un soffio davanti alla cornice.
  const front = monitorMatrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.1 * CM));
  still(new THREE.PlaneGeometry(SCREEN.width, SCREEN.height), screen.material, front);
  still(camp.geometry, paint);

  const glow = uniform(0);
  // Bianca al centro, arancio sul bordo: è il bordo che la fa sembrare fuoco e non una lampadina.
  const core = pow(dot(normalWorld, normalize(cameraPosition.sub(positionWorld))).clamp(0, 1), 1.7);
  const fire = still(flame(), keep(lightMaterial(mix(vec3(2.6, 0.55, 0.04), vec3(8, 4.4, 1.5), core).mul(glow as unknown as FloatNode) as unknown as Vec3Node)));
  fire.matrix.setPosition(camp.lamp);
  air.lamp.value.set(camp.lamp.x, camp.lamp.y, camp.lamp.z, 0);

  // ---------------------------------------------------------------- ciak
  const map = keep(slateMap(project));
  const slatePaint = keep(propMaterial(air, texture(map, uv()).rgb as unknown as Vec3Node));
  still(plank(SLATE_SIZE.w, SLATE_SIZE.h, 0, 1 - 104 / 736).translate(0, SLATE_SIZE.h / 2, 0), slatePaint, camp.slate);
  still(plank(SLATE_SIZE.w, SLATE_SIZE.stick, 1 - 104 / 736, 1).translate(0, SLATE_SIZE.h + SLATE_SIZE.stick / 2, 0), slatePaint, camp.slate);
  const high = still(plank(SLATE_SIZE.w, SLATE_SIZE.stick, 1 - 104 / 736, 1).translate(SLATE_SIZE.w / 2, SLATE_SIZE.stick / 2, 0), slatePaint);
  const hinge = camp.slate.clone().multiply(new THREE.Matrix4().makeTranslation(-SLATE_SIZE.w / 2, SLATE_SIZE.h + SLATE_SIZE.stick, 0));
  const swing = new THREE.Matrix4();
  /** Il ciak come lo sente la mano: un po' più grande di com'è, che col dito si prenda. */
  const grip = new THREE.Box3(new THREE.Vector3(-SLATE_SIZE.w * 0.7, -0.02, -0.05), new THREE.Vector3(SLATE_SIZE.w * 0.75, SLATE_SIZE.h * 1.75, 0.05));
  const toSlate = camp.slate.clone().invert();
  const pane = new THREE.Box3(new THREE.Vector3(-0.56 * SCREEN.width, -0.62 * SCREEN.height, -0.01), new THREE.Vector3(0.56 * SCREEN.width, 0.6 * SCREEN.height, 0.012));
  const toMonitor = monitorMatrix.clone().invert();
  const local = new THREE.Ray();
  const spot = new THREE.Vector3(...SPOT);
  const turn = new THREE.Matrix4();
  let clock = 99;
  let isNear = false;
  let isClose = false;

  const opening = (): number => {
    if (isCalm) return clock < CLAP.hold ? 0 : 1;
    if (clock < CLAP.shut) return 1 - (clock / CLAP.shut) ** 2;
    const rise = THREE.MathUtils.clamp((clock - CLAP.shut - CLAP.hold) / CLAP.lift, 0, 1);
    return rise * rise * (3 - 2 * rise);
  };

  return {
    group,
    props: [
      {
        over: (ray) => (isNear && local.copy(ray).applyMatrix4(toSlate).intersectsBox(grip) ? { id: 'ciak', label: 'Batti il ciak', kind: 'press' } : null),
        press() {
          clock = 0;
          onClap();
        },
      },
      {
        // Dal campo base è un francobollo: il fuoco si gira solo da vicino.
        over: (ray) => (isClose && local.copy(ray).applyMatrix4(toMonitor).intersectsBox(pane) ? { id: 'monitor', label: 'Sposta il fuoco', kind: 'press' } : null),
        press: onFocus,
      },
    ],
    perch: camp.perch,
    update(dt, eye, isOnSet, focus, hour, time) {
      clock += dt;
      const away = eye.distanceTo(spot);
      const isSeen = isOnSet && away > INSIDE;
      isNear = isSeen && away < 5;
      isClose = isSeen && away < 1;
      group.visible = isSeen;
      if (!isSeen) {
        air.lamp.value.w = 0;
        return;
      }
      ring.matrix.copy(rigMatrix).multiply(turn.makeRotationZ(-focus * THROW).setPosition(0, 0, RING_AT));
      high.matrix.copy(hinge).multiply(swing.makeRotationZ(opening() * OPEN));
      // La lanterna si accende quando il sole se ne va; il fiato è lento, appena percettibile.
      const breath = isCalm ? 0 : Math.sin(time * 2.1) * 0.03 + Math.sin(time * 5.3 + 1) * 0.02;
      const lit = THREE.MathUtils.smoothstep(hour, 1, 1.9) * (1 + breath);
      glow.value = lit;
      air.lamp.value.w = lit * 0.8;
    },
  };
}

/** Una tavola sottile: davanti il pezzo di disegno tra `low` e `high`, il resto prende il nero del bordo. */
function plank(w: number, h: number, low: number, high: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, 0.9 * CM);
  const at = geometry.getAttribute('uv') as THREE.BufferAttribute;
  // Le facce della scatola stanno in fila quattro vertici alla volta: la quinta guarda avanti.
  for (let i = 0; i < at.count; i++) {
    if (Math.floor(i / 4) === 4) at.setXY(i, at.getX(i), low + (high - low) * at.getY(i));
    else at.setXY(i, 0.008, 0.845);
  }
  return geometry;
}
