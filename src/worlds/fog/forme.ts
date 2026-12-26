import * as THREE from 'three/webgpu';
import type { Pezzi } from './assets';
import { ATLANTE, TASSELLO } from './atlante';
import { generatore, type Terna, VOCE } from './mappa';

/**
 * I blocchi che nel Reame non c'erano, montati a scatole come i modelli del gioco: misure in sedicesimi di blocco,
 * x e z dal centro, y da terra. Hanno gli stessi dati per vertice di `reame.glb`, quindi si fondono con gli altri.
 */
type Tassello = readonly [colonna: number, riga: number];

interface Scatola {
  da: Terna;
  a: Terna;
  tassello: Tassello;
  /** Facce da disegnare: est, ovest, alto, sotto, nord (verso chi guarda), retro. Tutte, se manca. */
  facce?: string;
  /** Pezzo di tassello da usare per ogni faccia, in texel. Senza, ogni texel cade al suo posto nel blocco. */
  ritaglio?: readonly [u0: number, v0: number, u1: number, v1: number];
  /** Luce propria, runa (la riga sotto dell'atlante è la versione accesa), fiamma animata. */
  segni?: Terna;
  /** Giro attorno a un perno: tre angoli in radianti. */
  gira?: Terna;
  perno?: Terna;
}

/** Due piani incrociati: misure in sedicesimi, il punto è al centro e a terra. */
interface Incrocio {
  largo?: number;
  alto?: number;
  x?: number;
  y?: number;
  z?: number;
  giro?: number;
  segni?: Terna;
}

/** Vertici che si accumulano: posizione, normale, texture, segni. */
export class Forma {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly dato: number[] = [];
  private readonly index: number[] = [];

  /** Quattro angoli in senso antiorario, da in basso a sinistra; il ritaglio è in texel dell'atlante intero. */
  faccia(angoli: readonly [Terna, Terna, Terna, Terna], [u0, v0, u1, v1]: readonly [number, number, number, number], segni: Terna = [0, 0, 0]): this {
    const [a, b, c, d] = angoli;
    const origine = new THREE.Vector3(...a);
    const n = new THREE.Vector3(...b).sub(origine).cross(new THREE.Vector3(...d).sub(origine)).normalize();
    const primo = this.position.length / 3;
    // Un filo dentro il tassello: sul bordo esatto si leggerebbe una riga di quello accanto.
    const e = 0.03;
    const [a0, b0, a1, b1] = [u0 + e, v0 + e, u1 - e, v1 - e];
    const dove = [[a0, b1], [a1, b1], [a1, b0], [a0, b0]] as const;
    [a, b, c, d].forEach((p, i) => {
      this.position.push(p[0] / TASSELLO, p[1] / TASSELLO, p[2] / TASSELLO);
      this.normal.push(n.x, n.y, n.z);
      this.uv.push(dove[i]![0] / ATLANTE.largo, dove[i]![1] / ATLANTE.alto);
      this.dato.push(segni[0], segni[1], segni[2], 0);
    });
    this.index.push(primo, primo + 1, primo + 2, primo, primo + 2, primo + 3);
    return this;
  }

