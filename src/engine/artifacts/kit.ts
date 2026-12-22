import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { type CelMaterials, writeCelAttribute } from '../celPipeline';
import type { ModelPart } from '../models';
import type { SlotName } from '../palette';
import type { ArtifactPart } from './types';

/** Officina comune: geometrie da modellismo, fusione per pezzo, id unici per i contorni. */

type Vec3 = readonly [number, number, number];

export interface Placement {
  at?: Vec3;
  /** Rotazione XYZ in radianti. */
  rot?: Vec3;
  scale?: number | Vec3;
  /** Emissione base 0-1, moltiplicata da `userData.glow` della mesh. */
  glow?: number;
}

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const quaternion = new THREE.Quaternion();
const euler = new THREE.Euler();
const scaling = new THREE.Vector3();

function bake(geometry: THREE.BufferGeometry, place: Placement): void {
  const [x, y, z] = place.at ?? [0, 0, 0];
  const [rx, ry, rz] = place.rot ?? [0, 0, 0];
  position.set(x, y, z);
  quaternion.setFromEuler(euler.set(rx, ry, rz));
  if (typeof place.scale === 'number') scaling.setScalar(place.scale);
  else if (place.scale) scaling.set(place.scale[0], place.scale[1], place.scale[2]);
  else scaling.setScalar(1);
  geometry.applyMatrix4(matrix.compose(position, quaternion, scaling));
}

/** Gruppo di solidi statici che al termine diventa una sola mesh. */
export class SolidGroup {
  readonly group = new THREE.Group();
  private readonly pending: THREE.BufferGeometry[] = [];
  private readonly children: SolidGroup[] = [];
  private only: 'hub' | 'world' | null = null;

  constructor(
    private readonly kit: ArtifactKit,
    name: string,
  ) {
    this.group.name = name;
  }

  /** Aggiunge un solido. Ogni solido ha un id proprio, quindi un contorno a china proprio. */
  add(geometry: THREE.BufferGeometry, slot: SlotName, place: Placement = {}): this {
    bake(geometry, place);
    geometry.deleteAttribute('uv');
    writeCelAttribute(geometry, slot, this.kit.nextSeed(), place.glow ?? 0);
    this.pending.push(geometry);
    return this;
  }

  /**
   * Aggiunge un pezzo caricato da file. `slots` dice in quale colore va ogni materiale: quelli non nominati si saltano.
   * Ogni materiale del pezzo ha un solo contorno, così viti e zigrinature non diventano una macchia nera.
   */
  addModel(part: ModelPart, slots: Readonly<Record<string, SlotName>>, place: Placement & { glowing?: Readonly<Record<string, number>> } = {}): this {
    const seeds = new Map<SlotName, number>();
    for (const [material, source] of part) {
      const slot = slots[material];
      if (!slot) continue;
      const geometry = source.clone();
      bake(geometry, place);
      const seed = seeds.get(slot) ?? this.kit.nextSeed();
      seeds.set(slot, seed);
      writeCelAttribute(geometry, slot, seed, place.glowing?.[material] ?? place.glow ?? 0);
      this.pending.push(geometry);
    }
    return this;
  }

  /** Sottogruppo mobile (fader, tasto, bobina): si anima tramite il suo `.group`. */
  moving(name: string, at: Vec3 = [0, 0, 0]): SolidGroup {
    const child = new SolidGroup(this.kit, name);
    child.group.position.set(at[0], at[1], at[2]);
    this.group.add(child.group);
    this.children.push(child);
    return child;
  }

