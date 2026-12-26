import * as THREE from 'three/webgpu';
import { abs, clamp as clampNode, exp, float, length, max, min, mix, positionLocal, smoothstep, step, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { ICON, mintShapes, toIcon } from './icona';
import { col, gel, ink, type Lume, MINT, segment, slab } from './luce';
import type { Cosa } from './mani';
import type { Scritte } from './scritte';

/**
 * L'indirizzo HTTPS: un campo inciso nel vetro, un bottone tondo e un filo che arriva al vassoio. Il campo si riempie da solo,
 * poi la luce si ferma al bottone. Finché nessuno lo preme non succede niente: è la regola dell'app.
 */

/** Il campo e il bottone, in misure del banco. */
const FIELD = { x: -0.62, z: 2.16, w: 3.3, h: 0.56 };
const BUTTON = { x: 1.42, z: FIELD.z, r: 0.3 };
/** Dove il filo sale: a destra del bottone, ma non tanto da portare il file sotto alla scheda. */
const RISE = 2.2;
/** Il filo, dal bottone al lato aperto del vassoio. */
const PATH: readonly (readonly [number, number])[] = [
  [BUTTON.x + BUTTON.r, FIELD.z],
  [RISE - 0.23, FIELD.z],
  [RISE, FIELD.z - 0.23],
  [RISE, 0.33],
  [RISE - 0.23, 0.1],
  [1.16, 0.1],
];
/** Secondi dal tocco alla fine di tutto. */
const TRIP = 2.6;
const AREA = { x0: -2.5, x1: 2.85, z0: -0.25, z1: 2.74 };

const LENGTHS = PATH.slice(1).map((to, i) => Math.hypot(to[0] - PATH[i]![0], to[1] - PATH[i]![1]));
const TOTAL = LENGTHS.reduce((sum, l) => sum + l, 0);

/** Un punto del filo, da 0 a 1. */
function along(t: number, out: { x: number; z: number }): void {
  let left = clamp(t, 0, 1) * TOTAL;
  for (let i = 0; i < LENGTHS.length; i++) {
    const long = LENGTHS[i]!;
    if (left > long && i < LENGTHS.length - 1) {
      left -= long;
      continue;
    }
    const [ax, az] = PATH[i]!;
    const [bx, bz] = PATH[i + 1]!;
    out.x = ax + ((bx - ax) * left) / long;
    out.z = az + ((bz - az) * left) / long;
    return;
  }
}

export function createFilo(lume: Lume, words: Scritte, emit: (event: ArtifactEvent) => void) {
  const group = new THREE.Group();
  /** Quanto si vede l'incisione, quanto è pieno il campo, quanto è premuto il bottone, dov'è la testa della luce, quanto brilla il vassoio. */
  const on = uniform(0);
  const filled = uniform(0);
  const pushed = uniform(0);
  const head = uniform(0);
  const breath = uniform(0);
  const hover = uniform(0);

  const material = gel(new THREE.MeshBasicNodeMaterial());
  {
    const at = vec2(positionLocal.x, positionLocal.z).toVar() as unknown as Vec2Node;
    const f = at.sub(vec2(FIELD.x, FIELD.z)).toVar() as unknown as Vec2Node;
    const edge = slab(f, FIELD.w, FIELD.h, 0.1).toVar();
    const inside = lume.inside(edge);
    const border = lume.line(edge, 0.009);
    const height = 0.36;
    const text = words.write('https', vec2(f.x.add(FIELD.w / 2 - (height * words.aspect('https')) / 2 - 0.12), f.y) as unknown as Vec2Node, height);
    // Il collegamento non si legge: sono tratti, lunghi come una parola ciascuno.
    const rest = f.x.add(FIELD.w / 2 - height * words.aspect('https') - 0.16).toVar();
    const dash = lume.inside(slab(vec2(abs(abs(rest.sub(0.62)).sub(0.33)), f.y.sub(0.03)) as unknown as Vec2Node, 0.5, 0.05, 0.025));
    const wall = smoothstep(-0.03, 0.03, filled.mul(FIELD.w).sub(f.x.add(FIELD.w / 2)));
    const written = max(text, dash.mul(step(0, rest))).mul(wall);
    const caret = vec2(f.x.add(FIELD.w / 2).sub(filled.mul(FIELD.w - 0.2)).sub(0.1), f.y) as unknown as Vec2Node;
    const cursor = lume.inside(slab(caret, 0.022, 0.34)).mul(step(0.02, filled)).mul(breath.mul(0.7).add(0.3));

    const b = length(at.sub(vec2(BUTTON.x, BUTTON.z))).toVar();
    const disc = lume.inside(b.sub(BUTTON.r - 0.045) as unknown as FloatNode).toVar();
    const ring = lume.line(b.sub(BUTTON.r) as unknown as FloatNode, 0.013);
    const glyph = lume.inside(mintShapes(toIcon(at.sub(vec2(BUTTON.x, BUTTON.z - 0.005)) as unknown as Vec2Node, 0.4)).mul(0.4 / ICON) as unknown as FloatNode);

    let near = float(9) as unknown as FloatNode;
    let place = float(0) as unknown as FloatNode;
    let done = 0;
    PATH.slice(1).forEach((to, i) => {
      const from = PATH[i]!;
      const d = segment(at, from, to).toVar();
      const run = clampNode(at.sub(vec2(...from)).dot(vec2((to[0] - from[0]) / LENGTHS[i]!, (to[1] - from[1]) / LENGTHS[i]!)), 0, LENGTHS[i]!).add(done);
      const closer = step(d, near);
      place = mix(place, run, closer) as unknown as FloatNode;
      near = min(near, d) as unknown as FloatNode;
      done += LENGTHS[i]!;
    });
    near = near.toVar() as unknown as FloatNode;
    place = place.toVar() as unknown as FloatNode;
    const wire = lume.line(near, 0.007).mul(step(BUTTON.r, b));
    const behind = head.mul(TOTAL).sub(place).toVar();
    const lit = smoothstep(-0.02, 0.02, behind).mul(step(0.001, head));
    const spark = exp(max(behind, 0).mul(-5)).mul(lit).mul(step(head, 0.999));
    const glow = exp(near.mul(-9)).mul(lit).mul(spark.mul(2.4).add(0.35));

    // A luce accesa sono segni a inchiostro, al buio sono luce che esce dall'incisione.
    const etched = max(max(border, wire.mul(0.6)), max(ring, written.mul(0.9)));
    const amount = max(max(etched, disc.mul(pushed.mul(0.5).add(0.25)).mul(glyph.oneMinus())), cursor);
    const daylight = ink(amount.mul(0.85).mul(on) as unknown as FloatNode).mul(mix(vec3(1), col(MINT), lit.mul(wire).mul(on)));
    const shining = border.mul(9).add(inside.mul(0.35)).add(written.mul(34)).add(cursor.mul(30))
      .add(ring.mul(breath.mul(16).add(hover.mul(14)).add(12)))
      .add(disc.mul(breath.mul(3).add(hover.mul(5)).add(pushed.mul(26)).add(1.6)))
      .add(disc.mul(glyph).mul(24))
      .add(wire.mul(lit.mul(40).add(3)))
      .add(glow.mul(14));
    const night = col(MINT).mul(shining).add(vec3(1).mul(spark.mul(exp(near.mul(-26))).mul(60)));
    material.colorNode = vec4(daylight.add(night.mul(lume.dark).mul(on)) as unknown as Vec3Node, 1);
  }
  const plane = new THREE.PlaneGeometry(AREA.x1 - AREA.x0, AREA.z1 - AREA.z0);
  plane.rotateX(-Math.PI / 2).translate((AREA.x0 + AREA.x1) / 2, 0, (AREA.z0 + AREA.z1) / 2);
  const marks = new THREE.Mesh(plane, material);
  marks.position.y = 0.003;
  marks.renderOrder = 2;
  group.add(marks);

  // ---------------------------------------------------------------- il file
  /** Una tessera di pellicola luminosa: è il file che viaggia in testa al filo. */
  const tileMaterial = gel(new THREE.MeshBasicNodeMaterial());
  const bright = uniform(0);
  {
    const p = uv().sub(0.5).mul(0.62) as unknown as Vec2Node;
    const body = lume.inside(slab(p, 0.5, 0.5, 0.05));
    const hem = lume.line(slab(p, 0.5, 0.5, 0.05).add(0.012) as unknown as FloatNode, 0.011);
    const shape = lume.inside(mintShapes(toIcon(vec2(p.x, p.y.negate()) as unknown as Vec2Node, 0.36)).mul(0.36 / ICON) as unknown as FloatNode);
    const film = mix(vec3(1), col(MINT).mul(ink(max(hem, shape).mul(0.8) as unknown as FloatNode)), body);
    const night = col(MINT).mul(body.mul(7).add(hem.mul(30)).add(shape.mul(26))).mul(lume.dark);
    tileMaterial.colorNode = vec4(mix(vec3(1), film.add(night), bright), 1);
  }
  const tileGeometry = new THREE.PlaneGeometry(0.62, 0.62);
  tileGeometry.rotateX(-Math.PI / 2);
  const tile = new THREE.Mesh(tileGeometry, tileMaterial);
  tile.renderOrder = 30;
  group.add(tile);

  const push = new Spring({ stiffness: 420, damping: 24 });
  const spot = { x: 0, z: 0 };
  let time = 0;
  /** Secondi dal tocco, -1 = nessuno ha ancora toccato; e quante volte è partito. */
  let sent = -1;
  let trips = 0;
  /** Quanto il banco si è riacceso con l'arrivo del file. */
  let dawn = 0;
  let isHere = false;
  let isPointed = false;
  let isStill = false;

  const clear = (): void => {
    time = trips = 0;
    sent = -1;
    push.snap(0);
  };
  /** Un viaggio finito si può rifare, uno in corso no. Con il movimento ridotto il file è subito arrivato. */
  const start = (): void => {
    if (sent >= 0 && sent < TRIP) return;
    sent = isStill ? 9 : 0;
    trips += 1;
    push.kick(14);
    emit({ type: 'sfx', id: 'ui_confirm', gain: 0.8 });
    emit({ type: 'tap', strength: 0.5 });
  };

  return {
    group,
    /** 0-1: a 1 il file è nel vassoio e il banco è di nuovo acceso. */
    get dawn() {
      return dawn;
    },
    get trips() {
      return trips;
    },
    start,
    thing: {
      id: 'bottone',
      label: 'Premi il bottone',
      hit: ({ x, z }) => isHere && (sent < 0 || sent >= TRIP) && Math.hypot(x - BUTTON.x, z - BUTTON.z) < 0.46,
      grab: start,
      point(isOver) {
        isPointed = isOver;
      },
    } satisfies Cosa,
    /** `amount`: quanto si sta leggendo di questa parte. */
    update(dt: number, amount: number, isCalm: boolean) {
      isHere = amount > 0.6;
      isStill = isCalm;
      // Uscendo dalla sezione il campo torna vuoto: chi rientra riparte da capo. Solo uscendo: «Salva» si preme anche con la camera già altrove.
      if (amount >= 0.02) time += dt;
      else if (on.value >= 0.02) clear();
      on.value = amount;
      marks.visible = amount > 0.001;
      filled.value = isCalm ? Number(amount > 0.02) : clamp((time - 0.5) / 0.9, 0, 1);
      breath.value = isCalm || sent >= 0 ? 0.4 : 0.5 - 0.5 * Math.cos(time * 2.2);
      hover.value += ((isPointed ? 1 : 0) - hover.value) * Math.min(1, dt * 14);
      if (sent >= 0) {
        const before = sent;
        sent += dt;
        if (before < 1.72 && sent >= 1.72 && !isCalm) {
          emit({ type: 'sfx', id: 'glass_clink', gain: 0.6, rate: 1.1 });
          emit({ type: 'tap', strength: 0.5 });
        }
      }
      const isIn = sent >= 1.7;
      dawn = isCalm ? Number(isIn) : clamp(dawn + (isIn ? dt / 0.5 : -dt / 0.3), 0, 1);
      push.target = sent >= 0 ? 0.35 : 0;
      pushed.value = isCalm ? push.target : clamp(push.step(dt), 0, 1);
      const t = clamp((sent - 0.12) / 1.45, 0, 1);
      const run = t * t * (3 - 2 * t);
      head.value = sent < 0 ? 0 : run;
      tile.visible = sent >= 0.1 && amount > 0.02;
      if (!tile.visible) return;
      along(run, spot);
      // In fondo entra nel vassoio e si posa sui fogli.
      const land = clamp((sent - 1.5) / 0.6, 0, 1);
      const drop = land * land * (3 - 2 * land);
      tile.position.set(spot.x + (0 - spot.x) * drop, 0.05 + Math.sin(land * Math.PI) * 0.25 + drop * 1.24, spot.z + (0.1 - spot.z) * drop);
      tile.scale.setScalar(1 + drop * 1.4);
      // Toccando la pila si scioglie nella luce del banco che torna.
      bright.value = clamp(sent * 5, 0, 1) * (1 - drop * drop) * Math.min(1, amount * 2);
    },
    reset() {
      clear();
      dawn = 0;
    },
    dispose() {
      for (const thing of [material, plane, tileMaterial, tileGeometry]) thing.dispose();
    },
  };
}
