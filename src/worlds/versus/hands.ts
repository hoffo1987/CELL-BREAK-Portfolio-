import * as THREE from 'three/webgpu';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { WorldHand, WorldTarget } from '../../engine/worlds/types';
import { type Lock, polar } from './lock';
import { type Archive, type DrawerId, SLOTS_OPEN } from './vault/archive';
import { BEACONS, LAMPS, WHEEL } from './vault/door';
import type { Floor } from './vault/floor';
import { RACK } from './vault/hall';
import type { Lamp } from './vault/lamp';
import { BACK, DOOR, FLOOR, WING } from './vault/light';
import type { Tables } from './vault/tables';

/**
 * Ciò che la mano può fare nel caveau: girare il volantino, ravvivare i fari del portale, tirare un cassetto, far correre
 * la scala, spingere una lampada dei tavoli, battere sul pavimento. Raggio contro piani e sfere: niente geometrie vere.
 */

/** Fin dove corre la scala, in unità lungo l'ala. */
const RUN = { from: 0.7, to: WING.length - 0.9, rest: 10.4 } as const;
/** Secondi per cui un cassetto toccato resta fuori. */
const STAY = 5.5;
const SIXTH = Math.PI / 3;
/** Secondi che l'onda di luce impiega da un faro del portale al vicino. */
const HOP = 0.13;

interface OpenDrawer {
  id: DrawerId | null;
  pull: number;
  speed: number;
  rise: number;
  effigy: number;
  /** Secondi che restano prima che si richiuda. */
  left: number;
  isLoud: boolean;
}

export interface Hands {
  hand: WorldHand;
  onTap(ray: THREE.Raycaster): void;
  /** Un cassetto esce da solo, senza rumore: succede mentre si legge dello schedario. */
  offer(id: DrawerId, seconds: number): void;
  /** Una spinta al faro della consolle, in radianti al secondo: di lato e in avanti. Le ombre dondolano con lui. */
  push(side: number, ahead: number): void;
  /** Quanta luce in più hanno i sei fari del portale. */
  readonly flare: readonly number[];
  reset(): void;
  step(dt: number, time: number): void;
}

interface HandsInputs {
  lock: Lock;
  archive: Archive;
  lamp: Lamp;
  floor: Floor;
  tables: Tables;
  /** Il gruppo della sala, spostato di lato con la camera. */
  hall: THREE.Group;
  emit: (event: ArtifactEvent) => void;
  reducedMotion: boolean;
}

const same = (a: DrawerId | null, b: DrawerId | null): boolean => a !== null && b !== null && a.bank === b.bank && a.col === b.col && a.row === b.row;

