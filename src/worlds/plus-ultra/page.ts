/** Impaginazione della tavola. Coordinate di pagina: y va da 0 a 1 verso il basso, x da 0 al rapporto dello schermo. */

export type Point = readonly [number, number];
export type Point3 = readonly [number, number, number];
export type Quad = readonly [Point, Point, Point, Point];

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Che cosa vede la camera di una vignetta piccola. */
export interface View {
  /** Punto mirato e posizione rispetto a quel punto. */
  aim: Point3;
  from: Point3;
  fov: number;
  /** A che cosa è agganciata: alla fiala e la segue, alla ruota o al rullo e gira con loro verso chi guarda, o a niente. */
  of: 'fiala' | 'ruota' | 'rullo' | 'posto';
  /** Livelli che si vedono, come in `THREE.Layers`. 1 = solo la fiala e ciò che le sta attorno. */
  sees?: number;
}

export interface Vignette {
  quad: Quad;
  /** Fondo: 0 carta, 1 nero, in mezzo retino. */
  tone: number;
  /** Linee: 0 niente, 1 a raggiera, 2 parallele, 3 griglia inclinata. */
  lines: 0 | 1 | 2 | 3;
  /** Quanto fondo prende il colore del potere. */
  spot: number;
  /** Chi non ce l'ha è la vignetta grande, con la fiala vera, oppure è vuota. */
  view?: View;
  /** 1 = solo il disegno ripassato a china: niente retino e niente colore. */
  draft?: number;
  /** Di quanti punti è fuori registro il colore. */
  slip?: number;
  /** Non ha posto sulla pagina: la sua ripresa la usa qualcun altro. */
  isHidden?: boolean;
}

/** Quante vignette può avere una tavola. */
export const PANELS = 9;
/** I numeri delle vignette vanno da 0 a 1 in larghezza e da 0 a qui in altezza. */
export const FLOOR = 0.795;
/** Larghezza su altezza della tavola per cui sono composte le vignette. */
export const SHAPE = 1.27;

/** Porta un quadrilatero sulla pagina vera e ne scrive gli otto numeri. */
export function place(quad: Quad, area: Area, into: Float32Array): void {
  quad.forEach(([u, v], i) => {
    into[i * 2] = area.x + u * area.w;
    into[i * 2 + 1] = area.y + (v / FLOOR) * area.h;
  });
}

/** Le quattro rette di un quadrilatero, come (nx, ny, d): dentro vale `n·p - d > 0`. */
export function edges(corners: Float32Array, into: Float32Array): void {
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    const [ax, ay] = [corners[i * 2]!, corners[i * 2 + 1]!];
    const nx = ay - corners[next * 2 + 1]!;
    const ny = corners[next * 2]! - ax;
    const length = Math.hypot(nx, ny) || 1;
    into[i * 3] = nx / length;
    into[i * 3 + 1] = ny / length;
    into[i * 3 + 2] = (nx * ax + ny * ay) / length;
  }
}

export const easeOutExpo = (t: number): number => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));
