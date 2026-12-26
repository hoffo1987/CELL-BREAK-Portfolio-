import * as THREE from 'three/webgpu';
import { abs, float, length, max, mix, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { circlePoints } from '../../engine/artifacts/kit';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { WorldFrame } from '../../engine/worlds/types';
import { card, Cutter, KRAFT, LAYER, snip, type Workshop } from './cutter';
import type { Labels } from './labels';
import type { Daylight } from './light';
import { cellOf, type MedalState } from './objectives';
import { FLOOR, torn } from './sea';
import type { Pt } from './shapes';

/**
 * Ciò che il teatro attacca all'oggetto e che lo segue quando lo si gira: il sostegno dietro alla medaglia, l'appunto
 * sul legno e la lente appesa sopra al byte. In più, la dimostrazione delle tre conferme mentre se ne legge.
 */

/** La striscia col byte, nelle misure della base: centro, larghezza, altezza e faccia. */
const STRIP = { x: -0.5775, y: -0.12, w: 1.88, h: 0.404, z: 0.472 };
const CELL = STRIP.w / 8;
/** Il primo bit a sinistra: da lì la lente comincia a leggere. */
const START = STRIP.x - STRIP.w / 2 + CELL / 2;
/** La lente: raggio del vetro, quanto ingrandisce, quanto sta staccata dal legno. */
const GLASS = 0.235;
const ZOOM = 1.75;
const GAP = 0.17;
/** Da dove cala: più su del bordo dello schermo, anche visto dalla posa di riposo. */
const LOFT = 5;

/** Tempi di Gameplay.cs, con le conferme rallentate come nell'oggetto: vere sarebbero a un decimo di secondo. */
const SETTLE = 0.75;
const CONFIRM = 0.34;
const DONE = SETTLE + CONFIRM * 3;
const HOLD = 2.6;
const REST = 0.8;
/** Quando si alzano la levetta e, dopo, le tre conferme. */
const STEPS = [0, SETTLE, SETTLE + CONFIRM, SETTLE + CONFIRM * 2] as const;

/** La levetta della base: coricata in avanti, e quanto gira per stare dritta. */
const LEVER = { down: 1.72, travel: 1.84 } as const;
/** La casella del bit, col suo filetto: larghezza, altezza e quota del bordo in alto. */
const SLOT = { w: 0.226, h: 0.288, top: -0.027 } as const;
/** L'uno, ritagliato nella forma del carattere della striscia. */
const ONE: readonly Pt[] = [
  [-0.048, -0.0765], [0.052, -0.0765], [0.052, -0.047], [0.021, -0.047], [0.021, 0.0765], [-0.006, 0.0765],
  [-0.052, 0.044], [-0.037, 0.018], [-0.016, 0.032], [-0.016, -0.047], [-0.048, -0.047],
];

/** Un ribaltamento, da 0 a 1: arriva svelto, passa di poco il segno e torna. */
const tip = (t: number): number => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;

const { clamp } = THREE.MathUtils;

export interface Riders {
  /** Dove sta la levetta lungo il legno: sopra alla casella del bit. */
  readonly bitX: number;
  /** Il mare finto si ferma mentre si aspetta che la partita sia stabile. */
  readonly isWaiting: boolean;
  /** Il raggio tocca il manico o l'orlo della lente: da lì la si prende. */
  touches(ray: THREE.Ray): boolean;
  /** Fa scorrere la lente lungo la striscia, dove punta il raggio. `isFirst`: la mano la prende adesso. */
  slide(ray: THREE.Ray, isFirst: boolean): void;
  update(frame: WorldFrame): void;
  reset(): void;
  dispose(): void;
}

export function buildRiders(shop: Workshop, parent: THREE.Object3D, labels: Labels, rig: ArtifactRig, light: Daylight): Riders {
  const state = rig.root.userData.wiiu as MedalState;
  const base = rig.parts.find((part) => part.id === 'bit')!.object;
  const follow = (): THREE.Group => {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    parent.add(group);
    return group;
  };

  // ---------------------------------------------------------------- sostegno della medaglia
  const whole = follow();
  const prop = new Cutter();
  const height = 0.62 - FLOOR;
  prop.block(0.17, height, 0.07, '#D6A871', { at: [0, FLOOR + height / 2, -0.62] });
  prop.sheet([[0, 0], [0.86, 0], [0, 1.5]], { top: '#C98F52', back: '#C98F52' }, { depth: 0.07, isWood: true, at: [0, FLOOR, -0.66], rot: [0, Math.PI / 2, 0] });
  prop.rod([0, 0.3, -0.36], [0, 0.3, -0.82], 0.055, '#E3C08C', 'wood', 14);
  for (const [r, z, color] of [[0.34, -0.45, KRAFT], [0.23, -0.5, '#EFE3C8'], [0.17, -0.69, KRAFT]] as const) {
    prop.sheet(circlePoints(r, 36), { top: color, back: color }, { depth: 0.045, at: [0, 0.3, z] });
  }
  // La farfalla che stringe il perno, e il nastro che tiene ferma la stecca.
  for (const flip of [-1, 1]) {
    const wing = ([[0.03, -0.04], [0.2, -0.09], [0.24, 0], [0.2, 0.09], [0.03, 0.04]] as const).map(([x, y]): Pt => [x * flip, y]);
    prop.sheet(wing, { top: '#C9CDD0', back: '#AEB5BB' }, { depth: 0.03, at: [0, 0.3, -0.8], rot: [0, 0, 0.6] });
  }
  prop.solid(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 16), 'thread', '#AEB5BB', { at: [0, 0.3, -0.8], rot: [Math.PI / 2, 0, 0] });
  for (const [y, r] of [[-0.42, 0.06], [-1.35, -0.05]] as const) prop.tape(torn(0.78, 0.26, y * 3), labels.tape, { at: [0, y, -0.66], rot: [0, Math.PI, r] });
  const stand = shop.put(prop, whole);
  stand.layers.enable(LAYER.close);

  // ---------------------------------------------------------------- appunto e lente, sulla base
  const onBase = follow();
  const note = new Cutter().tape(torn(0.62, 0.128, 3), labels.taped.reads, { at: [0.94, -0.275, 0.4745], rot: [0, 0, -0.02] });
  shop.put(note, onBase).layers.enable(LAYER.close);

  const loupe = new THREE.Group();
  onBase.add(loupe);
  const rim = new Cutter();
  rim.sheet(circlePoints(GLASS + 0.075, 56), { top: '#F0C250', foot: '#D9A23A', low: -0.3, high: 0.3 }, { depth: 0.04, holes: [circlePoints(GLASS, 52)] });
  rim.sheet(circlePoints(GLASS + 0.05, 56), { top: '#0F5F9F' }, { depth: 0.02, holes: [circlePoints(GLASS + 0.022, 52)], at: [0, 0, 0.028] });
  const [c, s] = [Math.cos(-0.92), Math.sin(-0.92)];
  rim.rod([c * 0.29, s * 0.29, 0], [c * 0.78, s * 0.78, 0.01], 0.034, '#B4532F', 'wood', 14);
  rim.rod([c * 0.29, s * 0.29, 0], [c * 0.36, s * 0.36, 0], 0.041, '#F0C250', 'thread', 14);
  rim.tape(snip(card(0.56, 0.125), 0.003, 0.06), labels.taped.every, { at: [c * 0.57, s * 0.57, 0.044], rot: [0, 0, -0.92] });
  for (const side of [-1, 1]) {
    rim.solid(new THREE.TorusGeometry(0.02, 0.007, 6, 14), 'thread', '#EFE3C4', { at: [side * 0.17, 0.25, 0.005] });
    rim.rod([side * 0.17, 0.26, 0.005], [side * 0.1, LOFT, 0.005], 0.006, '#EFE3C4', 'thread', 5);
  }
  shop.put(rim, loupe).layers.enable(LAYER.close);

  const strip = base.getObjectByName('byte')?.children.find((child) => child.userData.surface)?.userData.surface as { map: THREE.Texture } | undefined;
  const centre = uniform(new THREE.Vector2(STRIP.x, STRIP.y));
  const lens = new THREE.MeshLambertNodeMaterial();
  lens.lightsNode = light.print;
  if (strip) {
    // Il vetro mostra la stessa striscia, più grande e un poco gonfia verso il bordo, con la finestra che ci si specchia.
    const at = uv().sub(0.5).mul(2);
    const r = length(at);
    const seen = centre.add(at.mul(GLASS / ZOOM).mul(r.mul(r).mul(0.16).add(0.92)));
    const spot = vec2(seen.x.sub(STRIP.x - STRIP.w / 2).div(STRIP.w), seen.y.sub(STRIP.y - STRIP.h / 2).div(STRIP.h));
    const inside = step(abs(spot.x.sub(0.5)), 0.5).mul(step(abs(spot.y.sub(0.5)), 0.5));
    const page = mix(vec3(0.6, 0.38, 0.17), texture(strip.map, spot).rgb, inside);
    const glare = smoothstep(0.05, 0.02, abs(at.x.add(at.y.mul(0.5)).add(0.5)).sub(0.09)).mul(smoothstep(0.98, 0.8, r));
    lens.colorNode = vec4(page.mul(smoothstep(1.08, 0.72, r).mul(0.45).add(0.55)), 1);
    lens.emissiveNode = vec3(1, 1, 0.97).mul(max(glare.mul(0.22), float(0)));
  }
  const glass = new THREE.Mesh(shop.keep(new THREE.CircleGeometry(GLASS, 48)), lens);
  glass.position.z = -0.004;
  loupe.add(glass);

  // ---------------------------------------------------------------- il bit che si alza nella dimostrazione
  // La striscia la riscrive l'oggetto, e solo quando il bit si alza davvero: qui sulla casella cade un cartoncino, mentre la levetta sale.
  const flap = new THREE.Group();
  onBase.add(flap);
  const one = new Cutter();
  one.sheet(snip([[-SLOT.w / 2, -SLOT.h], [SLOT.w / 2, -SLOT.h], [SLOT.w / 2, 0], [-SLOT.w / 2, 0]], 0.0015, 0.06), { top: '#0064A8' }, { depth: 0.012 });
  one.sheet(ONE, { top: '#FFE696' }, { depth: 0.01, rim: 0.003, at: [0, -SLOT.h / 2, 0.011] });
  shop.put(one, flap).layers.enable(LAYER.close);
  const lever = rig.root.getObjectByName('levetta')!;
  const stick = rig.root.getObjectByName('asta')!;

  const tokens = [0, 1, 2].map((i) => rig.root.getObjectByName(`conferma-${i}`)!);
  /** Quanto sono ribaltate la levetta e le tre conferme. */
  const flips = new Float32Array(STEPS.length);
  /** Secondi della dimostrazione, da quando si alza la levetta: sotto lo zero aspetta di cominciare. */
  let clock = -REST;
  let told = state.objective;
  /** Dove l'ha portata la mano, e quanto lontano dal centro del vetro la tiene. `null`: va da sola sul bit. */
  let aimed: number | null = null;
  let grip = 0;
  let x = START;
  let speed = 0;
  let lowered = 0;
  let scan = 0;
  const plane = new THREE.Plane();
  const inverse = new THREE.Matrix4();
  const local = new THREE.Ray();
  const hit = new THREE.Vector3();
  /** Porta in `hit` il punto in cui il raggio attraversa il piano della lente, nelle misure della base. */
  const cross = (ray: THREE.Ray): boolean => {
    local.copy(ray).applyMatrix4(inverse.copy(base.matrixWorld).invert());
    plane.normal.set(0, 0, 1);
    plane.constant = -(STRIP.z + GAP);
    return local.intersectPlane(plane, hit) !== null;
  };

  return {
    get bitX() {
      return lever.position.x;
    },
    get isWaiting() {
      return clock >= 0 && clock < DONE;
    },
    touches(ray) {
      if (lowered < 0.6 || !cross(ray)) return false;
      const dx = hit.x - x;
      const dy = hit.y - STRIP.y + 0.045;
      // Lontananza dall'asse del manico, che parte dal centro del vetro.
      const along = clamp(dx * c + dy * s, 0, 0.84);
      return Math.hypot(dx - c * along, dy - s * along) < (along < 0.2 ? GLASS + 0.12 : 0.22);
    },
    slide(ray, isFirst) {
      if (!cross(ray)) return;
      if (isFirst) grip = x - hit.x;
      aimed = clamp(hit.x + grip, START, START + STRIP.w - CELL);
    },
    reset() {
      clock = -REST;
      flips.fill(0);
      lowered = 0;
    },
    update({ dt, explode, shot, reducedMotion }) {
      whole.matrix.copy(rig.root.matrixWorld);
      onBase.matrix.copy(base.matrixWorld);
      whole.matrixWorldNeedsUpdate = onBase.matrixWorldNeedsUpdate = true;
      // Smontata, la medaglia non ha più bisogno di chi la regge.
      stand.position.y = -explode * 4;
      stand.visible = explode < 0.98;

      // La lente scende quando si racconta della lettura: scorre la riga una volta e si ferma sul bit.
      const near = shot('bit');
      const goal = near > 0.4 ? 1 : 0;
      lowered = reducedMotion ? goal : lowered + (goal - lowered) * Math.min(1, dt * 3.4);
      loupe.visible = lowered > 0.004;
      if (!loupe.visible) {
        aimed = null;
        x = START;
        speed = scan = 0;
      } else {
        if (goal > 0) scan = Math.min(1, scan + dt / 2.6);
        const bit = STRIP.x - STRIP.w / 2 + (cellOf(state.objective.mask) + 0.5) * CELL;
        // Quando la si ritira sale dritta da dove sta.
        const wanted = goal === 0 ? x : (aimed ?? (reducedMotion ? bit : START + (bit - START) * THREE.MathUtils.smootherstep(scan, 0.25, 1)));
        speed += ((wanted - x) * 60 - speed * 11) * dt;
        x = reducedMotion ? wanted : x + speed * dt;
        loupe.position.set(x, STRIP.y - 0.045 + (1 - lowered) * LOFT, STRIP.z + GAP);
        loupe.rotation.z = clamp(-speed * 0.12, -0.3, 0.3);
        centre.value.set(x, STRIP.y - 0.045);
      }

      // La dimostrazione: il bit diventa 1, si aspetta che la partita sia stabile, arrivano le tre letture.
      // Si ritira se il bit lo si alza davvero, e ricomincia con ogni obiettivo.
      const isRaised = stick.rotation.x < LEVER.down - LEVER.travel / 2;
      const isTold = shot('conferme') > 0.6 && state.objective === told && !isRaised && state.checks === 0 && !state.isUnlocked;
      told = state.objective;
      if (!isTold || clock > DONE + HOLD) clock = -REST;
      else clock = reducedMotion ? DONE : clock + dt;
      for (let i = 0; i < flips.length; i++) {
        const goal = clock > STEPS[i]! ? 1 : 0;
        const flip = (flips[i] = reducedMotion ? goal : flips[i]! + clamp(goal - flips[i]!, -dt * 4.5, dt * 5.5));
        if (flip === 0) continue;
        // Tra la dimostrazione e l'oggetto vince chi è più alzato: quando uno lascia, l'altro c'è già.
        const { rotation } = i === 0 ? stick : tokens[i - 1]!;
        rotation.x = Math.min(rotation.x, i === 0 ? LEVER.down - tip(flip) * LEVER.travel : (1 - tip(flip)) * Math.PI);
      }
      flap.visible = flips[0]! > 0;
      flap.position.set(lever.position.x, SLOT.top, STRIP.z + 0.009);
      // Passato il segno sbatte sul legno e rimbalza.
      flap.rotation.x = -Math.abs(1 - tip(flips[0]!)) * 1.5;
    },
    dispose: () => lens.dispose(),
  };
}
