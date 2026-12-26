import * as THREE from 'three/webgpu';
import { texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { chamferRect } from '../../engine/artifacts/kit';
import type { WorldPalette } from '../../engine/worlds/shading';
import type { Vec3Node, WorldFrame } from '../../engine/worlds/types';
import { Cutter, type Workshop } from './cutter';
import { PULLEYS } from './frame';
import type { Daylight } from './light';
import { buildCoin, createNotice, NOTICE, NOTICE_SHEET } from './notice';
import { type MedalState, type Objective, OBJECTIVES, TOAST_SECONDS } from './objectives';

/**
 * Il cartiglio dello sblocco, appeso a due spaghi. Scende sopra alla scena quando ci si sblocca una medaglia; nella
 * sezione che lo racconta pende dalle carrucole del teatro e fa vedere, uno dopo l'altro, gli obiettivi del catalogo.
 */

const FRAME = { w: NOTICE.w + 0.1, h: NOTICE.h + 0.1 };
/** Dove pende per farsi guardare: sopra alla medaglia, un dito più avanti. */
export const HOOK = { x: 0, y: 2.72, z: PULLEYS.z };

/** Come entra e come esce: `easeBack` e tempi di Notification.cs. */
const IN = 0.5;
const OUT = 0.42;
function dropOf(seconds: number): number {
  if (seconds < 0) return 0;
  const left = TOAST_SECONDS - seconds;
  if (left < OUT) return Math.max(0, 1 - (1 - Math.max(0, left) / OUT) ** 3);
  const t = Math.min(1, seconds / IN) - 1;
  return 1 + 2.70158 * t ** 3 + 1.70158 * t ** 2;
}

/** La moneta: grigia finché il cartiglio scende, poi un giro e mezzo e resta sul lato a colori. */
const SPIN = { from: 0.5, long: 1.05 };
const coinTurn = (seconds: number): number => {
  const t = THREE.MathUtils.clamp((seconds - SPIN.from) / SPIN.long, 0, 1);
  return Math.PI * (1 + 3 * (1 - (1 - t) ** 3));
};
/** Tra un cartiglio e l'altro: quando si alternano da soli, e quando si è tirato lo spago per vedere il prossimo. */
const PAUSE = 0.7;
const PULLED = 0.12;

export interface SlipMoment {
  state: MedalState;
  /** Quanto la scena è alla posa di riposo e quanto alla sezione della notifica, 0-1. */
  rest: number;
  told: number;
  /** Spostamento laterale del teatro per unità di profondità. */
  lean: number;
  /** Quanto lontano dalla camera si appende il cartiglio dello sblocco. */
  near: number;
  /** Quanto si è dietro le quinte, 0-1: lì il cartiglio ha la lampadina alle spalle. */
  behind: number;
  wind: number;
}

export interface Slip {
  group: THREE.Group;
  /** Quanto è sceso, 0-1. */
  readonly drop: number;
  /** Pende dalle carrucole del teatro, e si può tirare. */
  readonly isHung: boolean;
  /** Tira lo spago: il cartiglio torna su e scende il prossimo. */
  pull(): void;
  update(frame: WorldFrame, moment: SlipMoment): void;
  reset(): void;
  dispose(): void;
}

export function buildSlip(
  shop: Workshop,
  parent: THREE.Object3D,
  palette: WorldPalette,
  grain: THREE.Texture,
  light: Daylight,
  camera: THREE.PerspectiveCamera,
  reducedMotion: boolean,
): Slip {
  const notice = createNotice();
  const group = new THREE.Group();
  parent.add(group);
  shop.put(new Cutter().sheet(chamferRect(FRAME.w, FRAME.h, 0.07), { top: '#F0C250', foot: '#D9A23A', low: -0.3, high: 0.3 }, { depth: 0.05 }), group);
  const notePaper = new THREE.MeshLambertNodeMaterial();
  notePaper.colorNode = vec4(texture(notice.texture).rgb.mul(texture(grain, uv().mul(vec2(2.1, 0.55))).r.sub(0.5).mul(0.16).add(1)), 1);
  notePaper.lightsNode = light.paper;
  const glow = uniform(0);
  notePaper.emissiveNode = texture(notice.texture).rgb.mul(vec3(0.62, 0.42, 0.22)).mul(glow) as unknown as Vec3Node;
  const face = new THREE.Mesh(shop.keep(new THREE.PlaneGeometry(NOTICE.w, NOTICE.h)), notePaper);
  face.position.z = 0.028;
  face.receiveShadow = true;
  group.add(face);
  // La barra del tempo che resta, lungo il bordo basso della pergamena.
  const long = NOTICE.w * (1 - NOTICE_SHEET);
  const strip = new Cutter().sheet([[0, -0.016], [long, -0.016], [long, 0.016], [0, 0.016]], { top: '#0096CE' }, { depth: 0.02, rim: 0.002 });
  const bar = shop.put(strip, group, [NOTICE.w * (NOTICE_SHEET - 0.5), -NOTICE.h / 2 + 0.016, 0.035]);
  // Due spaghi alti uno, da allungare fino alle carrucole o fuori dallo schermo.
  const threads = new Cutter();
  const knots = new Cutter();
  for (const x of [-PULLEYS.x, PULLEYS.x]) {
    threads.rod([x, 0, 0], [x, 1, 0], 0.011, '#EFE3C4', 'thread', 6);
    knots.solid(new THREE.TorusGeometry(0.034, 0.013, 8, 16), 'thread', '#EFE3C4', { at: [x, FRAME.h / 2 - 0.03, 0.02], rot: [0.5, 0, 0] });
  }
  const lines = shop.put(threads, group, [0, FRAME.h / 2 - 0.02, 0]);
  shop.put(knots, group);
  const coins = OBJECTIVES.map((objective) => buildCoin(shop, group, palette, objective));

  let shown: Objective | null = null;
  const show = (objective: Objective): void => {
    if (shown === objective) return;
    shown = objective;
    notice.paint(objective);
    coins.forEach((coin, i) => {
      coin.visible = OBJECTIVES[i] === objective;
    });
  };

  /** Il posto che la scheda lascia al cartiglio (`.wu-sky`) e la finestra che lo contiene, in pixel. `aspect` 0 = da rileggere. */
  const sky = { x: 0, y: 0, w: 0, h: 0, wide: 1, high: 1, aspect: 0 };
  const findSky = (): void => {
    const box = document.querySelector('#scheda .wu-sky')?.getBoundingClientRect();
    if (!box) return;
    const [wide, high] = [innerWidth, innerHeight];
    Object.assign(sky, { x: box.x + box.width / 2, y: box.y + box.height / 2, w: box.width, h: box.height, wide, high, aspect: camera.aspect });
  };

  const ray = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const upright = new THREE.Quaternion();
  const tilt = new THREE.Euler();
  let drop = 0;
  let wasToast = false;
  /** Secondi del cartiglio che si mostra da solo, -1 = nessuno. */
  let clock = -1;
  let pause = PAUSE;
  let turn = 0;
  let sway = 0;
  let swayV = 0;

  return {
    group,
    get drop() {
      return drop;
    },
    get isHung() {
      return clock >= 0 && drop > 0.5;
    },
    pull() {
      clock = Math.max(clock, TOAST_SECONDS - OUT);
      pause = PULLED;
      swayV += 1.6;
    },
    reset() {
      drop = 0;
      clock = -1;
      wasToast = false;
      group.visible = false;
    },
    update({ dt, time }, { state, rest, told, lean, near, behind, wind }) {
      const isToast = state.toast >= 0;
      if (isToast && !wasToast) sky.aspect = 0;
      wasToast = isToast;
      if (isToast) {
        clock = -1;
        show(state.objective);
      } else if (told > 0.55 && clock < 0 && drop === 0) {
        // Il primo che scende è l'obiettivo che si ha davanti.
        turn = OBJECTIVES.indexOf(state.objective);
        clock = 0;
      } else if (clock >= 0) {
        if (told < 0.3) clock = Math.max(clock, TOAST_SECONDS - OUT);
        // Senza animazioni resta appeso finché non lo si tira o non si va altrove.
        if (!reducedMotion || clock < 1 || clock >= TOAST_SECONDS - OUT) clock += dt;
        if (clock > TOAST_SECONDS + pause) {
          turn = (turn + 1) % OBJECTIVES.length;
          clock = told > 0.3 ? 0 : -1;
          pause = PAUSE;
        }
      }
      if (clock >= 0) show(OBJECTIVES[turn]!);

      const seconds = isToast ? state.toast : clock;
      // Se si riabbassa il bit prima della fine, il cartiglio torna su da solo.
      if (reducedMotion) drop = seconds >= 0 && seconds < TOAST_SECONDS ? 1 : 0;
      else drop = seconds >= 0 ? dropOf(seconds) : Math.max(0, drop - dt / 0.25);
      if (drop > 0 && isToast && sky.aspect !== camera.aspect) findSky();
      const isPinned = clock < 0;
      glow.value = behind;
      group.visible = drop > 0.002 && (!isPinned || sky.aspect > 0);
      if (!group.visible) return;

      // Un'oscillazione che si spegne: la riaccendono il vento e chi tira lo spago.
      swayV += (-sway * 14 - swayV * 1.3 + wind * 1.5) * dt;
      sway += swayV * dt;
      const still = reducedMotion ? 0 : 1;
      const swing = (sway * 0.22 + Math.sin(time * 1.7) * 0.008) * still;
      if (isPinned) {
        // Sullo schermo è sempre grande uguale, quanto basta per leggerlo: la camera intanto va dove vuole.
        const tan = Math.tan((camera.fov * Math.PI) / 360);
        const y = sky.y - (1 - drop) * (sky.y + sky.h);
        ray.set(((2 * sky.x) / sky.wide - 1) * tan * camera.aspect, (1 - (2 * y) / sky.high) * tan, -1).applyQuaternion(camera.quaternion);
        camera.getWorldDirection(forward);
        // A riposo sta davvero nel teatro, un dito davanti alla medaglia; altrove guarda la camera, davanti a ciò che sporge.
        const inside = forward.z < -0.2 ? (HOOK.z - camera.position.z) / ray.z : near;
        const depth = THREE.MathUtils.lerp(near, inside, rest);
        group.position.copy(camera.position).addScaledVector(ray, depth);
        group.scale.setScalar((Math.min(sky.w / FRAME.w, sky.h / FRAME.h) * 2 * tan * depth) / sky.high);
        group.quaternion.copy(camera.quaternion).slerp(upright.setFromEuler(tilt.set(0, 0, swing)), rest);
        lines.scale.y = 9 / group.scale.x;
      } else {
        group.position.set(HOOK.x + lean * HOOK.z, HOOK.y + (1 - drop) * 3.4, HOOK.z);
        group.scale.setScalar(1);
        group.quaternion.setFromEuler(tilt.set(swing * 0.5, swing * 1.4, swing * 0.5));
        lines.scale.y = Math.max(0.05, PULLEYS.y - group.position.y - FRAME.h / 2);
      }
      coins[OBJECTIVES.indexOf(shown!)]!.rotation.y = reducedMotion ? 0 : coinTurn(seconds >= 0 ? seconds : TOAST_SECONDS);
      if (seconds >= 0) bar.scale.x = Math.max(0.001, reducedMotion && !isToast ? 1 : 1 - Math.min(1, seconds / TOAST_SECONDS));
    },
    dispose() {
      notice.texture.dispose();
      notePaper.dispose();
    },
  };
}
