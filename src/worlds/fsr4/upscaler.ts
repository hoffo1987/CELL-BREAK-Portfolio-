import { BLOCKS, colorAt, createRaster, JITTER, MODES, motionAt, nearness, OUTPUT, rasterize, renderSize } from './diorama.ts';

/**
 * Il principio del progetto, in piccolo e per davvero: la scena si disegna su pochi pixel, ogni volta con il campione spostato,
 * e l'immagine grande si ricompone riportando la storia al posto giusto con i vettori di movimento.
 * Non è FSR 4, che usa una rete neurale su DirectX 12: è la parte che si può spiegare a occhio.
 */

/** Spostamento della camera a ogni passo: la deriva lenta a riposo e la corsa con la leva tirata. */
const DRIFT = 0.005;
const RUN = 0.062;
const REACH = { idle: 0.3, run: 1.05 };
const SPIN = 0.018;
/** La nitidezza predefinita della mod di Minecraft. */
const SHARPNESS = 0.2;

const toByte = Uint8ClampedArray.from({ length: 4096 }, (_, i) => (i / 4095) ** (1 / 2.2) * 255);
/** Da luce lineare a byte, con una spalla morbida per le luci accese. */
const byte = (v: number): number => {
  const soft = (v > 0.6 ? v / (1 + (v - 0.6) * 0.55) : v) * 4095;
  return toByte[soft > 0 ? (soft < 4095 ? soft | 0 : 4095) : 0]!;
};

export class Upscaler {
  /** Indice in `MODES`. */
  mode = 1;
  /** Campioni raccolti da quando l'immagine è ripartita. */
  samples = 0;
  /** Cresce a ogni fotogramma da mostrare: chi copia i dati altrove guarda se è cambiato. */
  revision = 0;
  /** Fase della sequenza di jitter, 0..phases-1. */
  phase = 0;
  isRunning = false;
  /** Quanto si vede il fantasma, 0-1: lo disegna chi mostra l'uscita. */
  ghost = 0;
  /** Nessuno guarda le lastre: il tempo passa ma non si disegna niente, e l'immagine riparte da capo quando si torna. */
  isAsleep = false;
  w = 0;
  h = 0;
  /** Fotogrammi piccoli, `w` per `h`, in RGBA: colore, vicinanza, falsi colori. */
  readonly color = new Uint8ClampedArray(OUTPUT.w * OUTPUT.h * 4);
  readonly depth = new Uint8ClampedArray(OUTPUT.w * OUTPUT.h * 4);
  readonly motion = new Uint8ClampedArray(OUTPUT.w * OUTPUT.h * 4);
  /** Vettori in pixel dell'uscita, due numeri per pixel piccolo. */
  readonly vectors = new Float32Array(OUTPUT.w * OUTPUT.h * 2);
  /** L'immagine ricomposta. */
  readonly output = new Uint8ClampedArray(OUTPUT.w * OUTPUT.h * 4);

  private readonly raster = createRaster(OUTPUT.w * OUTPUT.h);
  private readonly linear = new Float32Array(OUTPUT.w * OUTPUT.h * 3);
  /** Minimo e massimo dei nove campioni attorno, e dove servono: vicino alle pale, o ovunque se la camera corre. */
  private readonly bounds = new Float32Array(OUTPUT.w * OUTPUT.h * 6);
  private readonly isUnsure = new Uint8Array(OUTPUT.w * OUTPUT.h);
  /** Colore medio e peso raccolto, per pixel dell'uscita. */
  private history = new Float32Array(OUTPUT.w * OUTPUT.h * 4);
  private next = new Float32Array(OUTPUT.w * OUTPUT.h * 4);
  private readonly columns = new Uint16Array(OUTPUT.w);
  private readonly across = new Float64Array(OUTPUT.w);
  private pan = 0;
  private spin = 0;
  private heading: 1 | -1 = 1;
  private readonly rgb = new Float64Array(3);
  private readonly vector = new Float64Array(2);
  private readonly shot = { spin: 0, pan: 0, jitter: [0.5, 0.5] as [number, number] };

