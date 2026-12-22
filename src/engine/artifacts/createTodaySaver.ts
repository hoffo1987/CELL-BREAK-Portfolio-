import * as THREE from 'three/webgpu';
import type { SlotName } from '../palette';
import { clamp, Spring, SPRINGS } from '../physics';
import { box, cylinder, extrude, type SolidGroup } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * TODAY SAVER: la freccia dell'icona è una pressa a mano, il vassoio è quello sotto di lei.
 * In mezzo i fogli: ognuno porta un pezzo dell'icona, e l'ordine decide che cosa copre che cosa, come nell'app.
 */

/** Lato del disegno originale dell'icona, e quanto vale una sua unità sulla pressa e sulla stampa. */
const ICON = 48;
const U = 0.072;
const PRINT = 1.5;
const P = PRINT / ICON;

/** Le forme dell'icona, nelle sue coordinate (y verso il basso). */
const TRAY = { x: 9, y: 37, w: 30, h: 5 };
const SHAFT = { x: 21, y: 8, w: 6, h: 17 };
const HEAD: readonly (readonly [number, number])[] = [[13, 25], [35, 25], [24, 36]];
const TIP = 36;

const FILM = { w: 2.1, d: 1.96, tab: 0.46 };
/** Centro della stampa sul foglio: dietro resta il margine per le asole. */
const PRINT_Z = 0.09;
const PIN = { x: 0.95, z: -0.8 };

const FLOOR = -1.3;
const GAP = 0.17;
/** Punta della freccia: alzata e in fondo alla corsa. */
const UP = -0.2;
const DOWN = FLOOR + 0.075;

type Piece = 'fondo' | 'griglia' | 'vassoio' | 'asta' | 'punta' | 'crocini';

interface SheetSpec {
  piece: Piece;
  /** Colore del bordo nella base e della pellicola nel mondo. */
  slab: SlotName;
  film: SlotName;
  /** Fuori registro: scarto in x, in z e di rotazione. */
  slip: readonly [number, number, number];
}

/** Dal fondo al primo piano, nell'ordine giusto. */
const SHEETS: readonly SheetSpec[] = [
  { piece: 'fondo', slab: 'secondary', film: 'tint1', slip: [0.035, -0.03, 0.022] },
  { piece: 'griglia', slab: 'chalk', film: 'glass', slip: [-0.045, 0.02, -0.03] },
  { piece: 'vassoio', slab: 'accent', film: 'tint2', slip: [0.05, 0.03, 0.026] },
  { piece: 'asta', slab: 'chalk', film: 'tint1', slip: [-0.03, -0.045, 0.034] },
  { piece: 'punta', slab: 'accent', film: 'tint2', slip: [0.045, -0.02, -0.036] },
  { piece: 'crocini', slab: 'chalk', film: 'glass', slip: [-0.05, 0.035, 0.018] },
];
const COUNT = SHEETS.length;
const NUMBER_FONT = '"Fragment Mono", monospace';

const openY = (place: number): number => FLOOR + 0.08 + place * GAP;
const flatY = (place: number): number => FLOOR + 0.012 + place * 0.006;
const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * Una pellicola, come tre lastre di stampa in una texture sola: rosso = inchiostro menta, verde = inchiostro petrolio,
 * blu = segni nel margine. Che colore e che trasparenza abbiano lo decide il mondo.
 */
