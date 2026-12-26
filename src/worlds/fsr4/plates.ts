import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  float,
  floor,
  fract,
  hash,
  instanceIndex,
  int,
  length,
  min,
  mix,
  normalize,
  normalLocal,
  positionGeometry,
  positionLocal,
  smoothstep,
  step,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldFrame } from '../../engine/worlds/types';
import type { ProjectEntry } from '../../types/project';
import { FALSE } from './colors';
import { JITTER, MAX_PHASES, OUTPUT } from './diorama';
import { isThere, postGeometry } from './frames';
import type { Kit } from './kit';
import { tint } from './palette';
import { INK, MONO, Print, strip, wrap } from './prints';

/**
 * Le cinque lastre, con sopra i dati veri: i pixel del fotogramma piccolo, i rilievi della profondità, le frecce, i punti di jitter.
 * Un pixel solo, scelto dal puntatore, si segue attraverso tutte. Toccata, una lastra si ribalta e dietro dice che cos'è.
 */

const PLATES = ['uscita', 'jitter', 'movimento', 'profondita', 'colore'] as const;
type PlateId = (typeof PLATES)[number];

export const W = 1.9;
export const H = (W * 9) / 16;
/** Quanto sporgono i pixel della profondità. */
const RELIEF = 0.62;
const JITTER_GRID = { columns: 4, rows: 3 };
/** Quanti punti di jitter al secondo mostra la lastra: piano, perché si vedano saltare. */
const HOPS = 5;
const ARROWS = { columns: 16, rows: 9 };
/** Scatti di un ribaltamento, e quanto dura. */
const FLIP = { steps: 9, seconds: 0.55 };
/**
 * Il pezzo di cui parla la scheda, o la lastra toccata, viene in mano a chi guarda, grande quanto lo spazio libero; le altre arretrano di `back` e si spengono.
 * Uno per volta: chi torna va più svelto di `hurry`, e chi viene parte quando l'altro è a `clear` dal suo posto. A scatti, come tutto qui.
 * `linger` = per quanti secondi resta in mano quando la scheda non lo nomina più: il tempo di andare a toccarlo.
 */
const CUED = { back: 1.6, dim: 0.22, steps: 7, seconds: 0.45, hurry: 1.6, clear: 0.45, linger: 1 };
/**
 * Come si tiene in mano una lastra: quanto è larga, di quanto è girata, perché il rilievo si veda, e quanto sta sotto al centro, perché sopra ha la sua riga.
 * Prima si sfila verso l'alto di `rise`, come una scheda da un cassetto: così non passa attraverso quelle davanti.
 */
const HELD = { w: W, yaw: -0.3, pitch: -0.05, low: 0.045, rise: 0.9 };
/** Il banco è l'unico altro pezzo che si fa vedere da solo: il selettore è lì. Girato dall'altra parte, o la manopola coprirebbe i suoi numeri. */
const BENCH = { w: 1.36, yaw: 0.2, pitch: 0.12, low: 0.1, rise: 0 };
/** I pezzi che si possono nominare, con i nomi dell'elenco: le lastre, poi il banco. */
const PIECES: readonly string[] = [...PLATES, 'guida'];
/** Quanta parte della strada si fa in su, prima di venire avanti. */
const UPWARD = 0.29;
/** Oltre questa altezza una lastra è stata toccata: la alza l'oggetto. */
const TAPPED = 0.12;
/** Le cifre delle righe, al massimo dodici volte al secondo. */
const WRITE = 1 / 12;
/** Quanto spazio in più si danno le lastre quando si parla dei pezzi, e di quanto si alzano quando si guarda il selettore. */
const SPREAD = 0.15;
const LIFT = 1.3;

