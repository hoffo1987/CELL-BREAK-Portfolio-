import * as THREE from 'three/webgpu';
import { abs, length, max, mix, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { box, cylinder, extrude, hardLathe } from '../../engine/artifacts/kit';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { col, gel, ink, type Lume, slab } from './luce';
import { Pezzo } from './officina';

/**
 * Il lentino contafili: tre piastre a cerniera, con la lente in alto e la scala in basso.
 * Ingrandisce davvero: una seconda camera guarda a piombo il pezzetto di vetro che ha sotto, e la lente mostra quella ripresa.
 */

export const LENTE = { radius: 0.5, height: 1.02, foot: 0.74, zoom: 2.4 } as const;

/** Lo strato di ciò che sta steso sul vetro: è tutto quello che la lente vede. */
const FLAT = 3;
export const onGlass = <T extends THREE.Object3D>(thing: T): T => {
  thing.traverse((child) => child.layers.enable(FLAT));
  return thing;
};

/** L'ingombro della pressa: il lentino ci gira attorno. */
const PRESS = { x: 1.2 + LENTE.foot, z: 1.2 + LENTE.foot };
/** Gli spigoli attorno a cui gira, appena fuori dall'ingombro. */
const SIDES = [-1, 1] as const;
const CORNER = { x: PRESS.x + 0.08, z: PRESS.z + 0.08 };
/** Dove si scansa quando starebbe davanti a ciò che si legge: fuori quadro. */
const ASIDE = { x: -3.2, z: 3.7 };
/** Quanto si alza dal vetro per spostarsi: abbastanza da passare sopra alla squadra. */
const RAISED = 0.16;
/** Quanto tira e quanto frena: in mano, posato, e quando si sposta da solo. */
const PULL = { held: [260, 30], loose: [90, 17], alone: [26, 9.6] } as const;

/** Vero se andando dritti da un punto all'altro si finirebbe addosso alla pressa. */
const isBlocked = (ax: number, az: number, bx: number, bz: number): boolean => {
  const dx = bx - ax || 1e-6;
  const dz = bz - az || 1e-6;
  const x0 = (-PRESS.x + 0.01 - ax) / dx;
  const x1 = (PRESS.x - 0.01 - ax) / dx;
  const z0 = (-PRESS.z + 0.01 - az) / dz;
  const z1 = (PRESS.z - 0.01 - az) / dz;
  return Math.max(Math.min(x0, x1), Math.min(z0, z1), 0) < Math.min(Math.max(x0, x1), Math.max(z0, z1), 1);
};

export class Lentino {
  readonly group = new THREE.Group();
  x = 0;
  z = 0;
  /** Dove sta da solo, quando nessuno lo tocca. */
  private home = { x: 0, z: 0, turn: 0 };
  private readonly target = { x: 0, z: 0 };
  /** Da che parte tirare adesso: verso la meta, o verso lo spigolo da girare. */
  private readonly way = { x: 0, z: 0 };
  private readonly speed = { x: 0, z: 0 };
  private readonly lift = new Spring({ stiffness: 260, damping: 22 });
  private readonly eye = new THREE.OrthographicCamera();
  private readonly image = new THREE.RenderTarget(640, 640, { type: THREE.HalfFloatType });
  private readonly lean = uniform(new THREE.Vector2());
  private readonly trash: { dispose(): void }[] = [this.image];
  private readonly sight = new THREE.Vector3();
  isHeld = false;
  /** Qualcuno gli ha trovato un posto: da lì non si muove più da solo. */
  private isTouched = false;
  private isAside = false;

  constructor(
    private readonly lume: Lume,
    metal: THREE.Material,
    private readonly renderer: THREE.WebGPURenderer,
    private readonly room: THREE.Object3D,
  ) {
    const { radius, height, foot } = LENTE;
    // Stessi campioni della scena: i bordi ingranditi restano puliti e gli shader già compilati servono anche qui.
    this.image.samples = renderer.samples;
    const body = new Pezzo();
    const paint = '#2A5F78';
    const square = (half: number): [number, number][] => [[-half, -half], [half, -half], [half, half], [-half, half]];
    body.add(extrude(square(foot), 0.05, 0.012, [square(foot - 0.2).reverse()]), paint, [0, 0.03, 0], [-Math.PI / 2, 0, 0]);
    // La piastra di dietro ha una finestra: così non copre ciò che sta oltre.
    const back = foot * 0.92;
    const upright: [number, number][] = [[-back, 0], [back, 0], [back * 0.84, height - 0.04], [-back * 0.84, height - 0.04]];
    const window: [number, number][] = [[-back + 0.2, 0.18], [-back * 0.84 + 0.2, height - 0.24], [back * 0.84 - 0.2, height - 0.24], [back - 0.2, 0.18]];
    body.add(extrude(upright, 0.045, 0.01, [window]), paint, [0, 0.05, -foot + 0.05]);
    /** Anello tornito: liscio attorno, a spigolo vivo di profilo. */
    const ring = (inner: number, outer: number, half: number, cut: number): THREE.BufferGeometry => {
      const outside: [number, number][] = [[outer - cut, -half], [outer, cut - half], [outer, half - cut], [outer - cut, half]];
      return hardLathe([[inner, -half], ...outside, [inner + cut, half], [inner, half - cut], [inner, -half]], 96);
    };
    body.add(ring(radius, radius + 0.15, 0.028, 0.014), paint, [0, height, 0]);
    body.add(box(back * 1.5, 0.05, foot - radius + 0.02, 0.012), paint, [0, height, -(foot + radius) / 2]);
    for (const y of [0.055, height - 0.01]) {
      for (const x of [-0.42, 0, 0.42]) body.add(cylinder(0.045, 0.045, 0.3, 14, 0.01), '#9DBBC7', [x, y, -foot + 0.05], [0, 0, Math.PI / 2]);
    }
    // Ghiera della lente e pomello per ruotarlo.
    body.add(ring(radius - 0.01, radius + 0.05, 0.05, 0.02), '#B8CFD8', [0, height + 0.012, 0]);
    // Zigrinatura della ghiera: si gira per mettere a fuoco.
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2;
      body.add(box(0.012, 0.05, 0.016, 0.003), '#8FB0BD', [Math.cos(a) * (radius + 0.052), height + 0.012, Math.sin(a) * (radius + 0.052)], [0, -a, 0]);
    }
    const shell = new THREE.Mesh(this.keep(body.build()), metal);

    this.group.add(shell, this.scale(), this.glass());
    this.eye.position.y = 0.8;
    this.eye.rotation.x = -Math.PI / 2;
    this.eye.near = 0.05;
    this.eye.far = 2;
    this.eye.layers.set(FLAT);
    const reach = (radius / LENTE.zoom) * 1.06;
    this.eye.left = this.eye.bottom = -reach;
    this.eye.right = this.eye.top = reach;
    this.eye.updateProjectionMatrix();
    this.group.add(this.eye);
  }

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.trash.push(thing);
    return thing;
  }

  /** I millimetri incisi attorno alla finestra della base. */
  private scale(): THREE.Mesh {
    const { foot } = LENTE;
    const material = this.keep(gel(new THREE.MeshBasicNodeMaterial()));
    const p = uv().sub(0.5).mul(foot * 2) as unknown as Vec2Node;
    const edge = foot - 0.2;
    const isAcross = step(abs(p.x), abs(p.y));
    const along = mix(p.y, p.x, isAcross) as unknown as FloatNode;
    const depth = max(abs(p.x), abs(p.y)).sub(edge);
    const tick = (gap: number, long: number): FloatNode => this.lume.comb(along, gap, 0.0022).mul(step(0, depth)).mul(step(depth, long)) as unknown as FloatNode;
    const marks = max(tick(0.02, 0.05), tick(0.1, 0.1)).mul(step(abs(along), edge));
    // Sulla vernice scura le tacche sono chiare: qui la gelatina deve schiarire.
    material.colorNode = vec4(mix(vec3(1), vec3(3.4), marks.mul(this.lume.level)), 1);
    const plate = this.keep(new THREE.PlaneGeometry(foot * 2, foot * 2));
    plate.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(plate, material);
    mesh.position.y = 0.059;
    mesh.renderOrder = 60;
    return mesh;
  }

  private glass(): THREE.Mesh {
    const { radius, height } = LENTE;
    const material = this.keep(new THREE.MeshBasicNodeMaterial());
    const p = uv().mul(2).sub(1).toVar();
    const r = length(p).toVar();
    // Al centro ingrandisce di più, verso il bordo l'immagine si stira: è una lente semplice, senza correzioni.
    const bent = p.mul(r.mul(r).mul(0.17).add(0.8)).sub(this.lean.mul(0.16));
    const read = (stretch: number): Vec3Node => {
      const at = bent.mul(r.mul(r).mul(stretch).add(1)).mul(0.5 / 1.06);
      return texture(this.image.texture, vec2(at.x.add(0.5), at.y.oneMinus().sub(0.5))).rgb as unknown as Vec3Node;
    };
    const seen = vec3(read(0.012).x, read(0).y, read(-0.012).z);
    // Il reticolo: una riga di millimetri, ingrandita quanto il resto.
    const mm = 0.01 * LENTE.zoom * (2 / (radius * 2));
    const line = (d: FloatNode, half: number): FloatNode => this.lume.line(d, half);
    const row = p.y.add(0.5) as unknown as FloatNode;
    const tick = (gap: number, half: number, long: number): FloatNode =>
      this.lume.comb(p.x as unknown as FloatNode, gap, half).mul(step(abs(row.sub(long)), long)) as unknown as FloatNode;
    const ticks = max(tick(mm, 0.0035, 0.03), tick(mm * 5, 0.0045, 0.05));
    const reticle = max(line(row, 0.003), ticks).mul(step(abs(p.x), mm * 15.05));
    const shade = smoothstep(0.7, 1.02, r).mul(0.42);
    // Due visori della parete riflessi sul vetro bombato.
    const pane = (x: number, y: number, w: number, h: number): FloatNode =>
      smoothstep(0.05, -0.05, slab(p.add(this.lean.mul(0.3)).sub(vec2(x, y)) as unknown as Vec2Node, w, h, 0.06)) as unknown as FloatNode;
    const shine = max(pane(-0.42, 0.52, 0.34, 0.3), pane(-0.02, 0.62, 0.3, 0.24)).mul(0.2).mul(this.lume.level);
    const through = seen.mul(ink(reticle.mul(0.8) as unknown as FloatNode)).mul(mix(vec3(1), col('#2F7E78'), shade));
    material.colorNode = vec4(mix(through, vec3(1), shine), 1);
    const disc = this.keep(new THREE.CircleGeometry(radius, 72));
    disc.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(disc, material);
    mesh.position.y = height + 0.012;
    mesh.onBeforeRender = () => this.look();
    return mesh;
  }

  private isFresh = false;
  private isLooking = false;
  private state: THREE.RendererUtils.RendererState | undefined;

  /** Riprende ciò che c'è sotto, solo se la lente è davvero in quadro e una volta per fotogramma. */
  private look(): void {
    if (this.isFresh || this.isLooking || !this.room.parent) return;
    this.isFresh = this.isLooking = true;
    const { renderer, lume } = this;
    const aperture = lume.aperture.value;
    lume.aperture.value = 0;
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    renderer.setRenderTarget(this.image);
    renderer.render(this.room.parent as THREE.Scene, this.eye);
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
    lume.aperture.value = aperture;
    this.isLooking = false;
  }

  place(x: number, z: number, turn: number): void {
    this.home = { x, z, turn };
    this.reset();
  }

  reset(): void {
    this.x = this.target.x = this.home.x;
    this.z = this.target.z = this.home.z;
    this.speed.x = this.speed.z = 0;
    this.group.rotation.set(0, this.home.turn, 0);
    this.lift.snap(0);
    this.isHeld = this.isTouched = this.isAside = false;
  }

  /** Si toglie di mezzo, e poi torna: solo finché nessuno l'ha spostato. */
  stepAside(isAside: boolean): void {
    if (this.isTouched || isAside === this.isAside) return;
    this.isAside = isAside;
    const { x, z } = isAside ? ASIDE : this.home;
    this.goTo(x, z);
  }

  /** Chi l'ha spostato ora guarda altrove: le inquadrature contano su di lui al suo posto. */
  recall(): void {
    if (this.isHeld || !this.isTouched) return;
    this.isTouched = this.isAside = false;
    this.goTo(this.home.x, this.home.z);
  }

  /** Va verso un punto del banco, o il più vicino che non sia occupato dalla pressa. */
  goTo(x: number, z: number): void {
    let tx = clamp(x, -11.4, 11.4);
    let tz = clamp(z, -7.9, 5.2);
    if (Math.abs(tx) < PRESS.x && Math.abs(tz) < PRESS.z) {
      if (PRESS.x - Math.abs(tx) < PRESS.z - Math.abs(tz)) tx = PRESS.x * Math.sign(tx || 1);
      else tz = PRESS.z * Math.sign(tz || 1);
    }
    this.target.x = tx;
    this.target.z = tz;
  }

  hold(isHeld: boolean): void {
    this.isHeld = isHeld;
    this.isTouched = true;
    this.lift.target = isHeld ? RAISED : 0;
  }

  /** La strada: dritta, o girando attorno alla pressa dal lato più corto. */
  private route(): void {
    const { x, z, target, way } = this;
    way.x = target.x;
    way.z = target.z;
    if (!isBlocked(x, z, target.x, target.z)) return;
    let best = Infinity;
    for (const sx of SIDES) {
      for (const sz of SIDES) {
        const dx = sx * CORNER.x - x;
        const dz = sz * CORNER.z - z;
        const near = Math.hypot(dx, dz);
        // Uno spigolo già raggiunto non conta più: si guarda il prossimo.
        if (near < 0.25 || isBlocked(x, z, x + dx, z + dz)) continue;
        const long = near + Math.hypot(target.x - x - dx, target.z - z - dz);
        if (long >= best) continue;
        best = long;
        // Allo spigolo non rallenta: tira come se la meta fosse là dietro.
        const pull = Math.max(1, Math.min(long, 1.4) / near);
        way.x = x + dx * pull;
        way.z = z + dz * pull;
      }
    }
  }

  /** Se lo slancio lo porta addosso alla pressa, ci striscia contro. */
  private keepOut(): void {
    const inX = PRESS.x - Math.abs(this.x);
    const inZ = PRESS.z - Math.abs(this.z);
    if (inX <= 0 || inZ <= 0) return;
    if (inX < inZ) {
      this.x += inX * Math.sign(this.x);
      this.speed.x = 0;
    } else {
      this.z += inZ * Math.sign(this.z);
      this.speed.z = 0;
    }
  }

  update(dt: number, camera: THREE.Camera, isCalm: boolean): void {
    this.isFresh = false;
    const step = Math.min(dt, 0.05);
    if (isCalm) {
      this.x = this.target.x;
      this.z = this.target.z;
      this.lift.snap(this.lift.target);
    } else {
      // Insegue la mano con un po' di peso.
      const [pull, drag] = this.isHeld ? PULL.held : this.isTouched ? PULL.loose : PULL.alone;
      if (!this.isTouched) this.lift.target = Math.hypot(this.target.x - this.x, this.target.z - this.z) > 0.12 ? RAISED : 0;
      this.route();
      for (let left = step; left > 0; left -= 1 / 120) {
        const h = Math.min(left, 1 / 120);
        this.speed.x += ((this.way.x - this.x) * pull - this.speed.x * drag) * h;
        this.speed.z += ((this.way.z - this.z) * pull - this.speed.z * drag) * h;
        this.x += this.speed.x * h;
        this.z += this.speed.z * h;
      }
      this.keepOut();
      this.lift.step(dt);
    }
    const lift = this.lift.value;
    this.group.position.set(this.x, 0.012 + lift, this.z);
    this.group.rotation.x = clamp(this.speed.z * 0.022, -0.16, 0.16) * Math.min(1, lift * 8);
    this.group.rotation.z = clamp(-this.speed.x * 0.022, -0.16, 0.16) * Math.min(1, lift * 8);
    // La camera di sotto resta a piombo anche se il lentino si inclina.
    this.group.worldToLocal(this.sight.copy(camera.position)).normalize();
    this.lean.value.set(this.sight.x, -this.sight.z);
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}

