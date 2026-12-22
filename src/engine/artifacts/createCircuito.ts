import * as THREE from 'three/webgpu';
import { clamp, Spring, SPRINGS } from '../physics';
import { box, torus } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * IL CIRCUITO: il marchio del sito (`src/logo3d/scene.ts`), una piastra smaltata con la C, la pista e i nodi,
 * dentro due cerchi di carta e un filo di rame che girano come i cardani di un giroscopio (`nucleo` in wgsl.ts).
 */

export async function load(): Promise<ArtifactFactory> {
  return create;
}

/** Lo stato che il mondo legge da `rig.root.userData.circuito`. */
export interface CircuitState {
  night: boolean;
  /** 0 vortice, 1 coccarda, 2 stelle filanti. */
  form: number;
  /** Spinte ricevute da quando si è entrati. */
  pushes: number;
  /** 1 subito dopo una spinta, poi scende: la corrente accelera. */
  boost: number;
  /** Secondi dentro il giro dell'impulso, da 0 a `CYCLE`. */
  beat: number;
}

export const FORMS = 3;

/** Il giro dell'impulso, con i tempi del logo del sito (`src/logo3d/anim.ts`): la C, il nodo ambra, la stanghetta. */
export const CYCLE = 2.6;
export const ARC_SECONDS = 1.15;
export const BAR_START = 1.2;
export const BAR_SECONDS = 0.4;

/** Il marchio è disegnato su un quadrato di 64: questa è la misura di un suo punto. */
export const U = 0.0405;
export const NODE_ANGLE = Math.atan2(9.6, 11.5);
/** Faccia davanti della piastra. */
const FACE = 6.3 * U;

/** I due cerchi di carta: la piastra ci gira dentro senza toccarli. */
const OUTER = 1.83;
const INNER = 1.64;
/** La svasatura: tutti e due mostrano la faccia alla luce, quindi pendono in versi opposti. */
const OUTER_LEAN = 0.3;
const INNER_LEAN = -0.55;

type Xy = [number, number];
type Xyz = [number, number, number];

/** Quadrato stondato, con la normale di ogni punto: serve a smussare la piastra senza spigoli. */
function roundedSquare(half: number, radius: number, perCorner: number): { at: Xy; out: Xy }[] {
  const points: { at: Xy; out: Xy }[] = [];
  const c = half - radius;
  for (let corner = 0; corner < 4; corner++) {
    const [sx, sy] = [[1, 1], [-1, 1], [-1, -1], [1, -1]][corner] as Xy;
    for (let i = 0; i <= perCorner; i++) {
      const a = ((corner + i / perCorner) * Math.PI) / 2;
      const out: Xy = [Math.cos(a), Math.sin(a)];
      points.push({ at: [sx * c + out[0] * radius, sy * c + out[1] * radius], out });
    }
  }
  return points;
}

