import * as THREE from 'three/webgpu';
import { circlePoints, extrude } from '../../../engine/artifacts/kit';
import { clamp, Spring } from '../../../engine/physics';
import type { WorldTarget } from '../../../engine/worlds/types';
import { FLOOR } from '../page';
import { SLANT } from '../powers';
import { Block } from '../solids';
import { type Backstage, type SetFrame, type StageSet, type Touch } from './set';

/**
 * L'interfaccia: un pannello della mod smontato nei fogli con cui il suo renderer lo dipinge, dal fondo al davanti: ombra rigida,
 * bordo d'inchiostro, faccia, retino a puntini, indicatore. Si aprono e si chiudono a fisarmonica con la mano.
 */
const [W, H] = [4.3, 2.5];
const LEAF = { stiffness: 130, damping: 14 };
const AT = [-3.6, 0.45, -2.3] as const;
const SIZE = 1.32;
/** Distanza tra un foglio e l'altro quando sono aperti. */
const GAP = 0.78;
/** Quale parola della scheda indica quale foglio; `gradi` indica l'arco dell'inclinazione. */
const CUES = ['ombra', 'bordo', 'faccia', 'retino'] as const;

const slanted = (x: number, y: number, w: number, h: number): [number, number][] => [
  [x - (h / 2) * SLANT, y - h / 2],
  [x + w - (h / 2) * SLANT, y - h / 2],
  [x + w + (h / 2) * SLANT, y + h / 2],
  [x + (h / 2) * SLANT, y + h / 2],
];

export class Layers implements StageSet {
  readonly group = new THREE.Group();
  private readonly sheets: { mesh: THREE.Mesh; z: Spring; push: Spring }[];
  private readonly arc: THREE.Mesh;
  private readonly swing = new Spring({ stiffness: 160, damping: 12 });
  /** Quanto sono aperti i fogli, 0-1.4. */
  private spread = 0;
  private isMine = false;
  private lastCue: string | null = null;
  private readonly plane = new THREE.Plane();
  private readonly point = new THREE.Vector3();

  constructor(private readonly back: Backstage) {
    const { props } = back.inks;
    const full = slanted(-W / 2, 0, W, H);
    const inset = (k: number): [number, number][] => slanted(-W / 2 + k, 0, W - k * 2, H - k * 2);
    const shadow = new Block().add(extrude(full, 0.05, 0), 'rubber', { at: [0.2, -0.2, 0] });
    const border = new Block().add(extrude(full, 0.09, 0.01, [inset(0.13)]), 'rubber');
    const face = new Block().add(extrude(inset(0.06), 0.04, 0), 'chalk');
    // Il retino si dirada verso l'alto, come nella mod: puntini veri, uno per uno.
    const dots = new Block();
    const step = 0.215;
    for (let row = 0; row < 10; row++) {
      for (let column = 0; column < 21; column++) {
        const x = -W / 2 + 0.24 + column * step * 0.93 + (row % 2) * step * 0.46;
        const y = -H / 2 + 0.24 + row * step;
        const r = 0.09 * (1 - row / 11.5);
        if (x < W / 2 - 0.22) dots.add(extrude(circlePoints(r, 9), 0.03, 0), 'rubber', { at: [x + y * SLANT, y, 0] });
      }
    }
    // Davanti a tutto l'indicatore: una barra a segmenti con il filo del potere a sinistra.
    const gauge = new Block()
      .add(extrude(slanted(-W / 2 + 0.2, 0, 0.17, H - 0.5), 0.06, 0), 'accent')
      .add(extrude(slanted(-W / 2 + 0.75, -0.42, W - 1.2, 0.62), 0.08, 0.01), 'rubber');
    for (let i = 0; i < 8; i++) gauge.add(extrude(slanted(-W / 2 + 0.86 + i * 0.36, -0.42, 0.3, 0.4), 0.1, 0), i < 5 ? 'accent' : 'chalk', { at: [0, 0, 0.03] });
    gauge.add(extrude(slanted(-W / 2 + 0.9, 0.42, 1.7, 0.3), 0.06, 0), 'rubber').add(extrude(slanted(-W / 2 + 0.9, 0.84, 0.95, 0.17), 0.06, 0), 'rubber');
    this.sheets = [shadow, border, face, dots, gauge].map((block) => ({ mesh: block.mesh(props), z: new Spring(LEAF), push: new Spring(LEAF) }));

    // L'arco dei dodici gradi, con le sue due aste: una dritta e una inclinata.
    const lean = Math.atan(SLANT);
    const tall = 3.7;
    const sweep: [number, number][] = [];
    for (let i = 0; i <= 10; i++) sweep.push([Math.sin((lean * i) / 10) * 3.1, Math.cos((lean * i) / 10) * 3.1]);
    const fan: [number, number][] = [...sweep, ...sweep.map(([x, y]) => [x * 0.93, y * 0.93] as [number, number]).reverse()];
    this.arc = new Block()
      .add(new THREE.BoxGeometry(0.035, tall, 0.035), 'rubber', { at: [0, tall / 2, 0] })
      .add(new THREE.BoxGeometry(0.06, tall, 0.06), 'rubber', { at: [Math.sin(lean) * (tall / 2), Math.cos(lean) * (tall / 2), 0], rot: [0, 0, -lean] })
      .add(extrude(fan, 0.05, 0), 'accent')
      .mesh(props);
    this.group.add(...this.sheets.map(({ mesh }) => mesh), this.arc);
    this.group.position.set(...AT);
    this.group.scale.setScalar(SIZE);
  }