  scatola({ da: [x0, y0, z0], a: [x1, y1, z1], tassello, facce = 'eoasnr', ritaglio, segni, gira, perno = [0, 0, 0] }: Scatola): this {
    const euler = new THREE.Euler(...(gira ?? [0, 0, 0]), 'YXZ');
    const p = new THREE.Vector3();
    const angolo = (x: number, y: number, z: number): Terna => {
      if (!gira) return [x, y, z];
      p.set(x - perno[0], y - perno[1], z - perno[2]).applyEuler(euler);
      return [p.x + perno[0], p.y + perno[1], p.z + perno[2]];
    };
    const [col, riga] = tassello;
    /** Texel dentro il tassello: chi esce dal blocco ricomincia da capo. */
    const pezzo = (u0: number, v0: number, u1: number, v1: number): readonly [number, number, number, number] => {
      const [a, b, c, d] = ritaglio ?? [u0 - Math.floor(u0 / 16) * 16, v0 - Math.floor(v0 / 16) * 16, u1 - Math.floor(u0 / 16) * 16, v1 - Math.floor(v0 / 16) * 16];
      return [col * TASSELLO + a, riga * TASSELLO + b, col * TASSELLO + Math.min(16, c), riga * TASSELLO + Math.min(16, d)];
    };
    const [l0, l1, m0, m1] = [x0 + 8, x1 + 8, z0 + 8, z1 + 8];
    const [n0, n1] = [16 - y1, 16 - y0];
    if (facce.includes('n')) this.faccia([angolo(x0, y0, z1), angolo(x1, y0, z1), angolo(x1, y1, z1), angolo(x0, y1, z1)], pezzo(l0, n0, l1, n1), segni);
    if (facce.includes('r')) this.faccia([angolo(x1, y0, z0), angolo(x0, y0, z0), angolo(x0, y1, z0), angolo(x1, y1, z0)], pezzo(16 - l1, n0, 16 - l0, n1), segni);
    if (facce.includes('e')) this.faccia([angolo(x1, y0, z1), angolo(x1, y0, z0), angolo(x1, y1, z0), angolo(x1, y1, z1)], pezzo(16 - m1, n0, 16 - m0, n1), segni);
    if (facce.includes('o')) this.faccia([angolo(x0, y0, z0), angolo(x0, y0, z1), angolo(x0, y1, z1), angolo(x0, y1, z0)], pezzo(m0, n0, m1, n1), segni);
    if (facce.includes('a')) this.faccia([angolo(x0, y1, z1), angolo(x1, y1, z1), angolo(x1, y1, z0), angolo(x0, y1, z0)], pezzo(l0, m0, l1, m1), segni);
    if (facce.includes('s')) this.faccia([angolo(x0, y0, z0), angolo(x1, y0, z0), angolo(x1, y0, z1), angolo(x0, y0, z1)], pezzo(l0, 16 - m1, l1, 16 - m0), segni);
    return this;
  }

  /**
   * Due piani incrociati che si vedono dai due lati: erba, rami, cristalli, fiamme. Si ritaglia un texel di bordo: lo schermo
   * campiona anche appena fuori dalla faccia, e lì comparirebbe una riga del tassello accanto.
   */
  incrocio([col, riga]: Tassello, { largo = 16, alto = 16, x = 0, y = 0, z = 0, giro = Math.PI / 4, segni }: Incrocio = {}): this {
    const uv = [col * TASSELLO + 1, riga * TASSELLO + 1, (col + 1) * TASSELLO - 1, (riga + 1) * TASSELLO] as const;
    const mezzo = (largo / 2) * (1 - 2 / TASSELLO);
    const cima = y + alto * (1 - 1 / TASSELLO);
    for (const a of [giro, giro + Math.PI / 2, giro + Math.PI, giro - Math.PI / 2]) {
      const dx = Math.cos(a) * mezzo;
      const dz = Math.sin(a) * mezzo;
      this.faccia([[x - dx, y, z - dz], [x + dx, y, z + dz], [x + dx, cima, z + dz], [x - dx, cima, z - dz]], uv, segni);
    }
    return this;
  }

  chiudi(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute('dato', new THREE.Float32BufferAttribute(this.dato, 4));
    geometry.setIndex(this.index);
    return geometry;
  }
}

const PIETRA: Tassello = [0, 0];
const FERRO: Tassello = [7, 1];
const LEGNO: Tassello = [2, 8];
const AMETISTA: Tassello = [4, 8];
const VETRO: Tassello = [5, 8];
const CRISTALLO: Tassello = [6, 8];
const FIAMMA: Tassello = [0, 10];
const CERA: Tassello = [7, 9];
const RUNA: Terna = [0, 1, 0];
/** Un filo di luce propria: le lettere chiare si leggono anche quando il lume è altrove. */
const VERNICE: Terna = [0.1, 0, 0];

