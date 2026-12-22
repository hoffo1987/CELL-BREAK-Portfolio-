import { type Cut, enamel, ENAMEL_AT, MOTIF_AT, MOTIFS } from '../../worlds/wiiu/motifs';
import { cellOf, type MedalState, type Objective, OBJECTIVES, readNews, tellNews, type Tier, TOAST_SECONDS } from '../../worlds/wiiu/objectives';
import { type Pt, waveCrown, waveRow } from '../../worlds/wiiu/shapes';
import type { SlotName } from '../palette';
import { clamp, Spring, SPRINGS } from '../physics';
import { box, circlePoints, cylinder, extrude, FACE_FRONT, hardLathe, type SolidGroup, softLathe } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * WII U ACHIEVEMENTS: la medaglia della notifica, a strati, su un teatrino di onde. Sul bordo del legno c'è il byte
 * che il programma legge in memoria: si alza il bit, si aspettano le conferme e la medaglia si gira.
 */

/** Tempi del programma: Gameplay.cs per l'attesa, Notification.cs per il giro. Le conferme vere distano 0,1 s: qui si devono vedere. */
const SETTLE = 0.75;
const CONFIRM = 0.34;
const TURN = 0.36;

const CENTRE: [number, number, number] = [0, 0.3, 0];
/** Il bottone del bit dice sempre cosa farà. */
const RAISE = 'Alza il bit';
const LOWER = 'Abbassa il bit';
const CELL = 0.235;
const FIRST_CELL = -1.4;

const RINGS: Record<Tier, SlotName> = { bronzo: 'copper', argento: 'glass', oro: 'tint2' };
/** Medaglia da sbloccare: stesse sagome, solo cartoncino bianco e grigio. */
const BLANK: Partial<Record<SlotName, SlotName>> = { signal: 'steel', gunmetal: 'steel', tint1: 'steel', accent: 'chalk', body: 'steel', copper: 'steel' };

/** Mezzo tondo tra i raggi `from` e `to`, appoggiato alla quota `y`. Va da fuori a dentro: così guarda in su. */
const roll = (from: number, to: number, y: number): Pt[] =>
  Array.from({ length: 11 }, (_, i): Pt => {
    const a = (Math.PI * i) / 10;
    return [(from + to) / 2 + (Math.cos(a) * (to - from)) / 2, y + (Math.sin(a) * (to - from)) / 2];
  });

export async function load(): Promise<ArtifactFactory> {
  return createWiiU;
}