export class Plates {
  readonly group = new THREE.Group();
  /** Quanto ogni lastra è illuminata: la legge anche la materia delle cornici. */
  readonly light = uniform(1).onObjectUpdate(({ object }) => (object?.userData.light as { value: number } | undefined)?.value ?? 1) as unknown as FloatNode;
  private readonly hosts: THREE.Object3D[];
  private readonly open = uniform(0);
  private readonly phases = uniform(1);
  private readonly done = uniform(1);
  private readonly now = uniform(0);
  private readonly arrows: THREE.InstancedBufferAttribute;
  private readonly lines: { id: PlateId; print: Print; texts: readonly [string, string]; last: string }[];
  private readonly threads: THREE.Mesh[] = [];
  /** Il punto osservato, 0-1 dall'alto a sinistra. */
  private readonly probe = new THREE.Vector2(0.735, 0.31);
  private readonly probeAt = uniform(new THREE.Vector2());
  private readonly probeSize = uniform(new THREE.Vector2());
  private readonly heights = PLATES.map(() => uniform(0.05));
  private isProbed = false;
  private nextWrite = 0;
  private wroteAt = 0;
  private readonly lights = PLATES.map(() => ({ value: 1 }));
  private readonly flip = PLATES.map(() => 0);
  /** Quanto ogni pezzo è venuto avanti, 0-1. */
  private readonly shown = PIECES.map(() => 0);
  /** Il pezzo nominato per ultimo, da quanto la scheda non lo nomina più, e la lastra sotto il puntatore. */
  private named = -1;
  private since = 0;
  private pointed = -1;
  /** Toccato col dito un nome resta detto. Se intanto si è lasciata la sezione dei pezzi, o si è toccata un'altra lastra, quel nome non vale più. */
  private spent: string | null = null;
  private wasHere = false;
  private tapped = -1;
  /** Una lastra già alzata quando si entra non è in mano a nessuno: conta solo dopo che sono scese tutte. */
  private isSettled = false;
  /** Quanto le altre sono arretrate, e quanto si sono alzate tutte per lasciar vedere il selettore. */
  private retreat = 0;
  private lift = 0;
  private readonly bench: THREE.Object3D;
  private readonly benchHome: { at: THREE.Vector3; turn: THREE.Quaternion };
  private readonly scratch = {
    ray: new THREE.Raycaster(), local: new THREE.Ray(), inverse: new THREE.Matrix4(), pose: new THREE.Matrix4(),
    from: new THREE.Vector3(), to: new THREE.Vector3(), size: new THREE.Vector3(), turn: new THREE.Quaternion(),
  };
  private readonly slant = new THREE.Euler();
  private readonly tilt = new THREE.Quaternion();

  constructor(
    private readonly kit: Kit,
    project: ProjectEntry,
  ) {
    const { rig, frames } = kit;
    this.hosts = PLATES.map((id) => rig.root.getObjectByName(`lastra-${id}`)!);
    this.hosts.forEach((host, i) => host.traverse((node) => (node.userData.light = this.lights[i])));
    this.bench = rig.root.getObjectByName('banco')!;
    this.benchHome = { at: this.bench.position.clone(), turn: this.bench.quaternion.clone() };

    // Aprendo l'oggetto i pixel si staccano dalla lastra, ognuno del suo passo.
    const { open, light } = this;
    const lift = (index: FloatNode): Vec3Node => vec3(0, 0, hash(index.add(17)).mul(open).mul(0.34).add(0.012)) as unknown as Vec3Node;
    const flat = new THREE.PlaneGeometry(1, 1);
    this.attach(
      frames.tiles(kit, 'color', [W, H], flat, ({ index, texel }) => ({
        scale: mix(0.9, 0.72, open) as unknown as FloatNode,
        depth: float(1) as unknown as FloatNode,
        color: texel.mul(light) as unknown as Vec3Node,
        offset: lift(index),
      })),
      'colore',
    );
    this.attach(
      frames.tiles(kit, 'depth', [W, H], postGeometry(), ({ index, texel }) => {
        const top = smoothstep(0.5, 1, normalLocal.z);
        const tone = texel.pow(0.72).mul(1.1);
        // Le fiancate sono più scure verso il fondo: così il rilievo si legge anche senza luci.
        const side = mix(float(0.12), float(0.6), positionGeometry.z).mul(abs(normalLocal.x).mul(0.5).add(0.6));
        return {
          scale: isThere(texel).mul(0.92) as unknown as FloatNode,
          depth: texel.r.sqrt().mul(RELIEF) as unknown as FloatNode,
          color: tone.mul(mix(side, 1, top)).mul(light) as unknown as Vec3Node,
          offset: lift(index),
        };
      }),
      'profondita',
    );
    this.attach(
      frames.tiles(kit, 'motion', [W, H], flat, ({ index, texel }) => ({
        scale: isThere(texel).mul(0.86) as unknown as FloatNode,
        depth: float(1) as unknown as FloatNode,
        color: texel.mul(light) as unknown as Vec3Node,
        offset: lift(index),
      })),
      'movimento',
    );
    this.arrows = this.buildArrows();
    this.buildJitter();
    this.buildProbe();
    this.lines = this.buildLines();
    this.buildBacks(project);
    this.aim();
  }

