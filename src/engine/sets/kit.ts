import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { float, fract, Fn, length, mix, mrt, positionLocal, sin, smoothstep, step, texture, uniform, vec2, vec4 } from 'three/tsl';
import type { Placement } from '../artifacts/kit';
import { type CelMaterials, type FloatNode, type PaintOptions, type Vec2Node, type Vec3Node, type Vec4Node, writeCelAttribute } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, Spring } from '../physics';

/** Falegnameria dei set: pezzi che entrano in scena come un libro pop-up, sobbalzano ai colpi e si fanno da parte. */

type Vec3 = readonly [number, number, number];

/** Da dove arriva un pezzo. `fold` si alza dal pavimento ruotando sulla base, come una pagina pop-up. */
export type Entrance = 'rise' | 'drop' | 'left' | 'right' | 'back' | 'fold' | 'grow' | 'none';

export interface PieceOptions extends PaintOptions {
  at?: Vec3;
  rot?: Vec3;
  entrance?: Entrance;
  /** Secondi dopo l'inizio dell'entrata. */
  delay?: number;
  /** Di quanto si sposta quando l'oggetto è smontato, per lasciargli posto. */
  apart?: Vec3;
  /** Quanto lo scuote un colpo: 0 = murato, 1 = normale. */
  loose?: number;
  /** Si può toccare: questa è la scritta accanto al puntatore ("Fai partire il giro"). Il tocco arriva a `HubSet.onTap`. */
  tap?: string;
}

/** Il pezzo del set sotto il puntatore. */
export interface SetHit {
  name: string;
  label: string;
  point: THREE.Vector3;
  distance: number;
}

export interface SetPlacement extends Placement {
  /** -1..1: più scuro o più chiaro dello slot. */
  tone?: number;
  /** Quanto si piega col vento: un numero per tutto il solido, o una funzione della posizione (dopo `at`, `rot`, `scale`). */
  sway?: number | ((x: number, y: number, z: number) => number);
  /** Solidi con lo stesso segno non hanno linee tra loro: chiome, erba, mucchi. */
  outline?: number;
}

const RISE = { stiffness: 150, damping: 15.5 } as const;
const JOLT = { stiffness: 260, damping: 13 } as const;

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const quaternion = new THREE.Quaternion();
const euler = new THREE.Euler();
const scaling = new THREE.Vector3();
const bounds = new THREE.Box3();

function bake(geometry: THREE.BufferGeometry, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1 }: Placement): void {
  position.set(at[0], at[1], at[2]);
  quaternion.setFromEuler(euler.set(rot[0], rot[1], rot[2]));
  if (typeof scale === 'number') scaling.setScalar(scale);
  else scaling.set(scale[0], scale[1], scale[2]);
  geometry.applyMatrix4(matrix.compose(position, quaternion, scaling));
}

/** Generatore ripetibile: lo stesso set è uguale a ogni visita. */
export function random(seed: number): (min?: number, max?: number) => number {
  let state = (Math.imul(seed, 2654435761) >>> 0) || 1;
  return (min = 0, max = 1) => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return min + (state / 4294967296) * (max - min);
  };
}

export class SetPiece {
  /** Da animare liberamente: il motore muove solo `mount`, che lo contiene. */
  readonly group = new THREE.Group();
  private readonly pending: THREE.BufferGeometry[] = [];
  private readonly children: SetPiece[] = [];
  private hasSway = false;

  constructor(
    private readonly kit: SetKit,
    name: string,
    private readonly paint: PaintOptions,
  ) {
    this.group.name = name;
  }

  add(geometry: THREE.BufferGeometry, slot: SlotName, place: SetPlacement = {}): this {
    bake(geometry, place);
    writeCelAttribute(geometry, slot, place.outline ?? this.kit.nextSeed(), place.glow ?? 0, place.tone ?? 0);
    if (place.sway !== undefined) {
      const { sway } = place;
      const at = geometry.getAttribute('position');
      const reach = new Float32Array(at.count);
      for (let i = 0; i < at.count; i++) reach[i] = typeof sway === 'number' ? sway : sway(at.getX(i), at.getY(i), at.getZ(i));
      geometry.setAttribute('aSway', new THREE.BufferAttribute(reach, 1));
      this.hasSway = true;
    }
    this.pending.push(geometry);
    return this;
  }

