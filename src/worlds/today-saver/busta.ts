import * as THREE from 'three/webgpu';
import { abs, attribute, float, floor, fract, max, mix, mx_noise_float, positionGeometry, sin, smoothstep, step, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { box } from '../../engine/artifacts/kit';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { arrow, ICON, toIcon, tray } from './icona';
import { col, FILM, gel, grainOf, ink, type Lume, MINT, segment, slab } from './luce';
import type { Cosa } from './mani';
import { Pezzo } from './officina';
import type { Scritte } from './scritte';

/**
 * Lo ZIP: una busta trasparente con la cerniera a cursore. I file originali entrano così come sono, poi l'elenco e la pagina per sfogliarli;
 * il cursore chiude. Si vede sempre che cosa c'è dentro.
 */

const BUSTA = { w: 3.5, h: 2.75 } as const;
/** La cerniera, dal centro della busta. */
const ZIP = { z: -1.12, half: 1.6 };

/** I fogli: che cosa sono, dove finiscono nella busta, quanto sono girati. Misure e disegno stanno nella materia. */
const INSIDE = [
  { kind: 2, w: 0.92, h: 0.92, x: -1.08, z: 0.34, turn: 0.1 },
  { kind: 5, w: 1.62, h: 0.5, x: -0.62, z: 0.93, turn: -0.05 },
  { kind: 0, w: 0.92, h: 0.92, x: -1.1, z: -0.36, turn: 0.05 },
  { kind: 4, w: 0.92, h: 1.42, x: 1.12, z: -0.12, turn: 0.045 },
  { kind: 1, w: 0.92, h: 0.92, x: -0.42, z: -0.08, turn: -0.08 },
  { kind: 6, w: 1.28, h: 0.34, x: 0.92, z: 0.86, turn: 0.05 },
  { kind: 3, w: 0.78, h: 1.3, x: 0.36, z: -0.02, turn: -0.03 },
] as const;
const COUNT = INSIDE.length;
/** Dove i file aspettano, dal centro della busta. */
const WAIT = { x: 3.1, z: -0.4 };
const EACH = 0.13;
const FILL = 0.1;
/** Quanto dura il volo di un foglio, e quando si chiude la cerniera. */
const FLY = 0.56;
const CLOSE = FILL + EACH * COUNT + 0.42;

const ease = (t: number): number => {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
};

export function createBusta(lume: Lume, metal: THREE.Material, words: Scritte, at: { x: number; z: number; turn: number }, emit: (event: ArtifactEvent) => void) {
  const group = new THREE.Group();
  group.position.set(at.x, 0, at.z);
  group.rotation.y = at.turn;

  // ---------------------------------------------------------------- ciò che entra
  const sheetMaterial = gel(new THREE.MeshBasicNodeMaterial());
  {
    const kind = attribute<'vec3'>('aKind', 'vec3') as unknown as Vec3Node;
    const size = kind.yz;
    const p = positionGeometry.xz.mul(size).toVar() as unknown as Vec2Node;
    const outline = slab(p, kind.y as unknown as FloatNode, kind.z as unknown as FloatNode, 0.035).toVar();
    const body = lume.inside(outline);
    const hem = lume.line(outline.add(0.006) as unknown as FloatNode, 0.006);
    const is = (n: number): FloatNode => step(abs(kind.x.sub(n)), 0.4) as unknown as FloatNode;
    // Tre immagini, un video, un audio, l'elenco e la pagina: ognuno resta un file per conto suo.
    const picture = vec2(p.x, p.y.add(0.06)) as unknown as Vec2Node;
    const q = toIcon(picture, 0.7).toVar() as unknown as Vec2Node;
    const frame = lume.inside(slab(picture, 0.7, 0.7));
    const grid = max(lume.comb(picture.x as unknown as FloatNode, 0.7 / 8, 0.0035), lume.comb(picture.y as unknown as FloatNode, 0.7 / 8, 0.0035));
    const shape = lume.inside(mix(mix(arrow(q), tray(q), is(1)), float(9), is(2)).mul(0.7 / ICON) as unknown as FloatNode);
    const isPicture = step(kind.x, 2.5);
    const dark = frame.mul(shape.oneMinus()).mul(isPicture).mul(is(2).mul(0.35).oneMinus()).mul(grid.mul(is(2)).mul(0.75).oneMinus());
    const mint = max(frame.mul(shape), frame.mul(is(2)).mul(grid).mul(0.7)).mul(isPicture);
    // L'elenco: righe con davanti il loro numero. La pagina: una testata, una griglia di figure, due righe.
    const line = p.y.add(0.42).div(0.092).toVar();
    const nth = floor(line);
    const long = sin(nth.mul(2.7)).mul(0.09).add(0.4);
    const isRow = step(0, nth).mul(step(nth, 10.5));
    const inRow = fract(line).sub(0.5);
    const strip = slab(vec2(p.x.sub(long.mul(0.5)).add(0.13), inRow.mul(0.092)) as unknown as Vec2Node, long as unknown as FloatNode, 0.026, 0.01);
    const list = isRow.mul(lume.inside(strip, grainOf(p)));
    const index = isRow.mul(words.number(nth.add(1) as unknown as FloatNode, vec2(p.x.add(0.31), inRow.mul(0.092).add(0.032)) as unknown as Vec2Node, 0.066));
    const listTitle = words.write('elenco', vec2(p.x.add(0.31 - (0.14 * words.aspect('elenco')) / 2), p.y.add(0.54)) as unknown as Vec2Node, 0.14);
    const cell = vec2(fract(p.x.add(0.39).div(0.26)).sub(0.5).mul(0.26), fract(p.y.add(0.26).div(0.26)).sub(0.5).mul(0.26)) as unknown as Vec2Node;
    const cells = lume.inside(slab(cell, 0.2, 0.2, 0.012)).mul(step(abs(p.x), 0.39)).mul(step(-0.26, p.y)).mul(step(p.y, 0.52));
    const head = lume.inside(slab(p.sub(vec2(0, -0.6)) as unknown as Vec2Node, 0.92, 0.16));
    const pageTitle = words.write('html', vec2(p.x.add(0.39 - (0.12 * words.aspect('html')) / 2), p.y.add(0.41)) as unknown as Vec2Node, 0.12);
    const text = max(max(list.mul(0.75), index), listTitle).mul(is(3)).add(max(max(cells.mul(0.7), head.mul(0.95)), pageTitle).mul(is(4)));
    // Il video è uno spezzone di pellicola con la freccia che scende; l'audio, la sua onda.
    const reel = p.x.add(0.81).div(0.405).toVar();
    const still = vec2(fract(reel).sub(0.5).mul(0.405), p.y).toVar() as unknown as Vec2Node;
    const window = lume.inside(slab(still, 0.34, 0.31, 0.012), grainOf(p));
    const seen = toIcon(vec2(still.x, still.y.add(floor(reel).sub(3).mul(-0.03))) as unknown as Vec2Node, 0.3);
    const moving = lume.inside(arrow(seen as unknown as Vec2Node).mul(0.3 / ICON) as unknown as FloatNode, grainOf(p));
    const perforations = lume.inside(slab(vec2(fract(p.x.div(0.07)).sub(0.5).mul(0.07), abs(p.y).sub(0.206)) as unknown as Vec2Node, 0.032, 0.04, 0.008), grainOf(p));
    const swell = abs(sin(p.x.mul(5.1)).mul(0.6).add(sin(p.x.mul(13)).mul(0.4))).mul(abs(sin(p.x.mul(64))).mul(0.6).add(0.4)).mul(0.12).add(0.006);
    const voice = lume.inside(abs(p.y).sub(swell) as unknown as FloatNode, grainOf(p));
    const footage = perforations.oneMinus().mul(window.mul(0.38).oneMinus()).mul(window.mul(moving).oneMinus()).mul(is(5)).add(voice.oneMinus().mul(is(6)));
    const glowing = max(window.mul(moving).mul(is(5)), voice.mul(0.6).mul(is(6)));
    const ground = mix(col(FILM.clear), mix(col(FILM.blue), vec3(1), 0.4), is(4));
    const look = ground.mul(ink(max(max(max(dark, footage).mul(0.94), text), hem.mul(0.6)) as unknown as FloatNode)).mul(mix(vec3(1), col(MINT), max(mint, glowing)));
    sheetMaterial.colorNode = vec4(mix(vec3(1), look.mul(lume.rim(hem)), body), 1);
  }
  const quad = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as unknown as THREE.InstancedBufferGeometry);
  quad.rotateX(-Math.PI / 2);
  quad.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(INSIDE.flatMap(({ kind, w, h }) => [kind, w, h])), 3));
  const sheets = new THREE.InstancedMesh(quad, sheetMaterial, COUNT);
  sheets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sheets.frustumCulled = false;
  sheets.renderOrder = 10;
  group.add(sheets);

  // ---------------------------------------------------------------- busta
  /** Dove sta il cursore, da -1 (aperta) a 1 (chiusa). */
  const slider = uniform(-1);
  const full = uniform(0);
  const pouchMaterial = gel(new THREE.MeshBasicNodeMaterial());
  {
    const p = uv().sub(0.5).mul(vec2(BUSTA.w, -BUSTA.h)).toVar() as unknown as Vec2Node;
    const outline = slab(p, BUSTA.w, BUSTA.h, 0.09).toVar();
    const body = lume.inside(outline);
    const weld = abs(outline.add(0.075));
    // La saldatura dei bordi è zigrinata.
    const knurl = lume.comb(p.x.add(p.y) as unknown as FloatNode, 0.026, 0.005).mul(lume.inside(weld.sub(0.032) as unknown as FloatNode));
    const hem = max(lume.line(outline.add(0.006) as unknown as FloatNode, 0.007), max(lume.line(outline.add(0.108) as unknown as FloatNode, 0.0035), knurl.mul(0.5)));
    // Pieghe: la plastica tira dagli angoli, e la stanza ci si specchia in due strisce oblique.
    const pull = (from: readonly [number, number], to: readonly [number, number]): FloatNode => {
      const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const run = p.sub(vec2(...from)).dot(vec2((to[0] - from[0]) / long, (to[1] - from[1]) / long)).div(long);
      return smoothstep(0.045, 0, segment(p, from, to)).mul(smoothstep(1, 0.1, run)) as unknown as FloatNode;
    };
    const high = max(max(pull([-1.62, 1.24], [-1.05, 0.98]), pull([1.62, 1.24], [1.2, 1.02])), pull([0.1, 1.25], [-0.05, 0.92]));
    const folds = max(high, max(pull([-1.62, -0.98], [-1.2, -0.62]), pull([1.62, -0.98], [1.3, -0.5])));
    const lean = p.x.mul(0.86).add(p.y.mul(0.5)).add(mx_noise_float(p.mul(0.9)).mul(0.16));
    const stripe = (at: number, wide: number): FloatNode => smoothstep(wide, wide * 0.55, abs(lean.sub(at))) as unknown as FloatNode;
    const shine = max(stripe(-0.86, 0.17), stripe(-0.5, 0.06)).mul(0.42);
    const inner = step(outline, -0.12);
    // La cerniera: due guide, e i denti uniti solo dove il cursore è già passato.
    const zipY = p.y.sub(ZIP.z);
    const track = max(lume.line(abs(zipY).sub(0.05) as unknown as FloatNode, 0.008), lume.line(abs(zipY).sub(0.085) as unknown as FloatNode, 0.0035));
    const run = step(abs(p.x), ZIP.half);
    const isShut = smoothstep(-0.02, 0.02, slider.mul(ZIP.half).sub(p.x));
    const teeth = lume.comb(p.x as unknown as FloatNode, 0.05, 0.011).mul(lume.inside(abs(zipY).sub(0.036) as unknown as FloatNode)).mul(isShut);
    const lip = lume.inside(abs(zipY).sub(0.05) as unknown as FloatNode).mul(isShut).mul(0.32);
    const zip = max(max(track.mul(0.75), teeth.mul(0.9)), lip).mul(run);
    const tint = mix(vec3(1), col(FILM.clear), 0.55);
    const marks = max(max(hem.mul(0.62), zip), folds.mul(inner).mul(full.mul(0.12).add(0.1)));
    const look = mix(tint.mul(ink(marks as unknown as FloatNode)), vec3(1), shine.mul(inner));
    pouchMaterial.colorNode = vec4(mix(vec3(1), look.mul(lume.rim(max(hem, zip) as unknown as FloatNode)), body), 1);
  }
  const pouchGeometry = new THREE.PlaneGeometry(BUSTA.w, BUSTA.h);
  pouchGeometry.rotateX(-Math.PI / 2);
  // La faccia di sotto e quella di sopra: in mezzo ci sono i fogli.
  const under = new THREE.Mesh(pouchGeometry, pouchMaterial);
  under.position.y = 0.008;
  under.renderOrder = 8;
  const over = new THREE.Mesh(pouchGeometry, pouchMaterial);
  over.position.y = 0.05;
  over.renderOrder = 14;
  group.add(under, over);

  const knob = new Pezzo();
  knob.add(box(0.26, 0.1, 0.2, 0.03), '#79E5C1', [0, 0.05, 0]);
  knob.add(box(0.05, 0.05, 0.24, 0.015), '#2A5F78', [0, 0.11, 0]);
  knob.add(box(0.12, 0.022, 0.34, 0.01), '#79E5C1', [0, 0.07, 0.22]);
  const knobGeometry = knob.build();
  const handle = new THREE.Mesh(knobGeometry, metal);
  handle.position.set(-ZIP.half, 0.05, ZIP.z);
  group.add(handle);

  // ---------------------------------------------------------------- movimento
  const dummy = new THREE.Object3D();
  const shut = new Spring({ stiffness: 60, damping: 14 }, -1);
  let time = -1;
  let isHeld = false;
  /** La mano ha già toccato la cerniera: da lì in poi comanda lei. */
  let isManual = false;
  let teeth = -99;

  const lay = (): void => {
    INSIDE.forEach(({ x, z, turn, w, h }, i) => {
      const t = clamp((time - FILL - i * EACH) / FLY, 0, 1);
      // Aspettano a destra della busta: si alzano, passano dietro la cerniera e scendono al loro posto.
      const over = ease(t * 1.7);
      const slide = ease(t * 1.7 - 0.7);
      dummy.position.set(
        WAIT.x + i * 0.3 + (x - WAIT.x - i * 0.3) * over,
        0.014 + i * 0.004 + Math.sin(Math.min(1, t * 1.15) * Math.PI) * 0.5,
        WAIT.z - over * 1.2 + (z - WAIT.z + 1.2) * slide,
      );
      dummy.rotation.set(Math.sin(t * Math.PI) * 0.3, turn + (1 - over) * (0.5 - i * 0.13), 0);
      dummy.scale.set(w, 1, h);
      dummy.updateMatrix();
      sheets.setMatrixAt(i, dummy.matrix);
    });
    sheets.instanceMatrix.needsUpdate = true;
  };
  lay();

  /** Dal banco alla busta: lungo la cerniera e di traverso. */
  const cosine = Math.cos(at.turn);
  const sine = Math.sin(at.turn);
  const alongZip = (x: number, z: number): number => (x - at.x) * cosine - (z - at.z) * sine;
  const acrossZip = (x: number, z: number): number => (x - at.x) * sine + (z - at.z) * cosine - ZIP.z;

  return {
    group,
    flat: [sheets, under, over],
    thing: {
      id: 'cerniera',
      label: 'Tira la cerniera',
      hit(aim) {
        return Math.abs(alongZip(aim.x, aim.z) - shut.value * ZIP.half) < 0.42 && Math.abs(acrossZip(aim.x, aim.z)) < 0.42;
      },
      grab() {
        isHeld = isManual = true;
      },
      drag(aim) {
        shut.target = clamp(alongZip(aim.x, aim.z) / ZIP.half, -1, 1);
        shut.value += (shut.target - shut.value) * 0.5;
      },
      drop(isTap) {
        isHeld = false;
        // Toccata e basta, corre da sola dall'altra parte.
        if (isTap) shut.target = shut.value > 0 ? -1 : 1;
      },
    } satisfies Cosa,
    update(dt: number, isHere: boolean, isCalm: boolean) {
      const before = time;
      if (isHere) time = isCalm ? 9 : Math.min(9, Math.max(0, time) + dt);
      else if (time > 0) {
        time = isCalm ? 0 : Math.max(0, Math.min(time, CLOSE) - dt * 2.6);
        if (time === 0) isManual = false;
      }
      if (!isManual) shut.target = isHere && time > CLOSE ? 1 : -1;
      if (isCalm) shut.snap(shut.target);
      else shut.step(dt);
      slider.value = shut.value;
      handle.position.x = shut.value * ZIP.half;
      const tooth = Math.round((shut.value * ZIP.half) / 0.2);
      if (tooth !== teeth && teeth !== -99 && !isCalm && (isHeld || isHere)) emit({ type: 'sfx', id: 'dial_click', gain: 0.22, rate: 1.5 + tooth * 0.02 });
      teeth = tooth;
      if (time === before) return;
      if (isHere && !isCalm) for (let i = 0; i < COUNT; i++) {
        const when = FILL + i * EACH + FLY * 0.6;
        if (before < when && time >= when) emit({ type: 'sfx', id: 'paper_slide', gain: 0.32, rate: 1.1 + i * 0.05 });
      }
      full.value = clamp((time - FILL) / (EACH * COUNT), 0, 1);
      lay();
    },
    reset() {
      time = -1;
      isHeld = isManual = false;
      teeth = -99;
      shut.snap(-1);
      full.value = 0;
      lay();
    },
    dispose() {
      sheets.dispose();
      for (const thing of [sheetMaterial, quad, pouchMaterial, pouchGeometry, knobGeometry]) thing.dispose();
    },
  };
}