  /** Disegna un oggetto nel piano di una lastra: la posa si copia al momento di disegnare, così non resta indietro. */
  private attach<T extends THREE.Mesh>(mesh: T, id: PlateId): T {
    const i = PLATES.indexOf(id);
    const host = this.hosts[i]!;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.userData.light = this.lights[i];
    mesh.onBeforeRender = () => {
      mesh.matrixWorld.copy(host.matrixWorld);
      mesh.userData.wasAt = host.userData.wasAt;
    };
    this.group.add(mesh);
    return mesh;
  }

  // ---------------------------------------------------------------- frecce

  private buildArrows(): THREE.InstancedBufferAttribute {
    const { kit, open } = this;
    const geometry = kit.keep(arrowGeometry(ARROWS.columns * ARROWS.rows));
    /** Per ogni freccia: centro sulla lastra, poi verso e lunghezza. */
    const data = new THREE.InstancedBufferAttribute(new Float32Array(geometry.instanceCount * 4), 4);
    data.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aArrow', data);
    const arrow = attribute<'vec4'>('aArrow', 'vec4');
    const material = kit.keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
    const across = normalize(vec2(arrow.w.negate(), arrow.z).add(vec2(1e-6, 0)));
    const width = step(1e-4, length(arrow.zw)).mul((W / ARROWS.columns) * 0.6);
    material.positionNode = vec3(arrow.xy.add(arrow.zw.mul(positionLocal.x)).add(across.mul(positionLocal.y).mul(width)), open.mul(0.4).add(0.05)) as unknown as Vec3Node;
    material.colorNode = vec4(vec3(this.light), 1);
    material.mrtNode = kit.motion.changing;
    this.attach(new THREE.Mesh(geometry, material), 'movimento');
    return data;
  }

  /** Ogni freccia prende il vettore del pixel su cui sta. */
  private aim(): void {
    const { sim } = this.kit;
    const room = W / ARROWS.columns;
    for (let r = 0; r < ARROWS.rows; r++) {
      for (let c = 0; c < ARROWS.columns; c++) {
        const u = (c + 0.5) / ARROWS.columns;
        const v = (r + 0.5) / ARROWS.rows;
        const o = (Math.floor(v * sim.h) * sim.w + Math.floor(u * sim.w)) * 2;
        const vx = sim.vectors[o]!;
        const vy = -sim.vectors[o + 1]!;
        const speed = Math.hypot(vx, vy);
        const long = speed < 1e-4 ? 0 : (room * Math.min(0.86, 0.34 + (speed / sim.fullScale) * 0.5)) / speed;
        this.arrows.setXYZW(r * ARROWS.columns + c, (u - 0.5) * W, (0.5 - v) * H, vx * long, vy * long);
      }
    }
    this.arrows.needsUpdate = true;
  }

  // ---------------------------------------------------------------- jitter