function createWiiU({ kit, live, interactSfx, emit }: ArtifactContext): ArtifactRig {
  // ---------------------------------------------------------------- corona di onde
  const waves = kit.part('onde', { at: CENTRE, explode: [-1.45, 0.24, -0.7], explodeRot: [0, 0.8, 0], anchor: [-0.35, 1.5, 0] });
  const crown = (name: string, z: number, inner: number, height: number, slot: SlotName): SolidGroup => {
    const { body, foam } = waveCrown(11, inner, height);
    const group = waves.moving(name, [0, 0, z]);
    group.add(extrude(body, 0.07, 0, [circlePoints(0.96, 48)]), slot);
    for (const crest of foam) group.add(extrude(crest, 0.05, 0), 'cream', { at: [0, 0, 0.06] });
    return group;
  };
  const back = crown('corona-dietro', -0.36, 1.12, 0.43, 'accent');
  const front = crown('corona', -0.2, 1.05, 0.42, 'tint1');

  // ---------------------------------------------------------------- medaglia
  /** I quattro strati hanno lo stesso asse: insieme girano come una moneta, smontati ognuno per conto suo. */
  const spinners: SolidGroup[] = [];
  const layer = (id: string, explode: [number, number, number], anchor: [number, number, number]): SolidGroup => {
    const part = kit.part(id, { at: CENTRE, explode, explodeRot: [0, 0.8, 0], anchor });
    const spinner = part.moving(`${id}-giro`);
    spinners.push(spinner);
    return spinner;
  };

  const ring = layer('anello', [-0.78, 0.24, -0.2], [0, -1.1, 0]).asControl('obiettivo');
  const rings = Object.fromEntries(
    Object.entries(RINGS).map(([tier, slot]) => {
      const group = ring.moving(`anello-${tier}`);
      group.add(hardLathe([[0.88, -0.1], [1.14, -0.1], [1.14, 0.06], [0.88, 0.06], [0.88, -0.1]], 72), slot, { rot: FACE_FRONT });
      // Due cordoni tondi: è sulle curve che la lamina prende la luce.
      for (const [from, to] of [[0.88, 0.96], [1.04, 1.15]] as const) group.add(softLathe(roll(from, to, 0.05), 72), slot, { rot: FACE_FRONT });
      // Le 32 tacche del quadrante a bussola: nella base ne restano otto.
      const ticks = group.moving(`tacche-${tier}`).onlyIn('world');
      const marks = group.moving(`segni-${tier}`).onlyIn('hub');
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        const isLong = i % 4 === 0;
        const place = { at: [Math.sin(a) * 1, Math.cos(a) * 1, 0.085] as const, rot: [0, 0, -a] as const };
        ticks.add(box(isLong ? 0.028 : 0.016, isLong ? 0.09 : 0.05, 0.03, 0.006), slot, place);
        if (isLong) marks.add(box(0.05, 0.1, 0.05, 0), 'cream', place);
      }
      return [tier, group];
    }),
  ) as Record<Tier, SolidGroup>;

  /** Le sagome della faccia, a colori o come medaglia ancora da sbloccare. */
  const cutInto = (group: SolidGroup, isBlank: boolean): Cut => (points, slot, z, holes = [], depth = 0.045) => {
    group.add(extrude(points, depth, 0, holes), isBlank ? (BLANK[slot] ?? 'chalk') : slot, { at: [0, 0, z] });
  };
  const face = layer('smalto', [0.02, 0.24, 0.1], [0, 0.95, 0]);
  const enamels = [false, true].map((isBlank) => {
    const group = face.moving(isBlank ? 'smalto-grigio' : 'smalto-colore', [0, ...ENAMEL_AT]);
    enamel(cutInto(group, isBlank), isBlank);
    return group;
  });

  const relief = layer('rilievo', [0.86, 0.24, 0.4], [0.15, -0.7, 0]);
  const motifs = OBJECTIVES.map(({ motif }) =>
    [false, true].map((isBlank) => {
      const group = relief.moving(`${motif}${isBlank ? '-grigio' : ''}`, [0, ...MOTIF_AT]);
      MOTIFS[motif](cutInto(group, isBlank));
      return group;
    }),
  );

  // Il vetro vero si vede solo nel mondo. Nella base bastano due riflessi disegnati.
  const glass = layer('vetro', [1.66, 0.24, 0.6], [0.2, 0.85, 0]);
  glass.add(hardLathe([[0.87, 0.2], [0.93, 0.2], [0.93, 0.26], [0.87, 0.26], [0.87, 0.2]], 64), 'glass', { rot: FACE_FRONT });
  const glint = (from: number, to: number, inner: number, outer: number): Pt[] => {
    const arc = (r: number): Pt[] => Array.from({ length: 13 }, (_, i) => { const a = from + ((to - from) * i) / 12; return [Math.cos(a) * r, Math.sin(a) * r]; });
    return [...arc(outer), ...arc(inner).reverse()];
  };
  const shine = glass.moving('riflesso').onlyIn('hub');
  shine.add(extrude(glint(1.95, 2.75, 0.7, 0.8), 0.02, 0), 'chalk', { at: [0, 0, 0.25] });
  shine.add(extrude(glint(2.86, 3.0, 0.7, 0.8), 0.02, 0), 'chalk', { at: [0, 0, 0.25] });
  glass.moving('lente', [0, 0, 0.23]).onlyIn('world').surface(live.custom(8, 8, () => {}).texture, [1.76, 1.76], { boost: 3 });

  // ---------------------------------------------------------------- base: il teatrino e il byte
  const base = kit.part('bit', { at: [0, -1.5, 0], explode: [0, -0.04, 0.35], anchor: [-1.1, -0.35, 0.5] });
  base.add(box(3.3, 0.46, 0.1, 0.03), 'copper', { at: [0, -0.12, 0.42] });
  base.add(box(3.3, 0.36, 0.1, 0.03), 'copper', { at: [0, -0.17, -0.42] });
  base.add(box(3.3, 0.1, 0.9, 0.03), 'board', { at: [0, -0.34, 0] });
  for (const x of [-1.62, 1.62]) base.add(box(0.1, 0.5, 0.94, 0.03), 'board', { at: [x, -0.13, 0] });

  const rows = (['accent', 'tint1'] as const).map((slot, i) => {
    const { body, foam } = waveRow(5, 0.29, -0.3);
    const row = base.moving(`mare-${i}`, [0, 0.02, i === 0 ? -0.2 : 0.14]);
    row.add(extrude(body, 0.06, 0), slot);
    for (const crest of foam) row.add(extrude(crest, 0.04, 0), 'cream', { at: [0, 0, 0.05] });
    return row;
  });

  const plate = base.moving('byte', [FIRST_CELL + CELL * 3.5, -0.12, 0.472]).asControl('bit');
  let objective = OBJECTIVES[0]!;
  let isRaised = false;
  const paintByte = (ctx: CanvasRenderingContext2D): void => paintStrip(ctx, objective, isRaised);
  const strip = live.custom(1024, 220, paintByte, { font: '800 80px Nunito' });
  plate.surface(strip.texture, [CELL * 8, CELL * 8 * (220 / 1024)], { printed: true });
  const redraw = (): void => {
    paintByte(strip.ctx);
    strip.commit();
  };

  const lever = base.moving('levetta', [0, 0.11, 0.42]).asControl('bit');
  lever.add(box(0.13, 0.07, 0.15, 0.02), 'gunmetal');
  const stick = lever.moving('asta');
  stick.add(cylinder(0.022, 0.028, 0.26, 14, 0.004), 'glass', { at: [0, 0.14, 0] });
  stick.add(cylinder(0.068, 0.068, 0.13, 22, 0.03), 'signal', { at: [0, 0.29, 0], glow: 0 });

  const TICK: Pt[] = [[-0.075, 0.0], [-0.04, 0.035], [-0.015, 0.008], [0.05, 0.075], [0.082, 0.042], [-0.015, -0.06]];
  const tokens = [0.66, 0.94, 1.22].map((x, i) => {
    // Spento pende sul legno e mostra il dorso, confermato si ribalta in su.
    const token = base.moving(`conferma-${i}`, [x, 0.09, 0.51]);
    token.add(extrude(circlePoints(0.125, 28), 0.04, 0), 'tint3', { at: [0, 0.165, 0.02] });
    token.add(extrude(circlePoints(0.125, 28), 0.02, 0), 'cream', { at: [0, 0.165, -0.01] });
    token.add(extrude(TICK, 0.03, 0), 'chalk', { at: [0, 0.165, 0.055] });
    base.add(cylinder(0.022, 0.022, 0.2, 10, 0), 'gunmetal', { at: [x, 0.09, 0.5], rot: [0, 0, Math.PI / 2] });
    return token;
  });

  const crank = base.moving('manovella', [1.68, -0.1, 0]).asControl('manovella');
  crank.add(cylinder(0.045, 0.045, 0.14, 18, 0.01), 'glass', { rot: [0, 0, Math.PI / 2] });
  crank.add(box(0.045, 0.32, 0.08, 0.015), 'glass', { at: [0.07, 0.11, 0] });
  crank.add(cylinder(0.055, 0.055, 0.15, 18, 0.02), 'signal', { at: [0.16, 0.24, 0], rot: [0, 0, Math.PI / 2] });

  const parts = kit.finish();

  // ---------------------------------------------------------------- comportamento
  const lift = new Spring(SPRINGS.control);
  const slide = new Spring(SPRINGS.framing, cellOf(objective.mask));
  const nudge = new Spring(SPRINGS.squash);
  const flags = tokens.map(() => new Spring(SPRINGS.squash));
  const state: MedalState = { objective, sea: 0, swell: 1, checks: 0, isUnlocked: false, toast: -1 };
  kit.root.userData.wiiu = state;

  /** Secondi dall'inizio del giro, -1 = ferma. A metà, di taglio, cambia faccia. */
  let turn = -1;
  let isSwapped = true;
  /** Secondi di partita stabile col bit alzato, -1 = non si sta controllando niente. */
  let watch = -1;
  let isCranking = false;
  let crankAngle = 0;
  let crownPush = 0;
  let crownAngle = 0;

  const dress = (): void => {
    const index = OBJECTIVES.indexOf(objective);
    for (const [tier, group] of Object.entries(rings)) group.group.visible = tier === objective.tier;
    enamels.forEach((group, blank) => { group.group.visible = (blank === 1) !== state.isUnlocked; });
    motifs.forEach((pair, i) => pair.forEach((group, blank) => { group.group.visible = i === index && (blank === 1) !== state.isUnlocked; }));
  };
  dress();

  const flip = (): void => {
    turn = 0;
    isSwapped = false;
  };
  const setChecks = (count: number): void => {
    state.checks = count;
    flags.forEach((flag, i) => { flag.target = i < count ? 1 : 0; });
  };
  const unlock = (): void => {
    watch = -1;
    state.isUnlocked = true;
    state.toast = 0;
    flip();
    emit({ type: 'sfx', id: interactSfx });
    emit({ type: 'impact', strength: 0.55, partId: 'rilievo' });
    emit({ type: 'rim', power: 1.35 });
  };
  const lock = (): void => {
    if (state.isUnlocked) flip();
    watch = -1;
    isRaised = false;
    lift.target = 0;
    state.isUnlocked = false;
    state.toast = -1;
    setChecks(0);
    emit({ type: 'control', id: 'bit', label: RAISE });
    emit({ type: 'rim', power: 0.75 });
  };

  return {
    type: 'wiiu',
    root: kit.root,
    parts,
    controls: [
      { id: 'bit', partId: 'bit', label: RAISE, kind: 'press' },
      { id: 'obiettivo', partId: 'anello', label: 'Cambia obiettivo', kind: 'press' },
      { id: 'manovella', partId: 'bit', label: 'Gira la manovella', kind: 'hold' },
    ],
    update({ dt, reducedMotion }: ArtifactFrame) {
      // Il mare: si ferma mentre il programma controlla che la partita sia stabile.
      const goal = isCranking ? 3.4 : watch >= 0 ? 0 : 1;
      state.swell += (goal - state.swell) * Math.min(1, dt * (goal === 0 ? 14 : 5));
      if (!reducedMotion || isCranking) state.sea += dt * state.swell;
      crownPush *= Math.exp(-dt * 1.4);
      if (!reducedMotion) crownAngle += dt * (state.swell * 0.07 + crownPush);
      front.group.rotation.z = -crownAngle;
      back.group.rotation.z = crownAngle * 0.6 + 0.29;
      rows.forEach(({ group }, i) => {
        const a = state.sea * 1.15 + i * 2.4;
        group.position.x = Math.cos(a) * 0.1;
        group.position.y = 0.02 + Math.sin(a) * 0.035;
      });
      if (isCranking) {
        const quarter = Math.floor(crankAngle / (Math.PI / 2));
        crankAngle += dt * 6.5;
        if (Math.floor(crankAngle / (Math.PI / 2)) !== quarter) emit({ type: 'sfx', id: 'dial_click', gain: 0.5, rate: 0.9 });
      }
      crank.group.rotation.x = crankAngle;

      lever.group.position.x = FIRST_CELL + slide.step(dt) * CELL;
      stick.group.rotation.x = 1.72 - lift.step(dt) * 1.84;
      tokens.forEach((token, i) => {
        const t = flags[i]!.step(dt);
        token.group.rotation.x = (1 - t) * Math.PI;
      });

      // Con la manovella in moto è come un caricamento: il conto riparte da capo.
      if (watch >= 0) {
        if (isCranking) {
          watch = 0;
          if (state.checks > 0) setChecks(0);
        } else {
          watch += dt;
          const count = clamp(Math.floor((watch - SETTLE) / CONFIRM) + 1, 0, 3);
          if (count > state.checks) {
            setChecks(count);
            emit({ type: 'sfx', id: 'part_tap', rate: 1 + count * 0.12 });
            emit({ type: 'tap', strength: 0.2 });
          }
          if (watch > SETTLE + CONFIRM * 3) unlock();
        }
      }

      let angle = 0;
      if (turn >= 0) {
        turn += dt / TURN;
        if (!isSwapped && (turn >= 0.5 || reducedMotion)) {
          isSwapped = true;
          dress();
        }
        if (turn >= 1 || reducedMotion) {
          turn = -1;
          nudge.kick(-5);
        } else angle = turn < 0.5 ? turn * Math.PI : (turn - 1) * Math.PI;
      }
      const wobble = reducedMotion ? 0 : nudge.step(dt) + Math.sin(state.sea * 0.8) * 0.035;
      for (const { group } of spinners) group.rotation.y = angle + wobble;

      if (state.toast >= 0) {
        state.toast += dt;
        if (state.toast > TOAST_SECONDS) state.toast = -1;
      }
      const told = readNews();
      const isNoticeUp = state.toast >= 0;
      if (told.objective !== objective || told.isUnlocked !== state.isUnlocked || told.isNoticeUp !== isNoticeUp) tellNews({ objective, isUnlocked: state.isUnlocked, isNoticeUp });
    },
    onControl(id, phase) {
      if (id === 'manovella') {
        isCranking = phase === 'down';
        if (isCranking) emit({ type: 'sfx', id: 'wood_block', gain: 0.6 });
        return;
      }
      if (phase === 'up') return;
      if (id === 'bit') {
        const wasRaised = isRaised;
        if (wasRaised) lock();
        else {
          isRaised = true;
          lift.target = 1;
          watch = 0;
          emit({ type: 'control', id: 'bit', label: LOWER });
        }
        redraw();
        emit({ type: 'sfx', id: 'dial_click', rate: wasRaised ? 0.85 : 1.1 });
        emit({ type: 'tap', strength: 0.4 });
        return;
      }
      lock();
      objective = OBJECTIVES[(OBJECTIVES.indexOf(objective) + 1) % OBJECTIVES.length]!;
      state.objective = objective;
      slide.target = cellOf(objective.mask);
      redraw();
      flip();
      emit({ type: 'sfx', id: 'paper_slide' });
      emit({ type: 'tap', strength: 0.5 });
    },
    onPartClick(partId) {
      emit({ type: 'sfx', id: 'part_tap' });
      if (partId === 'onde') crownPush = 2.4;
      else if (partId !== 'bit') nudge.kick(9);
      emit({ type: 'tap', strength: 0.6 });
    },
    onLeave() {
      isCranking = false;
      if (isRaised) {
        lock();
        redraw();
      }
      turn = -1;
      isSwapped = true;
      dress();
    },
    dispose: () => kit.dispose(),
  };
}