  /** Tante copie dello stesso solido, fuse insieme. La geometria di partenza viene eliminata. */
  scatter(geometry: THREE.BufferGeometry, slot: SlotName, places: Iterable<SetPlacement & { slot?: SlotName }>): this {
    for (const place of places) this.add(geometry.clone(), place.slot ?? slot, place);
    geometry.dispose();
    return this;
  }

  /** Sottogruppo mobile: ha un `.group` proprio e la stessa vernice. */
  moving(name: string, at: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0]): SetPiece {
    const child = new SetPiece(this.kit, name, this.paint);
    child.group.position.set(at[0], at[1], at[2]);
    child.group.rotation.set(rot[0], rot[1], rot[2]);
    this.group.add(child.group);
    this.children.push(child);
    return child;
  }

  /** Una mesh con un materiale scritto a mano. */
  mesh(geometry: THREE.BufferGeometry, material: THREE.Material, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1 }: Placement = {}): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(at[0], at[1], at[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    if (typeof scale === 'number') mesh.scale.setScalar(scale);
    else mesh.scale.set(scale[0], scale[1], scale[2]);
    this.group.add(mesh);
    return mesh;
  }

  /** Superficie con texture. `printed` = segue la luce; altrimenti è uno schermo acceso. */
  surface(map: THREE.Texture, size: readonly [number, number], place: SetPlacement & { printed?: boolean; boost?: number; geometry?: THREE.BufferGeometry } = {}): THREE.Mesh {
    const geometry = place.geometry ?? new THREE.PlaneGeometry(size[0], size[1]);
    bake(geometry, place);
    writeCelAttribute(geometry, 'chalk', place.outline ?? this.kit.nextSeed(), 0);
    const mesh = new THREE.Mesh(geometry, this.kit.materials.screen(map, { lit: place.printed ?? false, boost: place.boost ?? 1, layer: this.paint.front ? 'front' : 'set' }));
    mesh.userData.hover = 0;
    this.kit.owns(mesh.material as THREE.Material);
    this.group.add(mesh);
    return mesh;
  }

  /** Accende (1) o spegne (0) le superfici con `glow`. */
  setGlow(value: number): void {
    for (const child of this.group.children) if (child.userData.isPaint) child.userData.glow = value;
  }

  seal(): void {
    if (this.pending.length > 0) {
      for (const geometry of this.pending) {
        for (const name of Object.keys(geometry.attributes)) {
          if (name !== 'position' && name !== 'normal' && name !== 'aCel' && name !== 'aSway') geometry.deleteAttribute(name);
        }
        const { count } = geometry.getAttribute('position');
        if (this.hasSway && !geometry.getAttribute('aSway')) geometry.setAttribute('aSway', new THREE.BufferAttribute(new Float32Array(count), 1));
        if (!geometry.index) geometry.setIndex(Array.from({ length: count }, (_, i) => i));
      }
      const merged = mergeGeometries(this.pending, false);
      for (const geometry of this.pending) geometry.dispose();
      this.pending.length = 0;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, this.kit.materials.paint({ ...this.paint, sway: this.hasSway }));
      mesh.name = `${this.group.name}:dipinto`;
      mesh.userData.glow = 1;
      mesh.userData.isPaint = true;
      this.group.add(mesh);
    }
    for (const child of this.children) child.seal();
  }
}

interface Mounted {
  mount: THREE.Group;
  home: THREE.Vector3;
  turn: THREE.Euler;
  entrance: Entrance;
  delay: number;
  apart: THREE.Vector3;
  loose: number;
  arrive: Spring;
  jolt: Spring;
  /** Secondi prima che l'onda di un colpo lo raggiunga, e con che forza. */
  wave: { wait: number; force: number } | null;
}

/** Quanto è lontano un pezzo prima di entrare. */
const FAR: Record<Entrance, Vec3> = {
  rise: [0, -5.5, 0],
  drop: [0, 7.5, 0],
  left: [-11, 0, 0],
  right: [11, 0, 0],
  back: [0, 0, -12],
  fold: [0, 0, 0],
  grow: [0, 0, 0],
  none: [0, 0, 0],
};
/** Unità al secondo dell'onda di un colpo attraverso il set. */
const WAVE_SPEED = 15;

export interface SkyStop {
  /** Altezza sullo sfondo: 0 = orizzonte, 1 = bordo alto dello schermo, -1 = bordo basso. */
  at: number;
  slot: SlotName;
  tone?: number;
}