  /** Ogni quadretto è un pixel, ogni punto un posto dove è già stato letto. */
  private buildJitter(): void {
    const { kit, open, phases, done, now, light } = this;
    const offsets = uniformArray(
      JITTER.slice(0, MAX_PHASES).map(([x, y]) => new THREE.Vector2(x, y)),
      'vec2',
    );
    const index = float(instanceIndex);
    const cell = W / JITTER_GRID.columns;
    const age = index.mod(MAX_PHASES);
    const slot = floor(index.div(MAX_PHASES));
    const offset = offsets.element(int(now.add(phases).sub(age).mod(phases))) as unknown as Vec2Node;
    const at = vec2(
      slot.mod(JITTER_GRID.columns).add(offset.x).mul(cell).sub(W / 2),
      float(H / 2).sub(floor(slot.div(JITTER_GRID.columns)).add(offset.y).sub(0.18).mul(cell)),
    );
    const isInside = step(abs(at.y), H / 2 - 0.02);
    const isCurrent = step(age, 0.5);
    const size = step(age, done.sub(0.5)).mul(mix(mix(0.036, 0.024, smoothstep(30, 60, phases)), 0.085, isCurrent)).mul(isInside);
    const material = kit.keep(new THREE.MeshBasicNodeMaterial());
    material.positionNode = vec3(positionLocal.xy.mul(size).add(at), float(0.02).add(isCurrent.mul(0.05)).add(age.div(phases).mul(open).mul(0.7))) as unknown as Vec3Node;
    material.colorNode = vec4(varying(mix(tint(FALSE.right).mul(mix(1, 0.3, age.div(phases))), vec3(1), isCurrent).mul(light) as unknown as Vec3Node), 1);
    material.mrtNode = kit.motion.changing;
    const dots = this.attach(new THREE.Mesh(kit.keep(new THREE.PlaneGeometry(1, 1)), material), 'jitter');
    dots.count = MAX_PHASES * JITTER_GRID.columns * JITTER_GRID.rows;

    const lines = kit.keep(new THREE.MeshBasicNodeMaterial());
    const lattice = vec2(uv().x.mul(JITTER_GRID.columns), uv().y.oneMinus().mul(H / cell).add(0.18));
    const toLine = min(fract(lattice), fract(lattice).oneMinus());
    lines.colorNode = vec4(vec3(0.11).mul(step(min(toLine.x, toLine.y), 0.014)).mul(light), 1);
    lines.mrtNode = kit.motion.changing;
    this.attach(new THREE.Mesh(kit.keep(new THREE.PlaneGeometry(W, H).translate(0, 0, 0.004)), lines), 'jitter');
  }

  // ---------------------------------------------------------------- un pixel seguito attraverso tutte le lastre

  private buildProbe(): void {
    const { kit, probeAt, probeSize, heights } = this;
    const mark = new THREE.Shape([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => new THREE.Vector2(x, y)));
    mark.holes.push(new THREE.Path([[-0.34, -0.34], [-0.34, 0.34], [0.34, 0.34], [0.34, -0.34]].map(([x, y]) => new THREE.Vector2(x, y))));
    const geometry = kit.keep(new THREE.ShapeGeometry(mark));
    PLATES.forEach((id, i) => {
      const material = kit.keep(new THREE.MeshBasicNodeMaterial());
      material.positionNode = vec3(positionLocal.xy.mul(probeSize).add(probeAt), heights[i]!) as unknown as Vec3Node;
      material.colorNode = vec4(vec3(this.light), 1);
      material.mrtNode = kit.motion.moving;
      this.attach(new THREE.Mesh(geometry, material), id);
    });
    const material = kit.keep(new THREE.MeshBasicNodeMaterial());
    material.colorNode = vec4(vec3(this.light), 1);
    material.mrtNode = kit.motion.moving;
    const rod = kit.keep(new THREE.BoxGeometry(0.009, 0.009, 1));
    for (let i = 1; i < PLATES.length; i++) {
      const thread = new THREE.Mesh(rod, material);
      thread.frustumCulled = false;
      thread.matrixAutoUpdate = false;
      thread.matrixWorldAutoUpdate = false;
      thread.userData.light = this.lights[i];
      kit.motion.track(thread);
      this.threads.push(thread);
      this.group.add(thread);
    }
  }