  constructor() {
    // L'uscita è sempre piena: la quarta componente non si riscrive più.
    this.output.fill(255);
    this.settle();
  }

  /** Angolo delle pale, in radianti. */
  get angle(): number {
    return this.spin;
  }

  /** Di quanto la camera si è spostata di lato. */
  get offset(): number {
    return this.pan;
  }

  /** Vettore, in pixel dell'uscita, che satura i falsi colori: segue la velocità della camera, così si leggono sempre. */
  get fullScale(): number {
    return this.isRunning ? 3.2 : 0.24;
  }

  get phases(): number {
    return MODES[this.mode]!.phases;
  }

  setMode(mode: number): void {
    this.mode = mode;
    this.samples = 0;
    this.phase = 0;
  }

  /** Sposta la camera di un tratto, senza passare per i fotogrammi in mezzo. */
  jump(): void {
    if (Math.abs(this.pan) > REACH.run * 0.6) this.heading = this.heading === 1 ? -1 : 1;
    this.pan += this.heading * 0.35;
    this.samples = 0;
  }

  /**
   * Raccoglie a scena ferma le fasi che mancano, al massimo `most` per volta: vero quando l'immagine è completa.
   * Serve all'avvio e a chi ha chiesto meno movimento.
   */
  settle(most = Infinity): boolean {
    if (this.isAsleep) return false;
    for (let i = 0; i < most && this.samples < this.phases; i++) this.step(true);
    if (this.samples < this.phases) return false;
    // I vettori restano quelli del passo che verrebbe dopo: a zero, la lastra del movimento sarebbe nera.
    this.readBuffers(DRIFT * this.heading, SPIN);
    this.revision += 1;
    return true;
  }

  /** Un fotogramma: disegna in piccolo, riporta la storia, aggiunge il campione nuovo. */
  step(isStill = false): void {
    let pan = 0;
    if (!isStill) {
      const reach = this.isRunning ? REACH.run : REACH.idle;
      if (this.pan * this.heading > reach) this.heading = this.heading === 1 ? -1 : 1;
      pan = (this.isRunning ? RUN : DRIFT) * this.heading;
    }
    const spin = isStill ? 0 : SPIN;
    this.pan += pan;
    this.spin += spin;
    if (this.isAsleep) {
      this.samples = 0;
      return;
    }
    const [w, h] = renderSize(this.mode);
    this.w = w;
    this.h = h;
    const [jx, jy] = JITTER[this.phase]!;
    const { shot, raster } = this;
    shot.spin = this.spin;
    shot.pan = this.pan;
    shot.jitter[0] = jx;
    shot.jitter[1] = jy;
    rasterize(raster, w, h, shot);
    this.readBuffers(pan, spin);
    if (isStill) this.isUnsure.fill(0, 0, w * h);
    else this.findBounds();
    this.accumulate(jx, jy, pan !== 0 || spin !== 0);
    this.samples += 1;
    if (!isStill) this.revision += 1;
    this.phase = (this.phase + 1) % this.phases;
  }

  private readBuffers(pan: number, spin: number): void {
    const { raster, w, h, rgb, vector, color, depth, motion, vectors, linear } = this;
    const full = this.fullScale;
    for (let i = 0; i < w * h; i++) {
      colorAt(raster, i, this.pan, rgb);
      motionAt(raster, i, pan, spin, vector);
      const o = i * 4;
      for (let c = 0; c < 3; c++) {
        linear[i * 3 + c] = rgb[c]!;
        color[o + c] = byte(rgb[c]!);
      }
      color[o + 3] = 255;
      const near = raster.block[i]! < 0 ? 0 : 26 + 229 * nearness(raster.distance[i]!) ** 0.8;
      depth[o] = depth[o + 1] = depth[o + 2] = near;
      depth[o + 3] = 255;
      const vx = vector[0]! * OUTPUT.w;
      const vy = vector[1]! * OUTPUT.h;
      vectors[i * 2] = vx;
      vectors[i * 2 + 1] = vy;
      falseColor(vx / full, vy / full, motion, o);
    }
  }

