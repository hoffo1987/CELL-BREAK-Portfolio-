import * as THREE from 'three/webgpu';
import { abs, attribute, cameraProjectionMatrix, cameraViewMatrix, floor, mix, mrt, positionLocal, step, uniform, uv, vec2, vec4 } from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { FloatNode, Vec2Node, Vec4Node, WorldFrame } from '../../engine/worlds/types';
import type { Triple } from './heap';
import { hex, HOT } from './pixel';
import { BRIDGE, onBridge } from './ponte';
import type { Corner, Mark, Tools } from './posto';

/** Ciò che le parole della scheda indicano nel mondo: il cursore a rombo sopra le cose, e il metro che misura il ponte. */

/** Lato del rombo, in pixel piccoli: dispari, così ha una punta. */
const SIZE = 11;
const MOST = 8;
/** Da quanti pixel più su cade quando compare. */
const DROP = 12;
/** Sopra le tre campane dell'oggetto, per i comandi che le suonano. Se ne va da solo: col dito il nome resterebbe acceso. */
const OWN: Readonly<Record<string, Triple>> = { mi: [-1.5, 1.3, 0], sol: [1.5, 1.14, 0], la: [0, 2.3, 0] };
const OWN_SECONDS = 3;
/** Una volta posato sta su e giù di due pixel, a scatti. */
const BOB = [0, 1, 2, 1];

/**
 * Lo stesso rombo d'oro dei menu. Nel gioco sta accanto alla voce scelta; qui, quando una parola nomina una cosa, le si posa sopra.
 * È grande sempre uguale e sta sulla griglia dei pixel, a qualunque distanza.
 */
export class Cursore implements Corner {
  readonly group = new THREE.Group();
  private readonly places = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  /** Pixel sopra il suo posto. */
  private readonly lift = uniform(0);
  private readonly mesh: THREE.InstancedMesh;
  private readonly spots: Readonly<Record<string, readonly Mark[]>>;
  private readonly at = new THREE.Vector3();
  private cue: string | null = null;
  private clock = 0;

  constructor(
    { keep }: Tools,
    corners: readonly Corner[],
    private readonly rig: ArtifactRig,
    cells: THREE.UniformNode<'vec2', THREE.Vector2>,
  ) {
    this.spots = Object.assign({}, ...corners.map(({ marks }) => marks));
    const geometry = keep(new THREE.PlaneGeometry(SIZE, SIZE));
    geometry.setAttribute('aMark', this.places);
    const mark = attribute<'vec4'>('aMark', 'vec4') as unknown as Vec4Node;
    const material = keep(new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false }));
    const centre = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(mark.xyz, 1)) as unknown as Vec4Node;
    const cell = floor(centre.xy.div(centre.w).mul(0.5).add(0.5).mul(cells)).add(0.5).add(positionLocal.xy).add(vec2(0, this.lift));
    material.vertexNode = vec4(cell.div(cells).mul(2).sub(1).mul(centre.w), centre.z, centre.w) as unknown as typeof material.vertexNode;

    const at = floor(uv().mul(SIZE)).sub((SIZE - 1) / 2) as unknown as Vec2Node;
    const away = abs(at.x).add(abs(at.y)) as unknown as FloatNode;
    const edge = (SIZE - 1) / 2;
    const isHollow = mark.w;
    // Vuoto al posto della campana che manca: solo il contorno.
    const isInside = step(away.add(0.5), (edge - 1.5) as unknown as FloatNode);
    material.maskNode = step(away, edge).mul(isInside.mul(isHollow).oneMinus()).greaterThan(0.5) as unknown as typeof material.maskNode;
    const isRim = step(edge - 0.5, away);
    const isLit = step(at.x, at.y.sub(1));
    const gold = mix(mix(hex('#DCB94E'), hex('#F3E08E'), isLit), hex('#8A611C'), isRim);
    material.colorNode = vec4(mix(gold, hex('#8AE8D8').mul(HOT * 0.3), isHollow), 1);
    material.mrtNode = mrt({ partId: vec4(0.77, 0.13, 0.9, 1) });
    this.mesh = new THREE.InstancedMesh(geometry, material, MOST);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    this.mesh.count = 0;
    this.group.add(this.mesh);
  }

  update({ cue, dt, reducedMotion }: WorldFrame): void {
    if (cue !== this.cue) {
      this.cue = cue;
      this.clock = 0;
      const spots = cue === null ? undefined : this.spots[cue];
      spots?.forEach(([x, y, z, hollow = 0], i) => this.places.setXYZW(i, x, y, z, hollow));
      this.mesh.count = spots?.length ?? 0;
      this.places.needsUpdate = true;
    }
    this.clock += dt;
    if (this.follow()) this.mesh.count = 1;
    if (this.mesh.count === 0) return;
    const fall = Math.max(0, DROP - Math.floor(this.clock * 20) * 3);
    this.lift.value = reducedMotion ? 0 : fall || BOB[Math.floor(this.clock * 6) % 4]!;
  }

  /** L'oggetto si gira con la mano e si smonta: il rombo insegue le sue campane e i suoi pezzi. */
  private follow(): boolean {
    const { at, cue, rig } = this;
    if (cue === null) return false;
    const own = OWN[cue];
    if (own) {
      this.mesh.count = 0;
      if (this.clock > OWN_SECONDS) return false;
      rig.root.localToWorld(at.set(...own));
    } else {
      const part = cue.startsWith('pezzo-') && rig.parts.find(({ id }) => cue === `pezzo-${id}`);
      if (!part) return false;
      part.object.localToWorld(at.copy(part.anchor)).y += 0.3;
    }
    this.places.setXYZW(0, at.x, at.y, at.z, 0);
    this.places.needsUpdate = true;
    return true;
  }

  reset(): void {
    this.cue = null;
    this.mesh.count = 0;
  }
}