  /** Superficie con texture (schermo, display, etichetta adesiva). */
  surface(map: THREE.Texture, size: readonly [number, number], place: Placement & SurfaceOptions = {}): THREE.Mesh {
    const geometry = place.geometry ?? new THREE.PlaneGeometry(size[0], size[1]);
    bake(geometry, place);
    writeCelAttribute(geometry, 'chalk', this.kit.nextSeed(), 0);
    const mesh = new THREE.Mesh(
      geometry,
      this.kit.materials.screen(map, { lit: place.printed ?? false, boost: place.boost ?? 1 }),
    );
    mesh.userData.glow = 0;
    mesh.userData.hover = 0;
    mesh.userData.surface = { map, printed: place.printed ?? false, boost: place.boost ?? 1 };
    this.group.add(mesh);
    return mesh;
  }

  /** Rende l'intero sottogruppo un comando fisico cliccabile. */
  asControl(controlId: string): this {
    this.group.userData.controlId = controlId;
    return this;
  }

  /**
   * Solo nella base o solo nei mondi. Una trama di fili che nel mondo è bella da vicino, a china diventa una macchia:
   * nella base la si disegna in un altro modo.
   */
  onlyIn(where: 'hub' | 'world'): this {
    this.only = where;
    return this;
  }

  /** Fonde i solidi in una mesh. Chiamata dal kit alla chiusura del pezzo. */
  seal(): void {
    if (this.pending.length > 0) {
      for (const g of this.pending) {
        for (const name of Object.keys(g.attributes)) {
          if (name !== 'position' && name !== 'normal' && name !== 'aCel') g.deleteAttribute(name);
        }
        // Con gli indici i vertici in comune restano in comune: i modelli veri pesano un terzo.
        if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
      }
      const merged = mergeGeometries(this.pending, false);
      for (const g of this.pending) g.dispose();
      this.pending.length = 0;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, this.kit.materials.solid);
      mesh.name = `${this.group.name}:solid`;
      mesh.userData.glow = 1;
      mesh.userData.hover = 0;
      mesh.userData.isSolid = true;
      this.group.add(mesh);
    }
    if (this.only) {
      for (const child of this.group.children) {
        if (!(child instanceof THREE.Mesh)) continue;
        child.userData.only = this.only;
        child.visible = this.only === 'hub';
      }
    }
    for (const child of this.children) child.seal();
  }

  /** Accende (1) o spegne (0) le superfici con `glow` di questo sottogruppo. */
  setGlow(value: number): void {
    for (const child of this.group.children) {
      if (child.userData.isSolid) child.userData.glow = value;
    }
  }
}

interface SurfaceOptions {
  /** true = etichetta stampata, segue le bande tonali. false = schermo acceso. */
  printed?: boolean;
  boost?: number;
  /** Geometria con uv propria (es. vetro bombato del CRT). */
  geometry?: THREE.BufferGeometry;
}

export interface PartOptions {
  at?: Vec3;
  explode: Vec3;
  explodeRot?: Vec3;
  /** Punto locale a cui si aggancia il callout. */
  anchor?: Vec3;
}

export class ArtifactKit {
  readonly parts: ArtifactPart[] = [];
  private seed = 1;
  private readonly solids: SolidGroup[] = [];

  constructor(
    readonly materials: CelMaterials,
    readonly root: THREE.Group = new THREE.Group(),
  ) {}

  nextSeed(): number {
    return this.seed++;
  }

  /** Crea un pezzo dell'artefatto. I solidi si aggiungono al SolidGroup restituito. */
  part(id: string, options: PartOptions): SolidGroup {
    const holder = new THREE.Group();
    holder.name = id;
    holder.userData.partId = id;
    const at = options.at ?? [0, 0, 0];
    holder.position.set(at[0], at[1], at[2]);
    this.root.add(holder);
    const solid = new SolidGroup(this, id);
    holder.add(solid.group);
    this.solids.push(solid);
    this.parts.push({
      id,
      object: holder,
      base: holder.position.clone(),
      explodedOffset: new THREE.Vector3(...options.explode),
      explodedRotation: new THREE.Euler(...(options.explodeRot ?? [0, 0, 0])),
      anchor: new THREE.Vector3(...(options.anchor ?? [0, 0, 0])),
    });
    return solid;
  }