/** L'etichetta sul legno: indirizzo vero, otto caselle, quella del bit in evidenza. */
function paintStrip(ctx: CanvasRenderingContext2D, { address, mask, others }: Objective, isOn: boolean): void {
  const cell = cellOf(mask);
  const { width: w, height: h } = ctx.canvas;
  const size = w / 8;
  ctx.fillStyle = '#FBF4E1';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 8; i++) {
    const isBit = i === cell;
    ctx.fillStyle = isBit ? (isOn ? '#0064A8' : '#F0C250') : '#FFFEFA';
    ctx.fillRect(i * size + 6, 62, size - 12, h - 70);
    ctx.strokeStyle = '#8C5A1C';
    ctx.lineWidth = 5;
    ctx.strokeRect(i * size + 6, 62, size - 12, h - 70);
    ctx.fillStyle = isBit && isOn ? '#FFE696' : '#4C3422';
    ctx.font = '800 118px Nunito, sans-serif';
    ctx.fillText(isBit && isOn ? '1' : '0', (i + 0.5) * size, 146);
  }
  ctx.fillStyle = '#4C3422';
  ctx.font = '800 48px Nunito, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`${address} & 0x${mask.toString(16).toUpperCase().padStart(2, '0')}`, 10, 33);
  if (!others) return;
  // Prima della casella: sopra ci sta la levetta abbassata.
  ctx.textAlign = 'right';
  ctx.fillText(others.label, cell * size - 14, 33);
}