/** Quarantaquattro tacche lungo l'orlo del ponte, una al metro: si segnano da levante a ponente quando la parola le nomina. */
export class Metro implements Corner {
  readonly group = new THREE.Group();
  /** Metri già segnati. */
  private readonly drawn = uniform(-1);

  constructor({ keep }: Tools) {
    const places: number[] = [];
    const turns: number[] = [];
    const line = (from: number, to: number, low: number, high: number): void => {
      for (const [s, up] of [[from, low], [to, high]] as const) {
        places.push(...onBridge(s, up, BRIDGE.side + 0.1));
        turns.push(22 - s);
      }
    };
    line(22, -22, 0.12, 0.12);
    for (let s = 22; s >= -22; s--) line(s, s, 0.12, s % 22 === 0 ? 2.4 : s % 11 === 0 ? 1.7 : 1.1);
    const geometry = keep(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
    geometry.setAttribute('aTurn', new THREE.Float32BufferAttribute(turns, 1));
    const material = keep(new THREE.LineBasicNodeMaterial({ depthTest: false, depthWrite: false }));
    const turn = attribute<'float'>('aTurn', 'float') as unknown as FloatNode;
    material.maskNode = step(turn, this.drawn).greaterThan(0.5) as unknown as typeof material.maskNode;
    material.colorNode = vec4(mix(hex('#8AE8D8'), hex('#F3E08E').mul(HOT), step(this.drawn.sub(1.2), turn).mul(step(this.drawn, 43.9))), 1);
    const lines = new THREE.LineSegments(geometry, material);
    lines.frustumCulled = false;
    lines.renderOrder = 8;
    this.group.add(lines);
    this.group.visible = false;
  }

  update({ cue, dt, reducedMotion }: WorldFrame): void {
    const { drawn } = this;
    const goal = cue === 'metri' ? 44 : -1;
    drawn.value = reducedMotion || goal < 0 ? goal : Math.min(goal, drawn.value + dt * 58);
    this.group.visible = drawn.value > 0;
  }

  reset(): void {
    this.drawn.value = -1;
  }
}
