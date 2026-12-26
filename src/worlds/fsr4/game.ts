import * as THREE from 'three/webgpu';
import { floor, mix, normalize, positionLocal, step, uniform, vec3, vec4 } from 'three/tsl';
import { clamp, Spring } from '../../engine/physics';
import type { Vec3Node, WorldFrame, WorldTarget } from '../../engine/worlds/types';
import { type Brick, type BrickLook, type BrickNodes, Bricks } from './bricks';
import { HORIZON, HUB, ZENITH } from './diorama';
import type { Finish } from './finish';
import { Hotbar, SLOTS } from './hotbar';
import { glide, type Kit, type Place, type Take } from './kit';
import { Board, type BoardLine, Overlay } from './overlay';
import { MINECRAFT, Page, REMAKE } from './pages';
import { lensOf } from './pose';
import { change, settings, TRIES } from './settings';
import { BLADES, CLOUDS, daylight, lantern, SCENERY, seedOf, SOLID, type Touch, touch } from './voxels';

/**
 * Dentro il gioco: la scena delle lastre, a grandezza vera. Un posto solo e tre inquadrature. A colori con l'HUD sopra, che non si sgrana mai;
 * in grigi di profondità sotto il ballatoio, con i vettori ricavati; e da sopra la collina, dietro al menu di pausa.
 */

/** Dove sta, in unità mondo: abbastanza sotto da non vedersi mai insieme all'oggetto. */
const AT = new THREE.Vector3(0, -24, -10);
const at = (x: number, y: number, z: number): readonly [number, number, number] => [AT.x + x, AT.y + y, AT.z + z];
/** Lato di un blocco da posare, e dove comincia la sua griglia. */
const BLOCK = 0.45;
const GRID_Z = 0.35;
const ROOM = 32;
/** Quanto è grande un blocco appena posato, uno scatto dopo l'altro: un dado, un filo di troppo, giusto. */
const LANDING: readonly number[] = [0.45, 1.18, 1];
/** Le pale girano a scatti, dodici al secondo: radianti per scatto, e lo scatto a cui stanno ferme per chi ha chiesto meno movimento. */
const MILL = { turn: 0.035, still: 12 };
/** Quanto la mano fa girare lo sguardo, e fin dove. */
const LOOK = { gain: 1.5, yaw: 0.5, up: 0.22, down: 0.3 };
const TURN = { stiffness: 120, damping: 20 };
/** Tenendo premuto per correre: unità al secondo, e fin dove prima di voltarsi. Con meno movimento si salta: unità per ogni unità del salto dell'oggetto. */
const RUN = { speed: 2.4, reach: 1.6, leap: 2.2 };
/** Quanto dura, in secondi, il lampo della copia a ogni correzione che non serve, e il suo ritorno alle misure giuste. */
const FIX = { flash: 0.42, grow: 0.7 };
/** Quanto la camera di prima stava indietro, e quanto la sposta il puntatore. */
const BEFORE = { back: 0.34, side: 0.3, up: 0.2 };
/** Gli stati del tabellone: da zero in su sono le correzioni provate. */
const BROKEN = -1;
const DROPPED = -2;

function boardLines(state: number): readonly BoardLine[] {
  if (state === BROKEN) return [['versione 0.24', 'errori 0', 'green']];
  if (state === DROPPED) return [['versione 0.24', 'scartata']];
  const errors: BoardLine = ['errori', '0', 'green'];
  if (state > TRIES) return [['passata finale', 'corretta', 'green'], errors];
  return [['correzioni provate', `${state} di ${TRIES}`], errors];
}

export class Game implements Place {
  readonly group = new THREE.Group();
  readonly takes: Record<'hud' | 'vettori' | 'menu' | 'scelte' | 'fantasma' | 'rotta', Take>;
  /** 0 = profondità, 1 = colori. */
  private readonly paint = uniform(0);
  private readonly blades: THREE.Mesh;
  private readonly sky: THREE.Mesh;
  private readonly placed: Bricks;
  private readonly built: Brick[] = [];
  private nextBuilt = 0;
  /** L'ultimo blocco posato, e a che scatto è del suo arrivo. */
  private readonly fresh = { i: 0, tick: LANDING.length };
  private readonly overlay: Overlay;
  private readonly hotbar: Hotbar;
  /** Le pagine dei due menu: quella di Minecraft e quella di FF7 Remake. */
  private readonly pages: readonly [Page, Page];
  private readonly board: Board;
  private readonly outline: THREE.LineSegments;
  private readonly yaw = new Spring(TURN);
  private readonly tilt = new Spring(TURN);
  /** Quanto si è corso di lato. */
  private stride = 0;
  private heading = 1;
  private hudWeight = 0;
  private readonly pageWeights = [0, 0];
  private ghostWeight = 0;
  private brokenWeight = 0;
  private tried = 0;
  /** Secondi dall'ultima correzione provata. */
  private since = 9;
  /** Quanto il comando dell'oggetto mostrava il fantasma al passo prima. */
  private lastGhost = 0;
  private isHeld = false;
  private readonly pressed = { slot: -1, row: -1 };
  private readonly local = new THREE.Ray();
  /** Che cosa tocca il raggio: nella scena, tra i blocchi posati, e quale dei due viene prima. */
  private readonly hits = { scene: emptyTouch(), built: emptyTouch() };
  private hit = this.hits.scene;
  private readonly place = new THREE.Vector3();
  private readonly spot = new THREE.Vector2();
  private readonly shift = new THREE.Matrix4();

