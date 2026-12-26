import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, dot, float, length, max, min, mix, modelWorldMatrixInverse, normalize, normalLocal, normalWorld, positionLocal, positionWorld, pow, refract,
  sign, smoothstep, step, texture, userData, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import { clamp } from '../../engine/physics';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, WorldSurface } from '../../engine/worlds/types';
import { col, gel, type Lume, MINT, PAGE, PETROL } from './luce';
import type { Scritte } from './scritte';

/** La pressa vista controluce: di ogni materiale conta quanta luce lascia passare, bianco = invisibile. */
const PALETTE: WorldPalette = {
  body: PETROL,
  chalk: '#F4F9F9',
  accent: MINT,
  secondary: '#B9D3DC',
  steel: '#CFE0E5',
  gunmetal: '#9FBCC8',
  rubber: PETROL,
  copper: '#CFE0E5',
  tint1: '#CFDFE6',
  tint2: '#CDF3E6',
  tint3: '#6F9DB0',
  glow: MINT,
  signal: PETROL,
  glass: '#EAF4F4',
  cream: PAGE,
  board: PETROL,
};

/** Le misure della pressa che servono qui: vedi `createTodaySaver.ts`. */
export const SHEETS = 6;
const openY = (place: number): number => -1.22 + place * 0.17;
const flatY = (place: number): number => -1.288 + place * 0.006;
/** Di quanto si allontana ogni foglio dal precedente quando li si conta di fianco. */
const FAN = 0.1;

/** Le sagome della freccia e delle sponde del vassoio, in misure della pressa: servono a sapere dove esce la luce. */
const ARROW = { half: 0.17, shaft: 0.216, wing: 0.792, top: 2.016 };
const TRAY = { y: -1.39, h: 0.36, z: 1.08, x: -1.03 };

/**
 * Materia dei solidi. Il plexiglas è spesso: il raggio si piega entrando, attraversa il pezzo e ne esce dal dorso o da un fianco.
 * Più strada fa più si tinge, e i fianchi visti da dentro sono la riga scura che dà corpo alla lastra. Acciaio e gomma li disegna `telaio.ts`.
 */
