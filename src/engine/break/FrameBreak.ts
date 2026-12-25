import * as THREE from 'three/webgpu';
import {
  attribute,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  instanceIndex,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  screenCoordinate,
  screenSize,
  screenUV,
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
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../celPipeline';
import type { CelMaterials } from '../celPipeline';
import { slotIndex } from '../palette';
import { areaOf, type Blow, centerOf, shatter } from './shatter';

/**
 * Il taglio che dà il nome al sito. L'ultimo fotogramma si congela, si crepa dal punto colpito e vola via a pezzi
 * di cartone stampato, col bordo bianco e il retro a retino, mentre dietro la scena nuova è già viva.
 * Un solo disegno: le schegge si muovono nel vertex shader, la loro ombra è la seconda istanza della stessa geometria.
 */

/** Secondi in cui le crepe corrono sul fotogramma fermo. */
export const CRACK_SECONDS = 0.1;
/** Durata di tutto, crepe comprese. */
const SECONDS = 1.05;
/** Vertici messi da parte: con la rottura più fitta ne servono circa seimila. */
const MAX_VERTICES = 9000;
/** Spessore del cartone, in mezze altezze di schermo. */
const THICKNESS = 0.022;
/** Distanza della camera dal fotogramma: vicina, così i pezzi che vengono avanti diventano enormi. */
const DISTANCE = 2.3;
/** Tratto di china di un pezzo, in mezze altezze di schermo. */
const LINE = 0.0042;
/** Quanto lo strappo morde al massimo dentro il taglio, in tratti. */
const BITE = 2.1;
const FACE = { front: 0, back: 1, side: 2 } as const;
const LIGHT = new THREE.Vector3(-0.5, 0.62, 0.6).normalize();

/** Rumore morbido tra 0 e 1, abbastanza economico da farne più ottave a tutto schermo. */
const pulp = Fn(([at]: [Vec2Node]) => {
  const cell = floor(at).toVar();
  const f = fract(at);
  const u = f.mul(f).mul(float(3).sub(f.mul(2)));
  const corner = (x: number, y: number): FloatNode => fract(sin(dot(cell.add(vec2(x, y)), vec2(12.9898, 78.233))).mul(43758.5453)) as unknown as FloatNode;
  return mix(mix(corner(0, 0), corner(1, 0), u.x), mix(corner(0, 1), corner(1, 1), u.x), u.y);
}) as unknown as (at: Vec2Node) => FloatNode;

export interface BreakOptions extends Blow {
  /** Verso del cambio: i pezzi volano dalla parte opposta. */
  direction: number;
}

export class FrameBreak {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(Math.atan(1 / DISTANCE)) * 2, 1, 0.05, 20);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material = new THREE.NodeMaterial();
  /**
   * Due lastre. Tagliando mentre i pezzi di prima volano ancora, il fotogramma nuovo li contiene: non lo si può stampare
   * sulla lastra che loro stanno leggendo. La seconda prende memoria solo a chi taglia così in fretta.
   */
  private readonly plates: readonly [THREE.RenderTarget, THREE.RenderTarget];
  private plate: 0 | 1 = 0;
  /** L'immagine stampata sui pezzi: la lastra dell'ultimo fermo. */
  private readonly image: THREE.TextureNode;
  private readonly place: THREE.BufferAttribute;
  private readonly piece: THREE.BufferAttribute;
  private readonly launch: THREE.BufferAttribute;
  private readonly axis: THREE.BufferAttribute;
  private readonly time = uniform(0);
  private readonly blow = uniform(new THREE.Vector2());
  /** Fin dove sono arrivate le crepe. */
  private readonly reach = uniform(0);
  private readonly ink = uniform(new THREE.Color());
  private readonly paper = uniform(new THREE.Color());
  private readonly accent = uniform(new THREE.Color());
  private elapsed = SECONDS;
  private isFirstStep = false;
  private seed = 20261;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly materials: CelMaterials,
    isHdr: boolean,
  ) {
    const blank = (): THREE.RenderTarget => new THREE.RenderTarget(1, 1, { type: isHdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false });
    this.plates = [blank(), blank()];
    this.image = texture(this.plates[0].texture);
    const data = (size: number): THREE.BufferAttribute => new THREE.BufferAttribute(new Float32Array(MAX_VERTICES * size), size).setUsage(THREE.DynamicDrawUsage);
    this.place = data(3);
    this.piece = data(4);
    this.launch = data(4);
    this.axis = data(4);
    this.geometry.setAttribute('position', this.place);
    this.geometry.setAttribute('aPiece', this.piece);
    this.geometry.setAttribute('aLaunch', this.launch);
    this.geometry.setAttribute('aAxis', this.axis);
    this.geometry.instanceCount = 2;
    this.geometry.setDrawRange(0, 0);
    this.camera.position.z = DISTANCE;
    Object.assign(this.material, { transparent: true, depthTest: false, depthWrite: false, fog: false, lights: false });
    this.build();
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    // Su WebGPU una scena disegnata sul canvas ha il suo buffer multicampione, che non contiene la passata finale appena stesa:
    // dichiarandosi a tutto schermo ci scrive sopra direttamente. L'antialias dei bordi lo fa lo shader.
    Object.assign(this.scene, { isQuadMesh: true });
  }

  get isRunning(): boolean {
    return this.elapsed < SECONDS;
  }

  private build(): void {
    const piece = attribute('aPiece', 'vec4') as unknown as Vec4Node;
    const launch = attribute('aLaunch', 'vec4') as unknown as Vec4Node;
    const axis = attribute('aAxis', 'vec4') as unknown as Vec4Node;
    const isShadow = step(float(instanceIndex), 0.5) as unknown as FloatNode;

    const t = max(this.time.sub(piece.z), 0);
    const lifted = smoothstep(0, 0.1, t);
    // Lo strappo morde le due facce: lo spessore rientra altrettanto, o resterebbe un filo dritto staccato dal bordo.
    const tucked = step(1.5, axis.w).mul(lifted).mul(LINE * BITE);
    const local = vec3(positionGeometry.xy.mul(float(1).sub(tucked.div(max(length(positionGeometry.xy), 0.03)))), positionGeometry.z);
    // Scatto, sospensione, caduta: il tempo delle esplosioni disegnate.
    const travel = float(1)
      .sub(exp(t.mul(-13)))
      .mul(0.3)
      .add(t.mul(0.2))
      .add(t.mul(t).mul(t).mul(3.4));
    // Quando arriva la crepa il pezzo si smuove appena, come vetro che ha preso un colpo.
    const jolt = smoothstep(0, 0.3, this.reach.sub(length(piece.xy.sub(this.blow)))).mul(0.011);
    const angle = launch.w.mul(
      float(1)
        .sub(exp(t.mul(-9)))
        .mul(0.34)
        .add(t.mul(0.42))
        .add(t.mul(t).mul(1.1))
        .add(jolt),
    );
    const turn = (v: Vec3Node): Vec3Node =>
      v
        .mul(cos(angle))
        .add(cross(axis.xyz, v).mul(sin(angle)))
        .add(axis.xyz.mul(dot(axis.xyz, v)).mul(float(1).sub(cos(angle)))) as unknown as Vec3Node;

    const center = vec3(piece.xy.add(launch.xy.mul(travel)).sub(vec2(0, t.mul(t).mul(0.9))), launch.z.mul(travel).sub(THICKNESS / 2));
    const flying = turn(local as unknown as Vec3Node).add(center);
    // L'ombra cade sulla scena nuova, in basso a destra, e si allontana quando il pezzo si alza.
    const height = max(flying.z.add(0.05), 0);
    const cast = vec3(flying.xy.add(vec2(0.2, -0.27).mul(height)), 0);
    this.material.positionNode = mix(flying, cast, isShadow);

    const face = varying(axis.w) as unknown as FloatNode;
    const edge = varying(piece.w) as unknown as FloatNode;
    const home = varying(piece.xy.add(local.xy)) as unknown as Vec2Node;
    const shadow = varying(isShadow) as unknown as FloatNode;
    const airborne = varying(lifted) as unknown as FloatNode;
    // Ogni pezzo si strappa a modo suo: due bordi vicini non devono essere uno lo specchio dell'altro.
    const own = varying(piece.xy.mul(37)) as unknown as Vec2Node;
    // Più il pezzo è alto, più la sua ombra si sgrana.
    const contact = varying(float(1).sub(smoothstep(0.12, 0.95, height))) as unknown as FloatNode;
    // Il lato del taglio usa come normale la propria posizione dal centro: basta a dargli un tono.
    const facing = mix(vec3(0, 0, mix(float(1), float(-1), step(0.5, axis.w))), normalize(vec3(local.xy, 0.0001)), step(1.5, axis.w)) as unknown as Vec3Node;
    const lit = varying(dot(turn(facing), vec3(LIGHT))) as unknown as FloatNode;

    this.material.fragmentNode = Fn(() => {
      const aspect = screenSize.x.div(screenSize.y);
      const print = this.image.sample(vec2(home.x.div(aspect).mul(0.5).add(0.5), float(0.5).sub(home.y.mul(0.5)))).toVar();
      const image = print.rgb;

      // Bordo: china sul filo, poi l'anima bianca del cartone. Compare dove è passata la crepa e si allarga in volo.
      const half = screenSize.y.mul(0.5);
      const line = half.mul(LINE);
      const torn = own.add(home).toVar();
      // Il filo del pezzo è mangiucchiato: lo strappo morde dentro il taglio dritto.
      const bite = pulp(torn.mul(34) as unknown as Vec2Node).mul(0.62).add(pulp(torn.mul(90) as unknown as Vec2Node).mul(0.38));
      const inside = edge.mul(half).toVar();
      const aa = fwidth(inside).mul(0.75).add(0.0001).toVar();
      inside.subAssign(bite.mul(line).mul(BITE).mul(airborne));
      const isCracked = smoothstep(0, 0.12, this.reach.sub(length(home.sub(this.blow))));
      // Vicino al colpo la crepa è più larga.
      const wound = float(1).sub(smoothstep(0, 0.8, length(home.sub(this.blow))));
      const inkWidth = line.mul(mix(wound.mul(1.3).add(0.75), 0.8, airborne)).mul(isCracked);
      // La stampa si sfoglia più indietro del cartone, qui tanto e lì quasi niente.
      const peel = pulp(torn.mul(7) as unknown as Vec2Node).toVar();
      const fray = pulp(torn.mul(52) as unknown as Vec2Node);
      const core = peel.mul(peel).mul(7.2).add(fray.mul(2)).add(0.35);
      const whiteWidth = inkWidth.add(line.mul(mix(0.9, core, airborne)).mul(isCracked)).toVar();
      const isInk = float(1).sub(smoothstep(inkWidth.sub(aa), inkWidth.add(aa), inside)).mul(isCracked);
      const isWhite = float(1).sub(smoothstep(whiteWidth.sub(aa), whiteWidth.add(aa), inside)).mul(isCracked);

      // Tre toni secondo la luce, e un colpo di lucido quando la stampa la guarda in faccia.
      const shade = mix(0.42, 1, smoothstep(-0.05, 0.1, lit).mul(0.45).add(smoothstep(0.3, 0.42, lit).mul(0.55)));
      const gloss = smoothstep(0.9, 0.94, lit).mul(0.4);
      const front = mix(image.mul(mix(1, shade, airborne)), vec3(1), gloss.mul(airborne));

      // Retro: colore del progetto che esce, con un retino che cresce verso il basso.
      const grid = vec2(home.x.add(home.y), home.y.sub(home.x)).mul(26);
      const dot2 = length(fract(grid).sub(0.5));
      const radius = float(0.24).add(sin(home.x.mul(3).add(home.y.mul(5))).mul(0.16));
      const dots = smoothstep(radius.sub(0.05), radius.add(0.05), dot2);
      const back = mix(this.ink, this.accent, dots).mul(mix(0.6, 1, smoothstep(0, 0.12, lit)));

      const rim = mix(this.ink, this.paper, smoothstep(-0.06, 0, lit).mul(0.7).add(0.3));
      const printed = mix(front, back, step(0.5, face));
      // La polpa: carta grezza coi suoi fili, più scura sotto il labbro della stampa.
      const strand = smoothstep(0.62, 0.8, pulp(vec2(torn.x.add(torn.y).mul(150), torn.y.sub(torn.x).mul(46)) as unknown as Vec2Node));
      const lip = smoothstep(0, 1.6, whiteWidth.sub(inside).div(line));
      const raw = this.paper.mul(mix(float(1), mix(0.74, 1, lip).sub(strand.mul(0.13)), airborne));
      const board = mix(mix(printed, raw, isWhite), this.ink, isInk);
      const color = mix(board, rim, step(1.5, face));

      // L'ombra è a retino, come nei fumetti: due ombre sovrapposte non si sommano.
      const spacing = screenSize.y.div(150);
      const at = vec2(screenCoordinate.x.add(screenCoordinate.y), screenCoordinate.y.sub(screenCoordinate.x)).div(spacing.mul(Math.SQRT2));
      const dotAt = length(fract(at).sub(0.5));
      const shadowDot = contact.mul(0.5);
      const shadowAlpha = float(1)
        .sub(smoothstep(shadowDot.sub(0.06), shadowDot.add(0.02), dotAt))
        .mul(airborne)
        .mul(0.85);
      // Il filo del pezzo sfuma nell'ultimo pixel; dove la crepa non è passata il foglio è ancora intero.
      const cut = mix(float(1), smoothstep(0, aa.mul(1.4), inside), isCracked.mul(step(face, 1.5)));
      // Dove l'immagine è già bucata, come tra le due metà della copertina, si vede attraverso.
      const solid = mix(print.a, 1, step(1.5, face));
      return mix(vec4(color, cut.mul(solid)), vec4(this.ink, shadowAlpha), shadow);
    })() as unknown as Vec4Node;
  }

  /** Congela ciò che `draw` disegna: va chiamato prima di toccare la scena. */
  freeze(draw: () => void): void {
    const { renderer } = this;
    if (this.isRunning) this.plate = this.plate === 0 ? 1 : 0;
    const plate = this.plates[this.plate];
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    plate.setSize(Math.max(1, size.x), Math.max(1, size.y));
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(plate);
    try {
      draw();
    } finally {
      renderer.setRenderTarget(target);
    }
    this.image.value = plate.texture;
    // I colori della rottura sono quelli del progetto che esce.
    const u = this.materials.uniforms;
    const paint = (into: THREE.Color, from: THREE.Vector3): void => {
      into.setRGB(from.x, from.y, from.z).getRGB(into, renderer.outputColorSpace);
    };
    paint(this.ink.value, u.ink.value);
    paint(this.paper.value, u.keyline.value);
    paint(this.accent.value, u.bands.lit[slotIndex('accent')]!);
  }

  /** Al posto dell'ultimo fotogramma, un'immagine già pronta: la copertina di apertura. */
  freezeImage(image: ImageBitmap): void {
    const print = new THREE.Texture(image as unknown as HTMLImageElement);
    Object.assign(print, { colorSpace: THREE.SRGBColorSpace, flipY: false, generateMipmaps: false, minFilter: THREE.LinearFilter, needsUpdate: true });
    // La passata finale di Three porta i colori nello spazio dello schermo, come per ogni altro fotogramma.
    const press = new THREE.RenderPipeline(this.renderer, texture(print, screenUV));
    this.freeze(() => press.render());
    press.dispose();
    print.dispose();
  }

  /** Rompe l'immagine congelata. */
  start(aspect: number, options: BreakOptions): void {
    const { x, y, direction, power } = options;
    this.seed = (this.seed * 16807) % 2147483647;
    const random = (): number => {
      this.seed = (this.seed * 16807) % 2147483647;
      return this.seed / 2147483647;
    };
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.blow.value.set(x, y);

    const pieces = shatter(aspect, options, random).map((polygon) => {
      const [cx, cy] = centerOf(polygon);
      const [dx, dy] = [cx - x, cy - y];
      const far = Math.max(0.05, Math.hypot(dx, dy));
      const [ux, uy] = [dx / far, dy / far];
      // Vicino al colpo i pezzi vengono addosso a chi guarda, lontano scivolano fuori.
      const out = (0.34 + random() * 0.4) * (0.6 + Math.min(far, 1.6) * 0.42) * power;
      const lift = Math.min(1.9, 0.5 / (0.3 + far) + random() * 0.55) * power;
      const small = Math.min(1.7, 0.16 / Math.sqrt(Math.max(areaOf(polygon), 0.003)));
      const spin = (random() < 0.5 ? -1 : 1) * (0.7 + random() * 1.5) * (0.75 + small);
      // Il pezzo si ribalta intorno a un asse di traverso al suo volo, mai perfettamente.
      const axis = new THREE.Vector3(-uy + (random() - 0.5) * 0.7, ux + (random() - 0.5) * 0.7, (random() - 0.5) * 0.9).normalize();
      return {
        polygon,
        cx,
        cy,
        delay: far * 0.05,
        launch: [ux * out - direction * (0.22 + random() * 0.26), uy * out + 0.12 + random() * 0.2, lift, spin] as const,
        axis,
      };
    });
    // Dal più lento al più veloce verso la camera: l'ordine di disegno resta giusto per tutto il volo, senza profondità.
    pieces.sort((a, b) => a.launch[2] - b.launch[2]);

    let n = 0;
    const put = (px: number, py: number, pz: number, edge: number, face: number, { cx, cy, delay, launch, axis }: (typeof pieces)[number]): void => {
      this.place.setXYZ(n, px - cx, py - cy, pz);
      this.piece.setXYZW(n, cx, cy, delay, edge);
      this.launch.setXYZW(n, launch[0], launch[1], launch[2], launch[3]);
      this.axis.setXYZW(n, axis.x, axis.y, axis.z, face);
      n++;
    };
    const [top, bottom] = [THICKNESS / 2, -THICKNESS / 2];
    for (const piece of pieces) {
      const { polygon, cx, cy } = piece;
      if (n + polygon.length * 12 > MAX_VERTICES) break;
      polygon.forEach(([ax, ay], i) => {
        const [bx, by] = polygon[(i + 1) % polygon.length]!;
        const length = Math.max(1e-6, Math.hypot(bx - ax, by - ay));
        // Quanto il centro dista da questo lato: interpolata, dà la distanza esatta dal bordo.
        const depth = Math.abs((bx - ax) * (ay - cy) - (ax - cx) * (by - ay)) / length;
        put(ax, ay, bottom, 1, FACE.side, piece);
        put(bx, by, bottom, 1, FACE.side, piece);
        put(bx, by, top, 1, FACE.side, piece);
        put(ax, ay, bottom, 1, FACE.side, piece);
        put(bx, by, top, 1, FACE.side, piece);
        put(ax, ay, top, 1, FACE.side, piece);
        put(cx, cy, bottom, depth, FACE.back, piece);
        put(bx, by, bottom, 0, FACE.back, piece);
        put(ax, ay, bottom, 0, FACE.back, piece);
        put(cx, cy, top, depth, FACE.front, piece);
        put(ax, ay, top, 0, FACE.front, piece);
        put(bx, by, top, 0, FACE.front, piece);
      });
    }
    for (const data of [this.place, this.piece, this.launch, this.axis]) {
      data.clearUpdateRanges();
      data.addUpdateRange(0, n * data.itemSize);
      data.needsUpdate = true;
    }
    this.geometry.setDrawRange(0, n);
    this.elapsed = 0;
    this.isFirstStep = true;
    this.apply();
  }

  /** Tempo vero: il fermo immagine della fisica non lo riguarda. Il primo fotogramma paga gli shader della scena nuova, e non conta. */
  step(realDt: number): void {
    if (!this.isRunning) return;
    this.elapsed += this.isFirstStep ? 0 : Math.min(realDt, 1 / 24);
    this.isFirstStep = false;
    this.apply();
  }

  private apply(): void {
    this.time.value = Math.max(0, this.elapsed - CRACK_SECONDS);
    // Le crepe attraversano lo schermo molto prima che i pezzi si stacchino.
    this.reach.value = (this.elapsed / (CRACK_SECONDS * 0.75)) * 4;
  }

  /** Sopra la scena appena disegnata. I colori sono già quelli dello schermo: Three non deve convertirli un'altra volta. */
  render(): void {
    if (!this.isRunning) return;
    this.asOverlay(() => this.renderer.render(this.scene, this.camera));
  }

  /** Prepara lo shader prima della prima rottura, che così non inciampa. */
  async compile(): Promise<void> {
    let done: Promise<unknown> = Promise.resolve();
    this.asOverlay(() => {
      done = this.renderer.compileAsync(this.scene, this.camera);
    });
    await done;
  }

  private asOverlay(work: () => void): void {
    const { renderer } = this;
    const { autoClear, outputColorSpace } = renderer;
    renderer.autoClear = false;
    renderer.outputColorSpace = THREE.ColorManagement.workingColorSpace;
    try {
      work();
    } finally {
      renderer.autoClear = autoClear;
      renderer.outputColorSpace = outputColorSpace;
    }
  }

  dispose(): void {
    this.elapsed = SECONDS;
    this.geometry.dispose();
    this.material.dispose();
    for (const plate of this.plates) plate.dispose();
  }
}
