import * as THREE from 'three/webgpu';
import { clamp, Spring } from '../physics';
import { box, cylinder, extrude, hardLathe, softLathe, type SolidGroup, torus, tube } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * SOLARIS FRACTA: la campana muta del ponte, fra due campane più piccole che danno il Mi e il Sol.
 * Suonate in quest'ordine, le due note le tolgono il panno e le rendono il batacchio: allora suona il La.
 */
export async function load(): Promise<ArtifactFactory> {
  return createSolaris;
}

/** Ciò che il mondo deve sapere dell'oggetto, letto a ogni fotogramma da `root.userData.solaris`. */
export interface SolarisState {
  /** 0 = muta e verde di rame, 1 = ha ritrovato la voce. */
  voice: number;
  /** 0-1: quanto vibra ancora ogni campana. */
  mi: number;
  sol: number;
  la: number;
  /** Il La è suonato: le lanterne del ponte sono accese. */
  isLit: boolean;
  /** Quante volte è suonato il La pieno: a ogni aumento parte un anello di luce. */
  strikes: number;
  /** 0-1: la lanterna posata sulle assi. */
  lantern: number;
}

const DECK = -1.62;
const PIVOT = 1.3;
const BRACKET = 1.5;

/** Il campione dura poco più di un secondo ed è un semitono sopra il La: il rapporto lo riporta in tono. */
const LA = 1760 / 1863.4;
const NOTE = { mi: LA * 2 ** (-5 / 12), sol: LA * 2 ** (-2 / 12), la: LA, low: LA / 2 };

/** Profilo della campana, dalla sagoma del gioco: collo stretto, vita alta, labbro molto largo. */
const OUTSIDE = [
  [0.8, -1.02],
  [0.87, -0.99],
  [0.885, -0.92],
  [0.84, -0.84],
  [0.74, -0.7],
  [0.655, -0.5],
  [0.59, -0.24],
  [0.545, 0.06],
  [0.515, 0.36],
  [0.485, 0.58],
  [0.42, 0.76],
  [0.31, 0.89],
  [0.16, 0.95],
  [0, 0.96],
] as const;
const INSIDE = [
  [0, 0.8],
  [0.34, 0.68],
  [0.43, 0.3],
  [0.5, -0.3],
  [0.62, -0.74],
  [0.8, -1.02],
] as const;

