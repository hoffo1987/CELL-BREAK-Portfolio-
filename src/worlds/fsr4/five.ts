import * as THREE from 'three/webgpu';
import { abs, exp, mix, step, uniform, uniformArray, vec3 } from 'three/tsl';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node, WorldFrame, WorldTarget } from '../../engine/worlds/types';
import { nameOf } from './bench';
import { type Brick, Bricks } from './bricks';
import { ASPECT, colorAt, createRaster, MODES, nearness, rasterize } from './diorama';
import { ARRIVED, glide, type Kit, type Place, type Take } from './kit';
import { Overlay } from './overlay';
import { eyeOf, REST_TAN } from './pose';
import { INK, Print, strip, widthOf } from './prints';
import { change, settings } from './settings';

/**
 * Cinque modalità: un'immagine sola, da cima a fondo dello schermo, tagliata in cinque stendardi, ognuno fatto con i pixel della sua modalità.
 * Stanno a distanze diverse e combaciano solo dal punto in cui la camera si ferma: chi si sposta rompe l'immagine.
 */

const AT = new THREE.Vector3(26, 3, 0);
/** L'immagine, in unità mondo: più alta che larga, perché sia lei a riempire il posto accanto alla scheda. */
const SIZE = { w: 3.72, h: 5.03 };
/** Aria fra uno stendardo e l'altro. */
const SLIT = 0.03;
/** Quanti pixel è alta a piena risoluzione, e da che punto della scena larga comincia il ritaglio: il mulino sta a cavallo di tre stendardi. */
const CUT = { rows: 160, from: 0.055, wide: SIZE.w / SIZE.h / ASPECT };
/** Quanto sporge verso chi guarda ciò che nella scena è vicino. */
const RELIEF = 0.4;
/** Quante volte più lontano di quanto sembra è ogni stendardo. I vicini stanno a distanze diverse, così il taglio si vede appena ci si muove. */
const FAR = [0.78, 1.3, 0.9, 1.55, 1.08] as const;
const LOOK = { gain: 1.6, yaw: 0.5, tilt: 0.24 };
/** Lasciata, la camera torna dove l'immagine è una sola. */
const HOME = { stiffness: 62, damping: 13 };
/** Lo stendardo scelto si ricompone dall'alto in basso: quante righe spinge fuori, di quanto, e in quanti secondi. */
const SWEEP = { thick: 0.2, push: 0.34, seconds: 0.6 };
/** Un cartellino, in pixel della sua stampa. Un nome più lungo di così va a capo. */
const LABEL = { w: 256, h: 152, letters: 11 };

/** Un mattoncino per ogni pixel di ogni stendardo, tutti dallo stesso istante della stessa scena. */
function pixels(): Brick[] {
  const rgb = new Float64Array(3);
  const each = SIZE.w / 5;
  return MODES.flatMap(({ ratio }, i) => {
    const h = Math.round(CUT.rows / ratio);
    const w = Math.round((h * each) / SIZE.h);
    const raster = createRaster(w * h);
    rasterize(raster, w, h, { spin: 0.24, pan: 0, jitter: [0.5, 0.5], slice: [CUT.from + (CUT.wide * i) / 5, CUT.wide / 5] });
    const cell = [(each - SLIT) / w, SIZE.h / h] as const;
    return Array.from({ length: w * h }, (_, index): Brick => {
      colorAt(raster, index, 0, rgb);
      const near = raster.block[index]! < 0 ? 0 : nearness(raster.distance[index]!);
      const deep = 0.05 + near * RELIEF;
      return {
        at: [(i / 5 - 0.5) * SIZE.w + SLIT / 2 + ((index % w) + 0.5) * cell[0], SIZE.h / 2 - (Math.floor(index / w) + 0.5) * cell[1], deep / 2],
        size: [cell[0], cell[1], deep],
        tint: [rgb[0]!, rgb[1]!, rgb[2]!],
        a: FAR[i]!,
        b: i,
      };
    });
  });
}

export class Five implements Place {
  readonly group = new THREE.Group();
  readonly takes: Record<'cinque', Take>;
  /** Il punto di vista da cui l'immagine torna intera, nello spazio del posto. */
  private readonly eye = uniform(new THREE.Vector3(0, 0, 7));
  private readonly lights = [1, 1, 1, 1, 1];
  private readonly light = uniformArray(this.lights, 'float');
  /** Lo stendardo appena scelto, e a che altezza è arrivata la riga che lo ricompone. */
  private readonly picked = uniform(-1);
  private readonly sweep = uniform(SIZE.h);
  private readonly labels: { mesh: THREE.Mesh; print: Print }[];
  private readonly overlay: Overlay;
  private readonly yaw = new Spring(HOME);
  private readonly tilt = new Spring(HOME);
  private readonly plain: Take;
  private readonly spot = new THREE.Vector3();
  private hovered = -1;
  private pressed = -1;
  private isHeld = false;
  private weight = 0;
  private since = Infinity;
  /** Il centro dell'immagine sullo schermo, dall'angolo in alto a sinistra, e quanti pixel è lunga un'unità. */
  private readonly spread = { x: 0, y: 0, zoom: 1 };
  private readonly shown = { mode: -1, hovered: -1, isNarrow: false, isOn: true };

