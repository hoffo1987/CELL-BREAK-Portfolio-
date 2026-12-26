/** Una molla senza rimbalzo, come una mano esperta sulla ghiera: parte piano e si posa. In forma esatta, a qualunque passo di tempo. */
export class Molla {
  value = 0;
  private speed = 0;

  /** `rate`: rapidità, 1/s. `near`: a che distanza dalla meta si considera arrivata. */
  constructor(
    public rate: number,
    private readonly near = 0.002,
  ) {}

  toward(goal: number, dt: number): number {
    const { rate } = this;
    const gap = this.value - goal;
    const lead = (this.speed + rate * gap) * dt;
    const fade = Math.exp(-rate * dt);
    this.value = goal + (gap + lead) * fade;
    this.speed = (this.speed - rate * lead) * fade;
    if (Math.abs(this.value - goal) < this.near && Math.abs(this.speed) < this.near * 5) this.set(goal);
    return this.value;
  }

  set(value: number): void {
    this.value = value;
    this.speed = 0;
  }
}