/** I pezzi del Reame con le coordinate portate sull'atlante doppio, più quelli fatti qui. */
export function completa(reame: Pezzi): Pezzi {
  const tutti = new Map<string, THREE.BufferGeometry>();
  for (const [nome, geometry] of reame) {
    const copia = geometry.clone();
    const uv = copia.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) / 2);
    tutti.set(nome, copia);
  }
  tutti.set('fustoCoperto', senzaCima(tutti.get('fusto')!));
  tutti.set('sponda', new Forma().scatola({ da: [-8, 7, -8], a: [8, 16, 8], tassello: PIETRA, facce: 'n' }).chiudi());
  const siepe = new Forma().scatola({ da: [-8, 0, -8], a: [8, 16, 8], tassello: [0, 9] });
  tutti.set('siepe', siepe.scatola({ da: [-6.5, 0, -6.5], a: [6.5, 14.5, 6.5], tassello: [1, 9] }).chiudi());
  tutti.set('ramo', new Forma().incrocio([2, 9], { largo: 18, alto: 20 }).chiudi());
  tutti.set('erba', new Forma().incrocio([3, 9], { alto: 13 }).chiudi());
  tutti.set('cristalli', cristalli());
  tutti.set('faro', faro());
  tutti.set('candele', candele());
  tutti.set('candela', candela());
  tutti.set('pagina', new Forma().faccia([[-8, 0.3, 8], [8, 0.3, 8], [8, 0.3, -8], [-8, 0.3, -8]], [112, 176, 128, 192], [0.12, 0, 0]).chiudi());
  tutti.set('cartello', cartello());
  tutti.set('figura', figura());
  tutti.set('persona', persona());
  tutti.set('altra', altra());
  tutti.set('braccio', braccio());
  tutti.set('cancello', cancello());
  return tutti;
}

/** Per un pezzo che ne ha sempre un altro sopra: la faccia in alto non si vede mai, e i fusti sono centinaia. */
function senzaCima(pezzo: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = pezzo.clone();
  const normali = geometry.getAttribute('normal');
  const index = Array.from(geometry.index!.array);
  geometry.setIndex(index.filter((_, i) => normali.getY(index[i - (i % 3)]!) < 0.99));
  return geometry;
}

/** Un blocco d'ametista con sopra una lanterna dell'anima, su uno zoccolo d'ardesia. */
function faro(): THREE.BufferGeometry {
  const f = new Forma();
  f.scatola({ da: [-11, 0, -11], a: [11, 3, 11], tassello: PIETRA, ritaglio: [0, 0, 16, 4] });
  f.scatola({ da: [-9.5, 3, -9.5], a: [9.5, 5, 9.5], tassello: [1, 0], ritaglio: [0, 0, 16, 2] });
  f.scatola({ da: [-8, 5, -8], a: [8, 21, 8], tassello: AMETISTA, facce: 'eoanr', ritaglio: [0, 0, 16, 16], segni: RUNA });
  // La gabbia è aperta: dentro la fiamma si deve vedere bene.
  f.scatola({ da: [-4.5, 21, -4.5], a: [4.5, 22.5, 4.5], tassello: FERRO });
  for (const [x, z] of [[-4, -4], [3, -4], [-4, 3], [3, 3]] as const) f.scatola({ da: [x, 22.5, z], a: [x + 1, 31, z + 1], tassello: FERRO, facce: 'eonr' });
  for (const y of [26]) f.scatola({ da: [-4, y, -4], a: [4, y + 0.6, 4], tassello: FERRO, facce: 'eonr' });
  f.scatola({ da: [-5, 31, -5], a: [5, 32.5, 5], tassello: FERRO });
  f.scatola({ da: [-3, 32.5, -3], a: [3, 34, 3], tassello: FERRO });
  f.scatola({ da: [-1, 34, -0.6], a: [1, 35, 0.6], tassello: FERRO });
  for (const [x0, y0, x1, y1] of [[-2, 35, -1.2, 38], [1.2, 35, 2, 38], [-2, 38, 2, 38.8]] as const) f.scatola({ da: [x0, y0, -0.4], a: [x1, y1, 0.4], tassello: FERRO });
  // Il fondo di vetro dietro la fiamma, e la fiamma: spenta la sua riga dell'atlante è vuota.
  f.scatola({ da: [-1.6, 22.5, -1.6], a: [1.6, 25, 1.6], tassello: VETRO, ritaglio: [5, 4, 11, 9], segni: RUNA, facce: 'eoanr' });
  f.incrocio(FIAMMA, { largo: 7.4, alto: 8.6, y: 22.5, segni: [0, 1, 1] });
  for (const [x, z, largo, alto, giro] of [[-10.5, 7, 9, 10, 0.4], [10, 9.5, 11, 13, 1], [11, -6, 8, 8, 0.2], [-8.5, -11, 10, 12, 0.9], [4, 12, 7, 6, 0.6]] as const) {
    f.incrocio(CRISTALLO, { largo, alto, x, z, giro, segni: RUNA });
  }
  return f.chiudi();
}