  open(): void {
    this.spread = 0;
    this.isMine = false;
    this.lastCue = null;
    this.swing.snap(0);
    for (const { mesh, z, push } of this.sheets) {
      z.snap(0);
      push.snap(0);
      mesh.userData.dyed = 0;
    }
  }

  close(): void {
    this.isMine = false;
  }

  private toggle(): void {
    this.spread = this.spread > 0.5 ? 0 : 1;
    this.back.emit({ type: 'sfx', id: this.spread > 0.5 ? 'explode_open' : 'explode_close', gain: 0.45, rate: 1.1 });
  }

  step({ dt, since, cue, isCalm }: SetFrame): void {
    if (!this.isMine && this.spread === 0 && (isCalm || since > 0.55)) this.toggle();
    const lit = CUES.indexOf(cue as (typeof CUES)[number]);
    if (cue !== this.lastCue) {
      this.lastCue = cue;
      // Una parola che indica un foglio lo deve far vedere: se erano chiusi si aprono.
      if (lit >= 0 && this.spread < 0.5) this.spread = 1;
      if (cue === 'gradi') this.swing.kick(3.2);
      this.sheets.forEach(({ mesh }, i) => {
        mesh.userData.dyed = i === lit ? 1 : 0;
      });
    }
    this.sheets.forEach(({ mesh, z, push }, i) => {
      z.target = i * (0.05 + GAP * this.spread);
      push.target = i === lit ? 0.4 : 0;
      if (isCalm) {
        z.snap(z.target);
        push.snap(push.target);
      }
      const out = push.step(dt);
      mesh.position.set(0, out * 0.5, z.step(dt) + out);
    });
    this.arc.position.set(-W / 2 - 0.42, -H / 2 - 0.8, this.sheets[4]!.mesh.position.z);
    this.arc.rotation.z = isCalm ? 0 : this.swing.step(dt) * 0.12;
    // Il numero sta sotto al vertice dell'arco e lo segue quando i fogli si aprono.
    const { camera, layout, stamp } = this.back;
    const { x, y, w, h } = layout.area;
    this.arc.getWorldPosition(this.point).project(camera);
    const u = ((this.point.x * 0.5 + 0.5) * camera.aspect - x) / w;
    const v = ((0.5 - this.point.y * 0.5 - y) / h) * FLOOR;
    stamp(0, 'gradi', Math.max(0.1, u - 0.01), Math.min(0.71, v + 0.045), w / h < 1.2 ? 0.18 : 0.14, -0.08);
  }

  /** I fogli sbattono uno contro l'altro, quelli davanti di più. */
  jolt(power: number): void {
    this.sheets.forEach(({ z }, i) => z.kick(-power * i * 2.6));
    this.swing.kick(power * 5);
  }

  /** Vero se il raggio passa per lo spazio occupato dai fogli. */
  private hits({ ray }: Touch): boolean {
    const front = this.sheets[4]!.mesh.position.z;
    for (const z of [front, front / 2, 0]) {
      this.plane.set(this.point.set(0, 0, 1), -(AT[2] + z * SIZE));
      if (!ray.ray.intersectPlane(this.plane, this.point)) continue;
      const [x, y] = [(this.point.x - AT[0]) / SIZE, (this.point.y - AT[1]) / SIZE];
      if (Math.abs(y) < H / 2 + 0.1 && Math.abs(x - y * SLANT) < W / 2 + 0.1) return true;
    }
    return false;
  }

  over(touch: Touch): WorldTarget | null {
    return this.hits(touch) ? { id: 'fogli', label: this.spread > 0.5 ? 'Chiudi i fogli del pannello' : 'Apri i fogli del pannello', kind: 'press' } : null;
  }

  grab(touch: Touch): boolean {
    return this.hits(touch);
  }

  drag(dx: number, dy: number): void {
    this.isMine = true;
    // Il foglio davanti segue la mano lungo la fila, nella direzione in cui la si vede da qui.
    const { camera } = this.back;
    const { x, y } = this.point.set(...AT).project(camera);
    this.point.set(AT[0], AT[1], AT[2] + 1).project(camera);
    const [ax, ay] = [((this.point.x - x) * camera.aspect) / 2, (this.point.y - y) / 2];
    const before = Math.round(this.spread * 6);
    this.spread = clamp(this.spread + (dx * ax + dy * ay) / (ax * ax + ay * ay) / (4 * GAP * SIZE), 0, 1.4);
    if (Math.round(this.spread * 6) !== before) this.back.emit({ type: 'sfx', id: 'paper_slide', gain: 0.4, rate: 0.9 + this.spread * 0.4 });
  }

  drop(isTap: boolean): void {
    this.isMine = true;
    if (isTap) this.toggle();
  }

  dispose(): void {
    for (const { mesh } of this.sheets) mesh.geometry.dispose();
    this.arc.geometry.dispose();
  }
}