  /** I fili si tendono tra una lastra e la successiva, ovunque siano finite. */
  private stretch(): void {
    const { from, to, size, pose } = this.scratch;
    const { x, y } = this.probeAt.value;
    for (let k = 0; k < this.threads.length; k++) {
      from.set(x, y, this.heights[k]!.value).applyMatrix4(this.hosts[k]!.matrixWorld);
      to.set(x, y, this.heights[k + 1]!.value).applyMatrix4(this.hosts[k + 1]!.matrixWorld);
      pose.lookAt(from, to, UP).scale(size.set(1, 1, from.distanceTo(to)));
      this.threads[k]!.matrixWorld.copy(pose).setPosition(from.add(to).multiplyScalar(0.5));
    }
  }

  /** Porta il punto osservato sotto il puntatore, sulla lastra più vicina che incontra. Falso se non ce n'è. */
  look(pointer: THREE.Vector2): boolean {
    const { ray, local, inverse } = this.scratch;
    ray.setFromCamera(pointer, this.kit.camera);
    this.pointed = -1;
    let near = Infinity;
    for (let i = 0; i < this.hosts.length; i++) {
      local.copy(ray.ray).applyMatrix4(inverse.copy(this.hosts[i]!.matrixWorld).invert());
      const t = -local.origin.z / local.direction.z;
      const x = local.origin.x + local.direction.x * t;
      const y = local.origin.y + local.direction.y * t;
      if (t < 0 || t > near || Math.abs(x) > W / 2 || Math.abs(y) > H / 2) continue;
      near = t;
      this.pointed = i;
      this.probe.set(x / W + 0.5, 0.5 - y / H);
    }
    if (this.pointed < 0) return false;
    this.isProbed = false;
    this.nextWrite = this.wroteAt + WRITE;
    return true;
  }

  /** Il segno sta sempre su un pixel intero del fotogramma piccolo. */
  private placeProbe(): void {
    const { sim } = this.kit;
    const column = Math.min(sim.w - 1, Math.floor(this.probe.x * sim.w));
    const row = Math.min(sim.h - 1, Math.floor(this.probe.y * sim.h));
    this.probeAt.value.set(((column + 0.5) / sim.w - 0.5) * W, (0.5 - (row + 0.5) / sim.h) * H);
    this.probeSize.value.set((W / sim.w) * 2.6, (H / sim.h) * 2.6);
    this.heights[3]!.value = 0.05 + Math.sqrt((sim.depth[(row * sim.w + column) * 4]! / 255) ** 2.2) * RELIEF;
  }

  // ---------------------------------------------------------------- scritte

  /** Ogni lastra porta la sua riga: nome, misura e ciò che vale nel punto osservato. */
  private buildLines(): Plates['lines'] {
    const { kit, open } = this;
    const [width, tall] = [820, 104];
    const height = (W * tall) / width;
    const corner = vec3(-W / 2, H / 2 + 0.075, 0);
    return PLATES.map((id) => {
      const line: Plates['lines'][number] = { id, texts: ['', ''], last: '', print: null as unknown as Print };
      line.print = new Print(kit, width, tall, (ctx) => {
        const [name, value] = line.texts;
        if (value) strip(ctx, value, strip(ctx, name, 0, tall - 32, 55) + 10, tall - 32, 55, INK.green);
        else if (name) strip(ctx, name, 0, tall - 52, 88);
      });
      const { material } = line.print;
      // Da dietro sarebbe scritta al contrario.
      material.side = THREE.FrontSide;
      const ink = material.colorNode as unknown as Vec4Node;
      material.colorNode = vec4(ink.rgb.mul(this.light.mul(0.7).add(0.3)), 1);
      // Aprendo l'oggetto la camera si allontana: le righe crescono dal loro angolo, così si leggono ancora.
      material.positionNode = positionLocal.sub(corner).mul(vec3(vec2(open.mul(0.4).add(1)), 1)).add(corner) as unknown as Vec3Node;
      this.attach(new THREE.Mesh(kit.keep(new THREE.PlaneGeometry(W, height).translate(0, H / 2 + 0.075 + height / 2, 0.06)), material), id);
      return line;
    });
  }

