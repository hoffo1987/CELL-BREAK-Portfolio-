import * as THREE from 'three/webgpu';
import { float, floor, Fn, instanceIndex, int, max, positionLocal, step, texture, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Kit } from './kit';
import type { Upscaler } from './upscaler';

const KINDS = ['color', 'depth', 'motion'] as const;
type Kind = (typeof KINDS)[number];

/** I tre fotogrammi piccoli come li consegna `Upscaler`, un texel per pixel. Li usano le lastre e i posti che ne sono fatti. */
export class Frames {
  /** Pixel per lato del fotogramma piccolo. */
  readonly grid = uniform(new THREE.Vector2(1, 1));
  readonly maps: Record<Kind, THREE.DataTexture>;
  private readonly meshes: THREE.Mesh[] = [];
  private revision = -1;

  constructor(private readonly sim: Upscaler) {
    const map = (): THREE.DataTexture => {
      const texture = new THREE.DataTexture(new Uint8ClampedArray(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    };
    this.maps = { color: map(), depth: map(), motion: map() };
    this.sync();
  }

  /** Copia l'ultimo fotogramma, se è nuovo. `resized` = è cambiata la modalità: altre misure, altri pixel. */
  sync(): 'same' | 'new' | 'resized' {
    const { sim, grid, maps } = this;
    if (this.revision === sim.revision) return 'same';
    this.revision = sim.revision;
    const isResized = grid.value.x !== sim.w || grid.value.y !== sim.h;
    grid.value.set(sim.w, sim.h);
    for (const kind of KINDS) {
      const map = maps[kind];
      if (isResized) {
        map.dispose();
        map.image = { data: sim[kind].subarray(0, sim.w * sim.h * 4), width: sim.w, height: sim.h };
      }
      map.needsUpdate = true;
    }
    if (isResized) for (const mesh of this.meshes) mesh.count = sim.w * sim.h;
    return isResized ? 'resized' : 'new';
  }

  /** Una mattonella per ogni pixel del fotogramma piccolo, su un rettangolo `size` nel piano XY: grandezza, spessore, colore e distacco li decide `build`. */
  tiles(kit: Kit, kind: Kind, size: readonly [number, number], geometry: THREE.BufferGeometry, build: (tile: Tile) => TileLook): THREE.Mesh {
    const index = float(instanceIndex) as unknown as FloatNode;
    const { grid } = this;
    const column = index.mod(grid.x);
    const row = floor(index.div(grid.x));
    const at = vec2(column.add(0.5).div(grid.x), row.add(0.5).div(grid.y));
    const material = kit.keep(new THREE.MeshBasicNodeMaterial());
    const { scale, depth, color, offset } = build({ index, texel: texture(this.maps[kind], at, int(0)).rgb as unknown as Vec3Node });
    const cell = vec2(...size).div(grid);
    const center = at.sub(0.5).mul(vec2(size[0], -size[1]));
    material.positionNode = Fn(() => vec3(positionLocal.xy.mul(cell).mul(scale).add(center), positionLocal.z.mul(depth)).add(offset ?? vec3(0)))() as unknown as Vec3Node;
    material.colorNode = vec4(varying(color), 1);
    material.mrtNode = kit.motion.changing;
    const mesh = new THREE.Mesh(kit.keep(geometry), material);
    mesh.frustumCulled = false;
    mesh.count = this.sim.w * this.sim.h;
    this.meshes.push(mesh);
    return mesh;
  }

  dispose(): void {
    for (const kind of KINDS) this.maps[kind].dispose();
  }
}

export interface Tile {
  /** Numero del pixel, dall'alto a sinistra. */
  index: FloatNode;
  texel: Vec3Node;
}

export interface TileLook {
  /** Quanta parte del quadretto riempie, 0-1. */
  scale: FloatNode;
  depth: FloatNode;
  color: Vec3Node;
  offset?: Vec3Node;
}

/** 1 dove il pixel ha qualcosa: il nero pieno è cielo, o fermo. */
export const isThere = (texel: Vec3Node): FloatNode => step(0.0012, max(texel.r, max(texel.g, texel.b))) as unknown as FloatNode;

/** Una colonnina che cresce verso chi guarda, con la base sul piano. */
export const postGeometry = (): THREE.BufferGeometry => new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