function paintFilm(ctx: CanvasRenderingContext2D, piece: Piece, number: number): void {
  const { width, height } = ctx.canvas;
  const k = height / FILM.d;
  const x = (at: number): number => (at + FILM.w / 2) * k;
  const y = (at: number): number => (at + FILM.d / 2) * k;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';

  ctx.save();
  ctx.translate(x(-PRINT / 2), y(PRINT_Z - PRINT / 2));
  ctx.scale(P * k, P * k);
  ctx.fillStyle = '#f00';
  ctx.strokeStyle = '#900';
  if (piece === 'fondo') {
    ctx.fillStyle = '#0f0';
    ctx.fillRect(0, 0, ICON, ICON);
  } else if (piece === 'griglia') {
    ctx.lineWidth = 0.22;
    ctx.beginPath();
    for (let i = 0; i <= ICON; i += 6) {
      ctx.moveTo(i, 0);
      ctx.lineTo(i, ICON);
      ctx.moveTo(0, i);
      ctx.lineTo(ICON, i);
    }
    ctx.stroke();
  } else if (piece === 'vassoio') ctx.fillRect(TRAY.x, TRAY.y, TRAY.w, TRAY.h);
  else if (piece === 'asta') ctx.fillRect(SHAFT.x, SHAFT.y, SHAFT.w, SHAFT.h);
  else if (piece === 'punta') {
    ctx.beginPath();
    for (const [px, py] of HEAD) ctx.lineTo(px, py);
    ctx.fill();
  }
  ctx.restore();

  ctx.strokeStyle = '#00f';
  ctx.fillStyle = '#00f';
  ctx.lineWidth = k * 0.006;
  const cross = (cx: number, cz: number): void => {
    const r = 0.042 * k;
    ctx.beginPath();
    ctx.arc(x(cx), y(cz), r, 0, Math.PI * 2);
    ctx.moveTo(x(cx) - r * 1.7, y(cz));
    ctx.lineTo(x(cx) + r * 1.7, y(cz));
    ctx.moveTo(x(cx), y(cz) - r * 1.7);
    ctx.lineTo(x(cx), y(cz) + r * 1.7);
    ctx.stroke();
  };
  for (const side of [-1, 1]) cross(side * 0.9, PRINT_Z);
  cross(0, -0.8);
  if (piece === 'crocini') for (const sx of [-1, 1]) for (const sz of [-1, 1]) cross(sx * 0.9, PRINT_Z + sz * 0.66);
  ctx.textBaseline = 'middle';
  ctx.font = `400 ${k * 0.085}px ${NUMBER_FONT}`;
  ctx.fillText(piece, x(-0.75), y(-0.8));
  ctx.textAlign = 'center';
  ctx.font = `400 ${k * 0.2}px ${NUMBER_FONT}`;
  ctx.fillText(String(number), x(FILM.w / 2 + FILM.tab * 0.67), y(tabZ(number - 1)) + k * 0.012);
}

/** La scacchiera della trasparenza, con i quadretti a misura della griglia dell'icona. */
function paintCheckers(ctx: CanvasRenderingContext2D): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#dde9ec';
  const cell = (6 * P * height) / FILM.d;
  const left = width / 2 - cell * 4;
  const top = height / 2 + (PRINT_Z / FILM.d) * height - cell * 4;
  for (let i = -3; i < 12; i++) for (let j = -3; j < 12; j++) if ((i + j) % 2 === 0) ctx.fillRect(left + i * cell, top + j * cell, cell, cell);
}

/**
 * Le linguette risalgono lungo il lato destro, una per foglio, dal fondo in primo piano fino ai crocini dietro.
 * Vista dall'alto la pila sale nello stesso verso, così i numeri si allontanano invece di finire uno sull'altro.
 * Sono lunghe abbastanza da portarli fuori dal vassoio e dalle guide.
 */
const tabZ = (index: number): number => 0.7 - index * 0.27;

/** Sagoma della pellicola: asole dietro per le guide, linguetta a destra. */
function filmOutline(index: number): [number, number][] {
  const w = FILM.w / 2;
  const d = FILM.d / 2;
  const slot = 0.075;
  const end = -PIN.z - slot;
  const z = -tabZ(index);
  return [
    [-w, -d],
    [w, -d],
    [w, z - 0.115],
    [w + FILM.tab, z - 0.085],
    [w + FILM.tab, z + 0.085],
    [w, z + 0.115],
    [w, d],
    [PIN.x + slot, d],
    [PIN.x + slot, end],
    [PIN.x - slot, end],
    [PIN.x - slot, d],
    [-PIN.x + slot, d],
    [-PIN.x + slot, end],
    [-PIN.x - slot, end],
    [-PIN.x - slot, d],
    [-w, d],
  ];
}

const LAID: [number, number, number] = [-Math.PI / 2, 0, 0];