/** Raggio esterno della campana a una certa altezza. */
function girth(y: number): number {
  for (let i = 1; i < OUTSIDE.length; i++) {
    const [r0, y0] = OUTSIDE[i - 1]!;
    const [r1, y1] = OUTSIDE[i]!;
    if (y >= y0 && y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return OUTSIDE[0][0];
}

/** Una campana intera, con l'origine sull'asse di oscillazione. */
function addBell(target: SolidGroup, scale: number, drop: number, segments: number): void {
  const at = [0, drop, 0] as const;
  const place = { at, scale };
  target.add(softLathe([...INSIDE, ...OUTSIDE], segments), 'secondary', place);
  // Le due fasce si accendono quando la campana vibra.
  target.add(torus(girth(-0.68) + 0.01, 0.035, Math.PI * 2, segments).rotateX(Math.PI / 2).translate(0, -0.68, 0), 'board', { ...place, glow: 0.75 });
  target.add(torus(girth(0.56) + 0.005, 0.026, Math.PI * 2, segments).rotateX(Math.PI / 2).translate(0, 0.56, 0), 'board', { ...place, glow: 0.75 });
  target.add(cylinder(0.13, 0.19, 0.2, 14, 0.03).translate(0, 1.02, 0), 'tint2', place);
  target.add(torus(0.11, 0.045, Math.PI * 2, 18).translate(0, 1.19, 0), 'secondary', place);
}

/** Una fascia di panno larga `height` attorno alla vita, con le pieghe. */
function clothBand(bottom: number, height: number, slack: number, phase: number): THREE.BufferGeometry {
  const rows = 5;
  const profile: [number, number][] = [];
  for (let i = 0; i <= rows; i++) {
    const y = bottom + (height * i) / rows;
    profile.push([girth(y) + slack + Math.sin((i / rows) * Math.PI) * 0.035, y]);
  }
  // Il giro si chiude all'interno: quando cade si vede anche il rovescio.
  profile.push([girth(bottom + height) + 0.004, bottom + height - 0.01], [girth(bottom) + 0.004, bottom + 0.01], profile[0]!);
  const geometry = softLathe(profile, 56);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const angle = Math.atan2(z, x);
    const fold = 1 + 0.022 * Math.sin(angle * 7 + y * 9 + phase) + 0.014 * Math.sin(angle * 13 - y * 5 + phase * 2);
    position.setXYZ(i, x * fold, y + 0.02 * Math.sin(angle * 5 + phase), z * fold);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Il giogo: un tronco sgrossato, più alto al centro. */
function yokeLog(): THREE.BufferGeometry {
  const half = 0.92;
  const geometry = new THREE.CylinderGeometry(1, 1, half * 2, 18, 20).rotateY(Math.PI).rotateZ(Math.PI / 2);
  const position = geometry.getAttribute('position');
  const square = (v: number): number => Math.sign(v) * Math.abs(v) ** 0.72;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const top = 0.14 + Math.cos((x / half) * (Math.PI / 2)) * 0.4;
    const bottom = -0.13;
    position.setY(i, (top + bottom) / 2 + (square(position.getY(i)) * (top - bottom)) / 2);
    position.setZ(i, square(position.getZ(i)) * 0.18);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Oscillazione lunga e poco smorzata, come una massa appesa. */
const HEAVY = { stiffness: 24, damping: 0.85 };
const LIGHT = { stiffness: 62, damping: 1.5 };
const FALL = { stiffness: 46, damping: 11 };
/** Quanto può scostarsi il batacchio dall'asse della campana prima di batterci contro, in radianti. */
const LIP = 0.26;
const HOOK = { stiffness: 70, damping: 13 };

function createSolaris({ kit, project, interactSfx, emit }: ArtifactContext): ArtifactRig {
  // ---------------------------------------------------------------- ponte: assi, travi, montanti
  const deck = kit.part('ponte', { explode: [0, -0.4, 0], anchor: [-1.6, DECK + 0.36, 0.5] });
  const planks = [
    { z: -0.58, w: 3.5, x: 0.05 },
    { z: -0.29, w: 3.68, x: -0.03 },
    { z: 0, w: 3.56, x: 0.06 },
    { z: 0.29, w: 3.7, x: 0 },
    { z: 0.58, w: 3.58, x: -0.05 },
  ];
  for (const { z, w, x } of planks) deck.add(box(w, 0.12, 0.27, 0.02), 'tint1', { at: [x, DECK - 0.06, z] });
  for (const x of [-1.42, 0, 1.42]) deck.add(box(0.26, 0.15, 1.36, 0.02), 'body', { at: [x, DECK - 0.195, 0] });
  for (const side of [-1, 1]) {
    deck.add(box(0.24, 3.06, 0.26, 0.03), 'tint1', { at: [side * 1.08, DECK + 1.53, 0] });
    deck.add(box(0.15, 0.74, 0.15, 0.02), 'tint1', { at: [side * 1.08, DECK + 0.27, 0.32], rot: [-0.72, 0, 0] });
    deck.add(box(0.31, 0.13, 0.33, 0.02), 'gunmetal', { at: [side * 1.08, DECK + 0.075, 0] });
    deck.add(box(0.3, 0.2, 0.32, 0.03), 'gunmetal', { at: [side * 1.08, PIVOT + 0.02, 0] });
    deck.add(cylinder(0.075, 0.075, 0.05, 14, 0.015), 'secondary', { at: [side * 1.08, PIVOT + 0.02, 0.18], rot: [Math.PI / 2, 0, 0] });
  }

  // La lanterna ha la testa di quelle del ponte: tetto a punta, vetro giallo, basetta d'ottone.
  const lantern = deck.moving('lanterna', [-1.45, DECK, 0.36]);
  lantern.add(cylinder(0.17, 0.2, 0.09, 6, 0.02), 'gunmetal', { at: [0, 0.045, 0] });
  lantern.add(cylinder(0.21, 0.17, 0.06, 6, 0.015), 'secondary', { at: [0, 0.6, 0] });
  lantern.add(hardLathe([[0, 0], [0.25, 0], [0.12, 0.17], [0.07, 0.2], [0, 0.31]], 6), 'secondary', { at: [0, 0.63, 0] });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    lantern.add(box(0.03, 0.5, 0.03, 0), 'gunmetal', { at: [Math.cos(a) * 0.175, 0.34, Math.sin(a) * 0.175] });
  }
  const flame = lantern.moving('fiamma');
  flame.add(cylinder(0.15, 0.12, 0.48, 6, 0.02), 'cream', { at: [0, 0.33, 0], glow: 1 });

  // ---------------------------------------------------------------- giogo
  const yoke = kit.part('giogo', { at: [0, PIVOT, 0], explode: [0, 0.46, 0], anchor: [0.62, 0.3, 0.16] });
  const beam = yoke.moving('trave');
  beam.add(yokeLog(), 'tint1');
  for (const x of [-0.46, 0.46]) beam.add(box(0.12, 0.6, 0.42, 0.03), 'gunmetal', { at: [x, 0.13, 0] });
  beam.add(cylinder(0.12, 0.12, 0.07, 18, 0.02), 'secondary', { at: [0, 0.18, 0.18], rot: [Math.PI / 2, 0, 0] });

  // ---------------------------------------------------------------- la campana muta
  const bell = kit.part('campana', { at: [0, PIVOT, 0], explode: [0, 0.12, -0.2], anchor: [-0.08, -0.26, 0.17] });
  const big = bell.moving('grande').asControl('la');
  addBell(big, 1, -PIVOT, 64);

  // ---------------------------------------------------------------- panno: tre giri, un nodo, due capi
  const cloth = kit.part('panno', { at: [0, PIVOT, 0], explode: [1.75, -0.45, 0.6], anchor: [0.6, -1.5, 0.3] });
  const wraps = [
    { band: cloth.moving('giro-1'), bottom: -0.62, height: 0.36, slack: 0.045, tilt: 0.09, rest: 0.03 },
    { band: cloth.moving('giro-2'), bottom: -0.32, height: 0.36, slack: 0.06, tilt: -0.11, rest: 0.15 },
    { band: cloth.moving('giro-3'), bottom: -0.02, height: 0.32, slack: 0.045, tilt: 0.08, rest: 0.26 },
  ];
  wraps.forEach(({ band, bottom, height, slack }, i) => {
    band.add(clothBand(bottom, height, slack, i * 2.1).translate(0, -bottom, 0), 'tint3');
  });
  const knot = wraps[1]!.band.moving('nodo', [0.16, 0.16, girth(-0.16) + 0.1]);
  knot.add(softLathe([[0, -0.11], [0.09, -0.09], [0.13, 0], [0.09, 0.09], [0, 0.11]], 12), 'tint3', { scale: [1.15, 1, 0.8], rot: [0, 0, 0.5] });
  const tail: [number, number][] = [[-0.07, 0], [0.07, 0], [0.13, -0.42], [0.16, -0.8], [0.03, -0.72], [-0.09, -0.83], [-0.06, -0.4]];
  knot.add(extrude(tail, 0.05, 0.012), 'tint3', { at: [0.05, -0.05, 0.03], rot: [-0.16, 0, 0.16] });
  knot.add(extrude(tail.map(([x, y]) => [x * 0.9, y * 0.68]), 0.05, 0.012), 'tint3', { at: [-0.07, -0.05, 0.0], rot: [-0.14, 0, -0.34] });

  // ---------------------------------------------------------------- batacchio: per ora è sulle assi
  const clapper = kit.part('batacchio', { explode: [0.05, -0.42, 0.9], anchor: [-0.6, DECK + 0.2, 0.62] });
  const tongue = clapper.moving('lingua');
  tongue.add(cylinder(0.042, 0.055, 1.12, 12, 0.01), 'steel', { at: [0, -0.6, 0] });
  tongue.add(torus(0.075, 0.03, Math.PI * 2, 16), 'steel', { at: [0, 0.02, 0] });
  tongue.add(softLathe([[0, -0.19], [0.1, -0.165], [0.175, -0.06], [0.175, 0.04], [0.1, 0.15], [0, 0.18]], 20), 'steel', { at: [0, -1.24, 0] });
  tongue.add(cylinder(0.055, 0.08, 0.14, 12, 0.02), 'gunmetal', { at: [0, -1.46, 0] });

  // ---------------------------------------------------------------- le due campane che cantano
  const pair = kit.part('campanelle', { explode: [0, 0.16, 0.35], anchor: [BRACKET + 0.75, 0.55, 0.2] });
  const small = [
    { id: 'mi', side: -1, y: 0.86, scale: 0.4 },
    { id: 'sol', side: 1, y: 1.12, scale: 0.34 },
  ].map(({ id, side, y, scale }) => {
    const arm = pair.moving(`braccio-${id}`);
    arm.add(tube([[side * 1.12, y - 0.34, 0], [side * 1.24, y - 0.02, 0], [side * 1.42, y + 0.08, 0], [side * BRACKET, y + 0.03, 0]], 0.04, 18, 8), 'gunmetal');
    arm.add(box(0.06, 0.2, 0.2, 0.015), 'gunmetal', { at: [side * 1.21, y - 0.32, 0] });
    const swing = arm.moving(id, [side * BRACKET, y, 0]).asControl(id);
    addBell(swing, scale, -1.28 * scale, 36);
    swing.add(cylinder(0.05, 0.05, 0.09, 10, 0.02), 'steel', { at: [0, -2.33 * scale, 0] });
    // Il cordino per suonarla, con la presa di legno.
    swing.add(cylinder(0.014, 0.014, 0.44, 8, 0), 'cream', { at: [0, -2.33 * scale - 0.24, 0] });
    swing.add(cylinder(0.05, 0.04, 0.15, 10, 0.02), 'tint1', { at: [0, -2.33 * scale - 0.5, 0] });
    return { id, side, arm: arm.group, group: swing.group, solid: swing, spring: new Spring(LIGHT) };
  });
  kit.finish();

  // ---------------------------------------------------------------- stato
  const state: SolarisState = { voice: 0, mi: 0, sol: 0, la: 0, isLit: false, strikes: 0, lantern: 1 };
  kit.root.userData.solaris = state;

  const sway = new Spring(HEAVY);
  const lag = new Spring({ stiffness: 34, damping: 1.4 });
  /** Quanto ogni giro di panno è caduto: 0 = attorno alla campana, 1 = sulle assi. */
  const falls = wraps.map(() => new Spring(FALL));
  const hook = new Spring(HOOK);
  const lamp = new Spring({ stiffness: 90, damping: 14 }, 1);
  const puff = new Spring({ stiffness: 190, damping: 12 });
  let isCovered = true;
  let isHooked = false;
  /** Note giuste sentite finora: 1 = il Mi, 2 = il Mi e poi il Sol. */
  let heard = 0;
  /** Conto alla rovescia per il batacchio che torna su e per l'ottava bassa del La. */
  let hookIn = -1;
  let lowIn = -1;
  /** Mi, Sol e La suonati di fila: la prossima nota (1 = Sol, 2 = La) e fra quanto. */
  let next: 0 | 1 | 2 = 0;
  let nextIn = 0;

  const uncover = (): void => {
    if (!isCovered) return;
    isCovered = false;
    emit({ type: 'sfx', id: 'paper_slide', rate: 0.7, gain: 1 });
  };
  const cover = (): void => {
    isCovered = true;
    isHooked = false;
    heard = 0;
    hookIn = -1;
    next = 0;
    state.isLit = false;
    emit({ type: 'sfx', id: 'paper_slide', rate: 0.85, gain: 0.8 });
    emit({ type: 'rim', power: 0.75 });
  };
  const attach = (): void => {
    isHooked = true;
    sway.kick(0.5);
    emit({ type: 'sfx', id: 'part_tap', rate: 0.7, gain: 1 });
    emit({ type: 'tap', strength: 0.6 });
  };

  const ringSmall = (index: 0 | 1): void => {
    const target = small[index]!;
    target.spring.kick(target.side * 3.4);
    if (index === 0) {
      state.mi = 1;
      heard = 1;
    } else {
      state.sol = 1;
      heard = heard === 1 ? 2 : 0;
    }
    emit({ type: 'sfx', id: interactSfx, rate: index === 0 ? NOTE.mi : NOTE.sol, gain: 0.8 });
    emit({ type: 'tap', strength: 0.35 });
    if (heard === 2 && !(isHooked && !isCovered)) {
      uncover();
      hookIn = 0.75;
    }
  };

  const ringBig = (): void => {
    if (isCovered || !isHooked) {
      // Fasciata o senza batacchio: un colpo sordo, e il panno si gonfia appena.
      sway.kick(0.9);
      puff.kick(2.6);
      emit({ type: 'sfx', id: 'wood_block', rate: 0.55, gain: 0.8 });
      emit({ type: 'tap', strength: 0.4 });
      return;
    }
    sway.kick(1.9);
    lag.kick(-2.6);
    state.la = 1;
    state.isLit = true;
    state.strikes++;
    lowIn = 0.09;
    emit({ type: 'sfx', id: interactSfx, rate: NOTE.la, gain: 1 });
    emit({ type: 'impact', strength: 0.8, partId: 'campana' });
    emit({ type: 'rim', power: 1.25 });
  };

  /** Il La anche a campana muta: prima si rifanno il Mi e il Sol che la liberano, poi si aspetta il batacchio. */
  const playTheme = (): void => {
    if (isHooked && !isCovered) {
      ringBig();
      return;
    }
    ringSmall(0);
    next = 1;
    nextIn = 0.42;
  };

  /** Panno e batacchio cambiano posto: le loro etichette li seguono. */
  const anchorOf = (id: string): THREE.Vector3 => kit.parts.find((part) => part.id === id)!.anchor;
  const clothAnchor = { now: anchorOf('panno'), worn: anchorOf('panno').clone(), fallen: new THREE.Vector3(0.6, DECK - PIVOT + 0.65, 0.5) };
  const tongueAnchor = { now: anchorOf('batacchio'), lying: anchorOf('batacchio').clone(), hung: new THREE.Vector3(0, PIVOT - 1.47, 0.06) };

  /** Fra le assi e l'interno della campana il batacchio fa un arco davanti, così non attraversa il labbro. */
  const poseTongue = (t: number, swing: number): void => {
    const group = tongue.group;
    const arc = Math.sin(clamp(t, 0, 1) * Math.PI);
    const hung = { x: Math.sin(swing) * 1.06, y: PIVOT - Math.cos(swing) * 1.06 };
    group.position.set(-0.6 + (hung.x + 0.6) * t, DECK + 0.175 + (hung.y - DECK - 0.175) * t, 0.62 * (1 - t) + arc * 0.75);
    group.rotation.set(0, (1 - t) * 0.12, (1 - t) * (Math.PI / 2) + swing * t);
  };

  const update = ({ dt, time, explode, reducedMotion }: ArtifactFrame): void => {
    const ease = reducedMotion ? 0.25 : 1;
    if (hookIn >= 0) {
      hookIn -= dt;
      if (hookIn < 0) attach();
    }
    if (lowIn >= 0) {
      lowIn -= dt;
      if (lowIn < 0) emit({ type: 'sfx', id: interactSfx, rate: NOTE.low, gain: 0.9 });
    }
    if (next > 0) {
      nextIn -= dt;
      if (nextIn < 0) {
        const isLast = next === 2;
        next = isLast ? 0 : 2;
        nextIn = 1.25;
        if (isLast) ringBig();
        else ringSmall(1);
      }
    }

    // L'oscillazione a riposo è quella del gioco: due onde lente fuori fase.
    const idle = (phase: number): number => (reducedMotion ? 0 : Math.sin(time * 0.9 + phase) * 0.03 + Math.sin(time * 0.37 + phase * 2.1) * 0.015);
    const angle = sway.step(dt) * ease + idle(0.9) * 0.6;
    big.group.rotation.z = angle;
    beam.group.rotation.z = angle;
    for (const [i, it] of small.entries()) {
      it.group.rotation.z = it.spring.step(dt) * ease + idle(i * 2.4) * 1.6;
      it.arm.position.x = it.side * explode * 0.62;
    }

    const breath = puff.step(dt);
    wraps.forEach(({ band, bottom, tilt, rest }, i) => {
      const fall = falls[i]!;
      // Prima cede il giro più basso, poi gli altri gli scivolano sopra.
      const isLoose = !isCovered && (i === 0 || falls[i - 1]!.value > 0.22);
      fall.target = isLoose ? 1 : 0;
      const t = clamp(fall.step(dt), 0, 1.04);
      const held = 1 - clamp(t * 2.5, 0, 1);
      const hang = bottom - PIVOT;
      const ground = DECK - PIVOT + rest;
      const wide = 1 + Math.sin(clamp(t, 0, 1) * Math.PI) * 0.3 + t * (0.16 - i * 0.05);
      band.group.position.set(-Math.sin(angle) * hang * held + t * (0.05 - i * 0.06 - explode * 0.3), hang + (ground + explode * 0.5 - hang) * t, t * 0.02);
      band.group.rotation.set((1 - t) * tilt * 0.7 + t * 0.04 * (i - 1), t * (i - 0.6) * 0.5, tilt * (1 - t * 0.6) + angle * held);
      band.group.scale.set(wide * (1 + breath * 0.035), 1 - t * 0.6, wide * (1 + breath * 0.035) * (1 - t * 0.18));
    });
    clothAnchor.now.lerpVectors(clothAnchor.worn, clothAnchor.fallen, clamp(falls[1]!.value, 0, 1));
    // Il nodo si sdraia sulle assi insieme al panno.
    knot.group.rotation.x = -clamp(falls[1]!.value, 0, 1) * 1.2;

    hook.target = isHooked ? 1 : 0;
    lag.target = sway.value;
    // Il batacchio va per conto suo finché non tocca il labbro della campana.
    const behind = clamp(lag.step(dt) * ease, angle - LIP, angle + LIP);
    const lifted = clamp(hook.step(dt), 0, 1);
    poseTongue(lifted, behind);
    tongueAnchor.now.lerpVectors(tongueAnchor.lying, tongueAnchor.hung, lifted);

    lamp.step(dt);
    const flicker = reducedMotion ? 0 : Math.sin(time * 7.3) * 0.03 + Math.sin(time * 11.9) * 0.02;
    state.lantern = clamp(lamp.value + flicker * lamp.value, 0, 1.2);
    flame.setGlow(clamp(state.lantern * (state.isLit ? 1 : 0.8), 0, 1));

    const fade = (value: number, seconds: number): number => Math.max(0, value - dt / seconds);
    state.mi = fade(state.mi, 1.6);
    state.sol = fade(state.sol, 1.6);
    state.la = fade(state.la, 3.6);
    small[0]!.solid.setGlow(state.mi);
    small[1]!.solid.setGlow(state.sol);
    big.setGlow(Math.max(state.la, state.isLit ? 0.35 : 0));
    const hasVoice = isHooked && !isCovered ? 1 : 0;
    state.voice += (hasVoice - state.voice) * Math.min(1, dt * 1.9);
    if (Math.abs(hasVoice - state.voice) < 0.004) state.voice = hasVoice;
  };

  return {
    type: project.artifact,
    root: kit.root,
    parts: kit.parts,
    controls: [
      { id: 'mi', partId: 'campanelle', label: 'Suona Mi', kind: 'press' },
      { id: 'sol', partId: 'campanelle', label: 'Suona Sol', kind: 'press' },
      { id: 'la', partId: 'campana', label: 'Suona La', kind: 'press' },
    ],
    update,
    onControl(controlId, phase) {
      if (phase !== 'down') return;
      if (controlId === 'mi') ringSmall(0);
      else if (controlId === 'sol') ringSmall(1);
      // Non è fra i comandi dell'oggetto: lo chiede la scheda quando brucia il terzo ricordo.
      else if (controlId === 'tema') playTheme();
      else ringBig();
    },
    onPartClick(partId, local) {
      if (partId === 'panno') {
        if (isCovered) uncover();
        else cover();
      } else if (partId === 'batacchio') {
        if (isCovered) emit({ type: 'sfx', id: 'part_tap', rate: 0.6, gain: 0.9 });
        else if (!isHooked) attach();
      } else if (partId === 'ponte' && local.x < -1.2 && local.y > DECK) {
        lamp.target = lamp.target > 0.5 ? 0.12 : 1;
        emit({ type: 'sfx', id: 'lantern_door', gain: 0.8 });
      } else {
        sway.kick(0.7);
        emit({ type: 'sfx', id: 'wood_block', rate: 0.75, gain: 0.6 });
        emit({ type: 'tap', strength: 0.3 });
      }
    },
    onLeave() {
      isCovered = true;
      isHooked = false;
      heard = 0;
      hookIn = -1;
      lowIn = -1;
      next = 0;
      emit({ type: 'rim', power: 0.75 });
      for (const spring of [sway, lag, hook, puff, ...falls, ...small.map((it) => it.spring)]) spring.snap(0);
      lamp.snap(1);
      Object.assign(state, { voice: 0, mi: 0, sol: 0, la: 0, isLit: false, lantern: 1 } satisfies Partial<SolarisState>);
    },
    dispose() {},
  };
}