  constructor(private readonly kit: Kit) {
    const { eye, light, picked, sweep, yaw, tilt } = this;
    const posts = new Bricks(kit, pixels(), ({ tint, normal, b, vertex }) => {
      const front = step(0.5, normal.z);
      // Le righe che si stanno rifacendo escono dallo stendardo, tutte dello stesso colore: quello di ciò che è pronto.
      const crest = exp(vertex.at.y.sub(sweep).div(SWEEP.thick).pow(2).negate()).mul(step(abs(vertex.b.sub(picked)), 0.5));
      // Un'omotetia attorno all'occhio: da lì non cambia niente, da qualunque altro posto ogni stendardo sta per conto suo.
      const apart = vertex.at.sub(eye).mul(vertex.a.sub(1));
      return {
        color: tint.mul(mix(0.3, 1.06, front)).mul(light.element(b.add(0.5).toInt()) as unknown as FloatNode) as unknown as Vec3Node,
        scale: vec3(0.92, 0.92, 1) as unknown as Vec3Node,
        offset: apart.add(vec3(0, 0, crest.mul(vertex.a).mul(SWEEP.push))) as unknown as Vec3Node,
      };
    });
    this.overlay = new Overlay(kit);
    this.labels = MODES.map(({ name }, i) => {
      const print = new Print(kit, LABEL.w, LABEL.h, (ctx) => {
        const isHere = settings().isOn && settings().mode === i;
        const isLit = this.hovered === i;
        const ink = isLit ? '#000001' : isHere ? INK.green : INK.text;
        const back = isLit ? INK.text : INK.strip;
        // Sul telefono i nomi non si leggerebbero: lì li dice la scheda, e qui resta solo il rapporto, più grande.
        if (this.shown.isNarrow) {
          strip(ctx, nameOf(i), (LABEL.w - widthOf(ctx, nameOf(i), 66)) / 2, LABEL.h - 40, 66, ink, back);
          return;
        }
        const rows = name.length > LABEL.letters ? name.split(' ') : [name];
        const top = LABEL.h - rows.length * 41;
        strip(ctx, nameOf(i), 0, top - 34, 55, ink, back);
        rows.forEach((row, k) => strip(ctx, row, 0, top + 21 + k * 41, 33, isHere || isLit ? ink : INK.soft, back));
      });
      const mesh = print.sheet(kit, LABEL.w);
      mesh.geometry.translate(0, LABEL.h / 2, 0);
      return { print, mesh };
    });
    posts.mesh.position.copy(AT);
    this.overlay.group.add(...this.labels.map(({ mesh }) => mesh));
    this.group.add(posts.mesh, this.overlay.group);

    const { pane } = kit;
    const look: [number, number, number] = [AT.x, AT.y, AT.z];
    const spread = (): typeof this.spread => this.fill();
    this.plain = {
      get look() {
        const { zoom, x, y } = spread();
        look[0] = AT.x + (pane.left + pane.w / 2 - x) / zoom;
        look[1] = AT.y + (y - pane.top - pane.h / 2) / zoom;
        return look;
      },
      get distance() {
        return pane.screen.h / 2 / REST_TAN / spread().zoom / kit.base;
      },
      orbit: 0,
      elevation: 0,
      fov: 38,
      window: [6, 14],
      isSquare: true,
    };
    const { plain } = this;
    this.takes = {
      cinque: {
        window: plain.window,
        isSquare: true,
        fov: 38,
        get look() {
          return plain.look;
        },
        get distance() {
          return plain.distance;
        },
        get orbit() {
          return yaw.value;
        },
        get elevation() {
          return tilt.value;
        },
      },
    };
  }

  /** L'immagine va dal bordo dello schermo alla scheda; ciò che avanza in altezza esce sotto, e appena sopra. */
  private fill(): typeof this.spread {
    const { spread, kit } = this;
    const { left, w, screen } = kit.pane;
    const isWide = screen.w > screen.h;
    // Con la scheda di fianco resta una striscia nera prima di lei; con la scheda sotto si esce di poco da tutti e due i lati.
    const span = isWide ? left + w * 0.965 : screen.w + 8;
    spread.zoom = span / SIZE.w;
    const tall = SIZE.h * spread.zoom;
    spread.x = isWide ? span / 2 : screen.w / 2;
    spread.y = tall / 2 - Math.min(tall * 0.045, Math.max(0, tall - screen.h) / 2);
    return spread;
  }