export function createHands({ lock, archive, lamp, floor, tables, hall, emit, reducedMotion }: HandsInputs): Hands {
  const drawers: OpenDrawer[] = Array.from({ length: SLOTS_OPEN }, () => ({ id: null, pull: 0, speed: 0, rise: 0, effigy: 0, left: 0, isLoud: false }));
  const ladder = { at: RUN.rest as number, speed: 0, goal: 0, offset: 0, passed: 0 };
  const swing = { side: 0, ahead: 0, vSide: 0, vAhead: 0 };
  /** L'onda sui fari del portale: da quale parte e da quanti secondi. */
  const wave = { from: 0, age: 9 };
  const flare = Array.from({ length: 6 }, () => 0);
  let held: 'volantino' | 'scala' | 'cassetto' | null = null;
  /** Da quanti secondi il puntatore non è su un cassetto. Anche da fermo il motore lo ridice quattro volte al secondo: un vuoto più lungo è un ritorno, e la luce si riaccende. */
  let away = 0;

  const wheelPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(BACK + WHEEL.z * DOOR.scale));
  const ringPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(BACK + 0.93 * DOOR.scale));
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -FLOOR);
  const centre = new THREE.Vector3();
  const hit = new THREE.Vector3();

  const onWheel = (ray: THREE.Ray): { angle: number; radius: number } | null => {
    if (!ray.intersectPlane(wheelPlane, hit)) return null;
    return polar(hit, centre.set(hall.position.x, DOOR.y, 0));
  };
  const reachesWheel = (ray: THREE.Ray): boolean => {
    const at = lock.isFree ? onWheel(ray) : null;
    // Tutto il disco del volantino, con un bordo largo: a schermo sul telefono è piccolo.
    return at !== null && at.radius < (WHEEL.grip + 0.35) * DOOR.scale;
  };
  /** Il faro del portale sotto il raggio, o -1. */
  const beaconAt = (ray: THREE.Ray): number => {
    if (!ray.intersectPlane(ringPlane, hit)) return -1;
    const { angle, radius } = polar(hit, centre.set(hall.position.x, DOOR.y, 0));
    const nearest = Math.round(angle / SIXTH);
    const beacon = (nearest + 6) % 6;
    const off = Math.hypot(radius - LAMPS * DOOR.scale, (angle - nearest * SIXTH) * radius);
    return beacon < BEACONS && off < 0.75 ? beacon : -1;
  };
  const pendantAt = (ray: THREE.Ray): number => (reducedMotion ? -1 : tables.pick(ray));

  const over = ({ ray }: THREE.Raycaster): WorldTarget | null => {
    if (pendantAt(ray) >= 0) return { id: 'lampada', label: 'Spingi la lampada' };
    if (beaconAt(ray) >= 0) return { id: 'faro', label: 'Ravviva i fari' };
    if (reachesWheel(ray)) return { id: 'volantino', label: 'Gira il volantino', kind: 'drag-y' };
    if (archive.onLadder(ray)) return { id: 'scala', label: 'Fai correre la scala', kind: 'drag-y' };
    const id = archive.pick(ray);
    if (!id) return null;
    if (away > 0.5) archive.point(null);
    away = 0;
    archive.point(id);
    const isOut = drawers.some((drawer) => same(drawer.id, id) && drawer.left > 0);
    return { id: 'cassetto', label: isOut ? 'Chiudi il cassetto' : 'Apri il cassetto' };
  };

  const openDrawer = (id: DrawerId, seconds: number, isLoud: boolean): void => {
    const known = drawers.find((drawer) => same(drawer.id, id));
    if (known) {
      known.left = known.left > 0 && isLoud ? 0 : seconds;
      if (known.left === 0) emit({ type: 'sfx', id: 'plate_slide', gain: 0.45, rate: 0.95 });
      return;
    }
    // Si prende un posto libero; se non ce n'è, quello che sta per richiudersi.
    const free = drawers.find((drawer) => drawer.id === null) ?? drawers.reduce((a, b) => (a.pull < b.pull ? a : b));
    if (free.id) archive.pose(drawers.indexOf(free), free.id, 0, 0, 0);
    Object.assign(free, { id, pull: 0, speed: 0, rise: 0, left: seconds, isLoud, effigy: (id.col * 5 + id.row * 3 + id.bank) % 4 });
    if (!isLoud) return;
    emit({ type: 'sfx', id: 'plate_slide', gain: 0.7, rate: 1.15 });
    emit({ type: 'tap', strength: 0.3 });
  };

  const stepDrawers = (dt: number): void => {
    for (let slot = 0; slot < drawers.length; slot++) {
      const drawer = drawers[slot]!;
      if (!drawer.id) continue;
      const wasOut = drawer.left > 0;
      drawer.left -= dt;
      const target = drawer.left > 0 ? 1 : 0;
      if (reducedMotion) {
        drawer.pull = drawer.rise = target;
      } else {
        // Guide a sfera: scatta fuori, sbatte sul fermo e torna indietro di un dito.
        drawer.speed += ((target - drawer.pull) * 95 - drawer.speed * (target ? 11 : 15)) * dt;
        drawer.pull = Math.max(0, drawer.pull + drawer.speed * dt);
        const up = target && drawer.pull > 0.75 ? 1 : 0;
        drawer.rise += (up - drawer.rise) * Math.min(1, dt * (up ? 5 : 11));
      }
      if (wasOut && drawer.left <= 0 && drawer.isLoud) emit({ type: 'sfx', id: 'plate_slide', gain: 0.4, rate: 0.95 });
      const isShut = !target && drawer.pull < 0.012 && Math.abs(drawer.speed) < 0.4;
      archive.pose(slot, drawer.id, isShut ? 0 : drawer.pull, isShut ? 0 : drawer.rise, drawer.effigy);
      if (!isShut) continue;
      if (drawer.isLoud) emit({ type: 'sfx', id: 'part_tap', gain: 0.5, rate: 0.8 });
      drawer.id = null;
    }
  };

  const stepLadder = (dt: number): void => {
    if (held === 'scala') ladder.speed += ((ladder.goal - ladder.at) * 60 - ladder.speed * 11) * dt;
    else ladder.speed *= Math.exp(-dt * 1.05);
    ladder.at += ladder.speed * dt;
    const stop = THREE.MathUtils.clamp(ladder.at, RUN.from, RUN.to);
    if (stop !== ladder.at) {
      ladder.at = stop;
      if (Math.abs(ladder.speed) > 0.7) emit({ type: 'sfx', id: 'wood_block', gain: Math.min(0.9, 0.25 + Math.abs(ladder.speed) * 0.1), rate: 0.8 });
      ladder.speed *= -0.32;
    }
    // Un colpetto a ogni colonna di cassetti: i rulli passano sulle giunte della rotaia.
    const joint = Math.floor(ladder.at / (RACK.w * 2));
    if (joint !== ladder.passed && Math.abs(ladder.speed) > 0.5) emit({ type: 'sfx', id: 'crown_tick', gain: 0.35, rate: 0.7 });
    ladder.passed = joint;
    archive.slide(ladder.at);
  };

  const stepLamp = (dt: number, time: number): void => {
    // Un pendolo di due metri: poco più di due secondi e mezzo per tornare.
    swing.vSide += (-swing.side * 5.2 - swing.vSide * 0.42) * dt;
    swing.vAhead += (-swing.ahead * 5.2 - swing.vAhead * 0.42) * dt;
    swing.side += swing.vSide * dt;
    swing.ahead += swing.vAhead * dt;
    const breeze = reducedMotion ? 0 : 0.0045;
    lamp.swing(swing.side + Math.sin(time * 0.61) * breeze, swing.ahead + Math.sin(time * 0.47 + 1) * breeze);
  };

  const stepRing = (dt: number): void => {
    if (wave.age > 4) return;
    const before = wave.age;
    wave.age += dt;
    for (let i = 0; i < 6; i++) {
      const far = Math.abs(i - wave.from);
      const since = wave.age - Math.min(far, 6 - far) * HOP;
      flare[i] = since > 0 && wave.age < 4 ? (1 - Math.exp(-since * 18)) * Math.exp(-since * 2.2) * 2.6 : 0;
    }
    for (let hop = 0; hop < 4; hop++) {
      if (before <= hop * HOP && wave.age > hop * HOP) emit({ type: 'sfx', id: 'mic_switch', gain: 0.5 - hop * 0.09, rate: 0.72 + hop * 0.05 });
    }
  };

  return {
    flare,
    hand: {
      over,
      down({ ray }) {
        const pendant = pendantAt(ray);
        if (pendant >= 0) {
          tables.push(pendant, ray);
          emit({ type: 'sfx', id: 'lantern_door', gain: 0.6, rate: 0.85 });
          return true;
        }
        const beacon = beaconAt(ray);
        if (beacon >= 0) {
          wave.from = beacon;
          wave.age = 0;
          return true;
        }
        if (reachesWheel(ray)) {
          held = 'volantino';
          lock.grab(onWheel(ray)!.angle);
          emit({ type: 'sfx', id: 'part_tap', gain: 0.4, rate: 0.9 });
          return true;
        }
        if (archive.onLadder(ray)) {
          held = 'scala';
          ladder.offset = (archive.alongWing(ray) ?? ladder.at) - ladder.at;
          ladder.goal = ladder.at;
          emit({ type: 'sfx', id: 'wood_block', gain: 0.35, rate: 1.1 });
          return true;
        }
        if (!archive.pick(ray)) return false;
        held = 'cassetto';
        return true;
      },
      move({ ray }) {
        if (held === 'volantino') {
          const at = onWheel(ray);
          if (at && at.radius > 0.3) lock.drag(at.angle);
        }
        // Il puntatore va anche oltre il fermo, la scala no: la molla ce la sbatterebbe contro a ogni fotogramma.
        if (held === 'scala') ladder.goal = THREE.MathUtils.clamp((archive.alongWing(ray) ?? ladder.goal + ladder.offset) - ladder.offset, RUN.from, RUN.to);
      },
      up({ ray }, isTap) {
        if (held === 'volantino') {
          if (isTap) lock.notch();
          else lock.release();
        } else if (held === 'scala') {
          // Chi la tocca e basta le dà una spinta, verso la parte con più strada.
          if (isTap) ladder.speed = ladder.at > (RUN.from + RUN.to) / 2 ? -5 : 5;
          if (isTap && reducedMotion) ladder.at = ladder.at > (RUN.from + RUN.to) / 2 ? RUN.from + 1 : RUN.to - 1;
          if (reducedMotion) ladder.speed = 0;
        } else if (held === 'cassetto' && isTap) {
          const id = archive.pick(ray);
          if (id) openDrawer(id, STAY, true);
        }
        held = null;
      },
    },
    onTap({ ray }) {
      if (!ray.intersectPlane(floorPlane, hit) || hit.z < BACK) return;
      floor.strike(hit.x, hit.z);
      emit({ type: 'sfx', id: 'medal_ring', gain: 0.35, rate: 0.6 });
    },
    offer(id, seconds) {
      openDrawer(id, seconds, false);
    },
    push(side, ahead) {
      if (reducedMotion) return;
      swing.vSide += side;
      swing.vAhead += ahead;
    },
    reset() {
      drawers.forEach((drawer, slot) => {
        if (drawer.id) archive.pose(slot, drawer.id, 0, 0, 0);
        drawer.id = null;
      });
      held = null;
      wave.age = 9;
      flare.fill(0);
      ladder.speed = swing.side = swing.ahead = swing.vSide = swing.vAhead = 0;
      ladder.at = RUN.rest;
      archive.slide(ladder.at);
      archive.point(null);
      lamp.swing(0, 0);
    },
    step(dt, time) {
      away += dt;
      archive.fade(dt);
      stepDrawers(dt);
      stepLadder(dt);
      stepLamp(dt, time);
      stepRing(dt);
    },
  };
}