/** Il pezzo d'icona in rilievo sul foglio della base, dove le trasparenze non esistono. */
function addRelief(target: SolidGroup, piece: Piece): void {
  const at = (x: number, y: number): [number, number, number] => [(x - ICON / 2) * P, 0, (y - ICON / 2) * P + PRINT_Z];
  const slab = (r: { x: number; y: number; w: number; h: number }, slot: SlotName): void => {
    target.add(box(r.w * P, 0.03, r.h * P, 0.008), slot, { at: at(r.x + r.w / 2, r.y + r.h / 2) });
  };
  if (piece === 'fondo') slab({ x: 0, y: 0, w: ICON, h: ICON }, 'secondary');
  else if (piece === 'vassoio') slab(TRAY, 'accent');
  else if (piece === 'asta') slab(SHAFT, 'accent');
  else if (piece === 'punta') {
    target.add(extrude(HEAD.map(([x, y]) => [(x - ICON / 2) * P, -(y - ICON / 2) * P - PRINT_Z] as const), 0.03, 0.006), 'accent', { rot: LAID });
  } else if (piece === 'griglia') {
    // Da lontano la griglia fitta impasterebbe: resta la sua cornice, attorno all'icona.
    for (const i of [4, 43]) {
      slab({ x: i, y: 4, w: 1, h: 40 }, 'tint2');
      slab({ x: 4, y: i, w: 40, h: 1 }, 'tint2');
    }
  } else {
    for (const x of [-0.9, 0.9]) {
      target.add(box(0.05, 0.02, 0.22, 0), 'rubber', { at: [x, 0, 0.7] });
      target.add(box(0.2, 0.02, 0.05, 0), 'rubber', { at: [x, 0, 0.7] });
    }
  }
}

export async function load(): Promise<ArtifactFactory> {
  return create;
}

