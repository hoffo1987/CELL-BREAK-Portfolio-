import * as THREE from 'three/webgpu';
import type { WorldContext, WorldFrame, WorldHand } from '../../engine/worlds/types';
import { board, CELL, cellAt, cellCenter, DISC, findPath, roomAt } from './borgo';
import type { Company, Figure } from './compagnia';
import { smooth } from './materia';
import { CRYPT, DIE, HOUSES, HOUSE_TURN } from './pianta';
import { buildMarks } from './segni';
import { bridgeHeight, coveredCells } from './villaggio';

/**
 * La mano sul tavolo. Le miniature si prendono, si portano e si posano; altre cose si toccano e basta.
 * L'oggetto risponde per primo ai puntatori: dove c'è un bersaglio di qui, i suoi pezzi fanno finta di non esserci.
 */
export interface Target {
  readonly id: string;
  label: string;
  /** Centro in coordinate mondo: lo tiene aggiornato chi possiede la cosa. */
  readonly at: THREE.Vector3;
  radius: number;
  isOn(): boolean;
  tap(): void;
  /** Se c'è, si prende e si porta. */
  readonly figure?: Figure | null;
}

export interface TableHand {
  hand: WorldHand;
  group: THREE.Group;
  /** Case da aprire: ci si passa sopra con una miniatura, o ce n'è una dentro. */
  readonly wantsOpen: readonly boolean[];
  /** Chi porta una miniatura si china sul tavolo: quanto, 0-1, e verso dove, in -1..1 sullo schermo. */
  readonly lean: { amount: number; x: number; y: number };
  /** Il lume di chi porta una miniatura: quanto è acceso, 0-1, e dove, nel sistema del borgo. */
  readonly lume: { power: number; readonly at: THREE.Vector3 };
  /** `demo`: quanto si vede il percorso di prova, quello che la scheda racconta. */
  update(frame: WorldFrame, demo: number): void;
  enter(): void;
  leave(): void;
  /** Pedina e anello si fanno trovare dove saranno nella base. */
  release(): void;
  dispose(): void;
}

interface Options {
  context: WorldContext;
  /** Il gruppo `borgo` dell'oggetto: le celle sono nel suo sistema. */
  ground: THREE.Object3D;
  die: THREE.Object3D;
  meshes: readonly THREE.Mesh[];
  company: Company;
  targets: readonly Target[];
}

/** Quanto sta alta in mano. Sopra dado e cripta sale, se no ci finirebbe dietro. */
const LIFT = 0.17;
const OBSTACLES = [
  { at: new THREE.Vector3(DIE.x, DIE.radius, DIE.z), radius: DIE.radius, lift: 0.62 },
  { at: new THREE.Vector3(CRYPT.x, 0.17, CRYPT.z), radius: 0.23, lift: 0.4 },
] as const;
/** Col dito la miniatura sta un po' più su, se no il polpastrello coprirebbe lei e la cella d'arrivo. In pixel. */
const ABOVE_FINGER = 40;
/** Dove sta il lume rispetto alla miniatura in mano. */
const ABOVE = new THREE.Vector3(0.05, 0.3, 0.2);
/** La cella che la scheda indica quando parla del percorso. */
const DEMO_CELL = cellAt(0.17, 1.5);

/** Quanto dura la caduta di una miniatura posata, e quanto salta quella toccata. */
const FALL = 0.17;
const HOP = 0.05;

/** La quota su cui si vede stare una miniatura: sul ponte, le assi. */
const standOn = (cell: number): number => {
  const { x, y, z } = cellCenter(cell);
  return y + bridgeHeight(x, z);
};

/** Le celle sotto il dado, con lo stesso conto dell'oggetto. */
const underDie = new Set([-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => cellAt(DIE.x + a * CELL, DIE.z + b * CELL))));

type Phase = 'ferma' | 'presa' | 'in mano' | 'scende' | 'torna';