  constructor(
    private readonly kit: Kit,
    private readonly finish: Finish,
  ) {
    const { motion } = kit;
    const { paint } = this;
    // Un blocco alla volta, in ordine sparso, passa dal suo grigio di profondità al suo colore.
    const dress = ({ center, facing }: BrickNodes, color: Vec3Node): BrickLook => {
      const grey = vec3(kit.tone.depth.mul(facing).mul(1.25));
      return { color: mix(grey, color, step(seedOf(center).mul(0.98).add(0.01), paint)) as unknown as Vec3Node };
    };
    const byDay = ({ at: place, normal, tint, a, b }: BrickNodes): Vec3Node => daylight(place, normal, tint, b, a);
    const scenery = new Bricks(kit, SCENERY, (nodes) => dress(nodes, byDay(nodes)), { axis: 'z' });
    const blades = new Bricks(kit, BLADES, (nodes) => dress(nodes, byDay(nodes)), { axis: 'z', mrtNode: motion.changing });
    const clouds = new Bricks(kit, CLOUDS, ({ facing, normal }) => {
      const tint = mix(vec3(0.93, 0.72, 0.66), vec3(1, 0.93, 0.85), step(0.5, normal.y.abs()));
      return { color: mix(vec3(0.02).mul(facing), tint, step(0.75, paint)) as unknown as Vec3Node };
    });
    this.placed = new Bricks(
      kit,
      [],
      (nodes) => dress(nodes, mix(byDay(nodes), lantern(nodes.local, nodes.normal), step(1.5, nodes.b)) as unknown as Vec3Node),
      { room: ROOM },
    );
    this.blades = blades.mesh;
    // Le pale non danno vettori: come nella mod, il movimento segue solo la camera.
    this.blades.position.set(...(HUB as [number, number, number]));

    // Il cielo a fasce piatte del diorama: si riempie una fascia alla volta, dall'orizzonte in su.
    const sky = kit.keep(new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false }));
    const band = floor(normalize(positionLocal).y.mul(1.25).add(0.2).clamp(0, 1).mul(9).add(0.5)).div(9);
    const rgb = (c: readonly [number, number, number]): Vec3Node => vec3(...c) as unknown as Vec3Node;
    sky.colorNode = vec4(mix(rgb(HORIZON), rgb(ZENITH), band).mul(step(band.mul(0.8).add(0.12), paint)), 1);
    sky.mrtNode = motion.moving;
    this.sky = new THREE.Mesh(kit.keep(new THREE.IcosahedronGeometry(46, 4)), sky);

    const line = kit.keep(new THREE.LineBasicNodeMaterial({ color: '#ffffff' }));
    line.mrtNode = motion.crisp;
    this.outline = new THREE.LineSegments(kit.keep(new THREE.EdgesGeometry(kit.keep(new THREE.BoxGeometry(BLOCK, BLOCK, BLOCK)))), line);
    this.outline.frustumCulled = false;

    this.overlay = new Overlay(kit);
    this.hotbar = new Hotbar(kit);
    this.pages = [new Page(kit, MINECRAFT), new Page(kit, REMAKE)];
    this.board = new Board(kit, this.overlay, boardLines);
    this.overlay.group.add(this.hotbar.group, ...this.pages.map(({ mesh }) => mesh));
    const land = new THREE.Group();
    land.position.copy(AT);
    land.add(scenery.mesh, blades.mesh, clouds.mesh, this.placed.mesh, this.sky, this.outline);
    this.group.add(land, this.overlay.group);

    const { yaw, tilt } = this;
    const { aside } = kit;
    /** Il punto guardato si sposta quando si tiene premuto per correre. */
    const look = (x: number, y: number, z: number): (() => readonly [number, number, number]) => {
      const spot: [number, number, number] = [...at(x, y, z)];
      return () => {
        spot[0] = AT.x + x + this.stride;
        return spot;
      };
    };
    const [hudAt, menuAt, choiceAt] = [look(-1.15, 1.9, -0.8), look(0.6, 1.2, -1), look(3.1, 1.5, -1.6)];
    const [ghostAt, brokenAt] = [look(-1.7, 3.1, -1.2), look(2.7, 0.62, -1.7)];
    this.takes = {
      // Menu e HUD: come lo vede chi gioca, a colori, con metà immagine ancora com'è entrata.
      hud: {
        get look() {
          return hudAt();
        },
        distance: 1.7,
        get orbit() {
          return 0.12 + yaw.value;
        },
        get elevation() {
          return 0.06 + tilt.value;
        },
        fov: 50,
        window: [9, 14],
        split: 0.5,
      },
      // I vettori: sotto il ballatoio, col grandangolo, dritti lungo il corridoio. Il punto di fuga sta al centro dello spazio libero.
      vettori: {
        look: at(4.6, 0.42, -2.12),
        distance: 1.75,
        get orbit() {
          const lens = lensOf(68);
          return Math.atan2(Math.hypot(aside.y, lens), aside.x) + yaw.value * 0.3;
        },
        get elevation() {
          return -Math.atan2(aside.y, lensOf(68)) + tilt.value * 0.3;
        },
        fov: 68,
        window: [7.1, 3.8],
        isSquare: true,
      },
      // La pagina delle opzioni: dalla collina, dietro al menu, il gioco va avanti.
      menu: {
        get look() {
          return menuAt();
        },
        distance: 1.9,
        get orbit() {
          return -0.62 + yaw.value;
        },
        get elevation() {
          return 0.42 + tilt.value;
        },
        fov: 34,
        window: [9, 14],
      },
      // Il menu di FF7 Remake: il cortile di sera, dal basso, con la pagina da una parte.
      scelte: {
        get look() {
          return choiceAt();
        },
        distance: 1.15,
        get orbit() {
          return 0.5 + yaw.value;
        },
        get elevation() {
          return -0.12 + tilt.value;
        },
        fov: 56,
        window: [9, 14],
      },
      // Il fantasma: il mulino contro il cielo, dal basso. Un'immagine semplice, perché si riconosca anche la sua copia.
      fantasma: {
        get look() {
          return ghostAt();
        },
        distance: 1.05,
        get orbit() {
          return 0.42 + yaw.value;
        },
        get elevation() {
          return -0.2 + tilt.value;
        },
        fov: 44,
        window: [9, 14],
      },
      // La versione scartata: il cortile di sera, a pezzi.
      rotta: {
        get look() {
          return brokenAt();
        },
        distance: 0.92,
        get orbit() {
          return -0.5 + yaw.value;
        },
        get elevation() {
          return 0.16 + tilt.value;
        },
        roll: -0.05,
        fov: 40,
        window: [9, 14],
      },
    };
  }

  update(frame: WorldFrame, presence: number): void {
    const { kit, finish } = this;
    const { time, tick12, onTwos, dt, gaze } = frame;
    this.hudWeight = frame.shot('hud');
    this.pageWeights[0] = frame.shot('menu');
    this.pageWeights[1] = frame.shot('scelte');
    this.ghostWeight = frame.shot('fantasma');
    this.brokenWeight = frame.shot('rotta');
    const field = frame.shot('vettori');
    this.paint.value = Math.round(clamp((presence - field - 0.45) / 0.5, 0, 1) * 24) / 24;
    if (kit.sim.isRunning) {
      this.stride += this.heading * RUN.speed * dt;
      if (Math.abs(this.stride) > RUN.reach) this.heading = -Math.sign(this.stride);
    }
    if (kit.isCalm) this.stride = kit.sim.offset * RUN.leap;
    this.sky.visible = this.paint.value > 0;
    glide(this.yaw, dt, kit.isCalm);
    glide(this.tilt, dt, kit.isCalm);
    if (onTwos) {
      this.blades.rotation.z = -(kit.isCalm ? MILL.still : tick12) * MILL.turn;
      if (this.fresh.tick < LANDING.length) this.settle();
    }

    this.overlay.update();
    this.hotbar.group.visible = this.hudWeight > 0.5;
    if (this.hotbar.group.visible) this.hotbar.update(clamp((this.hudWeight - 0.7) / 0.25, 0, 1));
    for (let i = 0; i < 2; i++) this.pages[i]!.update(clamp((this.pageWeights[i]! - 0.72) / 0.22, 0, 1), i);
    if (this.hudWeight < 0.9 || this.isHeld) this.outline.visible = false;
    this.haunt(dt);

    finish.field.value = clamp((field - 0.5) / 0.4, 0, 1) * Math.min(1, presence * 1.2);
    if (finish.field.value === 0) return;
    // Dieci volte al secondo le frecce fanno un passo. Ferme, si vedono intere.
    finish.beat.value = kit.isCalm ? 0.99 : (Math.floor(time * 10) % 16) / 16;
    const lens = lensOf(kit.camera.fov);
    const long = Math.hypot(kit.aside.x, kit.aside.y, lens);
    // La camera di prima: più indietro lungo lo sguardo, e un po' di lato da dove punta la mano.
    const x = (kit.aside.x / long) * BEFORE.back - gaze.x * BEFORE.side - this.yaw.value;
    const y = (kit.aside.y / long) * BEFORE.back - gaze.y * BEFORE.up;
    this.shift.makeTranslation(-x, -y, (-lens / long) * BEFORE.back);
    finish.before.value.multiplyMatrices(kit.camera.projectionMatrix, this.shift);
  }

  /** Le due storie di difetti: la copia fantasma e l'immagine rotta. */
  private haunt(dt: number): void {
    const { finish, board } = this;
    const { tries, isDropped } = settings();
    if (tries !== this.tried) {
      this.tried = tries;
      this.since = this.kit.isCalm ? FIX.grow : 0;
      if (tries > 0) this.kit.emit({ type: 'sfx', id: tries > TRIES ? 'ui_confirm' : 'ui_click', gain: 0.5, rate: 1 + tries * 0.05 });
    }
    this.since += dt;
    // Chi rifà il fantasma con il comando dell'oggetto lo rivuole anche qui. Conta quando lo accende: finché resta acceso, qui si può togliere lo stesso.
    const { ghost } = this.kit.sim;
    if (ghost > this.lastGhost && tries > TRIES) change({ tries: 0 });
    this.lastGhost = ghost;
    // Tutto a scatti: la copia trema a ogni tentativo inutile; con le misure giuste cresce fino a coincidere con l'immagine, e non c'è più.
    const grown = tries > TRIES ? Math.floor(clamp(this.since / FIX.grow, 0, 1) * 7) / 7 : 0;
    const flash = tries > 0 && tries <= TRIES && this.since < FIX.flash ? (Math.floor(this.since * 12) % 2 === 0 ? 1.7 : 0.5) : 1;
    finish.shrink.value = 1.5 - 0.5 * grown;
    finish.ghost.value = Math.max(finish.ghost.value, clamp((this.ghostWeight - 0.7) / 0.25, 0, 1) * flash * (grown === 1 ? 0 : 1));
    finish.broken.value = isDropped ? 0 : Math.round(clamp((this.brokenWeight - 0.6) / 0.35, 0, 1) * 6) / 6;
    if (this.ghostWeight > 0.9) board.show(tries);
    else if (this.brokenWeight > 0.9) board.show(isDropped ? DROPPED : BROKEN);
    else board.hide();
  }

  reset(): void {
    this.finish.field.value = 0;
    this.finish.shrink.value = 1.5;
    this.finish.broken.value = 0;
    this.stride = 0;
    this.yaw.snap(0);
    this.tilt.snap(0);
    this.isHeld = false;
    this.out();
  }

  clear(): void {
    this.built.length = 0;
    this.nextBuilt = 0;
    this.fresh.tick = LANDING.length;
    this.placed.count = 0;
    this.hotbar.select(0);
  }

  out(): void {
    this.outline.visible = false;
    for (const page of this.pages) page.hover(-1);
  }

  /** La pagina aperta davanti al gioco, se ce n'è una. */
  private get page(): Page | null {
    const i = this.pageWeights.findIndex((weight) => weight > 0.9);
    return i < 0 ? null : this.pages[i]!;
  }

  /** Il blocco sotto il raggio: decide `hit`, nelle misure del posto. */
  private find({ ray }: THREE.Raycaster): boolean {
    const { local, hits, built } = this;
    local.copy(ray).origin.sub(AT);
    const isSolid = touch(SOLID, SOLID.length, local, hits.scene);
    const isBuilt = touch(built, built.length, local, hits.built);
    this.hit = hits.built.far < hits.scene.far ? hits.built : hits.scene;
    return isSolid || isBuilt;
  }

  /** Il centro del blocco che si poserebbe lì: appoggiato alla faccia toccata, dentro la griglia. */
  private seat(): THREE.Vector3 {
    const { point, normal } = this.hit;
    return this.place.set(snap(point.x + normal.x * BLOCK * 0.5), snap(point.y + normal.y * BLOCK * 0.5), snap(point.z + normal.z * BLOCK * 0.5, GRID_Z));
  }

  over(ray: THREE.Raycaster): WorldTarget | null {
    this.outline.visible = false;
    const { page } = this;
    if (page) {
      const row = page.rowAt(this.overlay.point(ray, this.spot));
      page.hover(row);
      return row < 0 ? null : { id: `opzione-${row}`, label: page.labelOf(row) };
    }
    const { tries, isDropped } = settings();
    if (this.ghostWeight > 0.9) return { id: 'fantasma', label: tries < TRIES ? 'Prova una correzione' : tries === TRIES ? 'Usa le misure giuste' : 'Rifai il fantasma' };
    if (this.brokenWeight > 0.9) return { id: 'rotta', label: isDropped ? 'Rimetti la 0.24' : 'Scarta la 0.24' };
    if (this.hudWeight < 0.9) return null;
    const slot = this.hotbar.slotAt(this.overlay.point(ray, this.spot));
    if (slot >= 0) return { id: `blocco-${slot}`, label: `Scegli: ${SLOTS[slot]!.name}` };
    if (!this.find(ray)) return null;
    this.outline.position.copy(this.seat());
    this.outline.visible = true;
    return { id: 'posa', label: `Posa: ${SLOTS[this.hotbar.selected]!.name}` };
  }

  down(ray: THREE.Raycaster): boolean {
    const point = this.overlay.point(ray, this.spot);
    this.pressed.slot = this.hudWeight > 0.9 ? this.hotbar.slotAt(point) : -1;
    this.pressed.row = this.page?.rowAt(point) ?? -1;
    this.isHeld = true;
    this.yaw.target = this.yaw.value;
    this.tilt.target = this.tilt.value;
    return true;
  }

  move(dx: number, dy: number): void {
    if (!this.isHeld) return;
    this.yaw.target = clamp(this.yaw.target - dx * LOOK.gain, -LOOK.yaw, LOOK.yaw);
    this.tilt.target = clamp(this.tilt.target - dy * LOOK.gain, -LOOK.up, LOOK.down);
  }

  up(ray: THREE.Raycaster, isTap: boolean): void {
    if (!this.isHeld) return;
    this.isHeld = false;
    if (!isTap) return;
    const { slot, row } = this.pressed;
    const { tries, isDropped } = settings();
    if (this.ghostWeight > 0.9) change({ tries: tries > TRIES ? 0 : tries + 1 });
    else if (this.brokenWeight > 0.9) change({ isDropped: !isDropped });
    else if (row >= 0) this.page?.press(row);
    else if (slot >= 0) {
      this.hotbar.select(slot);
      this.kit.emit({ type: 'sfx', id: 'dial_click', gain: 0.5, rate: 1.2 });
    } else if (this.hudWeight > 0.9 && this.find(ray)) this.build();
  }

  private build(): void {
    const { tint, b } = SLOTS[this.hotbar.selected]!;
    const seat = this.seat();
    const i = this.nextBuilt;
    this.nextBuilt = (i + 1) % ROOM;
    // Con due tocchi svelti quello di prima sta ancora arrivando: lo si finisce adesso, o resterebbe a metà.
    const before = this.built[this.fresh.i];
    if (before) this.placed.set(this.fresh.i, before);
    // Per i blocchi con l'erba `a` è l'altezza della zolla.
    this.built[i] = { at: seat.toArray(), size: [BLOCK, BLOCK, BLOCK], tint, b, a: seat.y + BLOCK / 2 };
    this.fresh.i = i;
    this.fresh.tick = this.kit.isCalm ? LANDING.length - 1 : 0;
    this.settle();
    this.placed.count = this.built.length;
    this.outline.visible = false;
    this.kit.emit({ type: 'sfx', id: 'wood_block', gain: 0.6, rate: 0.9 + (i % 5) * 0.06 });
  }

  /** Uno scatto dell'arrivo dell'ultimo blocco posato. */
  private settle(): void {
    const { i, tick } = this.fresh;
    const side = BLOCK * LANDING[tick]!;
    this.placed.set(i, { ...this.built[i]!, size: [side, side, side] });
    this.fresh.tick = tick + 1;
  }
}

const emptyTouch = (): Touch => ({ index: 0, far: Infinity, point: new THREE.Vector3(), normal: new THREE.Vector3() });
/** Il centro della cella di griglia in cui cade `v`. */
const snap = (v: number, start = 0): number => (Math.floor((v - start) / BLOCK) + 0.5) * BLOCK + start;
