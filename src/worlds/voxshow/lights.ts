import { add, Fn, texture, vec2 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { BENCH_LAMP, LENS } from './booth';
import { SCREEN, UNIT } from './hall';

/** Colore dell'aria in sala quando il telo non illumina. */
const AIR = new THREE.Color('#7C8F92');
/** Dove si legge la mappa d'ombra, in suoi punti, e quanto conta ogni lettura. */
const PENUMBRA = [[-2.25, 1], [-0.75, 2], [0.75, 2], [2.25, 1]] as const;

/**
 * Il telo è una luce larga: le ombre che manda sono morbide. Il filtro del motore le sfuma con una grana che sul legno si vede a puntini;
 * qui si legge sempre la stessa griglia, abbastanza fitta perché una lettura si fonda nell'altra.
 */
const softShadow = Fn(({ depthTexture, shadowCoord, shadow }: { depthTexture: THREE.DepthTexture; shadowCoord: Vec3Node; shadow: THREE.LightShadow }) => {
  const taps = PENUMBRA.flatMap(([x, across]) =>
    PENUMBRA.map(([y, along]) =>
      texture(depthTexture, shadowCoord.xy.add(vec2(x, y).div(shadow.mapSize.width))).compare(shadowCoord.z).mul((across * along) / 36),
    ),
  );
  return (add as (...nodes: unknown[]) => FloatNode)(...taps);
});

/** Quello che le luci devono sapere a ogni fotogramma. È sempre lo stesso oggetto, riscritto. */
export interface LightCues {
  /** Colore della luce che esce dalle due metà del telo. */
  left: THREE.Color;
  right: THREE.Color;
  /** 0 = la macchina è spenta. */
  power: number;
  /** Quanto l'occhio si è abituato al buio: 1 al leggio, di più in giro per la sala. */
  eye: number;
  /** 0-1: si sta registrando. */
  level: number;
  bass: number;
  /** Quanto la camera è arrivata in ognuno di questi posti, 0-1. */
  atDoor: number;
  atBooth: number;
  atSheets: number;
  atSign: number;
  /** Lampada rossa sopra la porta, 1 = accesa. */
  red: number;
  /** 0-1: la scheda indica il leggio, e la sua lampada si alza. */
  desk: number;
  /** 0-1: sala al buio per la proiezione, in cabina resta solo il fascio. */
  dusk: number;
  /** 0-1: quanto l'oggetto è smontato. */
  apart: number;
  /** Dove passa l'asse della sala. */
  axis: number;
}

/** Gli oggetti che fanno luce o la ricevono. */
interface Props {
  lamp: THREE.Object3D;
  paper: THREE.Object3D;
  sign: THREE.Object3D;
  studio: THREE.Object3D;
}

/** Le luci della sala. Quella che conta è il telo; le altre sono un filo, e ognuna ha una lampada che la giustifica. */
export class Lights {
  /** Colore medio del telo: tinge l'aria e orla le sagome. */
  readonly bounce = new THREE.Color('#E8C79A');
  private readonly sides: readonly THREE.RectAreaLight[];
  private readonly back = new THREE.SpotLight('#FFFFFF', 300, 0, 0.42, 1, 2);
  private readonly front = new THREE.SpotLight('#FFCB9A', 185, 0, 0.6, 1, 2);
  private readonly fill = new THREE.HemisphereLight(AIR, '#3A2414', 0.7);
  private readonly lamp = new THREE.SpotLight('#FFC477', 14, 6, 1.05, 0.9, 1.6);
  private readonly red = new THREE.PointLight('#FF3A26', 0, 9, 1.6);
  private readonly tint = new THREE.Color();

  constructor(
    /** Quello che sta sull'asse della sala, e quello che sta con il leggio. */
    hall: THREE.Group,
    stage: THREE.Group,
    private readonly props: Props,
  ) {
    // La luce che esce dallo schermo, metà per metà: riflessi estesi da queste due, ombre lunghe da `back`.
    this.sides = [-1, 1].map((side) => {
      // Sta davanti alla cornice, non dentro: di taglio ne accenderebbe il bordo con una riga dorata.
      const light = new THREE.RectAreaLight('#FFFFFF', 1.9, SCREEN.w / 2, SCREEN.h);
      light.position.set((side * SCREEN.w) / 4, SCREEN.y, SCREEN.z + 1.3);
      light.rotation.y = Math.PI;
      hall.add(light);
      return light;
    });
    const { back, front, lamp } = this;
    back.position.set(0, 3.2, -13);
    back.target.position.set(0, -0.6, 0);
    back.castShadow = true;
    back.shadow.mapSize.set(512, 512);
    back.shadow.filterNode = softShadow as unknown as typeof back.shadow.filterNode;
    back.shadow.camera.near = 6;
    back.shadow.camera.far = 26;
    back.shadow.bias = -0.0006;
    back.shadow.normalBias = 0.04;
    hall.add(back);
    stage.add(back.target, front, front.target, this.fill, lamp, lamp.target, this.red);
  }

  update(cues: LightCues): void {
    const { left, right, power, eye, level, atDoor, atBooth, atSheets, atSign, desk, dusk, apart, axis } = cues;
    const { sides, back, front, fill, lamp, red, bounce, props } = this;
    sides[0]!.color.copy(left);
    sides[1]!.color.copy(right);
    for (const light of sides) light.intensity = 2.35 * power * (0.6 + eye * 0.4);
    bounce.copy(left).lerp(right, 0.5);
    back.color.copy(bounce);
    back.intensity = 340 * power * (0.7 + eye * 0.3);

    // La luce calda è una sola: segue la camera, e mentre cambia posto si spegne.
    const elsewhere = Math.max(atDoor, atBooth);
    if (elsewhere < 0.5) {
      // Smontati, insegna e capsula si girano verso di lei e le fanno da specchio: allora si sposta di lato.
      front.position.set(3.6 + apart * 3.6, 3.4 + apart * 1.6, 6.4 - apart * 2);
      front.target.position.set(0, 0, 0);
      front.angle = 0.6;
      front.intensity = 185 * (1 + apart * 0.7) * (1 - level * 0.72) * (1 - elsewhere * 2) * (1 - atSign * 0.8);
    } else if (atDoor > atBooth) {
      // Dalla parte dell'applique di sinistra: il battente aperto mostra quella faccia.
      front.position.set(axis - 23.4, -1.4, -31);
      front.target.position.set(axis - 20.2, -5, -34.4);
      front.angle = 0.6;
      front.intensity = 120 * (atDoor * 2 - 1);
    } else {
      // La lampada appesa sul banco della cabina.
      front.position.set(axis + LENS.x + BENCH_LAMP.x * UNIT, LENS.y + (BENCH_LAMP.y + 0.02) * UNIT, LENS.z + BENCH_LAMP.z * UNIT);
      front.target.position.set(axis + LENS.x + 0.1 * UNIT, LENS.y - 0.34 * UNIT, LENS.z + 0.5 * UNIT);
      front.angle = 1.3;
      front.intensity = 32 * (atBooth * 2 - 1) * (1 - dusk * 0.8);
    }
    // La luce che rimbalza in sala è quella del telo: cambia tinta con la scena proiettata.
    fill.intensity = (0.7 + (eye - 1) * 0.55 * power) * (1 - level * 0.6);
    const peak = Math.max(0.02, bounce.r, bounce.g, bounce.b);
    fill.color.copy(AIR).lerp(this.tint.copy(bounce).multiplyScalar(1 / peak), Math.min(0.8, (eye - 1) * 0.5));

    props.lamp.getWorldPosition(lamp.position);
    lamp.position.y += 0.18;
    lamp.position.z += 0.5;
    props.paper.getWorldPosition(lamp.target.position);
    lamp.target.position.y -= 0.25;
    // Registrando la sala si spegne: con meno luce il foglio resta leggibile e sembra comunque più forte.
    lamp.intensity = (1.9 - level * 0.3 + desk * 1.5) * (1 - atSheets * 0.5 - atSign * 0.85);

    if (atDoor > 0.4) {
      props.studio.getWorldPosition(red.position);
      red.decay = 1.6;
      red.intensity = cues.red * 26 * (atDoor * 1.7 - 0.7);
    } else {
      // La spia tinge la sala fino in fondo; alla macro sul foglio si tira indietro, se no lo brucia.
      props.sign.getWorldPosition(red.position);
      red.position.y += 0.1;
      red.position.z += 1.6 - atSheets * 1.1;
      red.decay = 1;
      red.intensity = level * (4.2 + cues.bass * 3) * (1 - atSheets * 0.55);
    }
  }

  dispose(): void {
    this.back.dispose();
    this.front.dispose();
    this.lamp.dispose();
  }
}