export function buildHand({ context: { rig, camera, renderer, emit, reducedMotion }, ground, die, meshes, company, targets }: Options): TableHand {
  const marks = buildMarks();
  const { figures } = company;
  const warrior = figures[0]!;
  /** La cella di partenza di ognuna e quella di adesso. */
  const born = figures.map(({ seat }) => cellAt(seat.position.x, seat.position.z));
  const cells = [...born];
  const wantsOpen = [false, false, false, false];
  const isTouch = window.matchMedia('(pointer: coarse)').matches;
  /** Raggio minimo di un bersaglio, in pixel. */
  const smallest = isTouch ? 27 : 14;

  // ---------------------------------------------------------------- bersagli
  let isOpen = false;
  let stamp = 0;
  const screen = new THREE.Vector2();
  const origin = new THREE.Vector3();
  const heading = new THREE.Vector3();
  const seen = { stamp: -1, origin: new THREE.Vector3(), direction: new THREE.Vector3(), target: null as Target | null };
  const originals = meshes.map((mesh) => mesh.raycast);
  const hits: THREE.Intersection[] = [];

  /** Il bersaglio sotto il raggio, se davanti non c'è niente dell'oggetto. Si calcola una volta per raggio. */
  const find = (ray: THREE.Raycaster): Target | null => {
    const { origin: o, direction: d } = ray.ray;
    if (seen.stamp === stamp && seen.origin.equals(o) && seen.direction.equals(d)) return seen.target;
    seen.stamp = stamp;
    seen.origin.copy(o);
    seen.direction.copy(d);
    seen.target = null;
    if (!isOpen) return null;
    let best = 1;
    let depth = 0;
    // Misura del disegno, non della pagina: chiederla al browser qui rifarebbe l'impaginazione a ogni fotogramma.
    const perPixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / renderer.getSize(screen).y;
    for (const target of targets) {
      if (!target.isOn()) continue;
      const along = heading.copy(target.at).sub(o).dot(d);
      if (along < 0.05) continue;
      const radius = Math.max(target.radius, smallest * perPixel * along);
      const off = ray.ray.distanceToPoint(target.at) / radius;
      if (off >= best) continue;
      best = off;
      depth = along - target.radius * 1.5;
      seen.target = target;
    }
    if (!seen.target) return null;
    // Dietro una casa non si prende niente.
    const own = seen.target.figure?.body;
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i]!;
      if (!mesh.visible || mesh.userData.gone > 0.5 || (own && isInside(mesh, own))) continue;
      originals[i]!.call(mesh, ray, hits);
    }
    const isHidden = hits.some((hit) => hit.distance < depth && isShown(hit.object));
    hits.length = 0;
    if (isHidden) seen.target = null;
    return seen.target;
  };
  meshes.forEach((mesh, i) => {
    mesh.raycast = (ray, found) => {
      // Un tetto che si è aperto non ferma la mano.
      if (mesh.userData.gone > 0.5 || find(ray)) return;
      originals[i]!.call(mesh, ray, found);
    };
  });

  // ---------------------------------------------------------------- presa
  let held: Figure | null = null;
  let index = -1;
  let phase: Phase = 'ferma';
  let clock = 0;
  let cell = -1;
  /** Quota della cella sotto la mano: in casa c'è un pavimento. */
  let floor = 0;
  let path: number[] | null = null;
  /** Una miniatura posata mentre il dado rotola: l'oggetto lo saprà quando il dado si ferma. */
  let owed = -1;
  /** La cella da cui parte il percorso di cui parla la scheda, -1 = non si vede. */
  let shownFrom = -1;
  let last: WorldFrame | null = null;
  /** Il riquadro d'arrivo dell'oggetto: si vede solo finché la miniatura di turno cammina. */
  const goal = rig.root.getObjectByName('meta')!;
  const cage = rig.root.getObjectByName('appesa')!;
  const boom = rig.root.getObjectByName('braccio')!;
  const cageAt = new THREE.Vector3();
  const cageTurn = new THREE.Euler();
  /** Di lei, ciò che si vede nella base. */
  const pawn = rig.root.getObjectByName('guerriera-semplice')!;
  const ring = rig.root.getObjectByName('segnalino')!;
  const lean = { amount: 0, x: 0, y: 0 };
  const lume = { power: 0, at: new THREE.Vector3() };
  let reach = LIFT;
  const line = new THREE.Ray();
  /** Di quanto si è mossa la mano, in altezze di schermo, e quanto più su del dito si guarda. */
  const travel = new THREE.Vector2();
  let above = 0;
  const raised = new THREE.Raycaster();
  const aim = new THREE.Vector3();
  const want = new THREE.Vector3();
  const from = new THREE.Vector3();
  const before = new THREE.Vector3();
  const inverse = new THREE.Matrix4();

  const occupy = (mover: number): void => {
    board.taken.clear();
    board.left.clear();
    cells.forEach((at, i) => {
      if (i !== mover) board.taken.add(at);
    });
    born.forEach((at, i) => {
      if (i > 0 && !cells.includes(at)) board.left.add(at);
    });
    if (mover > 0) board.left.add(born[mover]!);
  };
  const route = (mover: number, to: number): number[] | null => {
    occupy(mover);
    const found = findPath(cells[mover]!, to, new Set([...underDie, ...born.slice(1)]));
    occupy(0);
    return found;
  };

  /** Il raggio che passa sopra il dito. Lo scarto cresce col gesto: un tocco non sposta niente. */
  const raise = (ray: THREE.Raycaster, dx: number, dy: number): THREE.Raycaster => {
    if (!isTouch) return ray;
    const { y: height } = renderer.getSize(screen);
    above = Math.max(above, smooth((travel.set(travel.x + dx, travel.y + dy).length() * height - 6) / 24));
    aim.copy(ray.ray.origin).add(ray.ray.direction).project(camera);
    raised.setFromCamera(screen.set(aim.x, aim.y + (2 * ABOVE_FINGER * above) / height), camera);
    return raised;
  };

  /** Il punto del tavolo sotto la mano, nel sistema del borgo. Sopra una casa vale il suo pavimento. */
  const point = (ray: THREE.Raycaster): number => {
    inverse.copy(ground.matrixWorld).invert();
    origin.copy(ray.ray.origin).applyMatrix4(inverse);
    heading.copy(ray.ray.direction).transformDirection(inverse);
    line.set(origin, heading);
    reach = OBSTACLES.reduce((high, { at, radius, lift }) => (line.distanceToPoint(at) < radius ? Math.max(high, lift) : high), LIFT);
    let nearest = Infinity;
    let house = -1;
    HOUSES.forEach(({ at, size, wall, rise }, i) => {
      // Vale anche a casa aperta: se la scatola si abbassasse col tetto, il tetto andrebbe e verrebbe sotto la mano.
      const tall = (wall + rise * 0.55) * CELL;
      const t = enters(origin, heading, at, (size[0] * CELL) / 2, (size[1] * CELL) / 2, tall);
      if (t < nearest) {
        nearest = t;
        house = i;
      }
    });
    const down = Math.abs(heading.y) < 1e-4 ? 0 : (0.01 - origin.y) / heading.y;
    aim.copy(origin).addScaledVector(heading, Math.max(0, down));
    const far = Math.hypot(aim.x, aim.z);
    if (down <= 0 || far > DISC - 0.1) aim.multiplyScalar((DISC - 0.1) / Math.max(far, 0.001));
    if (house < 0) return cellAt(aim.x, aim.z);
    // La cella libera della stanza più vicina a dove si punta.
    let best = -1;
    let gap = Infinity;
    for (let i = 0; i < 28 * 28; i++) {
      if (roomAt(i) !== house) continue;
      const c = cellCenter(i);
      const d = Math.hypot(c.x - aim.x, c.z - aim.z);
      if (d < gap && (i === cells[index] || route(index, i))) {
        gap = d;
        best = i;
      }
    }
    if (best >= 0) {
      const c = cellCenter(best);
      aim.set(c.x, 0, c.z);
    }
    return best;
  };

  const land = (): void => {
    phase = 'ferma';
    if (!held) return;
    held.moved.set(0, 0, 0);
    const c = cellCenter(cells[index]!);
    if (index > 0 || owed >= 0) held.moved.set(c.x - held.seat.position.x, c.y - held.seat.position.y, c.z - held.seat.position.z);
    held = null;
    marks.uncast();
    marks.trace(null);
  };
  /** Dice all'oggetto dove sta adesso la miniatura di turno. Si fa in un colpo solo: la strada l'ha già fatta la mano. */
  const tell = (to: number): void => {
    if (!last) return;
    const c = cellCenter(to);
    before.copy(warrior.seat.position);
    aim.set(c.x, c.y, c.z);
    // Il passo a vuoto riporterebbe braccio e lanterna dove li tiene l'oggetto, che da «Master» stanno da parte: si rimettono com'erano.
    cageAt.copy(cage.position);
    cageTurn.copy(cage.rotation);
    const boomTurn = boom.rotation.y;
    const still = { ...last, dt: 0, reducedMotion: true };
    // L'oggetto conta la strada da dove è partita: se sta camminando prima arriva, e se andava proprio lì è già a posto.
    if (goal.visible) rig.update(still);
    if (cellAt(warrior.seat.position.x, warrior.seat.position.z) !== to) rig.onPartClick('borgo', aim);
    rig.update(still);
    cage.position.copy(cageAt);
    cage.rotation.copy(cageTurn);
    boom.rotation.y = boomTurn;
    warrior.moved.add(before).sub(warrior.seat.position);
  };
  /** La cella dove lei si trova, o dove sta andando. */
  const stop = (): number => {
    const { x, z } = (goal.visible ? goal : warrior.seat).position;
    return cellAt(x, z);
  };
  /** Nella base le case sono piene e le altre sono al loro posto: se lei sta lì, o ci sta andando, torna al suo. */
  const goesHome = (): boolean => roomAt(stop()) >= 0 || born.indexOf(stop()) > 0;
  const isRolling = (): boolean => die.position.lengthSq() > 1e-6;
  /** La miniatura di turno ha toccato terra su una cella nuova: l'oggetto deve saperlo. */
  const report = (): boolean => {
    if (index !== 0 || cells[0] === cellAt(warrior.seat.position.x, warrior.seat.position.z)) return false;
    if (isRolling()) {
      owed = cells[0]!;
      return false;
    }
    tell(cells[0]!);
    return true;
  };
  /** Il colpo sul legno. Quello della miniatura di turno su una cella nuova lo dà già l'oggetto. */
  const knock = (isBack: boolean): void => {
    if (!report()) emit({ type: 'sfx', id: 'wood_block', rate: isBack ? 0.85 : 1.1, gain: 0.8 });
  };
  /** Restano aperte solo le case in cui c'è qualcuno. */
  const openRooms = (): void => {
    for (let i = 0; i < 4; i++) wantsOpen[i] = cells.some((at) => roomAt(at) === i);
  };

  const drop = (): void => {
    if (!held) return;
    const target = cell;
    const isGood = path !== null;
    from.copy(held.moved).add(held.seat.position);
    if (isGood) {
      cells[index] = target;
      occupy(0);
    }
    const isBack = cells[index] !== target;
    phase = isBack ? 'torna' : 'scende';
    clock = 0;
    const c = cellCenter(cells[index]!);
    want.set(c.x, c.y, c.z);
    floor = standOn(cells[index]!);
    if (isBack && target !== cells[index]) emit({ type: 'sfx', id: 'part_tap', rate: 0.7 });
    marks.unaim();
    openRooms();
    if (reducedMotion) {
      knock(isBack);
      land();
    }
  };

  const hand: WorldHand = {
    over(ray) {
      const target = find(ray);
      return target ? { id: target.id, label: target.label, kind: target.figure ? 'hold' : 'press' } : null;
    },
    down(ray) {
      const target = find(ray);
      if (!target) return false;
      if (!target.figure) {
        target.tap();
        return true;
      }
      // Una alla volta: quella che sta ancora scendendo arriva subito. Se è la stessa, si riprende da dov'è.
      if (held && held !== target.figure) {
        report();
        land();
      }
      held = target.figure;
      index = figures.indexOf(held);
      phase = 'presa';
      clock = 0;
      cell = cells[index]!;
      floor = standOn(cell);
      path = null;
      from.copy(held.seat.position).add(held.moved);
      want.copy(from);
      travel.set(0, 0);
      above = 0;
      // Il percorso di prova lascia il posto a quello vero.
      shownFrom = -1;
      marks.clear();
      return true;
    },
    move(ray, dx, dy) {
      if (!held || (phase !== 'presa' && phase !== 'in mano')) return;
      if (phase === 'presa') {
        // Presa mentre cammina, per l'oggetto è già arrivata: se no il colpo dell'arrivo si sentirebbe con lei per aria.
        if (index === 0 && goal.visible && !isRolling()) tell(stop());
        phase = 'in mano';
        emit({ type: 'sfx', id: 'wood_block', rate: 1.7, gain: 0.35 });
        cell = -2;
        // Ci si china attorno al punto preso, così resta sotto il dito.
        aim.copy(held.at).applyMatrix4(ground.matrixWorld).project(camera);
        lean.x = aim.x;
        lean.y = aim.y;
      }
      const next = point(raise(ray, dx, dy));
      want.set(aim.x, reach, aim.z);
      if (next === cell) return;
      cell = next;
      const isHome = cell === cells[index];
      path = isHome || cell < 0 ? null : route(index, cell);
      marks.trace(path);
      const c = cell < 0 ? null : cellCenter(cell);
      floor = c ? standOn(cell) : 0;
      marks.aim(c?.x ?? aim.x, floor, c?.z ?? aim.z, isHome || path !== null);
      const room = roomAt(cell);
      wantsOpen.forEach((_, i) => {
        wantsOpen[i] = i === room || cells.some((at, k) => k !== index && roomAt(at) === i);
      });
    },
    up(_, isTap) {
      if (!held) return;
      if (phase === 'presa' || isTap) {
        // Un tocco: la miniatura fa un saltello e resta dov'è.
        cell = cells[index]!;
        path = null;
        marks.trace(null);
        marks.unaim();
        openRooms();
        phase = 'scende';
        from.copy(held.seat.position).add(held.moved);
        const c = cellCenter(cell);
        floor = standOn(cell);
        want.set(c.x, c.y, c.z);
        // Sale prima di cadere: finché non è in cima l'orologio è sotto zero, e parte da dove lei si trova.
        const top = Math.max(from.y, c.y + HOP);
        clock = -FALL * Math.sqrt((top - from.y) / (top - c.y));
        from.y = top;
        if (reducedMotion) {
          knock(false);
          land();
        }
        return;
      }
      drop();
    },
  };

  return {
    hand,
    group: marks.group,
    wantsOpen,
    lean,
    lume,
    update(now, demo) {
      stamp++;
      last = now;
      const { dt } = now;
      if (owed >= 0 && !isRolling()) {
        const to = owed;
        owed = -1;
        tell(to);
      }
      // Se è l'oggetto a farla camminare, qui si prende nota di dove arriva.
      if (!held && owed < 0) {
        const at = cellAt(warrior.seat.position.x, warrior.seat.position.z);
        if (at !== cells[0]) {
          cells[0] = at;
          openRooms();
        }
      }
      if (held) {
        const { moved, seat, tilt } = held;
        clock += dt;
        if (phase === 'in mano') {
          // Segue il dito con un po' di ritardo e pende dalla parte opposta.
          const ease = 1 - Math.exp(-dt * 17);
          const dx = want.x - seat.position.x - moved.x;
          const dz = want.z - seat.position.z - moved.z;
          moved.x += dx * ease;
          moved.z += dz * ease;
          moved.y += (want.y - moved.y) * (1 - Math.exp(-dt * 13));
          const slack = 1 - Math.exp(-dt * 9);
          tilt.x += (Math.max(-0.5, Math.min(0.5, -dz * 2.6)) - tilt.x) * slack;
          tilt.y += (Math.max(-0.5, Math.min(0.5, dx * 2.6)) - tilt.y) * slack;
        } else if (phase === 'scende' || phase === 'torna') {
          const isBack = phase === 'torna';
          const time = isBack ? 0.42 : FALL;
          const t = Math.min(1, clock / time);
          const far = Math.hypot(want.x - from.x, want.z - from.z);
          const slide = isBack ? 1 - (1 - t) ** 3 : Math.min(1, Math.max(0, t) * 1.6);
          const x = from.x + (want.x - from.x) * slide;
          const z = from.z + (want.z - from.z) * slide;
          // Prima cade, poi fa un saltello e dondola sul piedistallo.
          const after = Math.max(0, clock - time);
          const bounce = after < 0.16 ? Math.sin((after / 0.16) * Math.PI) * 0.018 : 0;
          const y = t < 1 ? from.y + (want.y - from.y) * t * t + (isBack ? Math.sin(t * Math.PI) * far * 0.25 : 0) : want.y + bounce;
          moved.set(x - seat.position.x, y - seat.position.y, z - seat.position.z);
          const rock = after > 0 ? Math.sin(after * 26) * Math.exp(-after * 8) * (isBack ? 0.2 : 0.12) : 0;
          tilt.x *= t < 1 ? 0.86 : 0;
          tilt.y = t < 1 ? tilt.y * 0.86 : rock;
          if (t === 1 && clock - dt < time) {
            knock(isBack);
            marks.puff(want.x, floor, want.z);
          }
          if (after > 0.55) {
            tilt.set(0, 0);
            land();
          }
        }
        if (held && phase !== 'presa') marks.cast(seat.position.x + moved.x, floor, seat.position.z + moved.z, Math.max(0, moved.y));
      }
      // Sta sopra la miniatura, un po' verso chi guarda.
      if (held) lume.at.copy(held.seat.position).add(held.moved).add(ABOVE);
      lume.power += (Number(phase === 'in mano') - lume.power) * (1 - Math.exp(-dt * 9));
      const isLeaning = !reducedMotion && phase === 'in mano';
      lean.amount += ((isLeaning ? 1 : 0) - lean.amount) * (1 - Math.exp(-dt * (isLeaning ? 5 : 3.5)));
      if (lean.amount < 0.001) lean.amount = 0;
      // La scheda parla del percorso: qui se ne vede uno vero, dalla guerriera a una cella. Se lei cammina, riparte da dove arriva.
      const start = demo > 0.6 && !held && !goal.visible && cells[0] !== DEMO_CELL ? cells[0]! : -1;
      if (start !== shownFrom) {
        shownFrom = start;
        path = start < 0 ? null : route(0, DEMO_CELL);
        marks.trace(path);
        const c = cellCenter(DEMO_CELL);
        if (path) marks.aim(c.x, c.y, c.z, true);
        else marks.unaim();
      }
      marks.update(dt, reducedMotion);
    },
    enter() {
      isOpen = true;
      board.isOpen = true;
      board.walls = coveredCells();
      cells[0] = cellAt(warrior.seat.position.x, warrior.seat.position.z);
      occupy(0);
      // Nella base l'acqua e i muri di qui non ci sono: se era ferma lì va sulla cella buona più vicina, e se cammina la strada si rifà.
      if (goal.visible || board.walls.has(cells[0]!)) {
        const here = cellCenter(stop());
        let best = born[0]!;
        let gap = Infinity;
        for (let i = 0; i < 28 * 28; i++) {
          const c = cellCenter(i);
          const d = Math.hypot(c.x - here.x, c.z - here.z);
          if (d < gap && (route(0, i) || (i === cells[0] && !board.walls.has(i)))) {
            gap = d;
            best = i;
          }
        }
        aim.set(cellCenter(best).x, 0, cellCenter(best).z);
        rig.onPartClick('borgo', aim);
      }
    },
    leave() {
      born.forEach((at, i) => {
        if (i > 0) cells[i] = at;
      });
      occupy(0);
      // Finché le porte ci sono.
      if (goesHome()) tell(born[0]!);
      isOpen = false;
      board.isOpen = false;
      board.walls.clear();
      board.left.clear();
      board.taken.clear();
      held = null;
      phase = 'ferma';
      owed = -1;
      lean.amount = lume.power = 0;
      shownFrom = -1;
      wantsOpen.fill(false);
      marks.clear();
      company.reset();
    },
    release() {
      // La foto della base si scatta prima che lei torni al suo posto: la pedina ci si fa trovare già.
      pawn.position.set(0, 0, 0);
      if (goesHome()) {
        const { x, y, z } = cellCenter(born[0]!);
        warrior.seat.updateMatrix();
        pawn.position.set(x, y, z).applyMatrix4(inverse.copy(warrior.seat.matrix).invert());
      }
      ring.position.set(pawn.position.x, ring.position.y, pawn.position.z);
    },
    dispose() {
      meshes.forEach((mesh, i) => {
        if (Object.hasOwn(mesh, 'raycast')) delete (mesh as { raycast?: unknown }).raycast;
        if (mesh.raycast !== originals[i]) mesh.raycast = originals[i]!;
      });
      marks.dispose();
    },
  };
}

function isInside(object: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node === ancestor) return true;
  return false;
}

function isShown(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
  return true;
}

/** A che distanza il raggio entra nella scatola di una casa, girata come le case. */
function enters(origin: THREE.Vector3, heading: THREE.Vector3, at: readonly [number, number], w: number, d: number, tall: number): number {
  const [cos, sin] = [Math.cos(-HOUSE_TURN), Math.sin(-HOUSE_TURN)];
  const [ox, oz] = [origin.x - at[0], origin.z - at[1]];
  const start = [ox * cos + oz * sin, origin.y, -ox * sin + oz * cos] as const;
  const way = [heading.x * cos + heading.z * sin, heading.y, -heading.x * sin + heading.z * cos] as const;
  const low = [-w, 0, -d] as const;
  const high = [w, tall, d] as const;
  let near = 0;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(way[i]!) < 1e-6) {
      if (start[i]! < low[i]! || start[i]! > high[i]!) return Infinity;
      continue;
    }
    const a = (low[i]! - start[i]!) / way[i]!;
    const b = (high[i]! - start[i]!) / way[i]!;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far ? near : Infinity;
}
