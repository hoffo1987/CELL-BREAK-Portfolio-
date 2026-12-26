import * as THREE from 'three/webgpu';
import { cylinder, box } from '../../engine/artifacts/kit';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { FILM } from './luce';
import { onGlass } from './lentino';
import { Lucido, type Posa } from './lucidi';
import type { Cosa } from './mani';
import { Pezzo } from './officina';
import { PLATE, type Sheets } from './pellicole';

/**
 * Il montaggio a registro: due perni, e le lastre dell'icona da infilarci. Il petrolio ha il disegno in negativo, la menta lo riempie:
 * finché non combaciano si vedono i filetti bianchi e le sovrapposizioni scure, come in una stampa fuori registro.
 */

/** A questa distanza i perni prendono il foglio, in mano o lasciato scivolare; tirando oltre `PULL` si sfila. */
const CATCH = { away: 0.32, twist: 0.28 };
const PULL = 0.55;
/** Appena sfilato, un foglio deve allontanarsi di tanto prima che i perni lo riprendano: sul confine scatterebbe di continuo. */
const FREE = 0.62;
/** Da qui in poi i perni cominciano a raddrizzare il foglio: preso per un angolo arriva sempre storto. */
const GUIDE = 1.5;

export function createRegistro(sheets: Sheets, metal: THREE.Material, centre: { x: number; z: number }, emit: (event: ArtifactEvent) => void) {
  const group = new THREE.Group();
  const seat: Posa = { ...centre, turn: 0 };

  const base = sheets.make(sheets.plate, PLATE.w, PLATE.h, FILM.clear, { plate: 2, seed: 3, curl: new THREE.Vector4(1, 1, 0.02, 0.8) });
  base.position.set(centre.x, 0.004, centre.z);
  const petrol = sheets.make(sheets.plate, PLATE.w, PLATE.h, FILM.clear, { plate: 0, seed: 5, curl: new THREE.Vector4(1, -1, 0.1, 1) });
  const mint = sheets.make(sheets.plate, PLATE.w, PLATE.h, FILM.clear, { plate: 1, seed: 8, curl: new THREE.Vector4(-1, 1, 0.14, 1.2) });
  const plates = [
    new Lucido(petrol, PLATE.w, PLATE.h, { x: centre.x + 0.74, z: centre.z - 0.12, turn: 0.13 }),
    new Lucido(mint, PLATE.w, PLATE.h, { x: centre.x - 0.62, z: centre.z + 0.42, turn: -0.16 }),
  ] as const;
  plates.forEach((plate, i) => {
    plate.level = 2 + i;
    plate.mesh.renderOrder = 4 + i;
    plate.reset();
  });
  base.renderOrder = 3;

  const fittings = new Pezzo();
  fittings.add(box(PLATE.w - 0.3, 0.05, 0.34, 0.015), '#2A5F78', [centre.x, 0.025, centre.z - PLATE.pinZ]);
  // Un perno tondo e uno schiacciato: il primo tiene il punto, il secondo solo la direzione.
  fittings.add(cylinder(0.062, 0.068, 0.2, 24, 0.02), '#C5D8DF', [centre.x - PLATE.pinX, 0.14, centre.z - PLATE.pinZ]);
  fittings.add(box(0.2, 0.2, 0.125, 0.03), '#C5D8DF', [centre.x + PLATE.pinX, 0.14, centre.z - PLATE.pinZ]);
  for (const side of [-1, 1]) fittings.add(cylinder(0.04, 0.04, 0.02, 14, 0.006), '#9DBBC7', [centre.x + side * 1.08, 0.055, centre.z - PLATE.pinZ]);
  const pins = fittings.build();
  group.add(onGlass(base), onGlass(petrol), onGlass(mint), new THREE.Mesh(pins, metal));

  /** Dove si sovrappongono si prende quella ancora da mettere a posto; a pari merito, quella di sopra. */
  const rank = (plate: Lucido): number => plate.level + (plate.isParked ? 0 : 10);
  const pick = (x: number, z: number): Lucido | null => {
    const [a, b] = plates;
    if (!a.covers(x, z)) return b.covers(x, z) ? b : null;
    return b.covers(x, z) && rank(b) > rank(a) ? b : a;
  };

  let flash = 0;
  const isFree = [true, true];
  /** Le lastre già mandate a posto in questa visita: poi decide la mano. */
  const isSeated = [false, false];
  const click = (rate: number): void => {
    flash = 1;
    emit({ type: 'sfx', id: 'dial_click', gain: 0.8, rate });
    emit({ type: 'tap', strength: 0.35 });
  };

  return {
    group,
    /** Manda una lastra sui perni da sola, una volta per visita. */
    seat(i: number) {
      const plate = plates[i]!;
      if (isSeated[i]) return;
      isSeated[i] = true;
      if (plate.isParked || plate.isHeld) return;
      plate.park(seat);
      click(1);
    },
    /** La visita è finita: la prossima ricomincia. */
    leave() {
      isSeated.fill(false);
    },
    things: plates.map<Cosa>((plate, i) => ({
      id: `lastra-${i}`,
      label: i === 0 ? 'Sposta il petrolio' : 'Sposta la menta',
      hit: ({ x, z }) => pick(x, z) === plate,
      grab({ x, z }) {
        plate.take(x, z);
        for (const other of plates) other.level = other === plate ? 3 : 2;
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.4, rate: 1.2 });
      },
      drag: ({ x, z }) => plate.drag(x, z),
      drop: () => plate.drop(),
    })),
    update(dt: number, isCalm: boolean) {
      for (let i = 0; i < plates.length; i++) {
        const plate = plates[i]!;
        const away = plate.away(seat);
        if (plate.isParked) {
          if (plate.isHeld && plate.strain() > PULL) {
            plate.park(null);
            isFree[i] = false;
            emit({ type: 'sfx', id: 'plate_slide', gain: 0.4, rate: 1.3 });
          }
        } else if (!isFree[i]) isFree[i] = !plate.isHeld || away > FREE;
        else if (away < CATCH.away && plate.twist(seat) < CATCH.twist) {
          plate.park(seat);
          click(1.1);
        } else if (plate.isHeld && away < GUIDE) plate.steer(seat.turn, 1 - away / GUIDE, dt);
        plate.update(dt, isCalm);
      }
      flash = isCalm ? 0 : Math.max(0, flash - dt * 1.9);
      sheets.flash.value = flash;
    },
    reset() {
      flash = 0;
      isFree.fill(true);
      isSeated.fill(false);
      for (const plate of plates) plate.reset();
    },
    dispose() {
      pins.dispose();
    },
  };
}