export interface SkyOptions {
  /** Fasce di colore dal basso all'alto. La prima copre tutto ciò che sta sotto. */
  stops: readonly SkyStop[];
  /** Larghezza della sfumatura tra due fasce: 0,01 = taglio di forbici, 0,5 = aerografo. */
  soft?: number;
  /** Quanto il pennello muove il confine tra le fasce. */
  rough?: number;
  /** Un sole o una luna, con aloni a gradini. `x` e `y` nelle stesse unità di `at`. */
  disc?: { x: number; y: number; radius: number; slot: SlotName; tone?: number; halos?: number; haloSlot?: SlotName; haloTone?: number };
  /** Raggi da un punto, come un colpo di scena nei manga. */
  rays?: { x: number; y: number; count: number; slot: SlotName; tone?: number; opacity: number; spin?: number };
  /** Ultima parola al set: riceve le coordinate dello sfondo e il colore fin qui. */
  over?: (at: Vec2Node, color: Vec3Node) => Vec3Node;
}

/** Distanza dello sfondo: la camera della base vede fino a 40 unità. */
const SKY_Z = -31;
/** Metà altezza dello schermo a quella distanza, a riposo. */
const SKY_HALF = (7.1 - SKY_Z) * Math.tan((19 * Math.PI) / 180);

export class SetKit {
  readonly root = new THREE.Group();
  /** Secondi del set: per i materiali scritti a mano. Avanza a scatti di 1/12 come il resto. */
  readonly time = uniform(0);
  private seed = 200;
  private readonly pieces: SetPiece[] = [];
  private readonly mounted: Mounted[] = [];
  private readonly taps: { name: string; label: string; piece: SetPiece; item: Mounted }[] = [];
  private readonly owned = new Set<THREE.Material>();
  private since = 0;

  constructor(
    readonly materials: CelMaterials,
    readonly reducedMotion: boolean,
  ) {}

  nextSeed(): number {
    return this.seed++;
  }

  /** Il materiale si butta insieme al set. */
  owns<T extends THREE.Material>(material: T): T {
    this.owned.add(material);
    return this.materials.keep(material);
  }

  piece(name: string, options: PieceOptions = {}): SetPiece {
    const { at = [0, 0, 0], rot = [0, 0, 0], entrance = 'rise', delay = 0, apart = [0, 0, 0], loose = 1, tap, ...paint } = options;
    const piece = new SetPiece(this, name, paint);
    const mount = new THREE.Group();
    mount.name = `${name}:posto`;
    mount.position.set(at[0], at[1], at[2]);
    mount.rotation.set(rot[0], rot[1], rot[2]);
    mount.add(piece.group);
    this.root.add(mount);
    this.pieces.push(piece);
    const item: Mounted = {
      mount,
      home: mount.position.clone(),
      turn: mount.rotation.clone(),
      entrance,
      delay,
      apart: new THREE.Vector3(apart[0], apart[1], apart[2]),
      loose,
      arrive: new Spring(RISE, 1),
      jolt: new Spring(JOLT),
      wave: null,
    };
    this.mounted.push(item);
    if (tap) this.taps.push({ name, label: tap, piece, item });
    return piece;
  }

  // ------------------------------------------------------------------ fondale e terreno

  /** Un colore della palette per i materiali scritti a mano. */
  tone(slot: SlotName, tone = 0, band: 'lit' | 'mid' | 'shade' = 'lit'): Vec3Node {
    return this.materials.tone(slot, tone, band);
  }

  /** La grana di carta e pennello: r macchie, g pennellate, b carta, a velature larghe. */
  grain(at: Vec2Node): Vec4Node {
    return texture(this.materials.grain, at) as unknown as Vec4Node;
  }

