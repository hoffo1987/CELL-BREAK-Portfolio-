import * as THREE from 'three/webgpu';
import { abs, attribute, exp, float, floor, fract, max, min, mix, positionGeometry, sin, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { clamp } from '../../engine/physics';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { ICON, tray, arrow } from './icona';
import { chance, col, gel, ink, type Lume, MINT, slab } from './luce';
import type { Cosa } from './mani';
import type { Scritte } from './scritte';
import { createVisore } from './visore';

/**
 * Il video a pezzi. Tre versioni della stessa pellicola, dalla più rada alla più fitta: resta la più fitta, i suoi spezzoni si allineano,
 * si saldano, e sotto si aggancia la colonna del suono. Poi la luce si abbassa e il video parte: nei fotogrammi la freccia scende nel vassoio.
 */

const PIECES = 4;
const FRAMES = 3;
const PITCH = 0.72;
const LONG = FRAMES * PITCH;
const WIDE = 0.92;
const SOUND = 0.34;
const TOTAL = PIECES * LONG;
/** Versioni, dalla più rada: distanza dalla fila buona e passo del retino. */
const ROWS = [{ z: -2.02, screen: 0.13 }, { z: -1.01, screen: 0.065 }, { z: 0, screen: 0 }] as const;
const BEST = ROWS.length - 1;
const COUNT = PIECES * (ROWS.length + 1);

/** Ogni quanto succede qualcosa, in secondi dall'arrivo: il visore si alza, ci passano le tre versioni, resta la più fitta, i suoi pezzi si saldano. */
const RISE = 0.2;
const LOOK = 0.38;
const CHOOSE = RISE + LOOK * 2;
const WELD = CHOOSE + 0.2;
const EACH = 0.15;
const DOCK = WELD + EACH * PIECES + 0.1;
const DONE = DOCK + 0.55;
/** La proiezione: si riavvolge, poi un fotogramma ogni ottavo di secondo. */
const PLAY = DONE + 0.1;
const REWIND = 0.45;
const TICK = 0.125;
const LAST = PIECES * FRAMES - 1;
const END = PLAY + REWIND + 0.15 + TICK * LAST + 0.5;
/** Quanto scorre la pellicola: dal primo fotogramma nel cancelletto all'ultimo. Ai capi cede ancora un poco, poi torna. */
const TRAVEL = TOTAL / 2 - PITCH / 2;
const GIVE = 0.3;

const ease = (t: number): number => {
  const k = clamp(t, 0, 1);
  return 1 - (1 - k) ** 3;
};
/** Di quanto si è oltre l'ultimo fotogramma, col segno. */
const excess = (x: number): number => x - clamp(x, -TRAVEL, TRAVEL);

export function createNastri(lume: Lume, metal: THREE.Material, words: Scritte, at: { x: number; z: number }, emit: (event: ArtifactEvent) => void) {
  const group = new THREE.Group();
  group.position.set(at.x, 0.01, at.z);

  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as unknown as THREE.InstancedBufferGeometry);
  geometry.rotateX(-Math.PI / 2);
  /** Per ogni spezzone: posto nella fila, versione (3 = suono), larghezza. */
  const kinds = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    const row = Math.floor(i / PIECES);
    kinds.set([i % PIECES, row, row === ROWS.length ? SOUND : WIDE], i * 3);
  }
  geometry.setAttribute('aKind', new THREE.InstancedBufferAttribute(kinds, 3));

  /** Quanto si vedono le versioni scartate, dove passa la saldatura, e il lampo su ogni giunta. */
  const spare = uniform(1);
  const weld = uniform(-1);
  const sealed = uniform(0);
  const material = gel(new THREE.MeshBasicNodeMaterial());
  {
    const kind = attribute<'vec3'>('aKind', 'vec3') as unknown as Vec3Node;
    const p = positionGeometry.xz.mul(vec2(LONG, kind.z)).toVar() as unknown as Vec2Node;
    const isSound = step(2.5, kind.y).toVar();
    const isBest = step(1.5, kind.y).toVar();
    /** Dove siamo lungo tutta la pellicola. */
    const run = p.x.add(LONG / 2).add(kind.x.mul(LONG)).toVar();
    const place = floor(run.div(PITCH)).toVar();
    const inFrame = vec2(fract(run.div(PITCH)).sub(0.5).mul(PITCH), p.y).toVar() as unknown as Vec2Node;
    const body = lume.inside(slab(p, LONG, kind.z)).toVar();
    // Fori di trascinamento, sui due bordi.
    const holeAt = vec2(fract(run.div(0.12)).sub(0.5).mul(0.12), abs(p.y).sub(WIDE / 2 - 0.085)) as unknown as Vec2Node;
    const holes = lume.inside(slab(holeAt, 0.052, 0.068, 0.014)).mul(isSound.oneMinus()).toVar();
    // Il fotogramma: la freccia scende di uno scatto per volta, all'ultimo tocca il vassoio.
    const SIDE = 0.6;
    const q = inFrame.div(SIDE / ICON).add(ICON / 2).toVar() as unknown as Vec2Node;
    const frame = lume.inside(slab(inFrame, SIDE, SIDE, 0.02)).toVar();
    const fall = place.div(PIECES * FRAMES - 1).oneMinus().mul(26);
    const shape = min(arrow(vec2(q.x, q.y.add(fall)) as unknown as Vec2Node), tray(q)).mul(SIDE / ICON) as unknown as FloatNode;
    const mint = lume.inside(shape).toVar();
    const coarse = kind.y.lessThan(0.5);
    const ground = float(0.62);
    // Le versioni leggere hanno meno punti: si vede a occhio quale ne ha di più.
    const grain = (row: 0 | 1, tone: FloatNode): FloatNode => lume.halftone(p, ROWS[row].screen, 0.785, tone);
    const dots = (tone: FloatNode): FloatNode =>
      mix(mix(grain(1, tone), grain(0, tone), coarse.select(float(1), float(0))), tone, isBest) as unknown as FloatNode;
    const dark = dots(ground.mul(mint.oneMinus()) as unknown as FloatNode);
    const green = dots(mint);
    const picture = ink(dark).mul(mix(vec3(1), col(MINT), green));
    // Numeri di margine, chiari sulla base scura.
    const corner = vec2(inFrame.x.add(PITCH / 2 - 0.03), p.y.sub(0.318)) as unknown as Vec2Node;
    const number = words.number(place.add(1) as unknown as FloatNode, corner, 0.052).mul(isSound.oneMinus());
    const base = ink(float(0.93).sub(number.mul(0.7)) as unknown as FloatNode);
    // La colonna del suono: due onde a specchio, larghe quanto è forte il suono.
    const swell = abs(sin(run.mul(2.1)).mul(0.5).add(sin(run.mul(5.3).add(1.2)).mul(0.3)).add(sin(run.mul(11.7)).mul(0.2)));
    const wave = swell.mul(abs(sin(run.mul(46))).mul(0.55).add(0.45)).mul(SOUND * 0.42).add(0.006);
    const voice = lume.inside(abs(p.y).sub(wave) as unknown as FloatNode);
    const sound = mix(ink(0.93), mix(vec3(1), col(MINT), 0.55), voice);
    let look = mix(mix(base, picture, frame), sound, isSound) as unknown as Vec3Node;
    look = mix(look, vec3(1), holes) as unknown as Vec3Node;
    // I tagli tra uno spezzone e l'altro, che la saldatura cancella passando.
    const joint = min(p.x.add(LONG / 2), float(LONG / 2).sub(p.x));
    const cut = lume.line(joint.sub(0.012) as unknown as FloatNode, 0.012).mul(sealed.oneMinus()).mul(0.9);
    look = mix(look, vec3(1), cut) as unknown as Vec3Node;
    const beam = exp(abs(run.sub(weld.mul(TOTAL))).mul(-9)).mul(step(1.5, kind.y)).mul(step(0, weld)).mul(step(weld, 1.02));
    look = mix(look, mix(vec3(1), col(MINT), 0.25), beam.mul(0.85)) as unknown as Vec3Node;
    const seen = body.mul(mix(spare, 1, isBest)).mul(lume.veil.mul(0.8).oneMinus());
    const hem = lume.line(slab(p, LONG, kind.z).add(0.006) as unknown as FloatNode, 0.006);
    material.colorNode = vec4(mix(vec3(1), look.mul(lume.rim(max(hem, frame.mul(mint).mul(0.4)) as unknown as FloatNode)), seen), 1);
  }
  const mesh = new THREE.InstancedMesh(geometry, material, COUNT);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  group.add(mesh);

  const visore = createVisore(lume, metal, words, LAST + 1);
  group.add(visore.group);

  const dummy = new THREE.Object3D();
  /** Quanto è accesa la proiezione, e quanto si è abbassata la luce del banco. */
  let lamp = 0;
  let dim = 0;
  /** La mano ha preso la pellicola: da lì in poi comanda lei. */
  let isManual = false;
  /** La sezione è inquadrata. Altrimenti il cursore della scheda sposta solo il mirino: qui gli spezzoni farebbero un salto per niente. */
  let isWatched = false;
  let time = -1;
  let last = -1;
  const scrub = { x: 0, v: 0, from: 0, grip: 0, isHeld: false };
  /** Dove lo manda il cursore della scheda, e per quanto ancora resta buio dopo l'ultimo spostamento. */
  let goal: number | null = null;
  let still = 0;

  const lay = (): void => {
    const t = time;
    const chosen = ease((t - CHOOSE) / 0.45);
    spare.value = 1 - chosen * 0.86;
    weld.value = t < DOCK + 0.1 ? -1 : (t - DOCK - 0.1) / 0.5;
    sealed.value = clamp((t - DOCK - 0.2) / 0.35, 0, 1);
    const docked = ease((t - DOCK) / 0.35);
    for (let i = 0; i < COUNT; i++) {
      const piece = i % PIECES;
      const row = Math.floor(i / PIECES);
      const isSound = row === ROWS.length;
      const isBest = row === BEST;
      // Le versioni scartate restano dove sono, un po' più indietro.
      const joined = isBest || isSound ? ease((t - WELD - piece * EACH) / 0.32) : 0;
      const loose = 1 - joined;
      const seed = i * 3.7 + 1;
      const x = (piece - (PIECES - 1) / 2) * LONG;
      const spread = (piece - (PIECES - 1) / 2) * 0.34;
      const z = isSound ? WIDE / 2 + SOUND / 2 + (1 - docked) * 0.62 : ROWS[row]!.z - (isBest ? 0 : chosen * 0.25);
      dummy.position.set(
        x + loose * (spread + (chance(seed) - 0.5) * 0.18) + (isBest || isSound ? scrub.x : 0),
        row * 0.002,
        z + loose * (chance(seed + 1) - 0.5) * (isSound ? 0.1 : 0.26),
      );
      dummy.rotation.y = loose * (chance(seed + 2) - 0.5) * 0.17;
      dummy.scale.set(LONG, 1, isSound ? SOUND : WIDE);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  lay();

  /** Segnali del montaggio: uno scatto a ogni pezzo che si aggancia, uno più grave quando arriva il suono. */
  const cues = (before: number, now: number): void => {
    for (let i = 0; i < PIECES; i++) {
      const when = WELD + i * EACH + 0.15;
      if (before < when && now >= when) emit({ type: 'sfx', id: 'dial_click', gain: 0.5, rate: 0.95 + i * 0.06 });
    }
    if (before < DOCK + 0.2 && now >= DOCK + 0.2) emit({ type: 'sfx', id: 'plate_slide', gain: 0.45, rate: 1.2 });
  };

  /** Dove sta la pellicola durante la proiezione: torna all'inizio, poi avanza a scatti e si ferma sull'ultimo fotogramma. */
  const runAt = (t: number): number => {
    if (t < REWIND) return TRAVEL * ease(t / REWIND);
    const at = clamp((t - REWIND - 0.15) / TICK, 0, LAST);
    const step = Math.floor(at);
    return TRAVEL - (step + ease((at - step) / 0.5)) * PITCH;
  };
  let shown = 0;

  return {
    group,
    mesh,
    /** Quanto deve scendere la luce del banco, 0-1. */
    get dim() {
      return dim;
    },
    thing: {
      id: 'nastro',
      label: 'Fai scorrere il video',
      hit: ({ x, z }) => time >= DONE && Math.abs(z - at.z - SOUND / 2) < (WIDE + SOUND) / 2 && Math.abs(x - at.x - scrub.x) < TOTAL / 2,
      grab({ x }) {
        goal = null;
        scrub.isHeld = isManual = true;
        scrub.from = scrub.x;
        scrub.grip = x - scrub.x;
        scrub.v = 0;
      },
      drag({ x }) {
        scrub.from = x - scrub.grip;
      },
      drop() {
        scrub.isHeld = false;
      },
    } satisfies Cosa,
    /** Il fotogramma nel cancelletto, da 0, e se si sta proiettando. */
    get frame() {
      return shown;
    },
    get isLit() {
      return lamp > 0.5;
    },
    /** Il cursore della scheda: se il montaggio non era finito, si finisce subito. */
    seek(frame: number) {
      if (!isWatched) return;
      isManual = true;
      scrub.isHeld = false;
      scrub.v = 0;
      time = Math.max(time, END);
      goal = TRAVEL - clamp(frame, 0, LAST) * PITCH;
      still = 1.4;
    },
    /** `isHere`: si sta leggendo del video a pezzi. */
    update(dt: number, isHere: boolean, isCalm: boolean) {
      isWatched = isHere;
      if (isHere) {
        const before = time;
        time = isCalm ? END : Math.min(END, Math.max(0, time) + dt);
        if (!isCalm) cues(before, time);
      } else if (time > 0) {
        isManual = false;
        goal = null;
        time = isCalm ? 0 : Math.max(0, Math.min(time, WELD + EACH * PIECES) - dt * 2.4);
      }
      const over = excess(scrub.x);
      if (scrub.isHeld) {
        const pulled = excess(scrub.from);
        const to = scrub.from - pulled + (isCalm ? 0 : GIVE * Math.tanh(pulled / 1.4));
        scrub.v = dt > 0 ? (to - scrub.x) * 18 : 0;
      } else if (over !== 0 && isHere) scrub.v += (-over * 260 - scrub.v * 26) * Math.min(dt, 0.03);
      else if (!isHere) scrub.v += (-scrub.x * 40 - scrub.v * 12) * Math.min(dt, 0.03);
      else scrub.v *= isCalm ? 0 : Math.exp(-3 * dt);
      const isPlaying = isHere && !isManual && time >= PLAY;
      still = Math.max(0, still - dt);
      if (isPlaying) scrub.x = isCalm ? -TRAVEL : runAt(time - PLAY);
      else if (goal !== null) scrub.x = isCalm ? goal : scrub.x + (goal - scrub.x) * Math.min(1, dt * 16);
      else scrub.x = clamp(scrub.x + scrub.v * dt, -TRAVEL - GIVE, TRAVEL + GIVE);
      // Uno scatto ogni fotogramma che passa nel cancelletto.
      const here = clamp(Math.floor((TOTAL / 2 - scrub.x) / PITCH), 0, LAST);
      if (here !== shown && isHere && !isCalm && (scrub.isHeld || goal !== null || (isPlaying && time > PLAY + REWIND))) {
        emit({ type: 'sfx', id: here === LAST ? 'glass_clink' : 'ui_hover', gain: 0.5, rate: 1 + (here % 3) * 0.05 });
      }
      shown = here;
      const isLit = isHere && time >= PLAY;
      const isDark = isLit && !isCalm && (scrub.isHeld || still > 0 || (isPlaying && time < END));
      const quick = Math.min(1, dt * 7);
      lamp = isCalm ? Number(isLit) : lamp + (Number(isLit) - lamp) * quick;
      dim = isCalm ? 0 : dim + (Number(isDark) - dim) * quick;
      const version = isHere && !isManual && time < CHOOSE ? Math.floor(Math.max(0, time - RISE) / LOOK) : BEST;
      visore.show(here, version, lamp);
      visore.update(dt, isHere, isLit && here === LAST, isCalm);
      // Arrotondata: la molla che riporta a posto la pellicola impiega minuti a fermarsi del tutto, e le matrici si rifarebbero a ogni fotogramma.
      const key = Math.round((time + scrub.x * 100) * 1000);
      if (key === last) return;
      last = key;
      lay();
    },
    reset() {
      time = -1;
      last = -1;
      scrub.x = scrub.v = 0;
      scrub.isHeld = isManual = isWatched = false;
      goal = null;
      lamp = dim = still = 0;
      visore.show(0, BEST, 0);
      visore.update(0, false, false, true);
      lay();
    },
    dispose() {
      visore.dispose();
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
