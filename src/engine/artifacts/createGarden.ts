import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { AXIS, CHERRIES, FALL, FLOORS, GROUND, POLE, SUMMIT, TIERS, TORII, toScene, VOXEL } from '../../worlds/garden/plan';
import { getMoment, HOUR_COMMAND, HOURS, type Hour, SEASON_COMMAND, SEASONS, type Season, setMoment } from '../../worlds/garden/state';
import { SLOTS, type SlotName } from '../palette';
import { clamp } from '../physics';
import type { SolidGroup } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactRig } from './types';

/**
 * L'isola con la pagoda a cinque piani. Nella base è fatta di blocchi grandi; nel mondo gli stessi pezzi
 * diventano cubi fini, che `scene.ts` costruisce e infila nelle mesh `…-cubi` preparate qui.
 */
export async function load(): Promise<ArtifactFactory> {
  return create;
}

/** Blocco dato per estremi, in cubi (compresi). */
type Block = readonly [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];

/** Più blocchi con un contorno solo: a china conta la sagoma, non il singolo blocco. */
function blocks(list: readonly Block[]): THREE.BufferGeometry {
  const pieces = list.map(([x0, y0, z0, x1, y1, z1]) => {
    const geometry = new THREE.BoxGeometry((x1 - x0) * VOXEL, (y1 - y0) * VOXEL, (z1 - z0) * VOXEL);
    return geometry.translate(...toScene((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
  });
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  return merged;
}

/** Un ovale a gradoni, come si disegna con i cubi. */
function oval(rx: number, rz: number, y0: number, y1: number, step = 5): Block[] {
  const rows: Block[] = [];
  for (let z = -rz; z < rz; z += step) {
    const half = Math.round((rx * Math.sqrt(1 - ((z + step / 2) / rz) ** 2)) / step) * step;
    if (half > 0) rows.push([-half, y0, z, half, y1, z + step]);
  }
  return rows;
}

const square = (half: number, y0: number, y1: number): Block => [AXIS.x + 0.5 - half, y0, AXIS.z + 0.5 - half, AXIS.x + 0.5 + half, y1, AXIS.z + 0.5 + half];

const solidOf = (part: SolidGroup): THREE.Mesh => part.group.children.find((child) => child.userData.isSolid) as THREE.Mesh;

/** Cambia lo slot di un pezzo già fuso: la forma resta, cambia il colore, come fa il progetto vero. */
function repaint(part: SolidGroup, slot: SlotName): void {
  const cel = solidOf(part).geometry.getAttribute('aCel') as THREE.BufferAttribute;
  for (let i = 0; i < cel.count; i++) cel.setX(i, SLOTS.indexOf(slot));
  cel.needsUpdate = true;
}

const LEAVES: Record<Season, SlotName> = { primavera: 'accent', estate: 'tint1', autunno: 'tint2', inverno: 'chalk' };
const LAWN: Record<Season, SlotName> = { primavera: 'tint1', estate: 'tint1', autunno: 'tint3', inverno: 'chalk' };

/** Dove sta il sole sulla sua ruota attorno all'isola; la luna gli sta di fronte. */
const SUN_ANGLE: Record<Hour, number> = { alba: 0.56, giorno: 2.2, tramonto: 2.5, notte: 5.34 };
const WHEEL = { y: 0.12, z: -0.7, radius: 1.68 };
const LAMPS: Record<Hour, number> = { alba: 0.35, giorno: 0, tramonto: 0.8, notte: 1 };
const RIM_POWER: Record<Hour, number> = { alba: 0.85, giorno: 0.75, tramonto: 1, notte: 1.2 };

/** Quanto si apre la pagoda: tirando la guglia, e toccando un piano. */
const GAP = 0.125;
const FULL_PULL = GAP * (TIERS.length - 1);
const OPEN_FLOOR = 0.34;
const GRAVITY = 9;
/** Un trascinamento finisce anche quando lo interrompe il telefono. */
const DRAG_ENDS = ['pointerup', 'pointercancel'] as const;

/** Un piano sollevato: sale a mano, ricade per peso e rimbalza una volta. */
class Lift {
  value = 0;
  target = 0;
  private speed = 0;

  hop(speed: number): void {
    this.speed = speed;
    this.value = Math.max(this.value, 0.001);
  }

  /** Vero nel momento in cui tocca il piano di sotto. */
  step(dt: number): boolean {
    if (this.value < this.target) {
      this.value += (this.target - this.value) * Math.min(1, dt * 13);
      this.speed = 0;
      return false;
    }
    if (this.value === this.target) return false;
    this.speed -= GRAVITY * dt;
    this.value += this.speed * dt;
    if (this.value > this.target) return false;
    this.value = this.target;
    const landed = this.speed < -0.5;
    if (landed) this.hop(-this.speed * 0.3);
    return landed;
  }
}

function create({ kit, project, interactSfx, emit }: ArtifactContext): ArtifactRig {
  /** Il posto dei cubi fini: un granello, finché il mondo non porta la geometria vera. */
  const fine = (part: SolidGroup, name: string): SolidGroup => part.moving(`${name}-cubi`).onlyIn('world').add(new THREE.BoxGeometry(0.001, 0.001, 0.001), 'body');
  const coarse = (part: SolidGroup, name: string, at?: readonly [number, number, number]): SolidGroup => part.moving(name, at).onlyIn('hub');

  // ---------------------------------------------------------------- isola
  const island = kit.part('isola', { explode: [0, -0.47, 0], anchor: toScene(33, 2, 2) });
  fine(island, 'isola');
  fine(island, 'gocce');
  fine(island, 'carpe');
  fine(island, 'ciliegi').asControl('stagione');

  const ground = coarse(island, 'terra');
  const lawn = coarse(island, 'prato');
  const crowns = coarse(island, 'chiome').asControl('stagione');
  lawn.add(blocks(oval(33, 30, 1, GROUND + 1)), 'tint1');
  ground.add(blocks(oval(31, 28, -4, 1)), 'copper');
  ground.add(blocks([...oval(25, 20, -9, -4), ...oval(15, 12, -14, -9), ...oval(8, 6, -18, -14, 3)]), 'steel');
  for (const [x, z, low] of [[-26, 6, -13], [-14, 16, -12], [23, 8, -14], [12, 17, -11]] as const) ground.add(blocks([[x, low, z, x + 2.5, -3, z + 2.5]]), 'tint1');
  ground.add(blocks([0, 1, 2].map((i): Block => [TORII.x - 4, -1 + i * 2, 29 - i * 3, TORII.x + 5, 1 + i * 2, 32 - i * 3])), 'cream');
  ground.add(blocks([[TORII.x - 3, GROUND + 1, 7, TORII.x + 4, GROUND + 1.6, 23]]), 'cream');
  ground.add(blocks([square(12, GROUND + 1, 6)]), 'steel');

  // Torii: due pali, la trave e l'architrave nero con le punte in su.
  const gate = (x0: number, y0: number, x1: number, y1: number, depth = 1.5): Block => [TORII.x + 0.5 + x0, y0, TORII.z + 1 - depth, TORII.x + 0.5 + x1, y1, TORII.z + 1 + depth];
  ground.add(blocks([gate(-6.5, 4, -3.8, 13), gate(3.8, 4, 6.5, 13), gate(-7.5, 9.5, 7.5, 11.5, 1), gate(-8.5, 13, 8.5, 15)]), 'tint2');
  ground.add(blocks([gate(-9, 15, 9, 17, 2), gate(-11.5, 16, -8, 18.4, 2), gate(8, 16, 11.5, 18.4, 2)]), 'rubber');

  // Montagna, cascata, laghetto.
  const peak = (x: number, z: number, half: number, y0: number, y1: number): Block => [x - half, y0, z - half, x + half, y1, z + half];
  ground.add(blocks([peak(-19, -14, 11, 4, 10), peak(-19, -15, 8, 10, 17), peak(-19, -16, 5, 17, 24)]), 'gunmetal');
  lawn.add(blocks([peak(-19, -16, 5.4, 23, 25)]), 'tint1');
  ground.add(blocks([[FALL.x0 - 1.5, GROUND + 1, -5, FALL.x1 + 1.5, FALL.y, -2.4]]), 'chalk');
  ground.add(blocks([[-27, GROUND + 1, -3, -13, GROUND + 1.8, 7]]), 'secondary');

  // Palo delle carpe e padiglione.
  ground.add(blocks([[POLE.x - 0.6, 4, POLE.z - 0.6, POLE.x + 0.9, POLE.top, POLE.z + 0.9]]), 'copper');
  const banner = island.moving('carpe', toScene(POLE.x + 1, 0, POLE.z)).onlyIn('hub');
  const fish = (y: number, length: number, h: number, slot: SlotName): void => {
    banner.add(new THREE.BoxGeometry(length * VOXEL, h * VOXEL, h * VOXEL), slot, { at: [(length / 2 + 0.5) * VOXEL, y * VOXEL, 0] });
  };
  fish(POLE.top - 4, 14, 3.4, 'rubber');
  fish(POLE.top - 9, 12, 3.2, 'tint2');
  fish(POLE.top - 13.6, 10, 2.8, 'secondary');
  ground.add(blocks([[19.5, 4, -4.5, 28.5, 10, 4.5]]), 'tint2');
  ground.add(blocks([[17.5, 10, -6.5, 30.5, 12, 6.5], [20.5, 12, -3.5, 27.5, 14, 3.5]]), 'tint3');

  CHERRIES.forEach(({ x, z, size }, i) => {
    const y = i === 2 ? 25 : GROUND + 1;
    const h = 5 + 4 * size;
    const r = 7.6 * size;
    ground.add(blocks([[x - 1.3, y, z - 1.3, x + 1.3, y + h, z + 1.3]]), 'copper');
    crowns.add(
      blocks([
        [x - r, y + h - 1, z - r * 0.8, x + r, y + h + r * 0.55, z + r * 0.8],
        [x - r * 0.7, y + h - 1.6, z - r * 1.15, x + r * 0.6, y + h + r * 0.35, z + r * 1.15],
        [x - r * 0.6, y + h + r * 0.4, z - r * 0.55, x + r * 0.5, y + h + r * 0.95, z + r * 0.6],
      ]),
      'accent',
    );
  });

  // Il sole e la luna su una ruota attorno all'isola: sono il comando dell'ora.
  const wheel = island.moving('ruota', [0, WHEEL.y, WHEEL.z]);
  const celestial = (name: string, side: number, slot: SlotName): SolidGroup => {
    const body = wheel.moving(name, [WHEEL.radius * side, 0, 0]).asControl('ora');
    fine(body, name);
    const size = 0.27;
    const cross = ([w, h, d]: readonly [number, number, number]): THREE.BufferGeometry => new THREE.BoxGeometry(size * w, size * h, size * d);
    coarse(body, `${name}-blocchi`).add(mergeGeometries([cross([1, 1.5, 1]), cross([1.5, 1, 1]), cross([1, 1, 1.5])], false), slot, { glow: 1 });
    return body;
  };
  const sun = celestial('sole', 1, 'tint3');
  const moon = celestial('luna', -1, 'chalk');

  // ---------------------------------------------------------------- pagoda
  const snowCaps: SolidGroup[] = [];
  const windows: SolidGroup[] = [];
  const floors = TIERS.map(({ wall, height, roof }, i) => {
    const y0 = FLOORS[i]!;
    const eave = y0 + height + 1;
    const top = FLOORS[i + 1]!;
    // Salendo, il punto a cui si attacca la scheda va un filo a sinistra: nella base i tre piani alti finiscono da quel lato, in ordine.
    const part = kit.part(`piano-${i + 1}`, { explode: [0, -0.28 + i * 0.19, 0], anchor: toScene(AXIS.x + roof, eave + 1, AXIS.z + 1 + i) });
    fine(part, `piano-${i + 1}`);
    const shell = coarse(part, `piano-${i + 1}-blocchi`);
    shell.add(blocks([square(wall + 0.5, y0, eave)]), 'tint2');
    const inner = wall - 1.6;
    const glass = coarse(part, `finestre-${i + 1}`);
    windows.push(glass);
    const [cx, cz] = [AXIS.x + 0.5, AXIS.z + 0.5];
    glass.add(blocks([[cx - inner, y0 + 1, cz - wall - 0.9, cx + inner, eave - 1.2, cz + wall + 0.9], [cx - wall - 0.9, y0 + 1, cz - inner, cx + wall + 0.9, eave - 1.2, cz + inner]]), 'cream', { glow: 0.8 });
    const corner = (size: number, y: number, h: number): Block[] =>
      [-1, 1].flatMap((sx) => [-1, 1].map((sz): Block => [cx + sx * roof - size, y, cz + sz * roof - size, cx + sx * roof + size, y + h, cz + sz * roof + size]));
    const steps: Block[] = [square(roof + 0.5, eave - 0.3, eave + 1.4), square(roof - 1.8, eave + 1.4, eave + 2.5)];
    if (top > eave + 2.6) steps.push(square(roof - 4.2, eave + 2.5, Math.max(top, eave + 3.4)));
    shell.add(blocks([...steps, ...corner(1.7, eave + 0.6, 2.2)]), 'secondary');
    shell.add(blocks(corner(1, eave + 2.8, 2)), 'tint3');
    const snow = part.moving(`neve-${i + 1}`, [cx * VOXEL, 0, cz * VOXEL]).onlyIn('hub');
    snow.add(blocks([square(roof + 0.9, eave + 1.3, eave + 2), square(roof - 1.5, eave + 2.4, eave + 3.1)]).translate(-cx * VOXEL, 0, -cz * VOXEL), 'chalk');
    snowCaps.push(snow);
    return part;
  });
  const crown = floors[floors.length - 1]!;
  const spire = crown.moving('guglia').asControl('guglia');
  fine(spire, 'guglia');
  const rod = coarse(spire, 'asta');
  const base = FLOORS[TIERS.length]!;
  rod.add(blocks([square(1, base, SUMMIT + 1), square(2.4, base, base + 2.4), ...[0, 1, 2, 3].map((i) => square(2.1 - i * 0.12, base + 4 + i * 3, base + 5.6 + i * 3))]), 'tint3');
  kit.finish();

  // ---------------------------------------------------------------- stato
  const lifts = TIERS.map(() => new Lift());
  let pull = 0;
  /** Secondi per cui la guglia resta su da sola, dopo una pressione dal pannello. */
  let hold = 0;
  let openFloor = 0;
  let shown = getMoment();
  let angle = SUN_ANGLE[shown.hour];
  let lamps = LAMPS[shown.hour];
  let snowfall = 0;
  const facing = new THREE.Quaternion();
  const turn = new THREE.Euler();

  const release = (): void => {
    pull = 0;
    hold = 0;
    for (const end of DRAG_ENDS) window.removeEventListener(end, release);
  };
  const dress = (season: Season): void => {
    repaint(crowns, LEAVES[season]);
    repaint(lawn, LAWN[season]);
  };
  const advance = <T,>(list: readonly T[], current: T): T => list[(list.indexOf(current) + 1) % list.length]!;

  const toSeason = (season: Season): void => {
    if (season === shown.season) return;
    setMoment({ season });
    emit({ type: 'sfx', id: interactSfx, rate: 0.9 + SEASONS.indexOf(season) * 0.1, gain: 0.8 });
    emit({ type: 'sfx', id: 'wind_gust', rate: season === 'inverno' ? 0.8 : 1.1, gain: 0.35 });
    emit({ type: 'tap', strength: 0.5 });
  };
  const toHour = (hour: Hour): void => {
    if (hour === shown.hour) return;
    setMoment({ hour });
    emit({ type: 'sfx', id: 'bronze_bell', rate: hour === 'notte' ? 0.8 : 1, gain: 0.4 });
    emit({ type: 'rim', power: RIM_POWER[hour] });
  };

  return {
    type: project.artifact,
    root: kit.root,
    parts: kit.parts,
    controls: [
      { id: 'stagione', partId: 'isola', label: 'Cambia stagione', kind: 'press' },
      { id: 'ora', partId: 'isola', label: "Cambia l'ora", kind: 'press' },
      { id: 'guglia', partId: 'piano-5', label: 'Solleva i piani', kind: 'drag-y' },
    ],

    update({ dt, time, explode, reducedMotion }) {
      const moment = getMoment();
      if (moment !== shown) {
        if (moment.season !== shown.season) dress(moment.season);
        shown = moment;
      }

      // La ruota gira sempre nello stesso verso, come il giorno.
      const behind = (SUN_ANGLE[shown.hour] - angle + Math.PI * 4) % (Math.PI * 2);
      angle += reducedMotion ? behind : behind * Math.min(1, dt * 2.6);
      wheel.group.rotation.z = angle;
      sun.group.rotation.z = moon.group.rotation.z = -angle;
      // Gli astri restano dietro all'isola anche quando la si gira.
      kit.root.getWorldQuaternion(facing);
      turn.setFromQuaternion(facing, 'YXZ');
      wheel.group.rotation.y = 0;
      wheel.group.position.set(Math.sin(-turn.y) * WHEEL.z, WHEEL.y + (reducedMotion ? 0 : Math.sin(time * 0.8) * 0.02), Math.cos(turn.y) * WHEEL.z);
      wheel.group.quaternion.premultiply(facing.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, -turn.y));

      lamps += (LAMPS[shown.hour] - lamps) * Math.min(1, dt * 3);
      for (const glass of windows) glass.setGlow(lamps);
      snowfall += ((shown.season === 'inverno' ? 1 : 0) - snowfall) * Math.min(1, dt * 7);
      for (const cap of snowCaps) cap.group.scale.set(Math.max(0.0001, snowfall), snowfall < 0.02 ? 0.0001 : 1, Math.max(0.0001, snowfall));
      banner.group.rotation.y = reducedMotion ? 0.1 : 0.1 + Math.sin(time * 1.7) * 0.16;

      if (hold > 0) {
        hold -= dt;
        if (hold <= 0) release();
      }
      if (explode > 0.05) {
        release();
        openFloor = 0;
      }
      let height = 0;
      floors.forEach((floor, i) => {
        const lift = lifts[i]!;
        if (i > 0) lift.target = i === openFloor ? OPEN_FLOOR : clamp(pull - (TIERS.length - 1 - i) * GAP, 0, GAP);
        if (lift.step(dt)) {
          emit({ type: 'sfx', id: interactSfx, rate: 0.75 + i * 0.12, gain: 0.7 });
          emit({ type: 'impact', strength: 0.22, partId: `piano-${Math.max(1, i)}` });
        }
        height += lift.value;
        floor.group.position.y = height;
      });
    },

    onControl(id, phase) {
      if (phase !== 'down') return;
      if (id === 'stagione') toSeason(advance(SEASONS, shown.season));
      else if (id === 'ora') toHour(advance(HOURS, shown.hour));
      else if (id.startsWith(SEASON_COMMAND)) toSeason(SEASONS[Number(id.slice(SEASON_COMMAND.length))] ?? shown.season);
      else if (id.startsWith(HOUR_COMMAND)) toHour(HOURS[Number(id.slice(HOUR_COMMAND.length))] ?? shown.hour);
      else if (id === 'guglia') {
        openFloor = 0;
        pull = FULL_PULL;
        hold = 2.2;
        emit({ type: 'sfx', id: interactSfx, rate: 1.3, gain: 0.7 });
      }
    },

    onControlDrag(id, delta) {
      if (id !== 'guglia') return;
      // Il motore non dice quando si lascia la presa: lo si ascolta qui, finché dura il trascinamento.
      if (pull === 0) for (const end of DRAG_ENDS) window.addEventListener(end, release);
      openFloor = 0;
      pull = clamp(pull + delta, 0.001, FULL_PULL);
    },

    onPartClick(partId) {
      const index = floors.findIndex((_, i) => partId === `piano-${i + 1}`);
      if (index < 0) {
        emit({ type: 'sfx', id: 'part_tap', gain: 0.8 });
        emit({ type: 'impact', strength: 0.3 });
        return;
      }
      // Un piano toccato si alza con tutto quello che ha sopra e scopre cosa c'è sotto; il primo fa solo saltare la pagoda.
      if (index === 0) lifts[0]!.hop(1.1);
      openFloor = index === openFloor ? 0 : index;
      emit({ type: 'sfx', id: interactSfx, rate: 0.9 + index * 0.12, gain: 0.8 });
    },

    onLeave() {
      release();
      openFloor = 0;
      setMoment({ season: 'primavera', hour: 'giorno' });
      emit({ type: 'rim', power: RIM_POWER.giorno });
    },

    dispose() {
      release();
      kit.dispose();
    },
  };
}
