import type * as THREE from 'three/webgpu';
import { CHOICES, renderedAt } from './bench';
import { MODES } from './diorama';
import type { Kit } from './kit';
import { INK, MONO, Print, strip } from './prints';
import { change, choiceNow, choose, settings, type Settings } from './settings';

/**
 * Le due pagine che le mod aggiungono ai menu, attaccate allo schermo davanti al gioco che continua.
 * Minecraft: acceso o spento, modalità, nitidezza. FF7 Remake: sei scelte sotto Risoluzione, nitidezza, Anti-Lag 2.
 */

interface Row {
  label: string;
  /** Il testo a destra; un numero sono tacche, vero o falso un quadretto di scelta. */
  value(now: Settings): string | number | boolean;
  /** Che cosa succede a toccarla. */
  action(now: Settings): string;
  press(now: Settings): Partial<Settings>;
}

export interface PageLayout {
  w: number;
  h: number;
  title: string;
  /** Una riga che si legge e basta, sotto al titolo. */
  fixed?: readonly [label: string, value: string];
  rowHeight: number;
  /** Dove comincia ogni riga, e a che x sta il suo valore. */
  tops: readonly number[];
  valueAt: number;
  rows: readonly Row[];
  note(now: Settings): string;
}

const sharpness: Row = {
  label: 'nitidezza',
  value: (now) => now.sharpness,
  action: () => 'Cambia nitidezza',
  press: (now) => ({ sharpness: (now.sharpness + 1) % 5 }),
};

export const MINECRAFT: PageLayout = {
  w: 720,
  h: 460,
  title: 'FSR 4.1.2',
  rowHeight: 84,
  tops: [92, 188, 284],
  valueAt: 300,
  rows: [
    { label: 'FSR', value: (now) => (now.isOn ? 'acceso' : 'spento'), action: (now) => (now.isOn ? 'Spegni FSR' : 'Accendi FSR'), press: (now) => ({ isOn: !now.isOn }) },
    {
      label: 'modalità',
      value: (now) => (now.isOn ? MODES[now.mode]!.name : '-'),
      action: () => 'Cambia modalità',
      press: (now) => ({ isOn: true, wanted: ((now.wanted ?? now.mode) + 1) % MODES.length }),
    },
    sharpness,
  ],
  note: (now) => `si disegna a ${renderedAt(now.isOn ? now.mode : 0)}`,
};

export const REMAKE: PageLayout = {
  w: 600,
  h: 672,
  title: 'Grafica',
  fixed: ['Risoluzione', '2560x1440'],
  rowHeight: 48,
  tops: [146, 200, 254, 308, 362, 416, 486, 540],
  valueAt: 330,
  rows: [
    ...CHOICES.map(({ mode }, i): Row => ({ label: mode, value: (now) => choiceNow(now) === i, action: () => `Scegli ${mode}`, press: () => choose(i) })),
    sharpness,
    {
      label: 'Anti-Lag 2',
      value: (now) => (now.isLagLow ? 'acceso' : 'spento'),
      action: (now) => (now.isLagLow ? 'Spegni Anti-Lag 2' : 'Accendi Anti-Lag 2'),
      press: (now) => ({ isLagLow: !now.isLagLow }),
    },
  ],
  // Il selettore ci mette qualche scatto: come nel gioco, la scelta non vale subito.
  note: (now) => (now.wanted === null ? `${CHOICES[choiceNow(now)]!.render} -> 2560x1440` : 'si applica'),
};

export class Page {
  readonly mesh: THREE.Mesh;
  private readonly print: Print;
  private shown: Settings | null = null;
  private lit = -1;
  private hovered = -1;

  constructor(
    private readonly kit: Kit,
    private readonly layout: PageLayout,
  ) {
    const { w, h } = layout;
    this.print = new Print(kit, w, h, (ctx) => this.paint(ctx));
    this.mesh = this.print.sheet(kit, w);
  }