  private write(): void {
    const { sim, pane } = this.kit;
    // Sul telefono la riga intera non si leggerebbe: resta il nome, più grande. Il resto lo dice la scheda.
    const isNarrow = pane.w < 500;
    const i = Math.min(sim.h - 1, Math.floor(this.probe.y * sim.h)) * sim.w + Math.min(sim.w - 1, Math.floor(this.probe.x * sim.w));
    const o = (Math.min(OUTPUT.h - 1, Math.floor(this.probe.y * OUTPUT.h)) * OUTPUT.w + Math.min(OUTPUT.w - 1, Math.floor(this.probe.x * OUTPUT.w))) * 4;
    const small = ` ${sim.w}x${sim.h}`;
    const texts: Record<PlateId, readonly [name: string, size: string, value: string]> = {
      colore: ['colore', small, hexAt(sim.color, i * 4)],
      profondita: ['profondità', small, (sim.depth[i * 4]! / 255).toFixed(2).replace('.', ',')],
      movimento: ['movimento', '', `${signed(sim.vectors[i * 2]!)} ${signed(sim.vectors[i * 2 + 1]!)} px`],
      jitter: ['jitter', '', `${sim.phases} fasi`],
      uscita: ['uscita', ` ${OUTPUT.w}x${OUTPUT.h}`, hexAt(sim.output, o)],
    };
    for (const line of this.lines) {
      const [name, size, value] = texts[line.id];
      const own = isNarrow ? ([name, ''] as const) : ([name + size, value] as const);
      const text = own.join('|');
      if (line.last === text) continue;
      line.last = text;
      line.texts = own;
      line.print.draw();
    }
  }

  /** Dietro ogni lastra, che cos'è: la stessa frase dell'elenco dei pezzi, stampata sul rovescio. */
  private buildBacks(project: ProjectEntry): void {
    const { kit } = this;
    PLATES.forEach((id) => {
      const callout = project.explodedCallouts.find((c) => c.partId === id);
      if (!callout) return;
      const print = new Print(kit, 640, 360, (ctx) => {
        strip(ctx, callout.label, 24, 52, 44, INK.green);
        ctx.font = `33px ${MONO}`;
        ctx.fillStyle = INK.text;
        wrap(ctx, callout.detail, 592).forEach((line, i) => ctx.fillText(line, 28, 124 + i * 46));
      });
      print.material.side = THREE.FrontSide;
      // Girata attorno al lato lungo: così, ribaltata la lastra, si legge dritta.
      const sheet = this.attach(print.sheet(kit, W), id);
      sheet.geometry.rotateX(Math.PI).translate(0, 0, -0.06);
    });
  }

  // ---------------------------------------------------------------- tempo

  setPhases(): void {
    this.phases.value = this.kit.sim.phases;
    this.done.value = this.kit.sim.phases;
  }

  /** La lastra toccata, o -1: la più alta di quelle che l'oggetto ha alzato. Va letta prima di spostarle. */
  private raised(): number {
    let index = -1;
    let top = TAPPED;
    for (let i = 0; i < this.hosts.length; i++) {
      const { y } = this.hosts[i]!.position;
      if (y <= top) continue;
      top = y;
      index = i;
    }
    this.isSettled ||= index < 0;
    return this.isSettled ? index : -1;
  }

