import * as THREE from 'three/webgpu';
import type { WorldHand, WorldTarget } from '../../engine/worlds/types';
import type { Garden } from './forge';
import { CELL, LAWN, MID } from './grid';
import { CAT, CHIME } from './house';
import { K } from './kinds';
import { POND, ZEN } from './land';
import { STONE_LANTERNS } from './places';
import { type Beam, createProbe, walk } from './probe';
import type { Sky } from './sky';

/** Le mani nel giardino: che cosa c'è sotto il dito, come si chiama, e chi deve rispondere. */

type Zone = 'ghiaia' | 'stagno' | 'lanterna' | 'tronco' | 'campanello' | 'gatto' | 'astro';

/** Chi risponde ai gesti. Le coordinate sono in cubi fini. */
interface Acts {
  rake: { hover(x: number, z: number, isOver: boolean): void; grab(x: number, z: number): void; pull(x: number, z: number): void; drop(): void };
  feed(x: number, z: number): void;
  toggleLamps(): void;
  areLampsLit(): boolean;
  shake(x: number, z: number): void;
  ring(): void;
  pet(): void;
  nextHour(): void;
}

const TARGETS: Record<Exclude<Zone, 'lanterna'>, WorldTarget> = {
  ghiaia: { id: 'ghiaia', label: 'Rastrella la ghiaia', kind: 'hold' },
  stagno: { id: 'stagno', label: 'Dai da mangiare alle carpe' },
  tronco: { id: 'tronco', label: 'Scuoti il ciliegio' },
  campanello: { id: 'campanello', label: 'Fai suonare il campanello' },
  gatto: { id: 'gatto', label: 'Accarezza il gatto' },
  astro: { id: 'astro', label: "Cambia l'ora" },
};
const LANTERNS: readonly [off: WorldTarget, on: WorldTarget] = [{ id: 'lanterna', label: 'Accendi le lanterne' }, { id: 'lanterna', label: 'Spegni le lanterne' }];

/** Le cose piccole appese o accucciate: per la mano sono sfere. */
const SMALL = [
  ['campanello', CHIME],
  ['gatto', CAT],
] as const;
/** Metà della ghiaia: il piano su cui si trascina il rastrello. */
const BED = LAWN - 0.5;
/** Cubi di cornice che contano come ghiaia: col dito il bordo si manca di poco, e al posto del rastrello girerebbe tutta l'isola. */
const RIM = 3;

export class Hands implements WorldHand {
  /** L'ultimo cubo di terra toccato, e dove. */
  readonly land = createProbe();
  readonly touched = new THREE.Vector3(99, 99, 99);
  /** Secondi da quando il puntatore era sull'isola, e sulla ghiaia. */
  idle = 9;
  private readonly leaves = createProbe();
  private readonly inverse = new THREE.Matrix4();
  private readonly beam: Beam & { from: THREE.Vector3; way: THREE.Vector3 } = { from: new THREE.Vector3(), way: new THREE.Vector3() };
  private readonly guarded: THREE.Mesh[] = [];
  private zone: Zone | null = null;
  /** Distanza in unità della cosa più vicina che spetta alla mano, o che la copre. */
  private reach = Infinity;
  private isLand = false;
  private held: Zone | null = null;
  /** Il pezzo smontato sotto il puntatore, e fra quelli toccati dall'ultimo raggio il più vicino. */
  private piece: THREE.Mesh | null = null;
  private candidate: THREE.Mesh | null = null;
  private nearest = Infinity;
  private wasAimed = false;
  private unseen = 0;
  /** Il motore guarda sotto il mouse quattro volte al secondo: se smette, il mouse se n'è andato. Un dito invece indica ciò che ha toccato per ultimo. */
  private readonly patience = matchMedia('(hover: none)').matches ? Infinity : 0.4;

  constructor(
    private readonly garden: Garden,
    /** Le coordinate dell'isola: la matrice la aggiorna la scena. */
    private readonly aboard: THREE.Object3D,
    private readonly pieces: { isola: THREE.Mesh; ciliegi: THREE.Mesh; others: readonly THREE.Mesh[] },
    private readonly sky: Sky,
    private readonly acts: Acts,
  ) {}

  /** Finché si è nel mondo l'oggetto lascia alla mano ciò che è suo, e l'isola si cerca nella griglia. */
  attach(): void {
    const { isola, ciliegi, others } = this.pieces;
    const own = (mesh: THREE.Mesh, isMine: () => boolean, distance: () => number): void => {
      mesh.raycast = (caster, hits) => {
        this.locate(caster);
        if (this.zone || !isMine()) return;
        const far = distance() * CELL;
        const point = caster.ray.at(far, new THREE.Vector3());
        if (mesh === isola) {
          this.touched.copy(point);
          this.idle = 0;
        }
        this.claim(mesh, far);
        hits.push({ distance: far, point, object: mesh });
      };
      this.guarded.push(mesh);
    };
    own(isola, () => this.isLand, () => this.land.distance);
    own(ciliegi, () => !this.isLand && this.leaves.distance < Infinity, () => this.leaves.distance);
    for (const mesh of others) {
      mesh.raycast = (caster, hits) => {
        this.locate(caster);
        const first = hits.length;
        THREE.Mesh.prototype.raycast.call(mesh, caster, hits);
        for (let i = hits.length - 1; i >= first; i--) {
          // Ciò che sta dietro a una cosa della mano non conta.
          if (this.zone && hits[i]!.distance > this.reach) hits.splice(i, 1);
          else this.claim(mesh, hits[i]!.distance);
        }
      };
      this.guarded.push(mesh);
    }
  }

