import { clamp } from '../../engine/physics';

/**
 * La corona come il piatto di un carillon: ha peso, inerzia e ventiquattro tacche. Un giro intero è la melodia intera.
 * Qui c'è solo il conto; chi la disegna, chi la suona e chi la prende in mano stanno altrove.
 */
export const TACCHE = 24;
export const TACCA = (Math.PI * 2) / TACCHE;
/** La melodia, otto battute da tre: a ogni tacca la lamella che suona, -1 dove si tace. */
export const MELODIA = [9, 13, 11, 10, 12, -1, 8, 12, 10, 9, 11, -1, 7, 11, 9, 8, 10, 12, 13, 11, 10, 9, -1, -1] as const;

/** Tra una nota e l'altra, in secondi: più in fretta è chiasso, più piano la frase si perde. */
const CALMA = { minima: 0.1, massima: 0.95 };
/** Quanto due intervalli di fila possono differire e restare "lo stesso passo". */
const STESSO_PASSO = 1.75;
/** Oltre questa velocità, in radianti al secondo, il piatto fa vento. A strapparlo più forte che si può si arriva a cinque. */
const VENTO = 3.8;
/** Il passo del carillon quando suona da solo: una nota ogni quarto di secondo. */
const DA_SOLO = TACCA / 0.27;

export interface Scatto {
  /** Quale nota è passata sotto il pettine, 0-23. */
  nota: number;
  avanti: boolean;
  /** Quanto la melodia canta, 0-1: cresce girando con calma. */
  voce: number;
  /** Tacche di fila allo stesso passo, fatte da una mano. */
  fila: number;
  /** Note già suonate dalla molla in questa carica, 0 se non è lei a girare. */
  molla: number;
  /** Il piatto lo sta portando la lettura: scatta, ma non suona. */
  isGuidata: boolean;
}

export class Giostra {
  /** Quanto ha girato, in radianti. In avanti cresce, e il bordo vicino va da destra a sinistra, come i passi della luna. */
  giri = 0;
  velocita = 0;
  voce = 0;
  fila = 0;
  inMano = false;
  private bersaglio = 0;
  private dallUltima = 9;
  private intervallo = 0;
  private versoPrima = true;
  /** Note che la molla ha ancora da suonare. */
  private carica = 0;

  constructor(private readonly suScatto: (scatto: Scatto) => void) {}

  get faVento(): boolean {
    return this.velocita > VENTO;
  }
  /** Quanta molla resta, 0-1. */
  get restaCarica(): number {
    return this.carica / TACCHE;
  }
  /** Da un po' non suona più niente: la frase è finita. */
  get tace(): boolean {
    return this.dallUltima > 1.5;
  }

  azzera(): void {
    this.giri = this.velocita = this.voce = this.fila = this.carica = this.bersaglio = this.intervallo = 0;
    this.inMano = false;
    this.dallUltima = 9;
    this.versoPrima = true;
  }

  prendi(): void {
    this.inMano = true;
    this.bersaglio = this.giri;
    this.carica = 0;
  }

  trascina(quanto: number): void {
    // Il dito può strappare, il piatto no: resta indietro al massimo di due tacche.
    this.bersaglio = clamp(this.bersaglio + quanto, this.giri - TACCA * 2.4, this.giri + TACCA * 2.4);
  }

  lascia(): void {
    this.inMano = false;
  }

  spingi(quanto: number): void {
    this.velocita += quanto;
  }

  /** La molla ha carica per una melodia: il carillon suona da solo e poi rallenta fino a fermarsi. */
  daiCarica(): void {
    if (!this.inMano) this.carica = TACCHE;
  }

  /** `guida`: l'angolo voluto dalla parte che si sta leggendo e quanto lo vuole, 0-1. La mano vince sempre. */
  avanza(dt: number, guida: number, forza: number): void {
    const passi = Math.max(1, Math.ceil(dt * 120));
    const h = dt / passi;
    for (let i = 0; i < passi; i++) {
      let spinta: number;
      if (this.inMano) spinta = (this.bersaglio - this.giri) * 190 - this.velocita * 24;
      else {
        // Libera: l'aria la frena appena, le tacche la tengono ferma solo quando è quasi ferma.
        const lenta = 1 - Math.min(1, Math.abs(this.velocita) / 1.1);
        spinta = -this.velocita * (0.5 + lenta * 4.5) - Math.sin(this.giri * TACCHE) * (1.6 + lenta * 5);
        if (this.carica > 0) spinta = (DA_SOLO * Math.min(1, 0.3 + this.carica / 7) - this.velocita) * 5;
        // Tiene il passo della camera: la maschera deve essere al suo posto quando si arriva a guardarla.
        if (forza > 0.001) spinta += ((guida - this.giri) * 90 - this.velocita * 19 - spinta) * Math.min(1, forza * 1.6);
      }
      this.velocita += spinta * h;
      const prima = Math.floor(this.giri / TACCA + 0.5);
      this.giri += this.velocita * h;
      const dopo = Math.floor(this.giri / TACCA + 0.5);
      this.dallUltima += h;
      if (dopo !== prima) this.scatta(dopo > prima, dopo > prima ? prima : dopo, forza > 0.3 && !this.inMano);
    }
    if (this.tace) {
      this.fila = 0;
      this.voce = Math.max(0, this.voce - dt * 0.8);
    }
  }

  private scatta(avanti: boolean, quale: number, isGuidata: boolean): void {
    const ora = this.dallUltima;
    const isCalma = ora > CALMA.minima && ora < CALMA.massima;
    const rapporto = this.intervallo > 0 ? ora / this.intervallo : 1;
    const isUguale = rapporto < STESSO_PASSO && rapporto > 1 / STESSO_PASSO;
    const isMolla = this.carica > 0;
    if (isGuidata || isMolla || avanti !== this.versoPrima || ora < CALMA.minima * 0.6) this.fila = 0;
    else if (isCalma && isUguale) this.fila++;
    else if (!isCalma) this.fila = Math.max(0, this.fila - 3);
    this.voce = clamp(this.voce + (isCalma ? (isUguale ? 0.4 : 0.15) : -0.45), 0, 1);
    if (isMolla) this.carica--;
    this.intervallo = ora;
    this.dallUltima = 0;
    this.versoPrima = avanti;
    this.suScatto({ nota: ((quale % TACCHE) + TACCHE) % TACCHE, avanti, voce: this.voce, fila: this.fila, molla: isMolla ? TACCHE - this.carica : 0, isGuidata });
  }
}