/** Il lume di chi guarda: un mozzicone colato su un piattino di ferro con l'anello per il dito. La cera va da 0 a 10, la fiamma sopra. */
function candela(): THREE.BufferGeometry {
  const f = new Forma();
  f.scatola({ da: [-3.4, 0, -3.4], a: [3.4, 0.8, 3.4], tassello: FERRO });
  f.scatola({ da: [-2.4, 0.8, -2.4], a: [2.4, 1.3, 2.4], tassello: FERRO });
  for (const [x0, y0, x1, y1] of [[3.4, 0.2, 6.2, 0.9], [5.5, 0.9, 6.2, 3], [3.4, 2.3, 5.5, 3]] as const) {
    f.scatola({ da: [x0, y0, -0.45], a: [x1, y1, 0.45], tassello: FERRO });
  }
  f.scatola({ da: [-1.3, 1.3, -1.3], a: [1.3, 9.4, 1.3], tassello: CERA });
  f.scatola({ da: [-0.7, 9.4, -0.9], a: [1, 10, 0.8], tassello: CERA, facce: 'eoanr' });
  for (const [x, z, y] of [[-1.7, 0.2, 5.2], [0.5, 1.7, 3.4], [1.6, -0.6, 6.4]] as const) {
    f.scatola({ da: [x - 0.5, 1.3, z - 0.5], a: [x + 0.5, y, z + 0.5], tassello: CERA });
  }
  f.incrocio([0, 5], { largo: 4.6, alto: 6, y: 9.8, segni: [0, 0, 1] });
  return f.chiudi();
}

function cristalli(): THREE.BufferGeometry {
  const f = new Forma();
  for (const [x, z, largo, alto, giro] of [[0, 0, 12, 13, 0.5], [6, 4, 8, 7, 0.1], [-5, 5, 7, 6, 0.9]] as const) {
    f.incrocio(CRISTALLO, { largo, alto, x, z, giro, segni: RUNA });
  }
  return f.chiudi();
}

function candele(): THREE.BufferGeometry {
  const f = new Forma();
  for (const [x, z, alto] of [[-3, 1, 9], [2, -2, 6], [3, 4, 4]] as const) {
    f.scatola({ da: [x - 1.5, 0, z - 1.5], a: [x + 1.5, alto, z + 1.5], tassello: CERA, facce: 'eoanr' });
    f.incrocio([0, 5], { largo: 3.4, alto: 4.2, x, y: alto, z, segni: [0, 0, 1] });
  }
  return f.chiudi();
}

