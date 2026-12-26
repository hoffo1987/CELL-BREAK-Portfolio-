import * as THREE from 'three/webgpu';
import { cylinder, softLathe } from '../../engine/artifacts/kit';
import { Bench, box, type Kind, paintedMaterial } from './materia';
import { DRAWER, POND, TABLE } from './pianta';

/**
 * Il disco è il piano di un tavolo da gioco vero: bordo d'ottone, fascia di cassetti, un mobile tondo con due ante curve, sei gambe.
 * Le ante scorrono attorno al mobile e finiscono dietro; dentro c'è la cripta.
 */

const WALNUT = '#4A2C1B';
const DARK = '#2E1B12';
const LIGHT = '#6B442A';
const BRASS = '#C49A57';
/** Quanto gira un'anta: chiuse si toccano davanti. */
const DOOR = (100 * Math.PI) / 180;
const BOARDS = 12;

/** Striscia curva: profilo dal basso verso l'alto, spigoli vivi, solo l'arco che serve. */
function band(profile: readonly (readonly [number, number])[], segments: number, from = 0, arc = Math.PI * 2): THREE.BufferGeometry[] {
  return profile.slice(0, -1).map(([r, y], i) => {
    const [r1, y1] = profile[i + 1]!;
    return new THREE.LatheGeometry([new THREE.Vector2(r, y), new THREE.Vector2(r1, y1)], segments, from, arc);
  });
}

export interface Table {
  group: THREE.Group;
  /** 0 = ante chiuse, 1 = dietro al mobile. */
  open(amount: number): void;
  dispose(): void;
}

