import * as THREE from 'three/webgpu';
import { attribute, exp, length, max, min, mix, normalGeometry, positionGeometry, step, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { clamp } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldFrame, WorldTarget } from '../../engine/worlds/types';
import { type Brick, Bricks } from './bricks';
import { FALSE } from './colors';
import { colorAt, createRaster, nearness, type Raster, rasterize } from './diorama';
import { ARRIVED, type Kit, type Place, type Take } from './kit';
import { INSET, Overlay } from './overlay';
import { tint } from './palette';
import { INK, Print, strip } from './prints';
import { change, settings } from './settings';

/**
 * OpenGL parla con DirectX 12: una parete di perni, la stessa memoria vista dai due lati. Da dietro OpenGL la spinge due righe alla volta
 * e ci lascia il fotogramma piccolo; davanti DirectX 12 ripassa ogni riga e ne fa l'immagine. Lavora uno alla volta, l'altro aspetta in cima.
 */

const AT = new THREE.Vector3(-27, -5, -4);
/** Perni per lato, e quanti ne copre un pixel del fotogramma piccolo: due per lato, come in Prestazioni. */
const GRID = { w: 96, h: 54, coarse: 2 };
const SIZE = { w: 3.42, h: 1.924 };
/** Un perno: quanto è lungo, quanto lo spinge fuori la scena, quanto spazio resta attorno, in parti del suo quadretto. */
const PIN = { long: 0.34, push: 0.32, gap: 0.07 };
/** La riga in lavorazione: quante ne prende l'onda, e quanto spinge chi sta dietro e chi sta davanti. */
const WAVE = { rows: 2.2, push: [0.2, -0.05] } as const;
/** Una barra è una pila di tre lastre accese, tenute ai capi: quanto esce di lato, passo fra le lastre, spessore, profondità. */
const BAR = { reach: 0.34, step: 0.07, thin: 0.012, deep: 0.15 };
/** Dove scorrono: una dietro la parete, l'altra davanti ai perni più sporgenti. */
const RAILS = [-(PIN.long / 2 + 0.05 + BAR.deep / 2), PIN.push + PIN.long / 2 + 0.05 + BAR.deep / 2] as const;
/** Dove una barra aspetta il suo turno, in righe: sopra la prima. */
const TOP = -6;
/** A ogni scatto: righe fatte da ognuno, e righe risalite da chi ha finito. Poi gli scatti di pausa fra un turno e l'altro. */
const PACE = { rows: [2, 1], back: 10, pause: 6 } as const;
/** Con meno movimento la barra aspetta la mano a questa riga: si vede già com'era e come diventa. */
const STILL = 30;
/** Quante righe scorre la barra per ogni altezza di schermo trascinata: con lo sguardo di sbieco la parete è alta poco più di metà. */
const DRAG = GRID.h * 1.75;
/** Larghezza di un cartellino, in pixel. */
const LABEL = 640;
/** Di quanto girano le pale tra un fotogramma scritto e il successivo. */
const MILL = 0.3;

/** I due lati, nell'ordine in cui lavorano. */
const SIDES = [
  { name: 'OpenGL', work: 'disegna', color: FALSE.down },
  { name: 'DirectX 12', work: 'ricostruisce', color: FALSE.right },
] as const;

const heightOf = (row: FloatNode): FloatNode => row.mul(-SIZE.h / GRID.h).add(SIZE.h / 2) as unknown as FloatNode;

export class Bridge implements Place {
  readonly group = new THREE.Group();
  readonly takes: Record<'memoria', Take>;
  /** A che riga è ogni barra, e di chi è il turno. */
  private readonly heads = [uniform(TOP), uniform(TOP)] as const;
  private readonly turn = uniform(0);
  private readonly coarse: THREE.InstancedBufferAttribute;
  private readonly fine: THREE.InstancedBufferAttribute;
  private readonly raster: Raster = createRaster(GRID.w * GRID.h);
  private readonly rgb = new Float64Array(3);
  private readonly labels: { mesh: THREE.Mesh; print: Print }[];
  private readonly overlay: Overlay;
  private spin = 0.24;
  private wait: number = PACE.pause;
  private isHeld = false;
  private carry = 0;
  private weight = 0;
  private shown = -1;
  /** I turni passati dalla scheda. */
  private asked = 0;
  /** La riga da cui comincia un turno. */
  private readonly first: number;