/** Chi guarda. Se ne vede solo l'ombra: il collo è sottile e le braccia sono scostate, se no a terra resterebbe un rettangolo. */
function persona(): THREE.BufferGeometry {
  const f = new Forma();
  for (const lato of [-1, 1]) {
    f.scatola({ da: [lato * 2.9 - 1.7, 0, -1.5], a: [lato * 2.9 + 1.7, 12.5, 1.5], tassello: PIETRA });
    f.scatola({ da: [lato * 6.6 - 1.4, 10.5, -1.4], a: [lato * 6.6 + 1.4, 22, 1.4], tassello: PIETRA, gira: [0, 0, lato * 0.2], perno: [lato * 5.6, 22, 0] });
  }
  f.scatola({ da: [-4.4, 12, -1.8], a: [4.4, 22.6, 1.8], tassello: PIETRA });
  f.scatola({ da: [-1.3, 22, -1.3], a: [1.3, 25, 1.3], tassello: PIETRA });
  f.scatola({ da: [-3.8, 24.4, -3.6], a: [3.8, 32.4, 3.6], tassello: PIETRA });
  return f.chiudi();
}

/** Chi lascia le orme. Anche di lei si vede solo l'ombra: collo lungo, testa piegata di lato, una mano all'altezza dei piedi. L'altro braccio è a parte. */
function altra(): THREE.BufferGeometry {
  const f = new Forma();
  for (const lato of [-1, 1]) f.scatola({ da: [lato * 2.7 - 1.4, 0, -1.4], a: [lato * 2.7 + 1.4, 15.5, 1.4], tassello: PIETRA });
  f.scatola({ da: [-4.1, 15, -1.6], a: [4.1, SPALLA[1] + 1, 1.6], tassello: PIETRA });
  const testa = { gira: [0, 0, -0.34] as const, perno: [0, 26, 0] as const };
  f.scatola({ da: [-1, 25, -1], a: [1, 31, 1], tassello: PIETRA, ...testa });
  f.scatola({ da: [-4, 30, -3.6], a: [4, 38, 3.6], tassello: PIETRA, ...testa });
  arto(f, [-SPALLA[0], SPALLA[1], 0], -0.16);
  return f.chiudi();
}

/** Il braccio che si alza: ha la spalla nell'origine e pende. */
function braccio(): THREE.BufferGeometry {
  const f = new Forma();
  arto(f, [0, 0, 0], 0);
  return f.chiudi();
}

/** La spalla di `altra`, in sedicesimi di blocco. */
export const SPALLA: Terna = [5.2, 25, 0];

/** Un braccio lungo quanto tutto il resto, con quattro dita larghe: da terra si devono contare. */
function arto(f: Forma, [x, y, z]: Terna, angolo: number): void {
  const gira = { gira: [0, 0, angolo] as const, perno: [x, y, z] as const };
  f.scatola({ da: [x - 1.3, y - 17, z - 1.2], a: [x + 1.3, y + 1, z + 1.2], tassello: PIETRA, ...gira });
  f.scatola({ da: [x - 2.2, y - 19.5, z - 1.2], a: [x + 2.2, y - 16.5, z + 1.2], tassello: PIETRA, ...gira });
  for (const [dove, lungo] of [[-3.1, 3], [-1.1, 6.5], [0.8, 7], [2.6, 5]] as const) {
    f.scatola({ da: [x + dove - 0.5, y - 19 - lungo, z - 0.8], a: [x + dove + 0.5, y - 18, z + 0.8], tassello: PIETRA, ...gira });
  }
}

/** Sbarre di ferro alte due blocchi, qualcuna mancante o piegata. */
function cancello(): THREE.BufferGeometry {
  const f = new Forma();
  const caso = generatore(0x3a1);
  for (let x = -7; x <= 7; x += 3.5) {
    if (caso() < 0.18) continue;
    const alta = 30 - caso() * 5;
    f.scatola({ da: [x - 0.7, 0, -0.7], a: [x + 0.7, 16, 0.7], tassello: FERRO, facce: 'eonr' });
    f.scatola({ da: [x - 0.7, 16, -0.7], a: [x + 0.7, alta, 0.7], tassello: FERRO, facce: 'eoanr', gira: [caso() * 0.1, 0, (caso() - 0.5) * 0.16], perno: [x, 16, 0] });
  }
  for (const y of [4, 24]) f.scatola({ da: [-8, y, -1], a: [8, y + 1.4, 1], tassello: FERRO });
  return f.chiudi();
}