export function buildTable(): Table {
  const { radius, frieze, hall, plinth, floor } = TABLE;
  const group = new THREE.Group();
  const material = paintedMaterial();
  const still = new Bench();
  const ring = (profile: readonly (readonly [number, number])[], color: string, kind: Kind, segments = 96): void => {
    for (const piece of band(profile, segments)) still.add(piece, color, { kind });
  };
  /** Un pezzo appoggiato alla curva, a un certo angolo da chi guarda. */
  const around = (angle: number, r: number, y: number): { at: [number, number, number]; rot: [number, number, number] } => ({
    at: [Math.sin(angle) * r, y, Math.cos(angle) * r],
    rot: [0, angle, 0],
  });

  // Il bordo: listello d'ottone, gola di noce, filetto d'ottone. Copre quello dell'oggetto, che da vicino mostra il rovescio.
  ring([[1.885, -0.178], [1.896, -0.165], [1.896, -0.075], [1.872, -0.037], [1.846, -0.037]], BRASS, 'ottone', 128);
  ring([[1.846, -0.036], [1.736, -0.036], [1.722, -0.05]], WALNUT, 'legno', 128);
  ring([[1.7, -0.33], [1.735, -0.32], [1.775, -0.285], [1.8, -0.235], [1.86, -0.205], [1.885, -0.178]], WALNUT, 'legno', 128);
  ring([[1.6, -0.4], [1.735, -0.4], [1.748, -0.386], [1.748, -0.345], [1.735, -0.33], [1.7, -0.33]], BRASS, 'ottone');
  for (let i = 0; i < 48; i++) still.add(new THREE.SphereGeometry(0.012, 7, 5), BRASS, { ...around(((i + 0.5) / 48) * Math.PI * 2, 1.783, -0.262), kind: 'ottone' });

  // Il beccuccio da cui esce l'acqua dello stagno.
  still.at({ at: [Math.sin(POND.turn) * 1.83, -0.012, Math.cos(POND.turn) * 1.83], rot: [0, POND.turn, 0] });
  still.add(box(0.072, 0.012, 0.3, 0.003), BRASS, { at: [0, -0.008, 0], kind: 'ottone' });
  for (const side of [-1, 1]) still.add(box(0.01, 0.032, 0.3, 0.003), BRASS, { at: [side * 0.034, 0.004, 0], kind: 'ottone' });
  still.at();

  // Dodici cassetti con i pomelli: uno è vero.
  ring([[radius, frieze.bottom], [radius, frieze.top]], DARK, 'legno', 72);
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    if (Math.abs(angle - DRAWER) < 0.01) continue;
    const place = around(angle, radius - 0.01, (frieze.top + frieze.bottom) / 2 + 0.002);
    for (const { geometry, color, kind } of drawerFront()) still.add(geometry, color, { ...place, kind });
  }
  ring([[radius, hall.top - 0.004], [radius + 0.035, hall.top + 0.006], [radius + 0.035, frieze.bottom - 0.006], [radius, frieze.bottom + 0.008]], BRASS, 'ottone');
  ring([[1.2, hall.top], [radius, hall.top - 0.004]], DARK, 'legno', 48);

  // Il fondo del mobile, visto da davanti è una curva di doghe.
  for (let i = 0; i < 20; i++) {
    const angle = DOOR + ((i + 0.5) / 20) * (Math.PI * 2 - DOOR * 2);
    const place = around(angle, radius - 0.03, (hall.top + hall.bottom) / 2);
    still.add(box(0.205, hall.top - hall.bottom, 0.03, 0.006), i % 2 ? WALNUT : '#442818', { ...place, kind: 'legno' });
  }
  for (const side of [-1, 1]) {
    const post = around(side * DOOR, radius - 0.005, (hall.top + hall.bottom) / 2);
    still.add(box(0.075, hall.top - hall.bottom, 0.085, 0.012), LIGHT, { ...post, kind: 'legno' });
    for (const y of [hall.top - 0.03, hall.bottom + 0.03]) still.add(box(0.09, 0.05, 0.1, 0.01), BRASS, { ...around(side * DOOR, radius - 0.005, y), kind: 'ottone' });
  }

  // Zoccolo e gambe tornite.
  ring([[0.2, plinth], [radius - 0.04, plinth], [radius + 0.03, plinth + 0.05], [radius + 0.05, plinth + 0.09], [radius + 0.05, plinth + 0.12]], WALNUT, 'legno');
  ring([[radius, hall.bottom + 0.006], [0.02, hall.bottom + 0.006]], LIGHT, 'legno', 48);
  const sill = [[0.05, plinth + 0.12], [0.062, plinth + 0.128], [0.062, plinth + 0.152], [0.03, hall.bottom + 0.004], [-0.04, hall.bottom + 0.004]] as const;
  ring(sill.map(([out, y]) => [radius + out, y] as const), BRASS, 'ottone');
  const leg: readonly (readonly [number, number])[] = [
    [0.05, 0], [0.062, 0.05], [0.05, 0.12], [0.04, 0.2], [0.055, 0.55], [0.085, 1.0], [0.1, 1.3], [0.085, 1.5], [0.055, 1.58], [0.075, 1.63],
    [0.11, 1.72], [0.11, 1.86], [0.075, 1.94], [0.09, 1.99], [0.12, 2.06], [0.12, plinth - floor],
  ];
  for (let i = 0; i < 6; i++) {
    const angle = ((i + 0.5) / 6) * Math.PI * 2;
    const foot = around(angle, 1.36, floor);
    still.add(softLathe(leg, 18), LIGHT, { ...foot, kind: 'legno' });
    for (const [r, y] of [[0.076, 0.05], [0.074, 1.58], [0.094, 1.94]] as const) {
      still.add(cylinder(r, r, 0.035, 18, 0.008), BRASS, { at: [foot.at[0], floor + y, foot.at[2]], kind: 'ottone' });
    }
  }
  ring([[1.31, -3.42], [1.34, -3.43], [1.36, -3.4], [1.34, -3.37], [1.31, -3.38]], BRASS, 'ottone', 60);

  const body = new THREE.Mesh(still.finish(), material);
  body.receiveShadow = true;
  group.add(body);

  // Le ante: doghe, due cerchi d'ottone, una maniglia. Girano attorno all'asse del tavolo.
  const doors = [1, -1].map((side) => {
    const door = new Bench();
    const r = radius + (side > 0 ? 0.012 : 0.03);
    const height = hall.top - hall.bottom - 0.03;
    const middle = (hall.top + hall.bottom) / 2;
    for (let i = 0; i < BOARDS; i++) {
      const angle = side * ((i + 0.5) / BOARDS) * DOOR;
      door.add(box(2 * r * Math.tan(DOOR / BOARDS / 2) - 0.003, height, 0.034, 0.007), i % 2 ? WALNUT : '#54331F', { ...around(angle, r - 0.017, middle), kind: 'legno' });
      door.add(new THREE.SphereGeometry(0.011, 6, 4), BRASS, { ...around(angle, r + 0.012, middle + height / 2 - 0.13), kind: 'ottone' });
      door.add(new THREE.SphereGeometry(0.011, 6, 4), BRASS, { ...around(angle, r + 0.012, middle - height / 2 + 0.13), kind: 'ottone' });
    }
    const start = side > 0 ? 0.004 : -DOOR;
    for (const y of [middle + height / 2 - 0.13, middle - height / 2 + 0.13]) {
      const hoop = band([[r - 0.002, y - 0.028], [r + 0.01, y - 0.022], [r + 0.01, y + 0.022], [r - 0.002, y + 0.028]], 28, start, DOOR - 0.004);
      for (const piece of hoop) door.add(piece, BRASS, { kind: 'ottone' });
    }
    const grip = around(side * 0.055, r + 0.035, middle);
    door.add(cylinder(0.011, 0.011, 0.24, 10, 0.004), BRASS, { ...grip, kind: 'ottone' });
    for (const y of [-0.1, 0.1]) {
      door.add(cylinder(0.009, 0.009, 0.045, 8, 0), BRASS, { at: around(side * 0.055, r + 0.014, middle + y).at, rot: [Math.PI / 2, 0, 0], kind: 'ottone' });
    }
    const mesh = new THREE.Mesh(door.finish(), material);
    mesh.receiveShadow = true;
    group.add(mesh);
    return { mesh, side };
  });

  return {
    group,
    open(amount) {
      for (const { mesh, side } of doors) mesh.rotation.y = side * amount * DOOR;
    },
    dispose() {
      material.dispose();
      body.geometry.dispose();
      for (const { mesh } of doors) mesh.geometry.dispose();
    },
  };
}

/** Il frontale di un cassetto, appoggiato sul piano z = 0. */
export function drawerFront(): { geometry: THREE.BufferGeometry; color: string; kind: Kind }[] {
  return [
    { geometry: box(0.6, 0.19, 0.05, 0.012), color: LIGHT, kind: 'legno' },
    { geometry: box(0.5, 0.1, 0.02, 0.006).translate(0, 0, 0.024), color: WALNUT, kind: 'legno' },
    ...[-0.14, 0.14].flatMap((x) => [
      { geometry: cylinder(0.019, 0.019, 0.008, 14, 0).rotateX(Math.PI / 2).translate(x, 0, 0.037), color: BRASS, kind: 'ottone' as const },
      { geometry: new THREE.SphereGeometry(0.017, 12, 8).translate(x, 0, 0.057), color: BRASS, kind: 'ottone' as const },
    ]),
  ];
}
