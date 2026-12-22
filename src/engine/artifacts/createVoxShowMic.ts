import { clamp, Spring, SPRINGS } from '../physics';
import { addScrew, box, cylinder, extrude, FACE_FRONT, softLathe, torus, tube } from './kit';
import type { ArtifactFactory, ArtifactFrame } from './types';

/** VOXSHOW: microfono da diretta montato su un mini mixer con fader, pistoni VU e insegna ON AIR. */

const FADERS = 4;
const FADER_TRAVEL = 0.46;
const PANEL_TILT = 0.72;
const PISTON_TRAVEL = 0.74;
const PISTON_X = [-1.2, -0.84, 0.84, 1.2] as const;
/** Il profilo del mixer è disegnato in (z, y) e poi estruso lungo X. */
const MIXER_PROFILE: [number, number][] = [
  [-0.62, -0.42],
  [0.66, -0.42],
  [0.72, -0.24],
  [0.06, 0.52],
  [-0.62, 0.52],
];

export const createVoxShowMic: ArtifactFactory = ({ kit, live, interactSfx, emit }) => {
  // ---------------------------------------------------------------- mixer
  const mixer = kit.part('mixer', { at: [0, -1.12, 0.1], explode: [0, -0.32, 0.5], anchor: [-1.2, -0.1, 0.7] });
  mixer.add(extrude(MIXER_PROFILE, 3, 0.03), 'body', { rot: [0, -Math.PI / 2, 0] });
  for (const side of [-1, 1]) {
    mixer.add(extrude(MIXER_PROFILE.map(([z, y]) => [z * 1.07, y * 1.08 + 0.01]), 0.13, 0.025), 'accent', {
      at: [side * 1.53, 0, 0],
      rot: [0, -Math.PI / 2, 0],
    });
  }
  mixer.add(box(2.9, 0.08, 1.16, 0.02), 'rubber', { at: [0, -0.47, 0] });

  const panel = mixer.moving('panel', [0, 0.16, 0.4]);
  panel.group.rotation.x = -PANEL_TILT;
  panel.add(box(2.74, 0.86, 0.05, 0.02), 'chalk', { at: [0, 0, 0.01] });
  const caps = Array.from({ length: FADERS }, (_, i) => {
    const x = -1.05 + i * 0.42;
    panel.add(box(0.09, FADER_TRAVEL + 0.2, 0.03, 0.01), 'rubber', { at: [x, 0, 0.035] });
    for (let t = 0; t < 5; t++) {
      panel.add(box(0.07, 0.014, 0.012, 0), 'gunmetal', { at: [x + 0.12, -0.24 + t * 0.12, 0.04] });
    }
    const cap = panel.moving(`fader-${i + 1}`, [x, 0, 0.11]).asControl(`fader-${i + 1}`);
    cap.add(box(0.27, 0.17, 0.15, 0.03), i === FADERS - 1 ? 'accent' : 'body');
    cap.add(box(0.275, 0.03, 0.03, 0.004), i === FADERS - 1 ? 'chalk' : 'accent', { at: [0, 0, 0.066] });
    return cap;
  });

  // Manopole e pulsante fisico di diretta, a destra dei fader.
  for (const [i, x] of [0.72, 1.12].entries()) {
    panel.add(cylinder(0.13, 0.15, 0.12, 24), 'gunmetal', { at: [x, 0.2, 0.09], rot: FACE_FRONT });
    panel.add(box(0.03, 0.12, 0.03, 0.004), 'chalk', { at: [x + (i ? 0.04 : -0.03), 0.24, 0.16], rot: [0, 0, i ? -0.7 : 0.5] });
  }
  const liveButton = panel.moving('live-button', [0.92, -0.19, 0.06]).asControl('onair');
  liveButton.add(cylinder(0.25, 0.25, 0.05, 28), 'rubber', { rot: FACE_FRONT });
  const plunger = liveButton.moving('plunger', [0, 0, 0.07]);
  plunger.add(cylinder(0.18, 0.2, 0.14, 28, 0.04), 'signal', { rot: FACE_FRONT, glow: 1 });
  for (const x of [-1.28, 1.28]) for (const y of [-0.35, 0.35]) addScrew(panel, [x, y, 0.04], 0.035);

  // ---------------------------------------------------------------- pistoni VU
  const meter = kit.part('meter', { at: [0, -0.62, -0.28], explode: [0, 0.18, -0.75], anchor: [1.2, 0.05, 0.2] });
  const pistons = PISTON_X.map((x, i) => {
    meter.add(box(0.36, 0.09, 0.4, 0.02), 'gunmetal', { at: [x, 0.05, 0] });
    const piston = meter.moving(`piston-${i}`, [x, -PISTON_TRAVEL, 0]);
    for (let s = 0; s < 7; s++) {
      piston.add(box(0.25, 0.086, 0.27, 0.012), s === 6 ? 'chalk' : 'accent', { at: [0, 0.1 + s * 0.105, 0] });
    }
    piston.add(box(0.15, 0.74, 0.17, 0), 'rubber', { at: [0, 0.4, 0] });
    return piston.group;
  });

  // ---------------------------------------------------------------- microfono
  const MIC_LEAN = 0.16;
  const stand = kit.part('stand', { at: [0, -0.5, -0.12], explode: [0, -0.12, 0], anchor: [0, 0, 0] });
  stand.add(cylinder(0.26, 0.34, 0.12, 28), 'gunmetal', { at: [0, -0.04, 0] });
  stand.add(cylinder(0.075, 0.075, 0.62, 18), 'steel', { at: [0, 0.24, 0] });
  stand.add(tube([[0.1, -0.02, -0.12], [0.42, 0.1, -0.42], [0.3, 0.42, -0.5], [0.06, 0.5, -0.16]], 0.04, 36), 'rubber');

  const body = kit.part('body', { at: [0, 0.12, 0.02], explode: [0, 0.02, 0], anchor: [0.35, -0.1, 0.2] });
  const barrel = body.moving('barrel');
  barrel.group.rotation.z = MIC_LEAN;
  barrel.add(
    softLathe([[0, -0.46], [0.2, -0.46], [0.27, -0.42], [0.31, -0.3], [0.37, 0.18], [0.385, 0.3]], 40),
    'chalk',
  );
  barrel.add(cylinder(0.41, 0.4, 0.13, 40, 0.025), 'accent', { at: [0, 0.32, 0] });
  barrel.add(cylinder(0.335, 0.325, 0.07, 40, 0.01), 'accent', { at: [0, -0.16, 0] });
  barrel.add(box(0.15, 0.24, 0.06, 0.02), 'rubber', { at: [0, 0.07, 0.335], rot: [0.12, 0, 0] });
  barrel.add(box(0.09, 0.09, 0.06, 0.015), 'signal', { at: [0, 0.12, 0.365], rot: [0.12, 0, 0], glow: 1 });
  // Sospensione elastica: anello esterno e quattro tiranti.
  barrel.add(torus(0.56, 0.045), 'body', { at: [0, -0.02, 0], rot: FACE_FRONT });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const b = a + (i % 2 ? 0.3 : -0.3);
    barrel.add(
      tube([[Math.cos(a) * 0.55, -0.02, Math.sin(a) * 0.55], [Math.cos(b) * 0.34, i % 2 ? 0.12 : -0.14, Math.sin(b) * 0.34]], 0.016, 2, 6),
      'accent',
    );
  }

  const LEAN_X = -Math.sin(MIC_LEAN);
  const LEAN_Y = Math.cos(MIC_LEAN);
  const along = (t: number): [number, number, number] => [LEAN_X * t, 0.12 + LEAN_Y * t, 0.02];

  const capsule = kit.part('capsule', { at: along(0.62), explode: [0.12, 0.42, 0.35], anchor: [-0.2, 0.05, 0.1] });
  const core = capsule.moving('core');
  core.group.rotation.z = MIC_LEAN;
  core.add(cylinder(0.14, 0.18, 0.2, 24), 'gunmetal', { at: [0, -0.14, 0] });
  core.add(cylinder(0.25, 0.25, 0.1, 32, 0.02), 'copper', { at: [0, 0.1, 0], rot: FACE_FRONT });
  core.add(cylinder(0.18, 0.18, 0.12, 32, 0.01), 'cream', { at: [0, 0.1, 0], rot: FACE_FRONT });
  core.add(cylinder(0.05, 0.05, 0.14, 16, 0.005), 'copper', { at: [0, 0.1, 0], rot: FACE_FRONT });

  const grille = kit.part('grille', { at: along(0.42), explode: [-0.16, 1.02, 0], explodeRot: [0, 0, 0.24], anchor: [-0.3, 0.45, 0.2] });
  const dome = grille.moving('dome');
  dome.group.rotation.z = MIC_LEAN;
  const R = 0.47;
  dome.add(cylinder(0.42, 0.42, 0.06, 40, 0.012), 'steel', { at: [0, 0.03, 0] });
  // Gabbia: meridiani e paralleli veri, così le linee a china disegnano la rete.
  dome.add(softLathe([[0.4, 0.06], [0.455, 0.2], [R, 0.36], [0.44, 0.56], [0.33, 0.73], [0.17, 0.83], [0, 0.86]], 40), 'steel');
  for (const [r, y] of [[0.462, 0.18], [0.48, 0.34], [0.462, 0.5], [0.385, 0.67], [0.24, 0.8]] as const) {
    dome.add(torus(r, 0.017, Math.PI * 2, 44), 'gunmetal', { at: [0, y, 0], rot: FACE_FRONT });
  }
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const at = (r: number, y: number): [number, number, number] => [Math.cos(a) * r, y, Math.sin(a) * r];
    dome.add(tube([at(0.42, 0.06), at(0.465, 0.2), at(0.482, 0.36), at(0.45, 0.56), at(0.34, 0.74), at(0.18, 0.84), at(0.01, 0.875)], 0.013, 18, 5), 'gunmetal');
  }
  dome.add(torus(0.488, 0.042, Math.PI * 2, 44), 'accent', { at: [0, 0.34, 0], rot: FACE_FRONT });

  // ---------------------------------------------------------------- insegna ON AIR
  const onair = kit.part('onair', { at: [1.02, 0.66, -0.2], explode: [0.42, 0.42, 0.3], explodeRot: [0, -0.18, -0.1], anchor: [0.36, 0.18, 0.1] });
  const sign = onair.moving('sign').asControl('onair');
  sign.group.rotation.set(0, -0.14, -0.08);
  sign.add(box(0.98, 0.46, 0.2, 0.05), 'body');
  sign.add(box(0.88, 0.36, 0.05, 0.02), 'rubber', { at: [0, 0, 0.09] });
  const lampOff = sign.surface(live.label('ON AIR', { bg: 'ink', fg: 'chalk', aspect: 2.6, stretch: 125, weight: 900, fill: 0.5 }), [0.8, 0.29], { at: [0, 0, 0.122], boost: 0.34 });
  const lampOn = sign.surface(live.label('ON AIR', { bg: 'accent', fg: 'chalk', aspect: 2.6, stretch: 125, weight: 900, fill: 0.5 }), [0.8, 0.29], { at: [0, 0, 0.123], boost: 1.25 });
  sign.add(box(0.14, 0.08, 0.14, 0.015), 'gunmetal', { at: [0.02, -0.25, -0.02] });
  onair.add(cylinder(0.045, 0.045, 1.06, 14), 'steel', { at: [-0.02, -0.74, -0.04] });
  onair.add(cylinder(0.12, 0.15, 0.08, 20), 'gunmetal', { at: [-0.02, -1.22, -0.04] });

  const parts = kit.finish();

  // ---------------------------------------------------------------- comportamento
  const START = [0.7, 0.45, 0.85, 0.6] as const;
  const REST = START.reduce<number>((sum, v) => sum + v, 0) / FADERS;
  const faders = START.map((v) => new Spring(SPRINGS.control, v));
  const press = new Spring(SPRINGS.control);
  const levels = [0, 0, 0, 0];
  let isLive = false;
  let lastNotch = START.map((v) => Math.round(v * 8));

  /** La posizione di partenza vale filtro tutto aperto: il primo tocco non fa saltare la musica. */
  const opening = (): number => Math.min(1, faders.reduce((sum, f) => sum + f.target, 0) / FADERS / REST);
  const applyLamp = (): void => {
    lampOn.visible = isLive;
    lampOff.visible = !isLive;
    plunger.setGlow(isLive ? 1 : 0);
    barrel.setGlow(isLive ? 1 : 0);
  };
  applyLamp();

  const toggleLive = (): void => {
    isLive = !isLive;
    applyLamp();
    emit({ type: 'sfx', id: interactSfx, rate: isLive ? 1 : 0.92 });
    emit({ type: 'rim', power: isLive ? 1.4 : 0.75 });
    if (isLive) emit({ type: 'impact', strength: 0.55, partId: 'onair' });
    else emit({ type: 'tap', strength: 0.5 });
  };

  const setFader = (index: number, value: number): void => {
    const fader = faders[index];
    if (!fader) return;
    fader.target = clamp(value, 0, 1);
    const notch = Math.round(fader.target * 8);
    if (notch !== lastNotch[index]) {
      lastNotch[index] = notch;
      emit({ type: 'sfx', id: 'mic_fader', rate: 0.9 + fader.target * 0.25 });
    }
    emit({ type: 'music-filter', openness: opening() });
  };

  return {
    type: 'voxshow-mic',
    root: kit.root,
    parts,
    controls: [
      { id: 'onair', partId: 'onair', label: 'ON AIR', kind: 'press' },
      ...caps.map((_, i) => ({ id: `fader-${i + 1}`, partId: 'mixer', label: `Fader ${i + 1}`, kind: 'drag-y' as const })),
    ],
    update({ dt, time, onTwos, audio }: ArtifactFrame) {
      faders.forEach((fader, i) => {
        const cap = caps[i];
        if (cap) cap.group.position.y = (fader.step(dt) - 0.5) * FADER_TRAVEL;
      });
      press.target = isLive ? 1 : 0;
      plunger.group.position.z = 0.07 - press.step(dt) * 0.045;
      if (!onTwos) return;
      const bands = [audio.bass, audio.mid, (audio.mid + audio.high) / 2, audio.high];
      pistons.forEach((piston, i) => {
        const idle = 0.42 + 0.24 * Math.sin(time * (2.1 + i * 0.7) + i * 1.7);
        const signal = audio.live ? (bands[i] ?? 0) * 1.25 : idle * (isLive ? 1 : 0.8);
        const want = clamp(signal * (0.25 + (faders[i]?.target ?? 0) * 1.05), 0, 1);
        // Salita immediata, discesa a scatti: come una lancetta disegnata a mano.
        const level = Math.max(want, (levels[i] ?? 0) - 0.14);
        levels[i] = level;
        piston.position.y = (Math.round(level * 7) / 7 - 1) * PISTON_TRAVEL;
      });
    },
    onControl(id, phase) {
      if (phase === 'up') return;
      if (id === 'onair') toggleLive();
      else {
        // Da tastiera un fader avanza di un quarto e poi ricomincia.
        const index = Number(id.slice(-1)) - 1;
        const current = faders[index]?.target ?? 0;
        setFader(index, current >= 0.99 ? 0 : current + 0.25);
      }
    },
    onControlDrag(id, delta) {
      const index = Number(id.slice(-1)) - 1;
      const fader = faders[index];
      if (fader && id.startsWith('fader')) setFader(index, fader.target + delta / (FADER_TRAVEL * 0.8));
    },
    onPartClick(partId) {
      emit({ type: 'sfx', id: 'part_tap' });
      if (partId === 'grille' || partId === 'body') {
        emit({ type: 'impact', strength: 0.6, partId });
        emit({ type: 'spin', yaw: 7 });
      } else emit({ type: 'tap', strength: 0.7 });
    },
    onLeave() {
      isLive = false;
      lastNotch = faders.map((f, i) => {
        f.snap(START[i] ?? 0.5);
        return Math.round(f.target * 8);
      });
      applyLamp();
      emit({ type: 'rim', power: 0.75 });
      emit({ type: 'music-filter', openness: 1 });
    },
    dispose: () => kit.dispose(),
  };
};