  /** Dove qualcosa si è spostato la storia può mostrare ciò che non c'è più: lì la si tiene dentro i colori di adesso. */
  private findBounds(): void {
    const { raster, w, h, linear, bounds, isUnsure, isRunning } = this;
    const { block } = raster;
    isUnsure.fill(isRunning ? 1 : 0, 0, w * h);
    if (!isRunning) {
      // A camera quasi ferma contano solo le pale: si segnano i nove pixel attorno a ognuno dei loro.
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const b = block[y * w + x]!;
          if (b < 0 || !BLOCKS[b]!.isBlade) continue;
          for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) isUnsure.fill(1, ny * w + Math.max(0, x - 1), ny * w + Math.min(w - 1, x + 1) + 1);
        }
      }
    }
    for (let y = 0; y < h; y++) {
      const top = y > 0 ? y - 1 : 0;
      const bottom = y < h - 1 ? y + 1 : y;
      for (let x = 0; x < w; x++) {
        const at = y * w + x;
        if (isUnsure[at] === 0) continue;
        const left = x > 0 ? x - 1 : 0;
        const right = x < w - 1 ? x + 1 : x;
        for (let c = 0; c < 3; c++) {
          let low = 1e9;
          let high = -1e9;
          for (let ny = top; ny <= bottom; ny++) {
            for (let n = (ny * w + left) * 3 + c, end = (ny * w + right) * 3 + c; n <= end; n += 3) {
              const v = linear[n]!;
              if (v < low) low = v;
              if (v > high) high = v;
            }
          }
          bounds[at * 6 + c] = low;
          bounds[at * 6 + 3 + c] = high;
        }
      }
    }
  }

  private accumulate(jx: number, jy: number, hasMoved: boolean): void {
    const { w, h, linear, vectors, history, next, bounds, isUnsure, columns, across } = this;
    const { w: W, h: H } = OUTPUT;
    const sx = W / w;
    const sy = H / h;
    // Oltre un ciclo intero la storia vecchia lascia il posto alla nuova.
    const limit = 1.4 + this.phases * 0.05;
    const isFresh = this.samples === 0;
    // Il campione più vicino a ogni colonna, e quanto è lontano: vale per tutte le righe.
    for (let x = 0; x < W; x++) {
      const px = Math.min(w - 1, Math.max(0, Math.round((x + 0.5) / sx - jx)));
      const dx = (px + jx) * sx - x - 0.5;
      columns[x] = px;
      across[x] = dx * dx;
    }
    const right = W - 1.001;
    const bottom = H - 1.001;
    for (let y = 0; y < H; y++) {
      const py = Math.min(h - 1, Math.max(0, Math.round((y + 0.5) / sy - jy)));
      const dy = (py + jy) * sy - y - 0.5;
      const down = 1 + dy * dy;
      const line = py * w;
      // I pixel che leggono lo stesso campione stanno in fila: ciò che dipende dal campione si conta una volta per fila.
      for (let x = 0, o = y * W * 4; x < W; ) {
        const px = columns[x]!;
        const s = line + px;
        const newR = linear[s * 3]!, newG = linear[s * 3 + 1]!, newB = linear[s * 3 + 2]!;
        const vx = hasMoved && !isFresh ? vectors[s * 2]! : 0;
        const vy = hasMoved && !isFresh ? vectors[s * 2 + 1]! : 0;
        const isStill = vx === 0 && vy === 0;
        const isBound = !isFresh && isUnsure[s] === 1;
        const m = s * 6;
        // Più va veloce, meno ci si fida: è lì che tornano i pixel grandi.
        const doubt = 1 + (vx * vx + vy * vy) * 0.12;
        // Da dove arrivano questi pixel: la storia si legge là, sfumata tra i quattro vicini.
        let fy = y - vy;
        if (fy < 0) fy = 0;
        else if (fy > bottom) fy = bottom;
        const iy = fy | 0;
        const ty = fy - iy;
        for (; x < W && columns[x] === px; x++, o += 4) {
          const far = across[x]! + down;
          const weight = 1 / (far * far);
          let r = 0, g = 0, b = 0, a = 0;
          if (!isFresh) {
            if (isStill) {
              r = history[o]!; g = history[o + 1]!; b = history[o + 2]!; a = history[o + 3]!;
            } else {
              let fx = x - vx;
              if (fx < 0) fx = 0;
              else if (fx > right) fx = right;
              const ix = fx | 0;
              const tx = fx - ix;
              const p = (iy * W + ix) * 4, q = p + W * 4;
              const c11 = tx * ty, c10 = tx - c11, c01 = ty - c11, c00 = 1 - tx - c01;
              r = history[p]! * c00 + history[p + 4]! * c10 + history[q]! * c01 + history[q + 4]! * c11;
              g = history[p + 1]! * c00 + history[p + 5]! * c10 + history[q + 1]! * c01 + history[q + 5]! * c11;
              b = history[p + 2]! * c00 + history[p + 6]! * c10 + history[q + 2]! * c01 + history[q + 6]! * c11;
              a = history[o + 3]! / doubt;
            }
            if (isBound) {
              r = Math.min(bounds[m + 3]!, Math.max(bounds[m]!, r));
              g = Math.min(bounds[m + 4]!, Math.max(bounds[m + 1]!, g));
              b = Math.min(bounds[m + 5]!, Math.max(bounds[m + 2]!, b));
            }
          }
          let total = a + weight;
          if (total > limit) total = limit;
          const t = weight / total;
          next[o] = r + (newR - r) * t;
          next[o + 1] = g + (newG - g) * t;
          next[o + 2] = b + (newB - b) * t;
          next[o + 3] = total;
        }
      }
    }
    this.history = next;
    this.next = history;
    this.sharpen(next);
  }

  /** Dall'immagine ricomposta ai byte da mostrare, con la nitidezza sopra: sui bordi in alto e in basso resta com'è. */
  private sharpen(image: Float32Array): void {
    const { output } = this;
    const row = OUTPUT.w * 4;
    const last = row * (OUTPUT.h - 1);
    const amount = SHARPNESS * 2;
    for (let channel = 0; channel < 3; channel++) {
      for (let c = channel; c < row; c += 4) {
        output[c] = byte(image[c]!);
        output[last + c] = byte(image[last + c]!);
      }
      // Andando in fila, di ogni pixel si leggono solo i vicini che mancano.
      let before = image[row + channel - 4]!;
      let v = image[row + channel]!;
      for (let c = row + channel; c < last; c += 4) {
        const after = image[c + 4]!;
        output[c] = byte(v + (v - (before + after + image[c - row]! + image[c + row]!) * 0.25) * amount);
        before = v;
        v = after;
      }
    }
  }
}

/**
 * Falsi colori dei vettori, dalla cattura diagnostica della 0.38 per FF7 Remake:
 * rosso il terreno che scorre, verde ciò che va al contrario, viola e blu il resto. Fermo = nero.
 */
const DIRECTIONS = [
  { x: -1, y: 0, rgb: [203, 0, 4] },
  { x: 0, y: -1, rgb: [255, 0, 190] },
  { x: 1, y: 0, rgb: [2, 254, 135] },
  { x: 0, y: 1, rgb: [120, 40, 255] },
] as const;

function falseColor(x: number, y: number, into: Uint8ClampedArray, o: number): void {
  const speed = Math.sqrt(x * x + y * y);
  let r = 0, g = 0, b = 0;
  if (speed > 1e-4) {
    for (const d of DIRECTIONS) {
      const along = (x * d.x + y * d.y) / speed;
      if (along <= 0) continue;
      const much = along * along;
      r += d.rgb[0] * much;
      g += d.rgb[1] * much;
      b += d.rgb[2] * much;
    }
  }
  const level = Math.min(1, speed) ** 0.85;
  into[o] = r * level;
  into[o + 1] = g * level;
  into[o + 2] = b * level;
  into[o + 3] = 255;
}