  update(frame: WorldFrame): void {
    const { eye, kit, shown } = this;
    this.weight = frame.shot('cinque');
    glide(this.yaw, frame.dt, kit.isCalm);
    glide(this.tilt, frame.dt, kit.isCalm);
    eyeOf(kit, this.plain, eye.value).sub(AT);
    this.overlay.update();

    const { mode, isOn } = settings();
    if (mode !== shown.mode && shown.mode >= 0 && !kit.isCalm) {
      this.picked.value = mode;
      this.since = 0;
    }
    this.since += frame.dt;
    // A scatti, dodici al secondo, come il resto.
    const done = Math.floor(this.since * 12) / 12 / SWEEP.seconds;
    this.sweep.value = SIZE.h * (0.5 - done);
    if (done > 1.2) this.picked.value = -1;

    const isNarrow = kit.pane.w < 500;
    const isNew = mode !== shown.mode || this.hovered !== shown.hovered || isNarrow !== shown.isNarrow || isOn !== shown.isOn;
    shown.mode = mode;
    shown.hovered = this.hovered;
    shown.isNarrow = isNarrow;
    shown.isOn = isOn;
    // La indica la mano sullo stendardo, o la riga della scheda.
    const named = this.hovered >= 0 ? this.hovered : kit.cued;
    for (let i = 0; i < 5; i++) {
      if (isNew) this.labels[i]!.print.draw();
      const goal = named >= 0 && named !== i ? 0.42 : 1;
      const now = this.lights[i]!;
      this.lights[i] = now + Math.sign(goal - now) * Math.min(Math.abs(goal - now), frame.dt * 5);
    }
    this.tag();
  }

  /** I cartellini: in fondo allo spazio libero, ognuno sotto il suo stendardo anche quando l'immagine è rotta. */
  private tag(): void {
    const { spot, eye, labels, kit } = this;
    const { pane, camera } = kit;
    // Arrivano uno alla volta, quando l'immagine è già intera.
    const count = Math.floor(clamp((this.weight - ARRIVED) / 0.02, 0, 1) * 5);
    const size = ((SIZE.w / 5) * this.spread.zoom * 0.88) / LABEL.w;
    for (let i = 0; i < labels.length; i++) {
      const { mesh } = labels[i]!;
      mesh.visible = i < count;
      if (!mesh.visible) continue;
      spot.set((i / 5 - 0.4) * SIZE.w, 0, 0).sub(eye.value).multiplyScalar(FAR[i]!).add(eye.value).add(AT).project(camera);
      // Il cartellino di chi sta davanti copre quello di chi sta dietro, come gli stendardi.
      mesh.position.set(((spot.x + 1) * pane.screen.w) / 2 - pane.left - pane.w / 2, -pane.h / 2 + 4, 2 / FAR[i]!);
      mesh.scale.setScalar(size);
    }
  }

  reset(): void {
    this.yaw.snap(0);
    this.tilt.snap(0);
    this.isHeld = false;
    this.hovered = -1;
    this.shown.mode = -1;
    this.since = Infinity;
    this.picked.value = -1;
  }

  /** Lo stendardo sotto il raggio, o -1: dal punto giusto basta il piano dell'immagine. */
  private find({ ray }: THREE.Raycaster): number {
    const { origin, direction } = ray;
    const x = (origin.x + (direction.x * (AT.z - origin.z)) / direction.z - AT.x) / SIZE.w + 0.5;
    return x >= 0 && x < 1 ? Math.floor(x * 5) : -1;
  }

  over(ray: THREE.Raycaster): WorldTarget | null {
    this.hovered = this.weight > 0.9 ? this.find(ray) : -1;
    return this.hovered < 0 ? null : { id: `modalita-${this.hovered}`, label: `Usa ${nameOf(this.hovered)}` };
  }

  out(): void {
    this.hovered = -1;
  }

  down(ray: THREE.Raycaster): boolean {
    if (this.weight < 0.5) return false;
    this.pressed = this.weight > 0.9 ? this.find(ray) : -1;
    this.isHeld = true;
    return true;
  }

  move(dx: number, dy: number): void {
    if (!this.isHeld) return;
    this.hovered = -1;
    this.yaw.target = clamp(this.yaw.target - dx * LOOK.gain, -LOOK.yaw, LOOK.yaw);
    this.tilt.target = clamp(this.tilt.target - dy * LOOK.gain, -LOOK.tilt, LOOK.tilt);
  }

  up(_ray: THREE.Raycaster, isTap: boolean): void {
    if (!this.isHeld) return;
    this.isHeld = false;
    this.yaw.target = 0;
    this.tilt.target = 0;
    if (isTap && this.pressed >= 0) change({ wanted: this.pressed, isOn: true });
  }
}
