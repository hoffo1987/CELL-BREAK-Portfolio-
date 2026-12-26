import * as THREE from 'three/webgpu';
import type { WorldFrame } from '../../engine/worlds/types';
import { type DetourName, type Detours, ROUTES } from './detours';
import { CELL, MID } from './grid';
import { ISLETS, type IsletName } from './islets';
import type { Lens } from './lens';
import { FRAMINGS, type Point } from './shots';

/** Che cosa cambia nella scena quando la camera è in un posto: la messa a fuoco, da dove arriva la luce, che astro si vede, dove cade l'ombra. */

type ShotName = keyof typeof FRAMINGS;
export const SHOT_NAMES = Object.keys(FRAMINGS) as ShotName[];

interface Stage {
  /** Distanza a fuoco in cubi e apertura del diaframma. */
  focus?: number;
  aperture?: number;
  /** Verso il sole, in coordinate dell'isola, e di quanto la luce arriva da più in alto del disco che si vede. */
  light?: Point;
  lift?: number;
  /** Quanto è grande l'astro nel cielo, in tangenti, e quanto sono forti i raggi. */
  star?: number;
  rays?: number;
  /** Quanta luce in più rimandano le nuvole: 1 = quella dell'ora. E quanta ne dà in più la luna, dove non ci sono lanterne. */
  fill?: number;
  moon?: number;
  /** Quanta ne arriva sotto un tetto: davanti a una stanza l'occhio si abitua al buio. */
  indoors?: number;
  /** Centro e mezzo lato della zona in cui l'ombra è nitida, in cubi. */
  shade: { at: Point; half: number };
}

/** Quanto cielo arriva al coperto quando l'occhio è fuori, al sole. */
const INDOORS = 0.34;
/** A riposo l'ombra prende tutta l'isola. */
const WHOLE = 131;
/**
 * Un isolotto e il fianco dell'isola che gli sta dietro. La luce arriva da dietro le spalle di chi guarda: quella dell'ora ne lascerebbe
 * due in controluce, e di notte sarebbero sagome nere.
 */
const portrait = (name: IsletName, light?: Point): Stage => {
  const [x, y, z] = ISLETS.find((islet) => islet.name === name)!.home;
  const outwards = Math.atan2(z, x) - 0.35;
  return {
    light: light ?? [Math.cos(outwards), 0.85, Math.sin(outwards)],
    fill: 1.5,
    moon: 1.9,
    shade: { at: [(x / CELL) * 0.68, y / CELL + MID, (z / CELL) * 0.68], half: WHOLE },
  };
};

const STAGES: Readonly<Record<ShotName | DetourName, Stage>> = {
  chioma: { light: [-0.5, 1.15, 1.1], fill: 1.3, shade: { at: [6, 26, 34], half: 62 } },
  torii: { light: [-10.4, -1.2, 24.6], lift: 0.2, star: 0.08, rays: 0.8, shade: { at: [-6, 14, 34], half: 48 } },
  pagoda: { light: [1.1, 0.8, 1.2], fill: 2.2, shade: { at: [-6, 44, 8], half: 84 } },
  cascata: { focus: 56, aperture: 0.14, light: [-0.9, 1.15, 1.5], shade: { at: [-32, 20, 4], half: 56 } },
  carpe: { shade: { at: [40, 40, 14], half: 62 } },
  isolotto: { shade: { at: [70, 30, 30], half: 104 } },
  sotto: { fill: 4, shade: { at: [10, -10, 20], half: 74 } },
  zen: { focus: 46, aperture: 0.09, light: [1.7, 1.35, 1.1], fill: 1.25, indoors: 0.85, shade: { at: [50, 10, 14], half: 44 } },
  nuvole: { light: [-0.03, 0.17, -1], star: 0.055, rays: 0.35, fill: 1.3, shade: { at: [0, 20, 0], half: 130 } },
  cubi: { shade: { at: [0, MID, 0], half: WHOLE } },
  piccola: { light: [-1.2, 1.1, 0.9], fill: 1.3, shade: { at: [-44, 46, -18], half: 70 } },
  gru: { shade: { at: [40, 40, 14], half: 62 } },
  ciliegio: portrait('ciliegio'),
  pino: portrait('pino'),
  acero: portrait('acero'),
  santuario: portrait('santuario', [-1, 0.85, -0.2]),
};

export class Staging {
  /** Verso cui spostare la luce, e quanto. */
  readonly light = new THREE.Vector3();
  weight = 0;
  lift = 0;
  star = 0;
  rays = 0;
  fill = 1;
  moon = 1;
  indoors = INDOORS;
  /** Quanto si è lontani dalle inquadrature ravvicinate: 1 = si guarda l'isola intera. */
  wide = 1;
  readonly shade = new THREE.Vector3();
  half = WHOLE * CELL;
  private readonly point = new THREE.Vector3();
  private there = 0;
  private aperture = 0;
  private focus = 0;

  constructor(private readonly lens: Lens) {}

  update(shot: WorldFrame['shot'], detours: Detours, isWideScreen: boolean): void {
    this.weight = this.lift = this.star = this.half = this.there = this.rays = this.aperture = this.focus = 0;
    this.fill = this.moon = 1;
    this.indoors = INDOORS;
    this.light.set(0, 0, 0);
    this.shade.set(0, 0, 0);
    for (let i = 0; i < SHOT_NAMES.length; i++) this.add(SHOT_NAMES[i]!, shot(SHOT_NAMES[i]!) * (1 - detours.away(SHOT_NAMES[i]!)));
    for (let i = 0; i < ROUTES.length; i++) this.add(ROUTES[i]!.name, shot(ROUTES[i]!.from) * detours.weights[i]!);
    if (this.weight > 0.001) this.light.normalize();
    this.weight = Math.min(1, this.weight);
    this.half += Math.max(0, 1 - this.there) * WHOLE * CELL;
    this.wide = THREE.MathUtils.clamp((1 - this.there - shot('isola')) * 1.6 - 0.6, 0, 1);
    const { u } = this.lens;
    // In verticale la striscia è stretta: la sfocatura la impasterebbe.
    u.aperture.value = isWideScreen ? this.aperture : 0;
    if (this.focus > 0) u.focus.value = Math.max(0.2, this.focus * CELL);
  }

  private add(name: ShotName | DetourName, w: number): void {
    if (w < 0.001) return;
    const { light, lift = 0, shade, star = 0, rays = 0, fill = 1, moon = 1, indoors = INDOORS, aperture = 0, focus = 0 } = STAGES[name];
    const { point } = this;
    this.there += w;
    if (light) {
      this.light.addScaledVector(point.set(light[0], light[1], light[2]).normalize(), w);
      this.weight += w;
    }
    this.shade.addScaledVector(point.set(shade.at[0], shade.at[1] - MID, shade.at[2]), w * CELL);
    this.half += shade.half * w * CELL;
    this.lift += lift * w;
    this.star += star * w;
    this.rays += rays * w;
    this.fill += (fill - 1) * w;
    this.moon += (moon - 1) * w;
    this.indoors += (indoors - INDOORS) * w;
    this.aperture += aperture * w;
    this.focus += focus * w;
  }
}
