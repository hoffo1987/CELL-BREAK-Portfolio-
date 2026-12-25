import * as THREE from 'three/webgpu';
import { float, fract, hash, instanceIndex, mix, positionLocal, smoothstep, step, uniform, uv, vec2, vec3 } from 'three/tsl';
import { box, cylinder, extrude, softLathe, tube } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node } from '../celPipeline';
import { clamp, random, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * VOXSHOW, "Dal palco": chi doppia sta sul palco e guarda la sala. File di poltrone che salgono, gli amici seduti,
 * la finestrella della cabina in fondo e il fascio del proiettore che passa sopra le teste.
 * Quando si preme REGISTRA la sala si spegne e resta il fascio.
 */

const FLOOR = -2.2;
const EDGE = -2.9;
const ROWS = 9;
/** Prima fila: distanza, quota, passo tra le file e gradino. */
const FIRST = { z: -5.2, y: -2.75, step: 1.55, rise: 0.46 };
const BOOTH = { x: 1.5, y: 3.35, z: FIRST.z - ROWS * FIRST.step - 0.6 };

/** Schienale con le spalle tonde, visto da davanti. */
function backrest(): THREE.BufferGeometry {
  const w = 0.4;
  const h = 0.98;
  const points: [number, number][] = [
    [-w, 0],
    [w, 0],
    [w + 0.02, h * 0.62],
  ];
  for (let i = 0; i <= 5; i++) {
    const a = (i / 5) * Math.PI;
    points.push([Math.cos(a) * (w + 0.02) * (1 - 0.06 * Math.sin(a)), h * 0.72 + Math.sin(a) * h * 0.28]);
  }
  points.push([-w - 0.02, h * 0.62]);
  return extrude(points, 0.16, 0.025);
}

export function create({ kit, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(7);
  /** 0 = sala accesa, 1 = si registra. */
  const dark = uniform(0);

  // ---------------------------------------------------------------- fondo: la parete della cabina
  kit.sky({
    stops: [
      { at: -1, slot: 'accent', tone: -0.55 },
      { at: 0.05, slot: 'accent', tone: -0.12 },
      { at: 0.42, slot: 'accent', tone: 0 },
      { at: 0.8, slot: 'accent', tone: -0.18 },
    ],
    rough: 0.1,
    soft: 0.05,
  });

  // ---------------------------------------------------------------- palco di assi
  const plank = 0.62;
  const stage = kit.ground(FLOOR, 'tint1', {
    size: [26, 9],
    tone: 0.16,
    pattern: (at, base) => {
      const lane = at.x.div(plank);
      const board = lane.floor();
      const shade = hash(board.add(40)).mul(0.36).add(0.82);
      const seam = step(0.045, fract(lane)).mul(0.62).add(0.38);
      // Le teste delle assi, sfalsate.
      const joint = step(0.018, fract(at.y.div(3.4).add(hash(board).mul(3)))).mul(0.5).add(0.5);
      const vein = kit.grain(vec2(at.x.mul(0.9), at.y.mul(0.07)) as unknown as Vec2Node).g.sub(0.5).mul(0.3).add(1);
      return base.mul(shade).mul(seam).mul(joint).mul(vein) as unknown as Vec3Node;
    },
  });
  stage.position.z = EDGE + 4.5;
  const front = kit.piece('ribalta', { at: [0, FLOOR, EDGE], entrance: 'rise', loose: 0.3 });
  front.add(box(26, 0.16, 0.3, 0.03), 'copper', { at: [0, -0.02, 0], tone: -0.1 });
  const bulbs: SetPlacement[] = [];
  for (let i = -9; i <= 9; i++) bulbs.push({ at: [i * 0.86 + 0.2, 0.11, 0.02] });
  front.scatter(softLathe([[0.17, 0], [0.17, 0.05], [0.13, 0.07]], 12), 'board', bulbs.map((b) => ({ ...b, at: [b.at![0], 0.05, 0.02] })));
  const lights = kit.piece('luci', { at: [0, FLOOR, EDGE], entrance: 'rise', loose: 0.3 });
  lights.scatter(new THREE.SphereGeometry(0.11, 12, 8), 'glow', bulbs.map((b) => ({ ...b, glow: 1 })));

  // ---------------------------------------------------------------- platea
  const seatBack = backrest();
  const heads: { row: number; x: number }[] = [
    { row: 0, x: -3 },
    { row: 0, x: -2 },
    { row: 1, x: 3.5 },
    { row: 1, x: 2.5 },
    { row: 2, x: -4.5 },
    { row: 3, x: 1 },
  ];
  for (let r = 0; r < ROWS; r++) {
    const z = FIRST.z - r * FIRST.step;
    const y = FIRST.y + r * FIRST.rise;
    const row = kit.piece(`fila-${r}`, { at: [0, y, z], entrance: 'fold', delay: 0.05 + r * 0.045, apart: [0, -0.1 * r, -0.4], loose: 0.8 });
    const reach = Math.ceil((7.1 - z) * 0.62);
    const odd = r % 2 ? 0.5 : 0;
    row.add(box(reach * 2.4, FIRST.rise + 0.1, FIRST.step, 0), 'body', { at: [0, -0.28, -0.5], tone: 0.02 });
    // La corsia di mezzo non è al centro: dietro al titolo le file non devono sembrare uno specchio.
    const places: number[] = [];
    for (let i = -reach; i <= reach; i++) {
      const x = i + odd;
      if (Math.abs(x - 0.2) > 0.8) places.push(x * 0.98);
    }
    const tones = places.map(() => rnd(-0.3, -0.16));
    row.scatter(seatBack.clone(), 'accent', places.map((x, i) => ({ at: [x, 0, 0], rot: [-0.14, 0, 0], tone: tones[i]! })));
    row.scatter(new THREE.BoxGeometry(0.72, 0.14, 0.42), 'tint3', places.map((x, i) => ({ at: [x, 0.16, 0.2], rot: [-0.95, 0, 0], tone: tones[i]! - 0.04 })));
    row.scatter(new THREE.BoxGeometry(0.1, 0.09, 0.44), 'tint1', places.map((x) => ({ at: [x + 0.49, 0.44, 0.12], tone: -0.3 })));
  }
  seatBack.dispose();

  // Gli amici: controluce, con una testa diversa per ognuno.
  const friends = heads.map(({ row, x }, i) => {
    const z = FIRST.z - row * FIRST.step;
    const y = FIRST.y + row * FIRST.rise;
    const seat = (x + (row % 2 ? 0.5 : 0)) * 0.98;
    const piece = kit.piece(`amico-${i}`, { at: [seat, y + 0.42, z + 0.12], entrance: 'rise', delay: 0.42 + i * 0.06, loose: 1.4, tap: 'Saluta' });
    const tone = -0.28 + (i % 3) * 0.05;
    const cloth = (['tint2', 'tint3', 'body', 'tint2', 'tint3', 'body'] as const)[i]!;
    piece.add(softLathe([[0, -0.3], [0.36, -0.3], [0.38, 0.06], [0.3, 0.3], [0.12, 0.42], [0, 0.43]], 18), cloth, { scale: [1, 1, 0.62], tone });
    const head = piece.moving('testa', [0, 0.44, 0.02]);
    head.add(new THREE.SphereGeometry(0.2, 16, 12), 'cream', { at: [0, 0.2, 0], scale: [0.94, 1.08, 0.96], tone: -0.16, outline: 5 });
    for (const side of [-1, 1]) {
      head.add(new THREE.SphereGeometry(0.026, 8, 6), 'rubber', { at: [side * 0.075, 0.2, 0.182], scale: [1, 1.7, 0.5] });
      head.add(new THREE.SphereGeometry(0.03, 8, 6), 'signal', { at: [side * 0.115, 0.14, 0.152], scale: [1.2, 0.7, 0.4], tone: 0.3, outline: 5 });
    }
    head.add(new THREE.TorusGeometry(0.038, 0.011, 6, 10, Math.PI), 'rubber', { at: [0, 0.135, 0.187], rot: [0.2, 0, Math.PI] });
    const hair = i % 3;
    if (hair === 0) head.add(new THREE.SphereGeometry(0.225, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), 'rubber', { at: [0, 0.23, -0.03] });
    else if (hair === 1) {
      head.add(new THREE.SphereGeometry(0.22, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), 'tint1', { at: [0, 0.22, -0.03], tone: -0.35 });
      head.add(new THREE.SphereGeometry(0.11, 12, 8), 'tint1', { at: [0, 0.48, -0.06], tone: -0.35 });
    } else {
      head.add(new THREE.SphereGeometry(0.22, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), 'tint3', { at: [0, 0.23, -0.02], tone: -0.2 });
      head.add(box(0.3, 0.03, 0.2, 0), 'tint3', { at: [0, 0.27, 0.2], tone: -0.3 });
    }
    return { piece, head, phase: rnd(0, 6), nod: rnd(0.6, 1.2), hello: new Spring({ stiffness: 160, damping: 9 }) };
  });

  // ---------------------------------------------------------------- parete di fondo: lesene e cabina
  const wallZ = BOOTH.z - 0.4;
  const wall = kit.piece('parete', { at: [0, 0, wallZ], entrance: 'back', loose: 0.15, apart: [0, 0, -1] });
  for (let i = -8; i <= 8; i++) {
    if (i === 0 || i === 1) continue;
    wall.add(box(0.5, 9, 0.5, 0), 'accent', { at: [i * 2.4 + 0.3, 3.2, 0], tone: -0.24 });
    wall.add(box(0.9, 0.5, 0.8, 0), 'copper', { at: [i * 2.4 + 0.3, 5.3, 0.1], tone: -0.12 });
  }
  wall.add(box(44, 0.4, 0.7, 0), 'copper', { at: [0, 1.55, 0.1], tone: -0.2 });
  const booth = kit.piece('cabina', { at: [BOOTH.x, BOOTH.y, BOOTH.z], entrance: 'drop', delay: 0.2, loose: 0.3, tap: 'Spegni la sala' });
  booth.add(box(4.6, 2.5, 0.8, 0.08), 'board', { tone: -0.15 });
  booth.add(box(3.9, 1.5, 0.3, 0.05), 'copper', { at: [0, 0, 0.4], tone: -0.05 });
  const glass = kit.custom(mix(kit.tone('chalk'), kit.tone('glow', 0.3), smoothstep(0.1, 0.5, uv().sub(0.5).length())), { airy: false });
  booth.mesh(new THREE.PlaneGeometry(1.5, 1), glass, { at: [-0.9, 0, 0.6] });
  booth.mesh(new THREE.PlaneGeometry(1.2, 1), kit.custom(kit.tone('accent', 0.2)), { at: [0.95, 0, 0.6] });
  // Chi sta in cabina: solo una sagoma.
  booth.add(softLathe([[0, 0], [0.3, 0], [0.26, 0.3], [0.1, 0.42], [0, 0.42]], 14), 'rubber', { at: [0.9, -0.5, 0.75], scale: [1, 1, 0.3] });
  booth.add(new THREE.SphereGeometry(0.17, 14, 10), 'rubber', { at: [0.9, 0.08, 0.75], scale: [1, 1, 0.3] });

  // ---------------------------------------------------------------- il fascio
  const flicker = uniform(1);
  // Il fascio passa sopra le teste e si spegne prima del titolo: davanti, sbiadirebbe l'oggetto.
  const beamLength = 14.6;
  const beam = new THREE.CylinderGeometry(3.9, 0.34, beamLength, 40, 1, true).translate(0, beamLength / 2, 0);
  const along = uv().y as unknown as FloatNode;
  const around = uv().x as unknown as FloatNode;
  const streaks = kit.grain(vec2(around.mul(2), along.mul(0.12).add(kit.time.mul(0.013))) as unknown as Vec2Node).g;
  const beamAlpha = smoothstep(0, 0.02, along)
    .mul(float(1).sub(smoothstep(0.35, 1, along)))
    .mul(streaks.mul(0.7).add(0.35))
    .mul(mix(0.2, 0.46, dark))
    .mul(flicker);
  const beamPiece = kit.piece('fascio', { at: [BOOTH.x - 0.9, BOOTH.y, BOOTH.z + 0.7], entrance: 'grow', delay: 0.5, loose: 0 });
  const aim = new THREE.Vector3(-3.4, 0.9, beamLength).normalize();
  const tilt = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), aim));
  beamPiece.mesh(beam, kit.veil(kit.tone('glow', 0.55), beamAlpha as unknown as FloatNode, { additive: true }), { rot: [tilt.x, tilt.y, tilt.z] });

  // Polvere nel fascio.
  const DUST = 90;
  const speck = new THREE.InstancedMesh(new THREE.CircleGeometry(0.035, 5), undefined, DUST);
  const dustColor = kit.tone('chalk');
  const id = instanceIndex;
  const life = fract(hash(id).add(kit.time.mul(hash(id.add(9)).mul(0.03).add(0.012))));
  const spin = hash(id.add(3)).mul(6.283);
  const radius = hash(id.add(5)).sqrt().mul(0.3).add(hash(id.add(6)).mul(3).mul(life));
  const depth = life.mul(beamLength * 0.86).add(1);
  const dust = kit.veil(dustColor, smoothstep(0, 0.1, life).mul(float(1).sub(smoothstep(0.8, 1, life))).mul(mix(0.5, 0.95, dark)) as unknown as FloatNode, {
    position: vec3(
      positionLocal.x.add(spin.cos().mul(radius)).sub(depth.mul(3.4 / beamLength)),
      positionLocal.y.add(spin.sin().mul(radius)).add(depth.mul(0.9 / beamLength)),
      depth,
    ) as unknown as Vec3Node,
  });
  speck.material = dust;
  speck.frustumCulled = false;
  const still = new THREE.Matrix4();
  for (let i = 0; i < DUST; i++) speck.setMatrixAt(i, still);
  beamPiece.group.add(speck);

  // ---------------------------------------------------------------- in primo piano: cavi e bobine sul palco
  const props = kit.piece('attrezzi', { at: [0, FLOOR, 0], entrance: 'drop', delay: 0.3, loose: 1.2, apart: [0.6, 0, 0] });
  const coil: [number, number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const a = i * 0.42;
    const r = 0.5 + Math.sin(i * 0.31) * 0.05;
    coil.push([-3.1 + Math.cos(a) * r, 0.05 + (i / 60) * 0.16, -0.9 + Math.sin(a) * r]);
  }
  props.add(tube([[-8, 0.04, 0.6], [-5.4, 0.04, 0.1], [-4, 0.04, -0.5], ...coil, [-2.4, 0.06, -0.4], [-1.5, 0.05, -0.2], [-0.9, 0.04, -0.7]], 0.035, 260, 6), 'rubber', { tone: -0.1 });
  const reels = kit.piece('bobine', { at: [3.7, FLOOR, -1.4], entrance: 'drop', delay: 0.42, loose: 1.5, apart: [0.9, 0, 0], tap: 'Gira le bobine' });
  const reel = (y: number, size: number, slot: 'steel' | 'copper', dx: number): void => {
    const at = (dy: number, tone = -0.12): SetPlacement => ({ at: [dx, y + dy, 0], tone });
    for (const dy of [0.14, -0.02]) reels.add(cylinder(size, size, 0.05, 28, 0.012), slot, at(dy));
    reels.add(cylinder(size * 0.82, size * 0.82, 0.12, 24, 0), 'rubber', at(0.06));
    // Le finestre della bobina: senza, girando non si vedrebbe niente.
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      reels.add(cylinder(size * 0.2, size * 0.2, 0.02, 16, 0), 'rubber', { at: [dx + Math.cos(a) * size * 0.56, y + 0.17, Math.sin(a) * size * 0.56] });
    }
    reels.add(cylinder(size * 0.22, size * 0.22, 0.2, 14, 0.01), 'board', at(0.07, 0));
  };
  reel(0.05, 0.62, 'steel', 0);
  reel(0.27, 0.6, 'copper', -0.08);
  reel(0.49, 0.52, 'steel', 0.05);
  const spool = new Spring({ stiffness: 40, damping: 9 });

  const hush = new Spring({ stiffness: 60, damping: 14 });
  const laugh = new Spring({ stiffness: 220, damping: 11 });
  return {
    air: { slot: 'accent', tone: 0.12, from: 11, to: 30, max: 0.72 },
    lamp: { at: [0, FLOOR, EDGE + 0.2], radius: 3.2, slot: 'glow' },
    shadow: 1,
    update({ dt, time, onTwos, audio, gaze, presence }) {
      dark.value = hush.step(dt);
      laugh.step(dt);
      for (const { hello } of friends) hello.step(dt);
      spool.step(dt);
      reels.group.rotation.y = spool.value;
      if (onTwos) flicker.value = reducedMotion ? 1 : 0.88 + Math.random() * 0.24;
      lights.setGlow(1 - hush.value * 0.8);
      if (!onTwos) return;
      const beat = audio.live ? audio.bass : 0;
      for (const { piece, head, phase, nod, hello } of friends) {
        const sway = reducedMotion ? 0 : Math.sin(time * nod + phase);
        // Chi guarda si muove: gli amici in platea lo seguono con la testa.
        const look = reducedMotion ? 0 : Math.sin(time * 0.37 + phase * 2) * 0.2 + gaze.x * 0.5 * presence;
        head.group.rotation.set(sway * 0.05 + beat * 0.18 - hello.value * 0.3, look, sway * 0.07 + laugh.value * 0.2 + hello.value * 0.25);
        piece.group.position.y = clamp(laugh.value, -0.2, 0.4) * 0.5 + beat * 0.05 + Math.abs(hello.value) * 0.32;
      }
    },
    onEvent(event) {
      if (event.type !== 'rim') return;
      hush.target = event.power > 1 ? 1 : 0;
    },
    onTap(name) {
      if (name === 'bobine') {
        spool.target += Math.PI;
        emit({ type: 'sfx', id: 'dial_click', gain: 0.5 });
      } else if (name === 'cabina') {
        hush.target = hush.target > 0.5 ? 0 : 1;
        emit({ type: 'sfx', id: 'mic_switch', gain: 0.5 });
      } else friends.find(({ piece }) => piece.group.name === name)?.hello.kick(9);
    },
    onImpact(_origin, strength) {
      laugh.kick(3.4 * strength);
    },
    onEnter() {
      hush.snap(0);
    },
  };
}