export function createPlexi(lume: Lume, words: Scritte): THREE.NodeMaterial {
  const slots = slotInputs(PALETTE);
  const isFilm = slotValue({ tint1: 1, tint2: 1, glass: 1 }, 0);
  const isBlock = slotValue({ accent: 1 }, 0);
  const p = positionLocal;
  const n = normalLocal;
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  const ray = refract(normalize(p.sub(eye)), n, 1 / 1.49).toVar();
  const isArrow = step(-1, p.y);

  // Freccia: dove cade il raggio sul dorso della lastra. Fuori dalla sagoma vuol dire che prima ha preso un fianco.
  const away = max(abs(ray.z), 0.05).toVar();
  const run = p.z.mul(sign(ray.z)).negate().add(ARROW.half).max(0).div(away).toVar();
  const foot = p.xy.add(ray.xy.mul(run)).toVar();
  const head = max(abs(foot.x).sub(foot.y).mul(Math.SQRT1_2), foot.y.sub(ARROW.wing));
  const shaft = max(abs(foot.x).sub(ARROW.shaft), max(foot.y.sub(ARROW.top), float(ARROW.wing - 0.1).sub(foot.y)));
  const over = min(head, shaft).toVar();
  const isFace = smoothstep(0.75, 0.95, abs(n.z));
  const wall = lume.inside(over as unknown as FloatNode).oneMinus().mul(isFace);
  const fold = lume.line(over as unknown as FloatNode, 0.007).mul(isFace);

  // Sponde del vassoio: scatole, e l'uscita del raggio si trova asse per asse.
  const isSide = step(abs(p.z), TRAY.z - 0.09);
  const middle = vec3(mix(float(0), float(TRAY.x), isSide), TRAY.y, mix(sign(p.z).mul(TRAY.z), float(0), isSide));
  const half = vec3(mix(float(1.08), float(0.05), isSide), TRAY.h / 2, mix(float(0.06), float(1.08), isSide));
  const slope = max(abs(ray), 0.001);
  const outs = half.sub(p.sub(middle).mul(sign(ray))).max(0).div(slope).toVar();
  const first = min(outs.x, min(outs.y, outs.z)).toVar();
  const second = max(min(outs.x, outs.y), min(max(outs.x, outs.y), outs.z));
  const seam = smoothstep(0.045, 0.012, second.sub(first));
  const belly = step(outs.y, first.add(0.0001));

  const path = mix(first, min(run, 0.5), isArrow);
  const tint = pow(col(MINT), vec3(path.mul(2.6).add(0.35).min(1.55)));
  const deep = col('#2C9C86');
  const board = mix(mix(tint, deep, belly.oneMinus().mul(0.5)), deep, seam.mul(0.7));
  const plate = mix(mix(tint, deep, wall), vec3(1), fold.mul(0.6));
  const block = mix(board, plate, isArrow);
  // Di taglio la lastra è più carica; la luce che sale dal tavolo esce dagli spigoli rivolti in su.
  const thick = mix(col('#3FB79B'), col('#8CF3D3'), smoothstep(-0.2, 0.9, n.y));
  const edge = mix(isFace.oneMinus(), float(0), isArrow.oneMinus());
  // Gli spigoli lucidati raccolgono la luce del tavolo.
  const facing = abs(n);
  const flat = length(facing.xy);
  const arris = smoothstep(0.18, 0.55, max(min(facing.z, flat), min(facing.x, facing.y).mul(step(facing.z, 0.2)))).mul(isBlock).toVar();
  const sight = normalize(cameraPosition.sub(positionWorld));
  const graze = pow(max(abs(dot(normalWorld, sight)), 0).oneMinus(), 4).mul(0.45);
  // Il nome è inciso sulla sponda davanti: dove il plexiglas è graffiato la luce esce.
  const plaque = words.write('titolo', vec2(p.x, float(TRAY.y).sub(p.y)) as unknown as Vec2Node, 0.17).mul(step(0.9, n.z)).mul(isArrow.oneMinus()).mul(step(1, p.z));
  const solid = mix(mix(block, thick, edge), vec3(1), max(max(arris.mul(0.72), graze), plaque.mul(0.9)));

  // Una pellicola guardata di taglio si attraversa per più strada, e si tinge: è così che di fianco i sei fogli si contano.
  const across = max(abs(dot(normalWorld, sight)), 0.16);
  const film = pow(slots.color, vec3(slots.glow.mul(0.62).mul(pow(across, -0.85))));
  const material = gel(new THREE.MeshBasicNodeMaterial());
  material.side = THREE.FrontSide;
  // Il pezzo indicato prende una mano di menta in più: controluce si fa notare solo ciò che assorbe. I fogli sono sei, e si moltiplicano.
  const pointed = mix(vec3(1), col(MINT), slots.hover.mul(mix(0.72, 0.14, isFilm)));
  const inside = mix(vec3(1), mix(solid, film, isFilm).mul(pointed), max(isFilm, isBlock));
  // A luce spenta brilla il vassoio, dove arriva il file: ciò che sta più in alto resta in ombra e non gli confonde la pianta.
  const low = smoothstep(-1.1, -0.7, positionWorld.y).mul(0.9).oneMinus();
  // Lo spigolo basso della sponda di dietro resta spento: guardato da davanti passerebbe proprio sopra al nome.
  const behind = isSide.oneMinus().mul(step(p.z, 0)).mul(step(p.y, TRAY.y - 0.13));
  const rim = max(arris.add(graze.mul(0.4)), plaque).mul(isBlock).mul(low).mul(behind.oneMinus());
  material.colorNode = vec4(inside.mul(lume.rim(rim as unknown as FloatNode, MINT, 16)), 1);
  return material;
}