/** Piastra con il bordo a cuscino: facce piane, smusso ellittico davanti e dietro. */
function plate(half: number, radius: number, depth: number, bevel: number, bevelDepth: number): THREE.BufferGeometry {
  const contour = roundedSquare(half, radius, 14);
  const STEPS = 7;
  const rows: { grow: number; z: number; side: number; front: number }[] = [];
  for (const face of [1, -1]) {
    for (let i = 0; i <= STEPS; i++) {
      const a = ((face > 0 ? i : STEPS - i) / STEPS) * (Math.PI / 2);
      rows.push({ grow: Math.sin(a) * bevel, z: face * (depth / 2 + Math.cos(a) * bevelDepth), side: Math.sin(a), front: face * Math.cos(a) });
    }
  }
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const count = contour.length;
  for (const row of rows) {
    for (const { at, out } of contour) {
      position.push(at[0] + out[0] * row.grow, at[1] + out[1] * row.grow, row.z);
      normal.push(out[0] * row.side, out[1] * row.side, row.front);
    }
  }
  for (let r = 0; r < rows.length - 1; r++) {
    for (let i = 0; i < count; i++) {
      const [a, b] = [r * count + i, r * count + ((i + 1) % count)];
      index.push(a, a + count, b, b, a + count, b + count);
    }
  }
  for (const [row, face] of [[0, 1], [rows.length - 1, -1]] as const) {
    const center = position.length / 3;
    position.push(0, 0, rows[row]!.z);
    normal.push(0, 0, face);
    for (let i = 0; i < count; i++) {
      const [a, b] = [row * count + i, row * count + ((i + 1) % count)];
      index.push(center, face > 0 ? a : b, face > 0 ? b : a);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Filetto rialzato lungo il bordo della piastra. */
function fillet(outer: number, inner: number, height: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(roundedSquare(outer * U, 13.5 * U, 10).map(({ at }) => new THREE.Vector2(...at)));
  shape.holes.push(new THREE.Path(roundedSquare(inner * U, 12.9 * U, 10).map(({ at }) => new THREE.Vector2(...at))));
  return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
}

interface Band {
  radius: number;
  /** Da dove a dove, lungo la larghezza del nastro. */
  from: number;
  to: number;
  thickness: number;
  /** Svasatura: inclina la carta verso l'asse, così la faccia davanti prende luce. */
  lean?: number;
}

/**
 * Un cerchio di carta attorno all'asse Z. La carta si torce due volte a ogni giro, come nel sito:
 * così la luce ci scorre sopra. I tagli hanno facce proprie.
 */
function band({ radius, from, to, thickness, lean = 0 }: Band, segments = 150): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const t = thickness / 2;
  // Ogni lato della sezione ha vertici propri: il taglio resta uno spigolo vivo.
  const section: [number, number, number, number][] = [
    [from, t, 0, 1], [to, t, 0, 1],
    [to, t, 1, 0], [to, -t, 1, 0],
    [to, -t, 0, -1], [from, -t, 0, -1],
    [from, -t, -1, 0], [from, t, -1, 0],
  ];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const twist = lean + 0.3 * Math.sin(a * 2);
    const [c, s, ct, st] = [Math.cos(a), Math.sin(a), Math.cos(twist), Math.sin(twist)];
    for (const [v, n, nv, nn] of section) {
      const [out, up] = [v * st + n * ct, v * ct - n * st];
      const [nOut, nUp] = [nv * st + nn * ct, nv * ct - nn * st];
      position.push(c * (radius + out), s * (radius + out), up);
      normal.push(c * nOut, s * nOut, nUp);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let side = 0; side < 4; side++) {
      const a = i * 8 + side * 2;
      index.push(a, a + 8, a + 1, a + 1, a + 8, a + 9);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Piste d'oro sul retro, coordinate del marchio. */
const TRACES: Xy[][] = [
  [[-22, -20], [-22, -6], [-12, 4], [-12, 18]],
  [[-4, 22], [-4, 10], [6, 0], [20, 0]],
  [[22, -22], [10, -22], [2, -14], [2, -4]],
  [[-24, 12], [-16, 20], [-6, 20]],
  [[14, 24], [14, 12], [22, 4]],
  [[-14, -24], [-4, -24], [4, -16]],
];
/** Le piste agli angoli, davanti: `M0 47H9L15 53V64M64 15H55L49 9V0` nel marchio. */
const CORNERS: Xy[][] = [
  [[-29.5, -15], [-23, -15], [-17, -21], [-17, -29.5]],
  [[29.5, 17], [23, 17], [17, 23], [17, 29.5]],
];
/** Spezzata a filo della superficie, con gli angoli vivi. */
function track(points: Xy[], z: number, radius: number): THREE.BufferGeometry {
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    path.add(new THREE.LineCurve3(new THREE.Vector3(a[0] * U, a[1] * U, z), new THREE.Vector3(b[0] * U, b[1] * U, z)));
  }
  return new THREE.TubeGeometry(path as unknown as THREE.Curve<THREE.Vector3>, (points.length - 1) * 8, radius * U, 8, false);
}

/** Come stanno i due cerchi e il filo in ogni forma: inclinazione dell'asse, in radianti. */
const POSES: readonly (readonly [Xyz, Xyz, Xyz])[] = [
  [[1.05, 0, -0.26], [-1.05, 0, 0.3], [0.15, 1.12, 0.3]],
  [[0.42, 0.3, 0], [-0.2, 0.22, 0], [0.1, -0.3, 0]],
  [[1.34, 0, -0.95], [1.34, 0, 0.95], [1.4, 0, 0]],
];
/** Smontato: i cerchi si girano di faccia e fanno da cornice, senza coprire i pezzi. */
const OPEN_POSE: readonly [Xyz, Xyz, Xyz] = [[0.24, 0.2, 0], [-0.3, 0.16, 0], [0.1, -0.28, 0]];

function create({ kit, project, interactSfx, emit }: ArtifactContext): ArtifactRig {
  const sphere = (r: number): THREE.BufferGeometry => new THREE.SphereGeometry(r * U, 28, 20);
  const z = (above: number): number => FACE + above * U;

  // ---------------------------------------------------------------- piastra
  const base = kit.part('piastra', { explode: [-0.62, 0.08, -0.6], explodeRot: [0, 0.16, 0], anchor: [-0.8, -0.86, 0.24] });
  base.add(plate(29.5 * U, 14.5 * U, 5.8 * U, 2.6 * U, 3.4 * U), 'tint1');
  base.add(box(16 * U, 11 * U, 2 * U, 0.02), 'copper', { at: [8 * U, -10 * U, -FACE] });
  const etched = base.moving('piste').onlyIn('world');
  etched.add(fillet(28.1, 27.5, 0.4 * U), 'chalk', { at: [0, 0, FACE - 0.1 * U] });
  for (const line of CORNERS) etched.add(track(line, FACE, 0.55), 'copper');
  for (const line of TRACES) {
    etched.add(track(line, -FACE, 0.5), 'copper');
    for (const [x, y] of [line[0]!, line[line.length - 1]!]) etched.add(torus(1.3 * U, 0.5 * U, Math.PI * 2, 16), 'copper', { at: [x * U, y * U, -FACE] });
  }
  const bold = base.moving('piste-china').onlyIn('hub');
  for (const line of CORNERS) bold.add(track(line, FACE - 0.4 * U, 1.35), 'copper');

  // ---------------------------------------------------------------- la C, col suo nodo bianco
  const ring = kit.part('c', { explode: [0.56, 0.74, 0.6], explodeRot: [0, -0.1, 0], anchor: [-13 * U, 9 * U, z(2)] });
  const arc = new THREE.TorusGeometry(15 * U, 2.55 * U, 18, 90, Math.PI * 2 - NODE_ANGLE * 2).rotateZ(NODE_ANGLE);
  ring.add(arc, 'chalk', { at: [0, 0, z(1.05)], glow: 1 });
  ring.add(sphere(4.2), 'chalk', { at: [11.5 * U, 9.6 * U, z(1.75)], glow: 1 });
  ring.add(torus(4.3 * U, 0.8 * U, Math.PI * 2, 40), 'copper', { at: [11.5 * U, 9.6 * U, z(0.2)] });

  // ---------------------------------------------------------------- la stanghetta: premuta, dà una spinta
  const bar = kit.part('stanghetta', { explode: [0.72, -0.34, 0.9], anchor: [4 * U, 1.5 * U, z(3)] });
  const lever = bar.moving('leva').asControl('spinta');
  lever.add(new THREE.CapsuleGeometry(1.55 * U, 16 * U, 6, 16).rotateZ(Math.PI / 2), 'chalk', { at: [7 * U, 0, z(0.95)], glow: 1 });
  lever.add(sphere(3.2), 'chalk', { at: [-1 * U, 0, z(1.6)], glow: 1 });
  lever.add(torus(3.3 * U, 0.7 * U, Math.PI * 2, 36), 'copper', { at: [-1 * U, 0, z(0.2)] });

  // ---------------------------------------------------------------- il nodo ambra è l'interruttore
  const amber = kit.part('ambra', { explode: [0.12, -0.84, 0.8], anchor: [13 * U, -11 * U, z(3)] });
  amber.add(torus(4.6 * U, 1.05 * U, Math.PI * 2, 40), 'copper', { at: [11.5 * U, -9.6 * U, z(0.2)] });
  const lamp = amber.moving('lampada', [11.5 * U, -9.6 * U, z(1.75)]).asControl('luce');
  lamp.add(sphere(4.3), 'tint2', { glow: 1 });

  // ---------------------------------------------------------------- carta e rame
  const paper = kit.part('carta', { explode: [0, 0, -0.3], anchor: [2.02, 0.5, 0] });
  const logo = [base, ring, bar, amber];
  const hoops = ['anello', 'anello-interno', 'filo'].map((name) => paper.moving(name).asControl('forma'));
  const [outer, inner, wire] = hoops as [typeof paper, typeof paper, typeof paper];
  const simple = (parent: typeof paper, bands: [Band, 'cream' | 'tint2' | 'copper'][]): void => {
    const group = parent.moving(`${parent.group.name}-china`).onlyIn('hub');
    for (const [shape, slot] of bands) group.add(band(shape, 96), slot);
  };
  simple(outer, [
    [{ radius: OUTER, from: -0.21, to: 0.12, thickness: 0.035, lean: OUTER_LEAN }, 'cream'],
    [{ radius: OUTER, from: 0.12, to: 0.23, thickness: 0.035, lean: OUTER_LEAN }, 'tint2'],
  ]);
  simple(inner, [[{ radius: INNER, from: -0.17, to: 0.17, thickness: 0.035, lean: INNER_LEAN }, 'cream']]);
  // Nel mondo gli stessi cerchi sono fasci di strisce vere, ognuna col suo taglio di rame.
  const fine = (parent: typeof paper, radius: number, lean: number, half: number, strips: number, inks: Readonly<Record<number, 'tint1' | 'tint2'>>): void => {
    const group = parent.moving(`${parent.group.name}-carta`).onlyIn('world');
    const pitch = (half * 2) / strips;
    for (let i = 0; i < strips; i++) {
      const from = -half + i * pitch;
      const lift = radius + Math.sin(i * 2.4) * 0.018;
      group.add(band({ radius: lift, from: from + 0.007, to: from + pitch - 0.007, thickness: 0.009, lean }), inks[i] ?? 'cream');
      for (const edge of [from + 0.008, from + pitch - 0.008]) group.add(band({ radius: lift, from: edge - 0.0052, to: edge + 0.0052, thickness: 0.0135, lean }), 'copper');
    }
  };
  fine(outer, OUTER, OUTER_LEAN, 0.22, 5, { 1: 'tint1', 4: 'tint2' });
  fine(inner, INNER, INNER_LEAN, 0.17, 4, { 2: 'tint1' });
  wire.moving('filo-china').onlyIn('hub').add(torus(OUTER, 0.036, Math.PI * 2, 96), 'copper');
  wire.moving('filo-rame').onlyIn('world').add(torus(OUTER, 0.017, Math.PI * 2, 140), 'copper');
  const bead = wire.moving('perla');
  bead.add(new THREE.SphereGeometry(0.075, 20, 14), 'tint2', { glow: 1 });

  const parts = kit.finish();

  // ---------------------------------------------------------------- comportamento
  const state: CircuitState = { night: false, form: 0, pushes: 0, boost: 0, beat: 0.8 };
  kit.root.userData.circuito = state;
  const press = new Spring(SPRINGS.control);
  const push = new Spring(SPRINGS.control);
  const blend = new Spring(SPRINGS.framing, 1);
  const quaternion = (pose: Xyz): THREE.Quaternion => new THREE.Quaternion().setFromEuler(new THREE.Euler(...pose));
  const poses = POSES.map((pose) => pose.map(quaternion));
  const openPose = OPEN_POSE.map(quaternion);
  const from = poses[0]!.map((q) => q.clone());
  /** Dove sta ogni cerchio a oggetto montato: è la partenza del prossimo cambio di forma. */
  const now = from.map((q) => q.clone());
  const spin = [0, 0, 0];
  /** Radianti al secondo: i cerchi girano in versi diversi. */
  const DRIFT = [0.1, -0.14, 0.34];
  const roll = new THREE.Quaternion();
  const AXIS = new THREE.Vector3(0, 0, 1);

  // La piastra gira come nel sito: corre finché ha spinta, poi si ferma sempre di faccia.
  let angle = 0;
  let speed = 0;
  let settle: number | null = 0;
  const TURN = Math.PI * 2;
  const turn = (dt: number): void => {
    if (settle === null) {
      const decay = Math.exp(-dt * 0.85);
      angle += (speed * (1 - decay)) / 0.85;
      speed *= decay;
      if (Math.abs(speed) <= 2.4) settle = Math.ceil((angle + speed * 0.25) / TURN - 0.08) * TURN;
      return;
    }
    const x = angle - settle;
    const damping = 4.25;
    const w = Math.sqrt(26 - damping * damping);
    const decay = Math.exp(-damping * dt);
    const b = (speed + damping * x) / w;
    angle = settle + decay * (x * Math.cos(w * dt) + b * Math.sin(w * dt));
    speed = decay * (speed * Math.cos(w * dt) - (damping * b + w * x) * Math.sin(w * dt));
    if (Math.abs(angle - settle) < 0.0005 && Math.abs(speed) < 0.002) {
      angle = 0;
      speed = 0;
      settle = 0;
    }
  };

  const applyGlow = (): void => {
    lamp.setGlow(state.night ? 1 : 0.18);
    ring.setGlow(state.night ? 0.5 : 0);
    lever.setGlow(state.night ? 0.5 : 0);
    bead.setGlow(state.night ? 1 : 0.2);
  };
  applyGlow();

  const kick = (partId: string): void => {
    state.pushes += 1;
    state.boost = 1;
    speed = Math.min(42, speed + 9.5);
    settle = null;
    push.kick(-9);
    emit({ type: 'sfx', id: 'dial_click', rate: 1 + Math.min(state.pushes, 6) * 0.05 });
    emit({ type: 'impact', strength: 0.35, partId });
  };

  return {
    type: project.artifact,
    root: kit.root,
    parts,
    controls: [
      { id: 'luce', partId: 'ambra', label: 'Giorno e notte', kind: 'press' },
      { id: 'forma', partId: 'carta', label: 'Cambia forma', kind: 'press' },
      { id: 'spinta', partId: 'stanghetta', label: 'Dai una spinta', kind: 'press' },
    ],
    update({ dt, time, onTwos, explode, reducedMotion }: ArtifactFrame) {
      state.boost = Math.max(0, state.boost - dt * 0.5);
      if (reducedMotion) {
        angle = 0;
        settle = 0;
        speed = 0;
      } else turn(dt);
      for (const part of logo) part.group.rotation.y = angle;
      lamp.group.position.z = z(1.75) + press.step(dt) * U;
      lever.group.position.z = push.step(dt) * U * 0.5;

      const k = clamp(blend.step(dt), 0, 1);
      const pose = poses[state.form]!;
      const open = 1 + explode * 0.2;
      const pace = reducedMotion ? 0 : dt * (1 + state.boost * 3.5);
      hoops.forEach((hoop, i) => {
        spin[i] = spin[i]! + pace * DRIFT[i]!;
        now[i]!.slerpQuaternions(from[i]!, pose[i]!, k);
        hoop.group.quaternion
          .slerpQuaternions(now[i]!, openPose[i]!, clamp(explode, 0, 1))
          .multiply(roll.setFromAxisAngle(AXIS, spin[i]!));
        hoop.group.scale.setScalar(open);
        hoop.group.position.y = reducedMotion ? 0 : Math.sin(time * 0.7 + i * 1.9) * 0.02;
      });
      bead.group.position.set(-OUTER, 0, 0);

      if (reducedMotion) return;
      state.beat = (state.beat + dt * (1 + state.boost * 2.2)) % CYCLE;
      if (onTwos && state.night) {
        // L'ambra prende luce quando l'impulso arriva in fondo alla C, poi si calma.
        const since = (state.beat - ARC_SECONDS + CYCLE) % CYCLE;
        lamp.setGlow(0.72 + 0.4 * clamp(1.45 - since * 1.6, 0, 1));
      }
    },
    onControl(id, phase) {
      if (phase === 'up') return;
      if (id === 'luce') {
        state.night = !state.night;
        applyGlow();
        press.kick(-34);
        emit({ type: 'sfx', id: interactSfx, rate: state.night ? 1 : 0.88 });
        emit({ type: 'rim', power: state.night ? 1.4 : 0.75 });
        emit({ type: 'impact', strength: 0.45, partId: 'ambra' });
      } else if (id === 'forma') {
        from.forEach((q, i) => q.copy(now[i]!));
        state.form = (state.form + 1) % FORMS;
        blend.snap(0);
        blend.target = 1;
        emit({ type: 'sfx', id: 'paper_slide' });
        emit({ type: 'tap', strength: 0.5 });
      } else kick('stanghetta');
    },
    onPartClick(partId) {
      emit({ type: 'sfx', id: 'part_tap' });
      kick(partId);
    },
    onLeave() {
      Object.assign(state, { night: false, form: 0, pushes: 0, boost: 0 });
      blend.snap(1);
      angle = 0;
      speed = 0;
      settle = 0;
      applyGlow();
      emit({ type: 'rim', power: 0.75 });
    },
    dispose: () => kit.dispose(),
  };
}