  /** Da chiamare una volta, a modellazione finita. */
  finish(): ArtifactPart[] {
    for (const solid of this.solids) solid.seal();
    return this.parts;
  }

  dispose(): void {
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    this.root.removeFromParent();
  }
}

// ------------------------------------------------------------------ geometrie

/** Scatola con spigolo smussato: lo smusso è ciò che dà la riga di luce sul bordo. */
export function box(w: number, h: number, d: number, bevel = 0.04): THREE.BufferGeometry {
  const radius = Math.min(bevel, w / 2.01, h / 2.01, d / 2.01);
  return bevel <= 0 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 2, radius);
}

/** Cilindro lungo Y con bordi smussati. */
export function cylinder(radiusTop: number, radiusBottom: number, height: number, segments = 32, bevel = 0.02): THREE.BufferGeometry {
  const h = height / 2;
  const b = Math.min(bevel, height / 2.2, radiusTop * 0.6, radiusBottom * 0.6);
  if (b <= 0) return new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments);
  return hardLathe(
    [
      [0, -h],
      [radiusBottom - b, -h],
      [radiusBottom, -h + b],
      [radiusTop, h - b],
      [radiusTop - b, h],
      [0, h],
    ],
    segments,
  );
}

/** Solido di rotazione con spigoli vivi tra un segmento e l'altro del profilo [raggio, y]. */
export function hardLathe(profile: readonly (readonly [number, number])[], segments = 32): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const [r0, y0] = profile[i]!;
    const [r1, y1] = profile[i + 1]!;
    pieces.push(new THREE.LatheGeometry([new THREE.Vector2(r0, y0), new THREE.Vector2(r1, y1)], segments).toNonIndexed());
  }
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  return merged;
}

/** Solido di rotazione con superficie continua. */
export function softLathe(profile: readonly (readonly [number, number])[], segments = 40): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

/** Contorno piatto estruso lungo Z e centrato in profondità. */
export function extrude(points: readonly (readonly [number, number])[], depth: number, bevel = 0.02, holes: readonly (readonly (readonly [number, number])[])[] = []): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const hole of holes) shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
    curveSegments: 16,
  });
  geometry.translate(0, 0, -(depth - bevel * 2) / 2);
  return geometry;
}

/** Punti di un rettangolo con angoli tagliati a 45°, da usare con `extrude`. */
export function chamferRect(w: number, h: number, cut: number): [number, number][] {
  const x = w / 2;
  const y = h / 2;
  return [
    [-x + cut, -y],
    [x - cut, -y],
    [x, -y + cut],
    [x, y - cut],
    [x - cut, y],
    [-x + cut, y],
    [-x, y - cut],
    [-x, -y + cut],
  ];
}

/** Punti di un cerchio, utile come foro in `extrude`. */
export function circlePoints(radius: number, segments = 24, cx = 0, cy = 0): [number, number][] {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius] as [number, number];
  });
}

/** Cavo o tubo che passa per i punti dati. */
export function tube(points: readonly Vec3[], radius: number, segments = 32, sides = 10): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  return new THREE.TubeGeometry(curve, segments, radius, sides, false);
}

export function torus(radius: number, thickness: number, arc = Math.PI * 2, segments = 36): THREE.BufferGeometry {
  return new THREE.TorusGeometry(radius, thickness, 10, segments, arc);
}

/** Ruota un cilindro (asse Y) perché guardi la camera (asse Z). */
export const FACE_FRONT: Vec3 = [Math.PI / 2, 0, 0];

/** Testa di vite a croce, rivolta verso +Z. */
export function addScrew(target: SolidGroup, at: Vec3, radius = 0.04): void {
  target.add(cylinder(radius, radius, 0.03, 12, 0.006), 'steel', { at, rot: FACE_FRONT });
  target.add(box(radius * 1.3, radius * 0.32, 0.012, 0), 'rubber', { at: [at[0], at[1], at[2] + 0.016], rot: [0, 0, 0.6] });
}