/** Le stampe sui fogli e la scacchiera del vassoio. Gli inchiostri coprono, come i livelli dell'app. */
export function createPrint({ map, printed }: WorldSurface, lume: Lume, register: FloatNode): THREE.NodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  const texel = texture(map);
  if (!printed) {
    // La scacchiera schiarisce quando i fogli sono a posto. Al buio non ingrigisce: vicino al petrolio un grigio sembrerebbe marrone.
    material.colorNode = vec4(mix(texel.rgb, vec3(1), register.mul(0.35)).mul(mix(col('#3A7085'), vec3(1), lume.level)), 1);
    return material;
  }
  const merged = userData('glow', 'float') as unknown as FloatNode;
  const hover = userData('hover', 'float') as unknown as FloatNode;
  // Sul margine restano crocini e numero. Il nome del foglio lo dice già la scheda: qui, sei uno sopra l'altro, sarebbero un groviglio.
  const spot = uv();
  const isName = step(spot.x, 0.29).mul(step(0.86, spot.y)).mul(step(spot.y, 0.95)).mul(step(0.1, spot.x));
  const margin = texel.b.mul(merged.oneMinus()).mul(isName.oneMinus()).mul(0.85);
  const cover = max(max(texel.r, texel.g), margin);
  // Al buio la menta tiene ancora un po' di luce: la pianta della pressa è l'icona dell'app, e si deve riconoscere.
  const mint = col(MINT).mul(lume.level.mul(0.5).add(0.5));
  const petrol = col(PETROL).mul(lume.level.mul(0.55).add(0.45));
  const tone = mix(mint, petrol, step(texel.r, max(texel.g, margin))) as unknown as Vec3Node;
  // Indicati, gli inchiostri si accendono invece di sbiancare: sei veli bianchi uno sull'altro farebbero grigio.
  material.colorNode = vec4(tone.mul(hover.mul(0.6).add(1)), cover);
  material.transparent = true;
  material.alphaTest = 0.02;
  return material;
}

/** Secondi che un foglio impiega a cambiare posto. */
const SWAP = 0.62;
/** Numeri tenuti per ogni posto della pila: posizione, inclinazione, rotazione, quanto è fuso con gli altri. */
const KEPT = 6;

/** Il viaggio di un foglio che cambia posto. */
interface Trip {
  /** Da 0 a 1. */
  t: number;
  /** Da dove parte, rispetto a dove arriva. */
  x: number;
  y: number;
  z: number;
  turn: number;
  hop: number;
  /** Quanto esce dalla pila intanto. */
  out: number;
  /** Il posto, anche a metà strada fra due, e l'altezza prima che la pila si allarghi. */
  place: number;
  low: number;
}

interface Leaf {
  group: THREE.Object3D;
  film: THREE.Object3D;
  solid: THREE.Object3D;
  ink: THREE.Object3D;
  trip: Trip;
}
const natural = (): number[] => Array.from({ length: SHEETS }, (_, i) => i);

/**
 * Muove i pezzi della pressa oltre a ciò che fa già da sola: va chiamato dopo di lei, a ogni fotogramma.
 * La pressa sa solo portare il fondo in cima; qui due fogli vicini si scambiano, come con le due frecce dell'app.
 */
export class Pressa {
  private readonly leaves: readonly Leaf[];
  private readonly movers: readonly THREE.Object3D[];
  /** Quale foglio sta in ogni posto, dal fondo: l'ordine che si vede, e quello che la pressa crede di avere. */
  readonly order = natural();
  private readonly inner = natural();
  private readonly slots = new Float32Array(SHEETS * KEPT);

  constructor(private readonly rig: ArtifactRig) {
    const named = (name: string): THREE.Object3D => rig.root.getObjectByName(name)!;
    this.leaves = natural().map((place) => {
      const film = named(`pellicola-${place}`);
      const mesh = (mark: string): THREE.Object3D => film.children.find((child) => child.userData[mark])!;
      const trip = { t: 1, x: 0, y: 0, z: 0, turn: 0, hop: 0, out: 0, place, low: 0 };
      return { group: named(`foglio-${place}`), film, solid: mesh('isSolid'), ink: mesh('surface'), trip };
    });
    this.movers = [named('freccia-corsa'), named('maniglia-corsa')];
  }

  /** 1 = i fogli sono uno solo. */
  get register(): number {
    return Number(this.rig.root.userData.registro ?? 0);
  }

  /** Altezza della punta della freccia. */
  get tip(): number {
    return this.movers[0]!.position.y;
  }

  /** L'ordine in un numero solo, una cifra per posto dal fondo: così lo legge la scheda. */
  get code(): number {
    let code = 0;
    for (const sheet of this.order) code = code * 10 + sheet + 1;
    return code;
  }