  private paint(ctx: CanvasRenderingContext2D): void {
    const { w, h, title, fixed, rows, tops, rowHeight, valueAt, note } = this.layout;
    const now = settings();
    ctx.fillStyle = '#0D1014';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#4A545E';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.font = `44px ${MONO}`;
    ctx.fillStyle = INK.text;
    ctx.fillText(title, 28, 50);
    ctx.font = `33px ${MONO}`;
    if (fixed) {
      ctx.fillStyle = INK.soft;
      ctx.fillText(fixed[0], 42, 114);
      ctx.fillText(fixed[1], valueAt, 114);
    }
    rows.forEach((row, i) => {
      const y = tops[i]!;
      const middle = y + rowHeight / 2;
      const isLit = this.hovered === i;
      const value = row.value(now);
      ctx.fillStyle = isLit ? INK.text : INK.strip;
      ctx.fillRect(20, y, w - 40, rowHeight);
      const ink = isLit ? '#000001' : INK.text;
      if (typeof value === 'boolean') {
        // Una scelta: quadretto pieno se è quella, vuoto se no.
        ctx.fillStyle = isLit ? '#000001' : value ? INK.green : '#6A7580';
        ctx.fillRect(42, middle - 10, 20, 20);
        if (!value) {
          ctx.fillStyle = isLit ? INK.text : INK.strip;
          ctx.fillRect(46, middle - 6, 12, 12);
        }
        ctx.fillStyle = isLit ? ink : value ? INK.green : INK.text;
        ctx.fillText(row.label, 82, middle + 2);
        return;
      }
      ctx.fillStyle = isLit ? ink : INK.soft;
      ctx.fillText(row.label, 42, middle + 2);
      if (typeof value === 'string') {
        ctx.fillStyle = isLit ? ink : value === 'acceso' ? INK.green : INK.text;
        ctx.fillText(value, valueAt, middle + 2);
        return;
      }
      for (let n = 0; n < 4; n++) {
        ctx.fillStyle = n < value ? (isLit ? '#000001' : INK.green) : isLit ? '#9AA4AD' : '#3A444E';
        ctx.fillRect(valueAt + n * 52, middle - rowHeight * 0.19, 40, rowHeight * 0.38);
      }
    });
    strip(ctx, note(now), 20, h - 42, 33, INK.green);
  }

  /** `open` 0-1: la pagina si apre a scatti. `side`: 0 = in mezzo, 1 = contro la scheda. */
  update(open: number, side: number): void {
    const { pane } = this.kit;
    const { w, h } = this.layout;
    const step = Math.round(open * 5) / 5;
    this.mesh.visible = step > 0;
    if (!this.mesh.visible) return;
    if (this.shown !== settings() || this.lit !== this.hovered) {
      this.shown = settings();
      this.lit = this.hovered;
      this.print.draw();
    }
    // In mezzo a ciò che i comandi lasciano libero, o contro la scheda: mai sotto un tasto.
    const size = Math.min(0.62, (pane.w - pane.keys - 32) / w, (pane.h - 24) / h);
    this.mesh.scale.set(size, size * Math.max(0.02, step), 1);
    this.mesh.position.x = side ? Math.max(0, (pane.w - w * size) / 2 - 34) : pane.keys / 2;
    this.mesh.position.y = -pane.low * Math.min(40, (pane.h - h * size) * 0.2);
  }

  /** La riga sotto quel punto del foglio, o -1. */
  rowAt({ x, y }: THREE.Vector2): number {
    const { w, h, tops, rowHeight } = this.layout;
    const { scale, position, visible } = this.mesh;
    if (!visible) return -1;
    const px = (x - position.x) / scale.x + w / 2;
    const py = h / 2 - (y - position.y) / scale.y;
    return px < 20 || px > w - 20 ? -1 : tops.findIndex((top) => py >= top && py < top + rowHeight);
  }

  hover(row: number): void {
    this.hovered = row;
  }

  labelOf(row: number): string {
    return this.layout.rows[row]!.action(settings());
  }

  press(row: number): void {
    change(this.layout.rows[row]!.press(settings()));
    this.kit.emit({ type: 'sfx', id: 'dial_click', gain: 0.6, rate: 1.1 });
  }
}
