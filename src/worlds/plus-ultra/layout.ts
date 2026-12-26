import type * as THREE from 'three/webgpu';
import { Spring } from '../../engine/physics';
import type { Atlas } from './atlas';
import { type Area, easeOutExpo, edges, PANELS, place, type Quad, type Vignette } from './page';
import { FAR, type Press } from './press';

/** Una vignetta sobbalza sul tavolo e torna al suo posto. */
const JOLT = { stiffness: 260, damping: 15 };
/** Secondi tra una vignetta e l'altra quando cadono sulla pagina, e quanto ci mette ognuna. */
const DROP = { gap: 0.04, fall: 0.22 };
const MORPH = 0.3;

interface Seat {
  /** Da dove viene e dove deve stare: otto numeri, x e y dei quattro angoli. */
  from: Float32Array;
  to: Float32Array;
  now: Float32Array;
  x: Spring;
  y: Spring;
  turn: Spring;
}

/** L'impaginato: dove sta ogni vignetta adesso, mentre cade, sobbalza, si allarga o viene tirata fuori dalla fila. */
export class Layout {
  panels: readonly Vignette[] = [];
  raised = -1;
  readonly area: Area = { x: 0, y: 0, w: 1, h: 0.795 };
  private readonly seats: Seat[] = Array.from({ length: PANELS }, () => ({
    from: new Float32Array(8),
    to: new Float32Array(8),
    now: new Float32Array(8),
    x: new Spring(JOLT),
    y: new Spring(JOLT),
    turn: new Spring(JOLT),
  }));
  private readonly lines = new Float32Array(12);
  /** Secondi da quando le vignette hanno cominciato a cadere, e da quando cambiano forma. */
  private landed = 9;
  private morphed = 9;
  private isMoving = true;

  constructor(
    private readonly press: Press['values'],
    private readonly boxes: readonly THREE.Vector4[],
    private readonly atlas: Atlas,
    private readonly isCalm: boolean,
  ) {}

  /** Una tavola nuova. `delay` in secondi prima che cadano le vignette; senza, sono già stampate al loro posto. */
  open(panels: readonly Vignette[], delay: number | null): void {
    this.panels = panels;
    this.raised = -1;
    this.press.raised.value = -1;
    this.landed = delay === null || this.isCalm ? 9 : -delay;
    this.morphed = 9;
    for (const { x, y, turn } of this.seats) {
      x.snap(0);
      y.snap(0);
      turn.snap(0);
    }
    this.measure();
    this.atlas.arrange(panels.map(({ view }) => view));
  }

  /** Lo spazio della tavola è cambiato: ogni vignetta va dritta al suo posto. */
  measure(): void {
    this.panels.forEach(({ quad }, i) => {
      const { from, to } = this.seats[i]!;
      place(i === this.raised ? this.lifted(quad) : quad, this.area, to);
      from.set(to);
    });
    this.isMoving = true;
  }

  /** Le stesse vignette con un altro taglio: ci arrivano deformandosi. */
  morph(panels: readonly Vignette[]): void {
    if (panels === this.panels) return;
    this.panels = panels;
    this.aim();
  }

  /** Tira fuori dalla fila una vignetta: si raddrizza e si ingrandisce. -1 = tutte a posto. */
  raise(index: number): void {
    if (index === this.raised) return;
    if (index >= 0) this.press.raised.value = index;
    this.raised = index;
    this.aim();
  }

  private aim(): void {
    this.panels.forEach(({ quad }, i) => {
      const { from, to, now } = this.seats[i]!;
      from.set(now);
      place(i === this.raised ? this.lifted(quad) : quad, this.area, to);
    });
    this.morphed = this.isCalm ? 9 : 0;
    this.isMoving = true;
  }

  /** La sagoma di una vignetta raddrizzata: un rettangolo quasi doppio, tutto dentro la tavola. */
  private lifted(quad: Quad): Quad {
    const us = quad.map(([u]) => Math.min(0.985, Math.max(0.02, u)));
    const vs = quad.map(([, v]) => Math.min(0.78, Math.max(0.02, v)));
    const [left, right, top, bottom] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const w = Math.min(0.62, Math.max(0.42, (right - left) * 1.6));
    const h = Math.min(0.6, Math.max(0.4, (bottom - top) * 1.5));
    const cx = Math.min(0.98 - w / 2, Math.max(0.025 + w / 2, (left + right) / 2));
    const cy = Math.min(0.775 - h / 2, Math.max(0.09 + h / 2, (top + bottom) / 2));
    return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  }