  constructor(private readonly kit: Kit) {
    this.first = kit.isCalm ? STILL : TOP;
    this.heads[0].value = this.first;
    const field = (size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(GRID.w * GRID.h * size), size);
    this.coarse = field(4);
    this.fine = field(4);
    this.draw(this.coarse, GRID.coarse);
    this.draw(this.fine, 1);

    this.overlay = new Overlay(kit);
    this.labels = SIDES.map(({ name, work, color }, i) => {
      const print = new Print(kit, LABEL, 64, (ctx) => {
        const isOn = this.turn.value === i;
        ctx.fillStyle = color;
        ctx.fillRect(0, 12, 40, 40);
        strip(ctx, isOn ? work : 'aspetta', strip(ctx, name, 48, 32, 33) + 6, 32, 33, isOn ? '#000001' : INK.soft, isOn ? INK.text : INK.strip);
      });
      const mesh = print.sheet(kit, LABEL);
      this.overlay.group.add(mesh);
      return { print, mesh };
    });

    const land = new THREE.Group();
    land.position.copy(AT);
    land.add(this.wall(field(4)), this.bars());
    this.group.add(land, this.overlay.group);
    // Di sbieco, all'altezza degli occhi: la parete comincia sotto i comandi e finisce dietro la scheda.
    const look: [number, number, number] = [AT.x + 0.12, AT.y, AT.z + 0.1];
    this.takes = {
      memoria: {
        get look() {
          look[1] = AT.y + 0.02 + kit.pane.low * 0.1;
          return look;
        },
        distance: 0.62,
        orbit: 0.66,
        elevation: 0.1,
        fov: 50,
        window: [2.6, 3.4],
      },
    };
  }