  /** Quale pezzo sta in mano: quello nominato dalla scheda, o la lastra toccata. -1 = nessuno. Smontato l'oggetto stanno tutti al loro posto. */
  private choose({ dt, cue, explode }: WorldFrame, tapped: number, isHere: boolean, aside: number): number {
    const isBusy = explode > 0.02 || aside > 0.5;
    const isLeft = this.wasHere && !isHere;
    const isTouched = tapped >= 0 && tapped !== this.tapped && tapped !== this.named;
    if (cue !== this.spent || (isHere && !this.wasHere)) this.spent = null;
    if (isLeft || isTouched) this.spent = cue;
    if (isLeft || isTouched || isBusy) this.named = -1;
    this.wasHere = isHere;
    this.tapped = tapped;
    if (isBusy) return -1;
    const named = cue && cue !== this.spent ? PIECES.indexOf(cue) : -1;
    if (named >= 0) this.since = 0;
    else if (this.named !== this.pointed) this.since += dt;
    if (named >= 0 || this.since > CUED.linger) this.named = named;
    return this.named >= 0 ? this.named : tapped;
  }

  /** `spread`: quanto le lastre si allargano sulla guida. `aside`: quanto si fanno da parte, perché si guarda altro. Va chiamata dopo `Frames.sync`. */
  update(frame: WorldFrame, state: 'same' | 'new' | 'resized', spread: number, aside: number): void {
    const { dt, time, explode } = frame;
    const { kit, hosts, shown, bench } = this;
    const { isCalm } = kit;
    this.open.value = Math.max(0, explode);
    if (state !== 'same') this.aim();
    if (state === 'resized') {
      this.isProbed = false;
      this.nextWrite = 0;
    }
    if (!isCalm) {
      const hop = Math.floor(time * HOPS);
      this.now.value = hop % kit.sim.phases;
      this.done.value = Math.min(kit.sim.phases, (hop % (kit.sim.phases + HOPS * 2)) + 1);
    }

    const tapped = this.raised();
    const chosen = this.choose(frame, tapped, spread > 0.5, aside);
    const step = isCalm ? 1 : dt / CUED.seconds;
    let isClear = true;
    for (let i = 0; i < shown.length; i++) {
      if (i === chosen) continue;
      shown[i] = toward(shown[i]!, 0, step * CUED.hurry);
      if (shown[i]! > CUED.clear) isClear = false;
    }
    if (chosen >= 0 && isClear) shown[chosen] = toward(shown[chosen]!, 1, step);
    this.retreat = toward(this.retreat, chosen >= 0 ? 1 : 0, step);
    this.lift = toward(this.lift, aside, step);
    for (let i = 0; i < hosts.length; i++) {
      const host = hosts[i]!;
      const light = this.lights[i]!;
      const isQuiet = chosen >= 0 && i !== chosen;
      light.value += (1 - (isQuiet ? 1 : this.lift) * (1 - CUED.dim) - light.value) * Math.min(1, dt * 12);
      // La lastra toccata si ribalta, e a scatti.
      this.flip[i] = toward(this.flip[i]!, i === tapped ? 1 : 0, isCalm ? 1 : dt / FLIP.seconds);
      // Altezza e scarto di lato li riscrive l'oggetto a ogni passo: qui si aggiunge solo ciò che serve.
      host.position.y += this.lift * LIFT;
      // A riposo arretrano la metà, o finirebbero dietro al titolo della scheda.
      host.position.z = (2 - i) * spread * SPREAD - inSteps(this.retreat, CUED.steps) * CUED.back * (0.5 + spread / 2);
      host.quaternion.identity();
      this.present(host, inSteps(shown[i]!, CUED.steps), HELD);
      host.rotateX(-Math.PI * inSteps(this.flip[i]!, FLIP.steps));
      host.updateWorldMatrix(false, true);
    }
    const forward = inSteps(shown[hosts.length]!, CUED.steps);
    if (forward > 0 || !bench.position.equals(this.benchHome.at)) {
      bench.position.copy(this.benchHome.at);
      bench.quaternion.copy(this.benchHome.turn);
      this.present(bench, forward, BENCH);
      bench.updateWorldMatrix(false, true);
    }

    if (!this.isProbed) {
      this.isProbed = true;
      this.placeProbe();
    }
    // Le cifre si riscrivono di rado: cambiando in continuo non si farebbe in tempo a leggerle.
    if (time > this.nextWrite) {
      this.wroteAt = time;
      this.nextWrite = time + 1.4;
      this.write();
    }
    this.stretch();
  }