function create({ kit, live, interactSfx, emit }: ArtifactContext): ArtifactRig {
  // ---------------------------------------------------------------- pressa
  const handle = kit.part('maniglia', { explode: [0, 0.58, 0.3], anchor: [0.8, 1.68, 0.1] });
  const grip = handle.moving('maniglia-corsa').asControl('maniglia');
  const top = (TIP - SHAFT.y) * U;
  grip.add(cylinder(0.075, 0.075, 1.3, 20, 0.01), 'steel', { at: [0, top - 0.13, 0], rot: [0, 0, Math.PI / 2] });
  for (const side of [-1, 1]) grip.add(cylinder(0.125, 0.125, 0.5, 24, 0.05), 'tint3', { at: [side * 0.62, top - 0.13, 0], rot: [0, 0, Math.PI / 2] });

  const arrow = kit.part('freccia', { explode: [0, 0.42, 0.75], anchor: [-0.62, 0.5, 0.17] });
  const ram = arrow.moving('freccia-corsa').asControl('premi');
  /** Contorno della freccia con la punta nell'origine, allargato di `o` su ogni lato. */
  const outline = (o: number): [number, number][] => {
    const half = (SHAFT.w / 2) * U + o;
    const wing = (TIP - 25) * U + o;
    const peak = o * Math.SQRT2;
    return [[-half, top + o], [-half, wing], [-wing - peak, wing], [0, -peak], [wing + peak, wing], [half, wing], [half, top + o]];
  };
  ram.add(extrude(outline(0), 0.34, 0.03), 'accent');
  // Nella base il bordo petrolio stacca la menta dal fondo, che è della stessa tinta.
  ram.moving('freccia-bordo').onlyIn('hub').add(extrude(outline(0.055), 0.26, 0.02), 'secondary');

  const guides = kit.part('guide', { explode: [0, 0.2, -0.75], anchor: [1.05, 0.8, -0.7] });
  for (const side of [-1, 1]) {
    guides.add(cylinder(0.06, 0.06, 2.3, 20, 0.01), 'steel', { at: [side * PIN.x, FLOOR + 1.15, PIN.z] });
    guides.add(cylinder(0.1, 0.1, 0.08, 20, 0.02), 'steel', { at: [side * PIN.x, 0.98, PIN.z] });
  }
  guides.add(box(2.2, 0.28, 0.3, 0.05), 'secondary', { at: [0, 0.8, PIN.z] });
  // La freccia scorre davanti a questa slitta, così la sua sagoma resta intera.
  guides.add(box(0.74, 0.28, 0.62, 0.05), 'secondary', { at: [0, 0.8, -0.49] });

  // ---------------------------------------------------------------- fogli
  // Smontata, la pila si inclina in avanti e si scosta a destra: così i bordi del vassoio non coprono i numeri.
  const stack = kit.part('fogli', { explode: [0.34, -0.02, 0.95], explodeRot: [0.5, 0, 0], anchor: [-1.05, -0.68, 0.9] });
  const sheets = SHEETS.map((spec, index) => {
    const sheet = stack.moving(`foglio-${index}`).asControl('ordine');
    const slab = sheet.moving(`lastra-${index}`).onlyIn('hub');
    slab.add(box(FILM.w, 0.06, FILM.d, 0.015), spec.slab);
    const relief = sheet.moving(`rilievo-${index}`).onlyIn('hub');
    addRelief(relief, spec.piece);
    const film = sheet.moving(`pellicola-${index}`).onlyIn('world');
    film.add(extrude(filmOutline(index), 0.004, 0), spec.film, { rot: LAID, glow: 1 });
    const print = live.custom(1123, 860, (ctx) => paintFilm(ctx, spec.piece, index + 1), { font: `400 40px ${NUMBER_FONT}` });
    print.texture.colorSpace = THREE.NoColorSpace;
    const wide = FILM.w + FILM.tab;
    const ink = film.surface(print.texture, [wide, FILM.d], { at: [FILM.tab / 2, 0.003, 0], rot: LAID, printed: true });
    ink.renderOrder = 1;
    return { spec, index, sheet, slab, relief, film, ink, y: new Spring(SPRINGS.eject, openY(index)) };
  });

  // ---------------------------------------------------------------- vassoio
  const tray = kit.part('vassoio', { explode: [0, -0.42, 0.1], anchor: [-1, -1.38, 1.1] });
  const bar = { w: TRAY.w * U, h: TRAY.h * U };
  const middle = FLOOR + 0.09 - bar.h / 2;
  const depth = 2.16;
  tray.add(box(bar.w, bar.h, 0.12, 0.03), 'accent', { at: [0, middle, depth / 2] });
  tray.add(box(bar.w, bar.h, 0.12, 0.03), 'accent', { at: [0, middle, -depth / 2] });
  tray.add(box(0.1, bar.h, depth, 0.03), 'accent', { at: [-bar.w / 2 + 0.05, middle, 0] });
  const base = tray.moving('fondo-pieno').onlyIn('hub');
  base.add(box(bar.w - 0.04, bar.h - 0.1, depth, 0.03), 'accent', { at: [0, middle - 0.05, 0] });
  base.add(box(bar.w + 0.14, 0.11, depth + 0.18, 0.03), 'secondary', { at: [0, middle - bar.h / 2 - 0.045, 0] });
  tray.moving('piano').onlyIn('world').surface(live.custom(550, 512, paintCheckers).texture, [FILM.w, FILM.d], { at: [0.02, FLOOR, 0], rot: LAID });

  const parts = kit.finish();
  // Nel mondo tutto è trasparente: si disegnano prima i fogli, dal fondo in su, poi il resto della pressa sopra.
  kit.root.traverse((object) => {
    if (object instanceof THREE.Group) object.renderOrder = 50;
  });
  kit.root.getObjectByName('piano')!.renderOrder = 1;

  // ---------------------------------------------------------------- comportamento
  const drive = new Spring(SPRINGS.framing);
  const settle = new Spring(SPRINGS.squash);
  /** Indici dei fogli dal fondo al primo piano. */
  let order: number[] = [];
  let isOrdered = true;
  let isFused = false;
  let isPressing = false;
  /** Avanzamento del foglio che passa dal fondo in cima, -1 = nessuno. */
  let slide = -1;
  /** Dopo il riordino di una pila già pressata la freccia torna giù da sola, così si vede subito il risultato. */
  let again = false;

  const setOrder = (next: number[]): void => {
    order = next;
    isOrdered = next.every((index, place) => index === place);
    order.forEach((index, place) => {
      sheets[index]!.film.group.renderOrder = 10 + place;
    });
  };
  setOrder(SHEETS.map((_, i) => i));

  const press = (): void => {
    if (slide >= 0 || isPressing) return;
    isPressing = true;
    drive.target = 1.06;
    drive.kick(2);
  };

  /** La freccia ha toccato il fondo. */
  const land = (): void => {
    isFused = !isFused;
    again = false;
    isPressing = false;
    drive.value = 1;
    drive.velocity = 0;
    drive.target = 0;
    settle.kick(isFused ? 3 : -5);
    emit({ type: 'sfx', id: interactSfx, rate: isFused ? 1 : 1.12 });
    emit({ type: 'impact', strength: isFused ? 0.8 : 0.4, partId: 'fogli' });
  };

  const shuffle = (): void => {
    if (slide >= 0 || isPressing) return;
    again = isFused;
    isFused = false;
    drive.target = 0;
    slide = 0;
    emit({ type: 'sfx', id: 'paper_slide' });
  };

  return {
    type: 'today-saver',
    root: kit.root,
    parts,
    controls: [
      { id: 'premi', partId: 'freccia', label: 'Premi', kind: 'press' },
      { id: 'ordine', partId: 'fogli', label: 'Riordina i fogli', kind: 'press' },
      { id: 'maniglia', partId: 'maniglia', label: 'Abbassa la maniglia', kind: 'drag-y' },
    ],
    update({ dt, time, explode, reducedMotion }: ArtifactFrame) {
      const travel = clamp(drive.step(dt), 0, 1);
      if (drive.value >= 1 && drive.target > 0) land();
      const tip = UP + (DOWN - UP) * travel;
      ram.group.position.y = tip;
      grip.group.position.y = tip;

      if (slide >= 0) {
        const before = slide;
        slide = reducedMotion ? 1 : slide + dt / (again ? 1.15 : 0.8);
        if (before < 0.5 && slide >= 0.5) setOrder([...order.slice(1), order[0]!]);
        if (slide >= 1) {
          slide = -1;
          if (again) press();
        }
      }

      const bounce = settle.step(dt) * 0.03;
      // Smontata, la freccia sta più in alto e non tocca più i fogli.
      let ceiling = tip + explode;
      let looseness = 0;
      for (let place = COUNT - 1; place >= 0; place--) {
        const { spec, index, sheet, slab, relief, film, ink, y } = sheets[order[place]!]!;
        const moves = slide >= 0 && place === (slide < 0.5 ? 0 : COUNT - 1);
        // Smontata la pressa, anche una pila già unita torna a separarsi. Si allarga verso l'alto: più in basso di così il primo foglio risulterebbe pressato.
        y.target = isFused && explode < 0.3 ? flatY(place) : openY(place) + explode * 0.08 * place;
        let height = y.step(dt);
        if (moves) {
          height = openY(0) + (openY(COUNT - 1) - openY(0)) * smooth(clamp((slide - 0.2) / 0.6, 0, 1));
          y.value = height;
        } else {
          // La punta spinge il primo foglio, che spinge gli altri.
          if (height > ceiling) {
            height = ceiling;
            y.value = height;
            y.velocity = Math.min(0, y.velocity);
          }
          height = Math.max(height, flatY(place));
          ceiling = height - 0.006;
        }
        const loose = clamp((height - flatY(place)) / (openY(place) - flatY(place)), 0, 1.2);
        looseness = Math.max(looseness, loose);
        const drift = reducedMotion ? 0 : loose * Math.sin(time * 0.6 + index * 1.7);
        const [dx, dz, turn] = spec.slip;
        const slip = loose * (isOrdered ? 0.55 : 1);
        const out = moves ? Math.sin(slide * Math.PI) : 0;
        // Smontati si aprono a scala, così se ne vede un pezzo di ognuno.
        const fan = explode * (place - 2.5);
        sheet.group.position.set(dx * slip + drift * 0.012 + fan * 0.15, height + (drift * 0.02 + bounce) * loose, dz * slip + out * 1.45 - fan * 0.13);
        sheet.group.rotation.set(out * 0.22, turn * slip + drift * 0.006, 0);

        // Pressati, i fogli diventano uno: nella base resta la lastra in cima, nel mondo il suo margine.
        const flat = 1 - clamp(loose * 6, 0, 1);
        const merged = place < COUNT - 1 ? flat : 0;
        slab.group.scale.set(1 - merged * 0.06, 1 - merged * 0.9, 1 - merged * 0.06);
        // I rilievi salgono sopra quella lastra, ognuno un filo più in alto di quello che copre.
        relief.group.position.y = 0.034 + flat * (0.022 + place * 0.002);
        film.setGlow(1 - merged);
        ink.userData.glow = merged;
      }
      kit.root.userData.registro = 1 - clamp(looseness, 0, 1);
    },
    onControl(id, phase) {
      if (phase === 'up') return;
      if (id === 'premi') press();
      else if (id === 'ordine') shuffle();
      else if (!isPressing) drive.target = drive.target > 0.7 ? 1.06 : drive.target + 0.25;
    },
    onControlDrag(id, delta) {
      if (id === 'maniglia' && !isPressing && slide < 0) drive.target = clamp(drive.target - delta / (UP - DOWN), 0, 1.06);
    },
    onPartClick(partId) {
      emit({ type: 'sfx', id: 'part_tap' });
      settle.kick(partId === 'vassoio' ? 9 : -6);
      emit({ type: 'tap', strength: 0.6 });
    },
    onLeave() {
      isFused = isPressing = again = false;
      slide = -1;
      drive.snap(0);
      setOrder(SHEETS.map((_, i) => i));
      sheets.forEach(({ y }, i) => y.snap(openY(i)));
    },
    dispose: () => kit.dispose(),
  };
}