  private claim(mesh: THREE.Mesh, distance: number): void {
    if (distance >= this.nearest) return;
    this.nearest = distance;
    this.candidate = mesh;
  }

  /** Che pezzo c'è sotto il puntatore: si chiede una volta per fotogramma, e conta solo da smontato. */
  pieceUnder(dt: number, isApart: boolean): THREE.Mesh | null {
    this.unseen = this.wasAimed ? 0 : this.unseen + dt;
    if (this.wasAimed) this.piece = this.candidate;
    if (!isApart || this.unseen > this.patience) this.piece = null;
    this.wasAimed = false;
    this.candidate = null;
    this.nearest = Infinity;
    return this.piece;
  }

  /** Il pezzo toccato non conta più: a toccarlo ancora si riaccende. */
  forget(): void {
    this.piece = null;
  }

  detach(): void {
    for (const mesh of this.guarded.splice(0)) mesh.raycast = THREE.Mesh.prototype.raycast;
    this.held = null;
    this.forget();
    this.idle = 9;
  }

  private aim({ ray }: THREE.Raycaster): void {
    this.inverse.copy(this.aboard.matrix).invert();
    const { from, way } = this.beam;
    from.copy(ray.origin).applyMatrix4(this.inverse).divideScalar(CELL);
    from.y += MID;
    way.copy(ray.direction).transformDirection(this.inverse);
  }

  private locate(caster: THREE.Raycaster): void {
    this.aim(caster);
    this.wasAimed = true;
    const { garden, land, leaves, beam } = this;
    const { from, way } = beam;
    walk(garden.solids.isola, beam, land);
    walk(garden.solids.ciliegi, beam, leaves);
    this.isLand = land.distance < leaves.distance;
    this.zone = null;
    let near = Math.min(land.distance, leaves.distance);
    if (this.isLand) this.zone = this.zoneOf(land.kind, land.x, land.y, land.z);
    else if (leaves.kind === K.tronco && leaves.distance < Infinity) this.zone = 'tronco';
    for (const [zone, { x, y, z, r }] of SMALL) {
      const ahead = (x - from.x) * way.x + (y - from.y) * way.y + (z - from.z) * way.z;
      if (ahead < 0 || ahead - r > near) continue;
      const off = Math.hypot(from.x + way.x * ahead - x, from.y + way.y * ahead - y, from.z + way.z * ahead - z);
      if (off > r) continue;
      this.zone = zone;
      near = ahead;
    }
    this.reach = near * CELL;
  }

  private zoneOf(kind: number, x: number, y: number, z: number): Zone | null {
    // Anche su una pietra o sul muschio: il rastrello ci gira attorno da solo.
    const outside = Math.max(ZEN.x0 - x, x - ZEN.x1, ZEN.z0 - z, z - ZEN.z1);
    if (y >= LAWN - 2 && (outside <= 0 ? y < LAWN + 12 : outside <= RIM && y < LAWN)) return 'ghiaia';
    if (kind === K.acqua) return y <= POND.level && ((x - POND.x) / (POND.rx + 3)) ** 2 + ((z - POND.z) / (POND.rz + 3)) ** 2 < 1 ? 'stagno' : null;
    for (const [lx, ly, lz] of STONE_LANTERNS) if (Math.abs(x + 0.5 - lx) < 5 && Math.abs(z + 0.5 - lz) < 5 && y >= ly) return 'lanterna';
    return null;
  }

  /** Il sole o la luna del cielo, quando l'inquadratura li mostra. */
  private isOnStar({ ray }: THREE.Raycaster): boolean {
    const { disc, star } = this.sky.u;
    return disc.value > 0.02 && ray.direction.dot(star.value) > Math.cos(disc.value * 1.25);
  }

  over(caster: THREE.Raycaster): WorldTarget | null {
    this.locate(caster);
    const { zone, land } = this;
    this.acts.rake.hover(land.x + 0.5, land.z + 0.5, zone === 'ghiaia' && land.kind === K.ghiaia);
    if (zone === 'lanterna') return LANTERNS[this.acts.areLampsLit() ? 1 : 0];
    if (zone) return TARGETS[zone];
    return this.isOnStar(caster) ? TARGETS.astro : null;
  }

  down(caster: THREE.Raycaster): boolean {
    this.locate(caster);
    const { acts, land, leaves } = this;
    this.held = this.zone ?? (this.isOnStar(caster) ? 'astro' : null);
    if (this.held === 'ghiaia') this.onBed((x, z) => acts.rake.grab(x, z));
    else if (this.held === 'stagno') acts.feed(land.x + 0.5, land.z + 0.5);
    else if (this.held === 'lanterna') acts.toggleLamps();
    else if (this.held === 'tronco') acts.shake(leaves.x, leaves.z);
    else if (this.held === 'campanello') acts.ring();
    else if (this.held === 'gatto') acts.pet();
    else if (this.held === 'astro') acts.nextHour();
    return this.held !== null;
  }

  move(caster: THREE.Raycaster): void {
    if (this.held !== 'ghiaia') return;
    this.aim(caster);
    this.onBed((x, z) => this.acts.rake.pull(x, z));
  }

  up(): void {
    if (this.held === 'ghiaia') this.acts.rake.drop();
    this.held = null;
  }

  /** Dove il raggio tocca il piano della ghiaia, anche fuori dai suoi bordi. */
  private onBed(tell: (x: number, z: number) => void): void {
    const { from, way } = this.beam;
    if (way.y > -0.02) return;
    const t = (BED - from.y) / way.y;
    tell(from.x + way.x * t, from.z + way.z * t);
  }
}