  /** Porta un pezzo dalla sua posa a davanti alla camera, al centro di ciò che i comandi lasciano libero. */
  private present(host: THREE.Object3D, share: number, { w, yaw, pitch, low, rise }: typeof HELD): void {
    if (share === 0) return;
    const start = rise > 0 ? UPWARD : 0;
    if (start > 0) host.position.y += Math.min(1, share / start) * rise;
    const near = Math.max(0, (share - start) / (1 - start));
    const { camera, aim, pane } = this.kit;
    const { from: at, inverse, turn } = this.scratch;
    const room = pane.w - pane.keys;
    // Quanti pixel è lunga un'unità, a un'unità dalla camera; e a che distanza il pezzo è largo quanto si vuole, cornice compresa.
    const lens = pane.screen.h / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const far = (w * lens) / (Math.min(room, pane.h * 1.5) * 0.87);
    at.copy(aim).applyMatrix4(camera.matrixWorldInverse);
    at.multiplyScalar(-far / at.z);
    at.x += ((pane.keys / 2) * far) / lens;
    at.y -= (pane.h * low * far) / lens;
    const parent = host.parent!;
    parent.updateWorldMatrix(true, false);
    host.position.lerp(at.applyMatrix4(camera.matrixWorld).applyMatrix4(inverse.copy(parent.matrixWorld).invert()), near);
    this.tilt.setFromEuler(this.slant.set(pitch, yaw, 0, 'YXZ'));
    host.quaternion.slerp(turn.setFromRotationMatrix(parent.matrixWorld).invert().multiply(camera.quaternion).multiply(this.tilt), near);
  }

  /** Il pezzo nominato dalla scheda torna in mano, anche se il nome è lo stesso di prima. */
  recall(): void {
    this.spent = null;
  }

  /** I pezzi al loro posto, com'è l'oggetto fuori da qui. Al passo dopo ognuno torna dov'era. */
  putBack(): void {
    for (const host of this.hosts) {
      host.position.setScalar(0);
      host.quaternion.identity();
    }
    this.bench.position.copy(this.benchHome.at);
    this.bench.quaternion.copy(this.benchHome.turn);
  }

  reset(): void {
    this.putBack();
    for (const light of this.lights) light.value = 1;
    this.flip.fill(0);
    this.shown.fill(0);
    this.named = -1;
    this.pointed = -1;
    this.spent = null;
    this.wasHere = false;
    this.tapped = -1;
    this.isSettled = false;
    this.retreat = 0;
    this.lift = 0;
  }
}

const UP = new THREE.Vector3(0, 1, 0);

/** Un passo da `value` verso `goal`, lungo al massimo `step`. */
const toward = (value: number, goal: number, step: number): number => THREE.MathUtils.clamp(goal, value - step, value + step);
const inSteps = (value: number, steps: number): number => Math.round(value * steps) / steps;

/** Una freccia piatta lunga 1 lungo X, ripetuta `count` volte. */
function arrowGeometry(count: number): THREE.InstancedBufferGeometry {
  const outline = [[-0.5, -0.045], [0.12, -0.045], [0.12, -0.2], [0.5, 0], [0.12, 0.2], [0.12, 0.045], [-0.5, 0.045]];
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.ShapeGeometry(shape) as unknown as THREE.InstancedBufferGeometry);
  geometry.instanceCount = count;
  return geometry;
}

const signed = (v: number): string => (v < 0 ? '-' : '+') + Math.abs(v).toFixed(1).replace('.', ',');
const hexAt = (data: Uint8ClampedArray, o: number): string => `#${[0, 1, 2].map((c) => data[o + c]!.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