  /** Il gruppo del foglio che sta in quel posto. */
  leaf(place: number): THREE.Object3D {
    return this.leaves[this.order[place]!]!.group;
  }

  press(): void {
    this.rig.onControl('premi', 'down');
  }

  /** Un foglio sale o scende di un posto, scambiandosi con chi c'è. Falso se è già in cima o in fondo. */
  shift(sheet: number, by: 1 | -1): boolean {
    const from = this.order.indexOf(sheet);
    const to = from + by;
    if (to < 0 || to >= SHEETS) return false;
    const other = this.order[to]!;
    this.order[to] = sheet;
    this.order[from] = other;
    this.depart(sheet, to, 1.25);
    this.depart(other, from, 0);
    this.stamp();
    return true;
  }

  private depart(sheet: number, to: number, out: number): void {
    const { group, trip } = this.leaves[sheet]!;
    const at = to * KEPT;
    trip.t = 0;
    trip.out = out;
    trip.hop = trip.place - to;
    trip.x = group.position.x - this.slots[at]!;
    trip.y = trip.low - this.slots[at + 1]!;
    trip.z = group.position.z - this.slots[at + 2]!;
    trip.turn = group.rotation.y - this.slots[at + 4]!;
  }

  /** Il posto deciso qui si scrive con un quarto in più: se torna intero, l'ha riscritto la pressa. */
  private stamp(): void {
    this.order.forEach((sheet, place) => {
      this.leaves[sheet]!.film.renderOrder = 10.25 + place;
    });
  }

  /** `wide` 0-1: quanto si allarga la pila per contarne i fogli. */
  update(dt: number, wide: number, isCalm: boolean): void {
    const { leaves, order, inner, slots } = this;
    if (Number.isInteger(leaves[0]!.film.renderOrder)) {
      const second = inner[1];
      leaves.forEach(({ film }, sheet) => {
        inner[film.renderOrder - 10] = sheet;
      });
      // Il suo fondo è passato in cima: succede lo stesso al nostro.
      if (inner[0] === second) order.push(order.shift()!);
      this.stamp();
    }
    // Prima si leggono tutti i posti come li ha lasciati la pressa, poi ci si mettono i fogli nell'ordine voluto.
    for (let place = 0; place < SHEETS; place++) {
      const { group, ink } = leaves[inner[place]!]!;
      const at = place * KEPT;
      slots[at] = group.position.x;
      slots[at + 1] = group.position.y;
      slots[at + 2] = group.position.z;
      slots[at + 3] = group.rotation.x;
      slots[at + 4] = group.rotation.y;
      slots[at + 5] = ink.userData.glow as number;
    }
    for (let place = 0; place < SHEETS; place++) {
      const { group, solid, ink, trip } = leaves[order[place]!]!;
      const at = place * KEPT;
      trip.t = isCalm ? 1 : Math.min(1, trip.t + dt / SWAP);
      const left = 1 - trip.t * trip.t * (3 - 2 * trip.t);
      const out = Math.sin(trip.t * Math.PI) * trip.out;
      trip.place = place + trip.hop * left;
      trip.low = slots[at + 1]! + trip.y * left;
      const loose = clamp((trip.low - flatY(trip.place)) / (openY(trip.place) - flatY(trip.place)), 0, 1.1);
      group.position.set(slots[at]! + trip.x * left, trip.low + wide * FAN * trip.place * loose, slots[at + 2]! + trip.z * left + out);
      group.rotation.set(slots[at + 3]! + out * 0.12, slots[at + 4]! + trip.turn * left, 0);
      ink.userData.glow = slots[at + 5]!;
      solid.userData.glow = 1 - slots[at + 5]!;
    }
    // La freccia sale quanto il foglio più alto, così quando scende lo tocca ancora.
    const last = SHEETS - 1;
    const lift = Math.max(0, (this.tip - flatY(last)) / (openY(last) - flatY(last))) * wide * FAN * last;
    for (const mover of this.movers) mover.position.y += lift;
  }

  /** Tornando qui i fogli sono di nuovo in ordine. */
  reset(): void {
    natural().forEach((place) => {
      this.order[place] = this.inner[place] = place;
      this.leaves[place]!.trip.t = 1;
    });
  }
}