/** Tre assi e mezzo inchiodate su un palo. Davanti c'è una frase, dietro un'altra: girarlo basta a cambiarla. */
function cartello(): THREE.BufferGeometry {
  const f = new Forma();
  f.scatola({ da: [-1.8, 0, -1.8], a: [1.8, 16, 1.8], tassello: LEGNO, facce: 'eonr' });
  f.scatola({ da: [-1.8, 16, -1.8], a: [1.8, 26, 1.8], tassello: LEGNO, facce: 'eonr' });
  f.scatola({ da: [-3, 0, -3], a: [3, 1.6, 3], tassello: PIETRA, facce: 'eoanr' });
  const [basso, alto, mezzo] = [24, 56, 24];
  f.faccia([[-mezzo, basso, 2.4], [mezzo, basso, 2.4], [mezzo, alto, 2.4], [-mezzo, alto, 2.4]], [0, 192, 48, 224], VERNICE);
  f.faccia([[mezzo, basso, -2.4], [-mezzo, basso, -2.4], [-mezzo, alto, -2.4], [mezzo, alto, -2.4]], [48, 192, 96, 224], VERNICE);
  // Lo spessore delle assi, un filo più corto delle facce rosicchiate.
  for (let i = 0; i < 4; i++) {
    const y = basso + i * 8;
    const corta = [2.2, 1, 2.6, 1.4][i]!;
    f.scatola({ da: [-mezzo + corta, y + 0.6, -2.3], a: [mezzo - corta, y + 7.6, 2.3], tassello: LEGNO, facce: 'eoas', ritaglio: [2, 0, 7, 16] });
  }
  for (const [x, y] of [[0, 51.6], [0, 28.4]] as const) f.scatola({ da: [x - 1, y - 1, 2.4], a: [x + 1, y + 1, 3.2], tassello: FERRO });
  return f.chiudi();
}

/** Proporzioni da giocatore, con le braccia troppo lunghe e la testa che pende: si deve capire solo guardandola bene. */
function figura(): THREE.BufferGeometry {
  const f = new Forma();
  f.scatola({ da: [-4, 0, -2], a: [-0.2, 12, 2], tassello: PIETRA });
  f.scatola({ da: [0.2, 0, -2], a: [4, 12, 2], tassello: PIETRA });
  f.scatola({ da: [-4, 12, -2], a: [4, 23, 2], tassello: PIETRA });
  f.scatola({ da: [-7.6, 4.5, -1.9], a: [-4.1, 23, 1.8], tassello: PIETRA, gira: [0, 0, -0.05], perno: [-5, 22, 0] });
  f.scatola({ da: [4.1, 2.5, -1.9], a: [7.6, 22.6, 1.8], tassello: PIETRA, gira: [0, 0, 0.07], perno: [5, 22, 0] });
  const testa = { gira: [0.1, 0, 0.24] as const, perno: [0, 23, 0] as const };
  f.scatola({ da: [-4, 23, -4], a: [4, 31, 4], tassello: PIETRA, ...testa });
  // Due occhi di un texel, appena sporgenti: li accende il materiale quando è abbastanza vicina.
  for (const [x, w] of [[-2.6, 1.3], [1.3, 1]] as const) f.scatola({ da: [x, 27, 4], a: [x + w, 28, 4.08], tassello: PIETRA, facce: 'n', segni: [1, 0, 0], ...testa });
  return f.chiudi();
}

/** La voce che accende un pezzo quando non lo dice la posa. */
export const VOCE_DI: Readonly<Record<string, number>> = { faro: VOCE.faro, cristalli: VOCE.faro };