  /** Lo sfondo più lontano. Le coordinate vanno da -1 a 1 in altezza e seguono la camera pochissimo, perché è lontano. */
  sky({ stops, soft = 0.02, rough = 0.09, disc, rays, over }: SkyOptions): THREE.Mesh {
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'set-cielo';
    material.colorNode = Fn(() => {
      const at = positionLocal.xy.div(SKY_HALF).toVar();
      const broad = this.grain(at.mul(vec2(0.16, 0.22)) as unknown as Vec2Node).toVar();
      const stroke = this.grain(at.mul(vec2(0.42, 0.6)) as unknown as Vec2Node).toVar();
      const height = at.y.add(broad.g.sub(0.5).mul(rough * 2)).add(stroke.g.sub(0.5).mul(rough));
      let color = this.tone(stops[0]!.slot, stops[0]!.tone ?? 0);
      for (const stop of stops.slice(1)) {
        color = mix(color, this.tone(stop.slot, stop.tone ?? 0), smoothstep(stop.at - soft, stop.at + soft, height)) as unknown as Vec3Node;
      }
      if (rays) {
        const from = at.sub(vec2(rays.x, rays.y));
        const angle = from.y.atan(from.x).div(Math.PI * 2);
        const turn = fract(angle.mul(rays.count).add(this.time.mul(rays.spin ?? 0)));
        const beam = smoothstep(0.24, 0.26, turn.sub(0.5).abs()).mul(smoothstep(0.1, 0.5, length(from)));
        color = mix(color, this.tone(rays.slot, rays.tone ?? 0), beam.mul(rays.opacity)) as unknown as Vec3Node;
      }
      if (disc) {
        const reach = length(at.sub(vec2(disc.x, disc.y))).add(stroke.g.sub(0.5).mul(0.012));
        const halos = disc.halos ?? 0;
        for (let i = halos; i > 0; i--) {
          const ring = float(1).sub(step(disc.radius * (1 + i * 0.42), reach.add(broad.r.sub(0.5).mul(0.05 * i))));
          color = mix(color, this.tone(disc.haloSlot ?? disc.slot, disc.haloTone ?? 0), ring.mul(0.34)) as unknown as Vec3Node;
        }
        color = mix(color, this.tone(disc.slot, disc.tone ?? 0), float(1).sub(smoothstep(disc.radius - 0.004, disc.radius + 0.004, reach))) as unknown as Vec3Node;
      }
      const washed = color.mul(broad.r.sub(0.5).mul(0.14).add(stroke.g.sub(0.5).mul(0.1)).add(1)) as unknown as Vec3Node;
      return vec4(over ? over(at as unknown as Vec2Node, washed) : washed, 1);
    })() as unknown as Vec4Node;
    material.mrtNode = this.flat('set', 199);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(130, 84), this.owns(material));
    mesh.name = 'cielo';
    mesh.position.z = SKY_Z;
    mesh.frustumCulled = false;
    this.root.add(mesh);
    return mesh;
  }

  /**
   * Un piano dipinto che riceve l'ombra dell'oggetto. `pattern` dà il colore in luce a partire dalle coordinate del
   * terreno (x a destra, y verso il fondo); senza, è una stesura unica.
   */
  ground(y: number, slot: SlotName, options: { tone?: number; pattern?: (at: Vec2Node, base: Vec3Node) => Vec3Node; size?: readonly [number, number]; glow?: FloatNode } = {}): THREE.Mesh {
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'set-terreno';
    const at = vec2(positionLocal.x, positionLocal.z.negate()) as unknown as Vec2Node;
    const { tone = 0, pattern, size = [90, 60], glow } = options;
    const color = pattern ? pattern(at, this.tone(slot, tone)) : this.tone(slot, tone);
    material.colorNode = this.materials.painted(color, color.mul(0.66) as unknown as Vec3Node, color.mul(0.36) as unknown as Vec3Node, glow ?? 0);
    material.mrtNode = this.flat('set', this.nextSeed());
    const geometry = new THREE.PlaneGeometry(size[0], size[1]).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, this.owns(material));
    mesh.name = 'terreno';
    mesh.position.set(0, y, 6 - size[1] / 2);
    mesh.frustumCulled = false;
    this.root.add(mesh);
    return mesh;
  }

  /** MRT per le superfici del set senza contorni interni. */
  flat(layer: 'set' | 'front' | 'locked', seed: number): THREE.MRTNode {
    return this.materials.layer(layer, seed);
  }

  /**
   * Materiale scritto a mano con i colori già finiti (acqua, schermi, luci). Riceve l'aria del set se `airy`.
   * Per le superfici trasparenti usare `veil`.
   */
  custom(color: Vec3Node, options: { layer?: 'set' | 'front' | 'locked'; airy?: boolean; thin?: boolean; seed?: number; position?: Vec3Node } = {}): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial({ side: options.thin ? THREE.DoubleSide : THREE.FrontSide });
    material.colorNode = vec4(options.airy === false ? color : this.materials.inAir(color), 1);
    material.mrtNode = this.flat(options.layer ?? 'set', options.seed ?? this.nextSeed());
    if (options.position) material.positionNode = options.position;
    return this.owns(material);
  }

  /**
   * Velo trasparente: fasci di luce, nebbia, fumo, vetri. Non lascia contorni e non copre quelli dietro. L'alfa resta quella di ciò
   * che sta sotto: è la forza della china, e il compositore ci divide il colore. Oltre 1 un fascio di luce toglierebbe invece di aggiungere.
   */
  veil(color: Vec3Node, opacity: FloatNode, options: { additive?: boolean; position?: Vec3Node } = {}): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = options.additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    material.colorNode = color;
    material.opacityNode = opacity;
    material.mrtNode = mrt({ normal: vec4(0), partId: vec4(0) });
    if (options.position) material.positionNode = options.position;
    return this.owns(material);
  }

  // ------------------------------------------------------------------ vita

  finish(): void {
    for (const piece of this.pieces) piece.seal();
  }

  /** Fa ripartire il pop-up: ogni pezzo torna fuori scena e rientra col suo ritardo. */
  enter(instant: boolean): void {
    this.since = 0;
    for (const item of this.mounted) {
      item.jolt.snap(0);
      item.wave = null;
      if (instant || item.entrance === 'none') item.arrive.snap(1);
      else {
        item.arrive.snap(0);
        item.arrive.target = 1;
      }
    }
    this.pose(0);
  }

  /** L'onda di un colpo: i pezzi vicini saltano subito, quelli lontani dopo. */
  shock(origin: THREE.Vector3, strength: number): void {
    if (this.reducedMotion) return;
    for (const item of this.mounted) {
      if (item.loose === 0) continue;
      const distance = item.home.distanceTo(origin);
      item.wave = { wait: distance / WAVE_SPEED, force: (item.loose * strength * 2.4) / (1 + distance * 0.12) };
    }
  }

  /** Il pezzo toccabile più vicino lungo il raggio. */
  pick(raycaster: THREE.Raycaster): SetHit | null {
    let best: SetHit | null = null;
    for (const { name, label, piece, item } of this.taps) {
      if (!item.mount.visible || !raycaster.ray.intersectsBox(bounds.setFromObject(piece.group))) continue;
      const [first] = raycaster.intersectObject(piece.group, true);
      if (first && (!best || first.distance < best.distance)) best = { name, label, point: first.point.clone(), distance: first.distance };
    }
    return best;
  }

  /** Un pezzo solo sobbalza: lo si è toccato. */
  nudge(name: string, force = 1.6): void {
    if (this.reducedMotion) return;
    this.taps.find((tap) => tap.name === name)?.item.jolt.kick(force);
  }

  /** `explode` 0-1: quanto l'oggetto è smontato. */
  update(dt: number, explode: number): void {
    this.since += dt;
    for (const item of this.mounted) {
      if (this.since >= item.delay) item.arrive.step(dt);
      if (item.wave) {
        item.wave.wait -= dt;
        if (item.wave.wait <= 0) {
          item.jolt.kick(item.wave.force);
          item.wave = null;
        }
      }
      item.jolt.step(dt);
    }
    this.pose(explode);
  }

  private pose(explode: number): void {
    for (const { mount, home, turn, entrance, apart, arrive, jolt } of this.mounted) {
      const away = 1 - arrive.value;
      const far = FAR[entrance];
      mount.position.set(home.x + far[0] * away + apart.x * explode, home.y + far[1] * away + apart.y * explode + jolt.value, home.z + far[2] * away + apart.z * explode);
      mount.rotation.set(turn.x + (entrance === 'fold' ? away * -Math.PI * 0.5 : 0), turn.y, turn.z + jolt.value * 0.12);
      const size = entrance === 'grow' ? Math.max(0.0001, arrive.value) : 1;
      mount.scale.set(size, size, size);
      // Prima del suo momento un pezzo non deve far capolino.
      mount.visible = arrive.value > 0.002;
    }
  }

  dispose(): void {
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
      // Il materiale dipinto è di tutti e resta: senza questo il renderer terrebbe la mesh, e da lei tutto il set.
      object.dispose();
    });
    this.root.removeFromParent();
    for (const material of this.owned) this.materials.forget(material);
    this.owned.clear();
  }
}

/** Onda morbida -1..1, per dondolii e respiri scritti in TSL. */
export const swing = (time: FloatNode, speed: number, phase: number | FloatNode = 0): FloatNode => sin(time.mul(speed).add(phase as number)) as unknown as FloatNode;

export { clamp, Spring };
