import * as THREE from 'three/webgpu';
import {
  attribute,
  cameraProjectionMatrix,
  dot,
  float,
  Fn,
  fract,
  length,
  max,
  mix,
  modelViewMatrix,
  positionGeometry,
  screenCoordinate,
  screenSize,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { CelMaterials, FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../celPipeline';
import { asOverlay, compileOverlay, overlayScene, screenColor } from '../overlay';
import { hexToLinear } from '../palette';
import { type Girth, REST_DISTANCE, REST_TAN } from '../rest';
import { GRID, type Line, type Sketch } from './index';

/**
 * Lo schizzo di chi sta arrivando. Finché l'oggetto si scarica, al suo posto se ne vede il disegno a matita:
 * prima il contorno, poi la figura si stacca come un ritaglio di carta, poi i pezzi. Quando l'oggetto arriva ci cade sopra esatto.
 * Appena è in scena, le linee si ritirano come sono venute.
 * Sono strisce orientate verso chi guarda: nitide a ogni densità, e a ridisegnarle basta un numero.
 */

/** Secondi per finire il disegno, e a che punto il contorno si chiude e la figura si ritaglia. */
const SECONDS = 1.5;
const CUT_OUT = 0.34;
/** Quanto più in fretta le linee si ritirano quando l'oggetto ci è caduto sopra. */
const RETREAT = 5;
/** Appena ritagliata la figura salta: una misura per ogni disegno, a 12 al secondo. */
const HOP = [1.07, 0.975, 1.015] as const;
/** Quanto si sposta un punto da un ridisegno all'altro, in unità mondo. */
const TREMBLE = 0.011;
/** Lato del quadrato in cui sta l'immagine dell'oggetto, sul suo piano. */
const SQUARE = 2 * REST_DISTANCE * REST_TAN;
/** La carta del ritaglio e le due matite: sono quelle della copertina. */
const PAPER = '#f0ece4';
const PENCIL = { outer: '#3f92c9', inner: '#66a9d8' };

type Point = readonly [x: number, y: number];

const unpack = (line: Line): Point[] => {
  const points: Point[] = [];
  let [x, y] = [0, 0];
  for (let i = 0; i < line.length; i += 2) {
    x += line[i]!;
    y += line[i + 1]!;
    points.push([(x / GRID - 0.5) * SQUARE, (0.5 - y / GRID) * SQUARE]);
  }
  return points;
};

const lengthOf = (points: readonly Point[]): number => points.reduce((sum, [x, y], i) => (i ? sum + Math.hypot(x - points[i - 1]![0], y - points[i - 1]![1]) : 0), 0);

const isInside = ([x, y]: Point, ring: readonly Point[]): boolean =>
  ring.reduce((inside, [ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length]!;
    return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside;
  }, false);

/** Quando si traccia una linea (0-1 su tutto il disegno), quanto calca, e se a tracciarla sono due mani che partono dallo stesso punto. */
interface Stroke {
  from: number;
  to: number;
  weight: number;
  seed: number;
  isRing: boolean;
}

export class PencilSketch {
  private readonly scene = overlayScene();
  private readonly figure = new THREE.Group();
  /** Il ritaglio: un filetto bianco largo, e sopra la carta. */
  private readonly border = new THREE.Mesh<THREE.InstancedBufferGeometry, THREE.NodeMaterial>();
  private readonly paper = new THREE.Mesh<THREE.BufferGeometry, THREE.NodeMaterial>();
  private readonly lines = new THREE.Mesh<THREE.InstancedBufferGeometry, THREE.NodeMaterial>();
  private readonly progress = uniform(0);
  private readonly colors = { paper: uniform(new THREE.Color()), border: uniform(new THREE.Color()), outer: uniform(new THREE.Color()), inner: uniform(new THREE.Color()) };
  private clock = 0;
  private subject: Girth | null = null;
  /** L'oggetto è arrivato: del disegno restano solo le linee, che se ne stanno andando. */
  private isLeaving = false;
  private isCompiled = false;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly materials: CelMaterials,
    private readonly reducedMotion: boolean,
  ) {
    const u = materials.uniforms;
    this.border.material = this.stroke(u.keylineWidth as unknown as FloatNode, false);
    this.lines.material = this.stroke(u.outlineThickness.mul(0.72) as unknown as FloatNode, true);
    this.paper.material = this.sheet();
    [this.border, this.paper, this.lines].forEach((mesh, i) => {
      mesh.renderOrder = i;
      mesh.frustumCulled = false;
      this.figure.add(mesh);
    });
    this.scene.add(this.figure);
  }

  /** Quanto posto occupa l'oggetto disegnato, null se non c'è nessun disegno. Serve a inquadrarlo come se fosse già lui. */
  get girth(): Girth | null {
    return this.subject;
  }

  // ------------------------------------------------------------------ materiali

  private overlay(): THREE.NodeMaterial {
    return Object.assign(new THREE.NodeMaterial(), { transparent: true, depthTest: false, depthWrite: false, fog: false, lights: false, side: THREE.DoubleSide });
  }

  private sheet(): THREE.NodeMaterial {
    const material = this.overlay();
    const grain = texture(this.materials.grain, screenCoordinate.xy.div(this.materials.uniforms.dotSpacing.mul(34)));
    material.fragmentNode = vec4((this.colors.paper as unknown as Vec3Node).mul(grain.b.sub(0.5).mul(0.07).add(1)), 1) as unknown as Vec4Node;
    return material;
  }

  /** `radius` è mezza larghezza in pixel. La matita trema, calca e prende sui denti della carta; il filetto no. */
  private stroke(radius: FloatNode, isPencil: boolean): THREE.NodeMaterial {
    const u = this.materials.uniforms;
    const material = this.overlay();
    const line = attribute('aLine', 'vec4') as unknown as Vec4Node;
    /** Quando comincia, quanto dura, quanto calca, seme. */
    const pen = attribute('aPen', 'vec4') as unknown as Vec4Node;

    // Lo stesso punto trema allo stesso modo in tutti i segmenti che lo toccano: la linea non si spezza.
    const hand = (at: Vec2Node): Vec2Node => {
      if (!isPencil) return at;
      const key = at.mul(57.3).add(pen.w).add(u.drawing.mul(0.731));
      const shift = vec2(fract(sin(dot(key, vec2(12.9898, 78.233))).mul(43758.5453)), fract(sin(dot(key, vec2(39.3467, 11.135))).mul(24634.6345)));
      return at.add(shift.sub(0.5).mul(TREMBLE)) as unknown as Vec2Node;
    };
    const grown = isPencil ? this.progress.sub(pen.x).div(pen.y).clamp(0, 1) : float(1);
    const start = hand(line.xy as unknown as Vec2Node);
    const end = mix(start, hand(line.zw as unknown as Vec2Node), grown) as unknown as Vec2Node;
    const half = screenSize.mul(0.5);
    const toPixels = (at: Vec2Node): Vec2Node => {
      const clip = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(at, 0, 1));
      return clip.xy.div(clip.w).mul(half) as unknown as Vec2Node;
    };
    const [a, b] = [toPixels(start), toPixels(end)];
    const span = b.sub(a);
    const long = length(span);
    const along = mix(vec2(1, 0), span.div(max(long, 0.0001)), step(0.0001, long));
    const press = isPencil
      ? sin(dot(mix(line.xy, line.zw, positionGeometry.x), vec2(3.1, 2.3)).add(pen.w))
          .mul(0.24)
          .add(1)
          .mul(pen.z)
      : float(1);
    const thick = radius.mul(press);
    const reach = thick.add(1.5);
    const x = mix(reach.negate(), long.add(reach), positionGeometry.x);
    const y = positionGeometry.y.mul(reach);
    const place = a.add(along.mul(x)).add(vec2(along.y.negate(), along.x).mul(y));
    // Un tratto non ancora cominciato si chiude in un punto.
    material.vertexNode = vec4(place.div(half).mul(step(0.0001, grown)), 0, 1) as unknown as Vec4Node;

    const at = varying(vec3(x, y, long)) as unknown as Vec3Node;
    const wide = varying(vec2(thick, pen.z)) as unknown as Vec2Node;
    material.fragmentNode = Fn(() => {
      const far = length(vec2(max(max(at.x.negate(), at.x.sub(at.z)), 0), at.y));
      const cover = float(1).sub(smoothstep(wide.x.sub(0.75), wide.x.add(0.75), far));
      if (!isPencil) return vec4(this.colors.border, cover);
      const tooth = texture(this.materials.grain, screenCoordinate.xy.div(u.dotSpacing.mul(27)));
      const lead = smoothstep(0.12, 0.62, tooth.b.mul(0.75).add(tooth.r.mul(0.25))).mul(0.6).add(0.4);
      const tint = mix(this.colors.inner, this.colors.outer, smoothstep(0.7, 0.95, wide.y));
      return vec4(tint, cover.mul(lead));
    })() as unknown as Vec4Node;
    return material;
  }

  // ------------------------------------------------------------------ il disegno

  /** Comincia a disegnare. */
  show(sketch: Sketch): void {
    this.build(sketch);
    this.isLeaving = false;
    this.clock = this.reducedMotion ? SECONDS : 0;
    this.advance();
    const { girth } = sketch;
    this.subject = { ...girth, feet: girth.feet.map(([left, right]) => ({ left, right })) };
  }

  /** Il ritaglio sparisce. `isLanding`: al suo posto c'è l'oggetto, e le linee gli si ritirano da sopra. */
  hide(isLanding = false): void {
    this.isLeaving = isLanding && this.subject !== null;
    this.subject = null;
    this.clock = Math.min(this.clock, SECONDS);
    this.border.visible = this.paper.visible = false;
  }

  private build({ outer, inner }: Sketch): void {
    const strips: number[] = [];
    const pens: number[] = [];
    const trace = (points: readonly Point[], { from, to, weight, seed, isRing }: Stroke): void => {
      const whole = lengthOf(points);
      const when = (at: number): number => from + (to - from) * (isRing ? Math.min(at, whole - at) * 2 : at) / whole;
      let done = 0;
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1]!, points[i]!];
        const next = done + Math.hypot(b[0] - a[0], b[1] - a[1]);
        // La seconda mano fa l'altra metà dell'anello al contrario, e le due si incontrano in fondo.
        const [first, last, starts, ends] = isRing && done + next > whole ? [b, a, when(next), when(done)] : [a, b, when(done), when(next)];
        strips.push(...first, ...last);
        pens.push(Math.min(starts, ends), Math.max(Math.abs(ends - starts), 0.004), weight, seed);
        done = next;
      }
    };
    const rings = outer.map(unpack);
    const parts = inner.map(unpack);
    const longest = (lines: readonly Point[][]): number => Math.max(...lines.map(lengthOf), 0.001);

    const biggest = longest(rings);
    rings.forEach((ring, i) => {
      const long = Math.sqrt(lengthOf(ring) / biggest);
      const from = (1 - long) * CUT_OUT * 0.7 * ((i * 0.618) % 1);
      trace(ring, { from, to: Math.min(CUT_OUT, from + CUT_OUT * (0.3 + 0.7 * long)), weight: 1, seed: i, isRing: true });
    });
    const outlined = pens.length / 4;
    // Chi disegna ripassa: una seconda linea, più leggera, che non torna mai sulla prima.
    rings.forEach((ring, i) => trace(ring, { from: CUT_OUT * 0.5, to: CUT_OUT * 1.5, weight: 0.62, seed: 40 + i, isRing: true }));
    const largest = longest(parts);
    parts.forEach((part, i) => {
      const lasts = 0.1 + 0.24 * Math.sqrt(lengthOf(part) / largest);
      const from = CUT_OUT + (i / parts.length) * (1 - CUT_OUT - lasts);
      trace(part, { from, to: from + lasts, weight: 0.68, seed: 80 + i, isRing: false });
    });

    const strip = new THREE.InstancedBufferAttribute(new Float32Array(strips), 4);
    const pen = new THREE.InstancedBufferAttribute(new Float32Array(pens), 4);
    const quads = (count: number): THREE.InstancedBufferGeometry => {
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
      geometry.setIndex([0, 1, 2, 0, 2, 3]);
      geometry.setAttribute('aLine', strip);
      geometry.setAttribute('aPen', pen);
      geometry.instanceCount = count;
      return geometry;
    };
    for (const mesh of [this.border, this.paper, this.lines]) mesh.geometry.dispose();
    this.border.geometry = quads(outlined);
    this.lines.geometry = quads(pens.length / 4);
    this.paper.geometry = this.cutOut(rings);
  }

  /** La sagoma piena, coi suoi buchi. */
  private cutOut(rings: readonly Point[][]): THREE.BufferGeometry {
    const shapes = rings.map((ring) => {
      const points = ring.slice(0, -1);
      const flat = points.map(([x, y]) => new THREE.Vector2(x, y));
      return { points, flat, size: Math.abs(THREE.ShapeUtils.area(flat)), isHole: !THREE.ShapeUtils.isClockWise(flat), holes: [] as THREE.Vector2[][] };
    });
    const solids = shapes.filter(({ isHole }) => !isHole);
    for (const { points, flat } of shapes.filter(({ isHole }) => isHole)) {
      const around = solids.filter(({ points: solid }) => isInside(points[0]!, solid)).sort((a, b) => a.size - b.size)[0];
      around?.holes.push(flat);
    }
    const place: number[] = [];
    const index: number[] = [];
    for (const { flat, holes } of solids) {
      const start = place.length / 3;
      for (const { x, y } of [flat, ...holes].flat()) place.push(x, y, 0);
      for (const corners of THREE.ShapeUtils.triangulateShape(flat, holes)) index.push(...corners.map((corner) => start + corner));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(place, 3));
    geometry.setIndex(index);
    return geometry;
  }

  // ------------------------------------------------------------------ fotogramma

  /** `lift` è di quanto galleggia l'oggetto. Il disegno avanza a dodici al secondo, come tutto ciò che è fatto a mano. */
  step(dt: number, onTwos: boolean, lift: number): void {
    if (!this.subject && !this.isLeaving) return;
    this.clock += this.isLeaving ? -dt * RETREAT : dt;
    if (!onTwos || this.reducedMotion) return;
    this.figure.position.y = lift;
    if (this.clock <= 0) this.isLeaving = false;
    this.advance();
  }

  private advance(): void {
    this.progress.value = this.clock / SECONDS;
    const since = this.isLeaving ? 1 : this.clock - CUT_OUT * SECONDS;
    this.border.visible = this.paper.visible = !this.isLeaving && since >= 0;
    this.figure.scale.setScalar(this.reducedMotion || since < 0 ? 1 : (HOP[Math.floor(since * 12)] ?? 1));
  }

  /** Sopra la scena appena disegnata. */
  render(camera: THREE.Camera): void {
    if (this.subject || this.isLeaving) asOverlay(this.renderer, () => this.renderer.render(this.scene, camera));
  }

  /** I colori sono quelli dello schermo: vanno riletti quando cambia il tema, che porta il suo filetto. */
  applyTheme(): void {
    const { keyline } = this.materials.uniforms;
    const paint = (into: THREE.Color, hex: string): void => {
      const [x, y, z] = hexToLinear(hex);
      screenColor(this.renderer, into, { x, y, z });
    };
    screenColor(this.renderer, this.colors.border.value, keyline.value);
    paint(this.colors.paper.value, PAPER);
    paint(this.colors.outer.value, PENCIL.outer);
    paint(this.colors.inner.value, PENCIL.inner);
  }

  /** Prepara gli shader prima del primo cambio di progetto. */
  async compile(sketch: Sketch, camera: THREE.Camera): Promise<void> {
    if (this.subject || this.isLeaving || this.isCompiled) return;
    this.isCompiled = true;
    this.build(sketch);
    this.border.visible = this.paper.visible = true;
    await compileOverlay(this.renderer, this.scene, camera);
  }

  dispose(): void {
    this.hide();
    for (const mesh of [this.border, this.paper, this.lines]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