  private wall(place: THREE.InstancedBufferAttribute): THREE.Mesh {
    const { kit, turn, heads } = this;
    const geometry = kit.keep(new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1) as unknown as THREE.InstancedBufferGeometry));
    geometry.instanceCount = place.count;
    // `aPlace`: centro, riga, e da che parte sta il perno accanto con cui fa un pixel grande.
    for (let i = 0; i < place.count; i++) {
      const [x, y] = [i % GRID.w, Math.floor(i / GRID.w)];
      place.setXYZW(i, ((x + 0.5) / GRID.w - 0.5) * SIZE.w, (0.5 - (y + 0.5) / GRID.h) * SIZE.h, y, x % 2 ? -1 : 1);
    }
    geometry.setAttribute('aPlace', place);
    geometry.setAttribute('aCoarse', this.coarse);
    geometry.setAttribute('aFine', this.fine);

    const at = attribute('aPlace', 'vec4') as unknown as Vec4Node;
    const coarse = attribute('aCoarse', 'vec4') as unknown as Vec4Node;
    const fine = attribute('aFine', 'vec4') as unknown as Vec4Node;
    const head = mix(heads[0], heads[1], turn);
    // Turno di OpenGL: sopra la barra il fotogramma nuovo, sotto l'immagine di prima. Turno di DirectX 12: sopra la barra l'immagine, sotto il fotogramma.
    const isPassed = step(at.z.add(0.5), head);
    const isFine = mix(isPassed.oneMinus(), isPassed, turn);
    const pixel = mix(coarse, fine, isFine);
    const wave = at.z.add(1).sub(head).div(WAVE.rows);
    const crest = exp(wave.mul(wave).negate());

    const cell = SIZE.w / GRID.w;
    // I quattro perni di un pixel grande si accostano, e l'aria resta solo attorno a loro.
    const join = vec2(at.w, at.z.mod(2).mul(2).sub(1)).mul(isFine.oneMinus()).mul((cell * PIN.gap) / 2);
    const depth = pixel.w.mul(PIN.push).add(crest.mul(mix(WAVE.push[0], WAVE.push[1], turn)));
    const size = cell * (1 - PIN.gap);
    const p = vec3(at.xy.add(join), depth).add(positionGeometry.mul(vec3(size, size, PIN.long))) as unknown as Vec3Node;

    const n = normalGeometry;
    const isFront = step(0.5, n.z);
    const face = mix(mix(mix(0.3, 0.12, step(n.y, -0.5)), 0.5, step(0.5, n.y)), 1, isFront);
    // La barra di DirectX 12 è una luce lunga quanto la parete, e rischiara i perni che ha intorno.
    const toBar = vec2(heightOf(head as unknown as FloatNode), RAILS[1] - BAR.deep / 2).sub(p.yz) as unknown as Vec2Node;
    const away = length(toBar).add(1e-3);
    const near = away.div(0.2);
    const glow = max(n.y.mul(toBar.x).add(n.z.mul(toBar.y)).div(away), 0).div(near.mul(near).add(1)).mul(turn);
    const [blue, green] = SIDES.map(({ color }) => tint(color)) as [Vec3Node, Vec3Node];
    const lit = pixel.xyz.mul(face).add(green.mul(glow).mul(pixel.xyz.mul(1.7).add(0.16)));
    // OpenGL sta dietro e non si vede: a dire dov'è sono le righe che spinge fuori, del suo colore.
    const isPushed = min(crest.mul(1.15), 1).mul(mix(0.55, 1, isFront)).mul(turn.oneMinus());

    const material = kit.keep(new THREE.MeshBasicNodeMaterial());
    material.positionNode = p;
    material.colorNode = vec4(varying(mix(lit, blue.mul(1.5), isPushed) as unknown as Vec3Node), 1);
    material.mrtNode = kit.motion.changing;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    return mesh;
  }

  private bars(): THREE.Mesh {
    const { kit, turn, heads } = this;
    const list = RAILS.flatMap((z, side): Brick[] => {
      const wide = SIZE.w + BAR.reach * 2;
      // `a`: quanto è accesa. La lastra di mezzo è quella che lavora.
      const plates = [-1, 0, 1].map((k): Brick => ({ at: [0, k * BAR.step, z], size: [wide, BAR.thin, BAR.deep * (k ? 0.8 : 1)], a: k ? 0.32 : 1.5, b: side }));
      const ends = [-1, 1].map((x): Brick => ({ at: [(x * wide) / 2, 0, z], size: [0.03, BAR.step * 3, BAR.deep], a: 0.8, b: side }));
      return [...plates, ...ends];
    });
    const [blue, green] = SIDES.map(({ color }) => tint(color)) as [Vec3Node, Vec3Node];
    return new Bricks(
      kit,
      list,
      ({ normal, a, b, vertex }) => {
        const isMine = b.sub(turn).abs().oneMinus();
        const side = mix(0.55, 1, step(0.5, max(normal.z, normal.x)));
        return {
          color: mix(blue, green, b).add(0.03).mul(mix(0.07, a, isMine)).mul(side) as unknown as Vec3Node,
          offset: vec3(0, heightOf(mix(heads[0], heads[1], vertex.b) as unknown as FloatNode), 0) as unknown as Vec3Node,
        };
      },
      { mrtNode: kit.motion.changing },
    ).mesh;
  }

  /** Un fotogramma nuovo dentro i perni, con un pixel ogni `coarse` perni. */
  private draw(field: THREE.InstancedBufferAttribute, coarse: number): void {
    const { raster, rgb } = this;
    const w = GRID.w / coarse;
    rasterize(raster, w, GRID.h / coarse, { spin: this.spin, pan: 0, jitter: [0.5, 0.5] });
    for (let i = 0; i < field.count; i++) {
      const index = Math.floor(Math.floor(i / GRID.w) / coarse) * w + Math.floor((i % GRID.w) / coarse);
      colorAt(raster, index, 0, rgb);
      field.setXYZW(i, rgb[0]!, rgb[1]!, rgb[2]!, raster.block[index]! < 0 ? 0 : nearness(raster.distance[index]!));
    }
    field.needsUpdate = true;
  }

  update(frame: WorldFrame): void {
    const { turn, heads, kit } = this;
    this.weight = frame.shot('memoria');
    const { turns } = settings();
    if (turns !== this.asked) {
      this.asked = turns;
      if (turns > 0) this.pass();
    }
    if (frame.onTwos && this.weight > 0.6) {
      const idle = heads[1 - turn.value]!;
      idle.value = Math.max(TOP, idle.value - PACE.back);
      if (!this.isHeld && !kit.isCalm) this.step();
    }
    kit.send('--row', Math.round((Math.max(0, heads[turn.value]!.value) / GRID.h) * 20) / 20);
    this.tag();
  }

  private tag(): void {
    const { turn, labels, overlay, kit } = this;
    const { pane } = kit;
    overlay.update();
    const isNew = this.shown !== turn.value;
    this.shown = turn.value;
    if (isNew) change({ turn: turn.value });
    const isNarrow = pane.w < 545;
    const size = isNarrow ? Math.min(0.42, pane.w / 640) : 0.5;
    const count = this.weight > ARRIVED ? 2 : 0;
    for (let i = 0; i < labels.length; i++) {
      const { mesh, print } = labels[i]!;
      if (isNew) print.draw();
      mesh.visible = i < count;
      mesh.scale.setScalar(size);
      // Uno sotto l'altro: la parete, scendendo verso chi guarda, lascia libero proprio quest'angolo.
      mesh.position.set(-pane.w / 2 + INSET + (LABEL / 2) * size, -pane.h / 2 + (isNarrow ? 46 - i * 26 : 56 - i * 33), 0);
    }
  }

  /** Uno scatto della barra di turno; arrivata in fondo si ferma, e tocca all'altra. */
  private step(): void {
    if (this.wait > 0) {
      this.wait -= 1;
      return;
    }
    const head = this.heads[this.turn.value]!;
    head.value = Math.min(GRID.h, head.value + PACE.rows[this.turn.value]!);
    if (head.value === GRID.h) this.pass();
  }

  private pass(): void {
    const { turn, heads, kit } = this;
    this.wait = PACE.pause;
    kit.emit({ type: 'sfx', id: 'plate_slide', gain: 0.22, rate: turn.value ? 0.9 : 1.2 });
    // Il turno passa quando tutta la parete è di un lato solo: nessuno vede cambiare i dati dell'altro.
    if (turn.value === 0) this.draw(this.fine, 1);
    else {
      this.spin -= MILL;
      this.draw(this.coarse, GRID.coarse);
    }
    heads[turn.value]!.value = kit.isCalm ? TOP : GRID.h;
    turn.value = 1 - turn.value;
    heads[turn.value]!.value = this.first;
  }

  reset(): void {
    const { turn, heads } = this;
    this.isHeld = false;
    this.shown = -1;
    this.wait = PACE.pause;
    // Si ricomincia sempre dall'immagine finita, con OpenGL che ne deve scrivere un'altra.
    if (turn.value === 1) {
      this.spin -= MILL;
      this.draw(this.coarse, GRID.coarse);
    }
    turn.value = 0;
    heads[0].value = this.first;
    heads[1].value = TOP;
  }

  over(): WorldTarget | null {
    if (this.weight < 0.9) return null;
    return { id: 'barra', label: `Trascina la barra di ${SIDES[this.turn.value]!.name}`, kind: 'drag-y' };
  }

  down(): boolean {
    if (this.weight < 0.5) return false;
    this.isHeld = true;
    this.carry = 0;
    return true;
  }

  move(_dx: number, dy: number): void {
    if (!this.isHeld) return;
    const head = this.heads[this.turn.value]!;
    this.carry -= dy * DRAG;
    // Un pixel del fotogramma piccolo è alto due righe: OpenGL non può lasciarne mezzo.
    const unit = PACE.rows[this.turn.value]!;
    const steps = Math.trunc(this.carry / unit) * unit;
    if (steps === 0) return;
    this.carry -= steps;
    const before = Math.max(0, head.value);
    head.value = clamp(before + steps, 0, GRID.h);
    if (Math.floor(before / 4) !== Math.floor(head.value / 4)) this.kit.emit({ type: 'sfx', id: 'dial_click', gain: 0.22, rate: 1 + head.value / GRID.h });
  }

  up(_ray: THREE.Raycaster, isTap: boolean): void {
    if (!this.isHeld) return;
    this.isHeld = false;
    this.wait = 0;
    if (!isTap && this.heads[this.turn.value]!.value < GRID.h) return;
    this.pass();
  }
}