  /** Un colpo in un punto della pagina: ogni vignetta scappa da lì, le vicine di più. */
  kick(x: number, y: number, power: number): void {
    this.panels.forEach((_, i) => {
      const { now, x: sx, y: sy, turn } = this.seats[i]!;
      const cx = (now[0]! + now[2]! + now[4]! + now[6]!) / 4;
      const cy = (now[1]! + now[3]! + now[5]! + now[7]!) / 4;
      const [dx, dy] = [cx - x, cy - y];
      const far = Math.hypot(dx, dy) || 1;
      const push = (power * 0.55) / (0.35 + far * 1.6);
      sx.kick((dx / far) * push);
      sy.kick((dy / far) * push + push * 0.2);
      turn.kick((i % 2 === 0 ? 1 : -1) * push * 0.55);
    });
    this.isMoving = true;
  }

  /** La vignetta più in alto sotto un punto della pagina, -1 se è carta. */
  at(x: number, y: number): number {
    let best = -1;
    let depth = 0;
    for (let i = 0; i < this.panels.length; i++) {
      let inside = FAR;
      for (let e = 0; e < 4; e++) {
        const edge = this.press.edges[i * 4 + e]!;
        inside = Math.min(inside, edge.x * x + edge.y * y - edge.z);
      }
      if (i === this.raised && inside > 0) return i;
      if (inside > depth) [best, depth] = [i, inside];
    }
    return best;
  }

  step(dt: number): void {
    if (!this.isMoving) return;
    this.landed += dt;
    this.morphed += dt;
    let isStill = this.landed > DROP.gap * PANELS + DROP.fall && this.morphed > MORPH;
    const bend = easeOutExpo(Math.min(1, this.morphed / MORPH));
    for (let i = 0; i < PANELS; i++) {
      const panel = this.panels[i];
      const t = panel ? easeOutExpo(Math.min(1, Math.max(0, (this.landed - i * DROP.gap) / DROP.fall))) : 0;
      if (!panel || t === 0) {
        for (let e = 0; e < 4; e++) this.press.edges[i * 4 + e]!.set(0, 0, FAR);
        continue;
      }
      const { from, to, now, x, y, turn } = this.seats[i]!;
      const [dx, dy, spin] = [x.step(dt), y.step(dt), turn.step(dt)];
      isStill &&= x.settled && y.settled && turn.settled;
      for (let k = 0; k < 8; k++) now[k] = from[k]! + (to[k]! - from[k]!) * bend;
      this.write(i, now, 1 + (1 - t) * 0.45, dx, dy, spin);
      if (panel.isHidden) this.press.edges[i * 4]!.set(0, 0, FAR);
      this.press.looks[i]!.set(panel.tone, panel.lines, panel.spot, i * 40);
      this.press.moods[i]!.set(panel.draft ?? 0, panel.view ? 1 : 0, panel.slip ?? 0);
    }
    if (this.raised < 0 && this.morphed > MORPH) this.press.raised.value = -1;
    if (isStill) this.isMoving = false;
    this.atlas.isStale = true;
  }

  /** Scrive il riquadro che la camera della vignetta deve riempire e le sue quattro rette. */
  private readonly quad = new Float32Array(8);
  private write(i: number, corners: Float32Array, size: number, dx: number, dy: number, spin: number): void {
    const minX = Math.max(this.area.x, Math.min(corners[0]!, corners[6]!));
    const maxX = Math.max(corners[2]!, corners[4]!);
    const minY = Math.max(0, Math.min(corners[1]!, corners[3]!));
    const maxY = Math.max(corners[5]!, corners[7]!);
    const [cx, cy] = [(minX + maxX) / 2, (minY + maxY) / 2];
    const [c, s] = [Math.cos(spin) * size, Math.sin(spin) * size];
    for (let k = 0; k < 4; k++) {
      const [ox, oy] = [corners[k * 2]! - cx, corners[k * 2 + 1]! - cy];
      this.quad[k * 2] = cx + ox * c - oy * s + dx;
      this.quad[k * 2 + 1] = cy + ox * s + oy * c + dy;
    }
    edges(this.quad, this.lines);
    for (let e = 0; e < 4; e++) this.press.edges[i * 4 + e]!.set(this.lines[e * 3]!, this.lines[e * 3 + 1]!, this.lines[e * 3 + 2]!);
    this.boxes[i]!.set(cx + dx, cy + dy, (maxX - minX) * size, (maxY - minY) * size);
  }
}
