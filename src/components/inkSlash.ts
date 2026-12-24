interface InkPoint {
  x: number;
  y: number;
  time: number;
  /** Mezza larghezza del tratto: sottile alle estremità, piena quando la mano corre. */
  half: number;
}

const LIFE = 210;
const MAX_HALF = 15;

/**
 * Scia a china sotto il puntatore: un pennello che si allarga con la velocità.
 * Si consuma restringendosi dalla coda, mai sfumando: il bordo resta sempre netto.
 */
export class InkSlash {
  private readonly ctx: CanvasRenderingContext2D | null;
  private points: InkPoint[] = [];
  private raf = 0;
  private dpr = 1;
  private smoothed = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    // Mai `desynchronized`: su Android il canvas diventa un livello opaco e al primo tocco copre di nero tutto il palco.
    this.ctx = canvas.getContext('2d');
  }

  resize(width: number, height: number): void {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
  }

  begin(x: number, y: number, time: number): void {
    this.points = [{ x, y, time, half: 0 }];
    this.smoothed = 0;
  }

  /** Un campione hardware (fino a 1000 al secondo con getCoalescedEvents). */
  add(x: number, y: number, time: number): void {
    const last = this.points.at(-1);
    if (!last) return this.begin(x, y, time);
    const distance = Math.hypot(x - last.x, y - last.y);
    if (distance < 2) return;
    const speed = distance / Math.max(1, time - last.time);
    this.smoothed += (Math.min(1, speed / 3.2) - this.smoothed) * 0.35;
    this.points.push({ x, y, time, half: 1.5 + this.smoothed * MAX_HALF });
    if (this.points.length > 400) this.points.splice(0, 100);
    if (this.raf === 0) this.raf = requestAnimationFrame(this.draw);
  }

  clear(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.points = [];
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private readonly draw = (now: number): void => {
    this.raf = 0;
    const { ctx } = this;
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    while (this.points.length > 0 && now - this.points[0]!.time > LIFE) this.points.shift();
    if (this.points.length < 3) return;

    // Bordo gesso e corpo nero, come il filetto dell'oggetto: si legge su qualsiasi sfondo.
    ctx.fillStyle = '#f7f5ef';
    this.fillStroke(ctx, now, 4);
    ctx.fillStyle = '#09090b';
    this.fillStroke(ctx, now, 0);
    this.raf = requestAnimationFrame(this.draw);
  };

  private fillStroke(ctx: CanvasRenderingContext2D, now: number, grow: number): void {
    const { points } = this;
    const count = points.length;
    const side = (index: number, sign: 1 | -1): [number, number] => {
      const point = points[index]!;
      const before = points[Math.max(0, index - 1)]!;
      const after = points[Math.min(count - 1, index + 1)]!;
      const dx = after.x - before.x;
      const dy = after.y - before.y;
      const length = Math.hypot(dx, dy) || 1;
      const life = Math.max(0, 1 - (now - point.time) / LIFE);
      // La punta resta affilata: gli ultimi campioni non hanno ancora scaricato l'inchiostro.
      const tip = Math.min(1, (count - 1 - index) / 5);
      const half = point.half * life * tip + (life * tip > 0.04 ? grow : 0);
      return [point.x + (-dy / length) * half * sign, point.y + (dx / length) * half * sign];
    };
    ctx.beginPath();
    for (let i = 0; i < count; i++) ctx.lineTo(...side(i, 1));
    for (let i = count - 1; i >= 0; i--) ctx.lineTo(...side(i, -1));
    ctx.closePath();
    ctx.fill();
  }
}
