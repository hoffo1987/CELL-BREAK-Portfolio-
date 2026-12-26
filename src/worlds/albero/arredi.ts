import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ProjectEntry } from '../../types/project';
import { Bench, CM, FINISH } from './officina';
import { CASE } from './piani';
import type { Ground } from './prato';

/** Il campo base: la sedia del regista col copione, la cassa, la lanterna, il ciak. Misure in centimetri, tutto guarda -z. */

type Triple = readonly [x: number, y: number, z: number];
const { black, body, steel, brass, white, wood, canvas } = FINISH;

const CHAIR = { x: -1.83, z: 6.42, turn: -0.62 };
/** Sulla cassa, in centimetri: la lanterna e il ciak. */
const CASE_TOP = 33;
const LAMP: Triple = [-15.2, CASE_TOP, -5.2];
const SLATE: Triple = [7.8, CASE_TOP, 1.6];
/** In cima al montante della sedia, nelle sue misure. */
const PERCH: Triple = [-24, 93, 17];

const stand = (ground: Ground, { x, z, turn }: typeof CHAIR): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(turn).setPosition(x, ground.heightAt(x, z), z);

function chair(): THREE.BufferGeometry {
  const bench = new Bench();
  for (const z of [-17, 17]) bench.rod([-23, 45, z], [23, 3, z], 1.5, wood, 4).rod([23, 45, z + 1.6], [-23, 3, z + 1.6], 1.5, wood, 4);
  for (const x of [-24, 24]) {
    bench.box([3, 3, 44], wood, [x, 1.6, 0]).box([3.2, 3, 42], wood, [x, 45.6, 0]);
    bench.box([2.6, 21, 2.6], wood, [x, 56.5, -15]).box([2.6, 47, 2.6], wood, [x, 69.5, 17]).box([6.4, 1.8, 45], wood, [x * 1.02, 67.6, 0], [0, 0, 0], 0.6);
  }
  // La tela cede sotto il peso che di solito porta.
  const strips = 6;
  for (let i = 0; i < strips; i++) {
    const t = (i + 0.5) / strips - 0.5;
    bench.box([48 / strips + 0.5, 0.5, 37], canvas, [t * 48, 46.4 - 3.4 * (1 - 4 * t * t), 0], [0, 0, t * 0.5], 0.1);
    bench.box([48 / strips + 0.5, 17, 0.5], canvas, [t * 48, 83, 18.4 + 2.6 * (1 - 4 * t * t)], [0, t * 0.42, 0], 0.1);
  }
  // Il copione, sei atti in un fermacarte.
  for (let i = 0; i < 5; i++) bench.box([21, 0.32, 29.7], white, [3 + i * 0.22, 44.6 + i * 0.36, -2 - i * 0.3], [0, 0.32 + i * 0.022, 0], 0.03);
  bench.box([6, 0.8, 1.4], steel, [-1.6, 46.4, -15.6], [0, 0.4, 0]);
  return bench.build();
}

function trunk(): THREE.BufferGeometry {
  const bench = new Bench().box([54, 31, 36], body, [0, 16.5, 0], [0, 0, 0], 0.8).box([54.6, 0.7, 36.6], steel, [0, 22.4, 0], [0, 0, 0], 0.2);
  for (const x of [-26.8, 26.8]) for (const z of [-17.8, 17.8]) bench.box([1.7, 31.6, 1.7], steel, [x, 16.5, z], [0, 0, 0], 0.4);
  for (const y of [1.3, 31.8]) for (const z of [-17.8, 17.8]) bench.box([54, 1.5, 1.5], steel, [0, y, z], [0, 0, 0], 0.4);
  for (const x of [-26.8, 26.8]) for (const y of [1.3, 31.8]) bench.box([1.5, 1.5, 36], steel, [x, y, 0], [0, 0, 0], 0.4);
  for (const x of [-13, 13]) bench.box([5.4, 6.4, 0.9], steel, [x, 21, 18.4]).box([2.6, 3, 0.8], black, [x, 21, 19.2]);
  // La lanterna: serbatoio, gabbia, cappello, manico.
  const [lx, ly, lz] = LAMP;
  bench
    .tube([7.2, 6.6], 4.6, brass, [lx, ly + 2.3, lz], 'y', 24)
    .tube([4.4, 3], 2, brass, [lx, ly + 5.6, lz], 'y', 20)
    .tube([5, 3.2], 3.4, brass, [lx, ly + 18.6, lz], 'y', 20)
    .tube([3.2, 3.6], 1.6, brass, [lx, ly + 21, lz], 'y', 18);
  for (let i = 0; i < 4; i++) {
    const [x, z] = [Math.cos(i * 1.571 + 0.4) * 5.2, Math.sin(i * 1.571 + 0.4) * 5.2];
    bench.rod([lx + x, ly + 5, lz + z], [lx + x, ly + 17.4, lz + z], 0.26, brass, 6);
  }
  bench.add(new THREE.TorusGeometry(7.4, 0.26, 6, 22, Math.PI), brass, [lx, ly + 19, lz], [0, 0.7, 0]);
  return bench.build();
}

/** La fiamma della lanterna: tonda sullo stoppino, a punta in cima. */
export function flame(): THREE.BufferGeometry {
  const drop = new THREE.SphereGeometry(1, 18, 16);
  const at = drop.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const rise = (at.getY(i) + 1) / 2;
    const slim = 1 - 0.8 * rise ** 1.7;
    at.setXYZ(i, at.getX(i) * slim, rise ** 1.15 * 2.6 - 1, at.getZ(i) * slim);
  }
  drop.computeVertexNormals();
  return drop.scale(2.7 * CM, 2.7 * CM, 2.7 * CM);
}

export interface Camp {
  geometry: THREE.BufferGeometry;
  /** Dove brucia la lanterna, sul set. */
  lamp: THREE.Vector3;
  /** Il ciak: origine al centro del bordo basso, faccia verso +z. */
  slate: THREE.Matrix4;
  /** Dove si posa il pettirosso. */
  perch: THREE.Vector3;
}

export function buildCamp(ground: Ground): Camp {
  const place = stand(ground, CASE);
  const cm = ([x, y, z]: Triple): THREE.Vector3 => new THREE.Vector3(x * CM, y * CM, z * CM);
  return {
    geometry: mergeGeometries([chair().applyMatrix4(stand(ground, CHAIR)), trunk().applyMatrix4(place)], false),
    perch: cm(PERCH).applyMatrix4(stand(ground, CHAIR)),
    lamp: cm([LAMP[0], LAMP[1] + 11.6, LAMP[2]]).applyMatrix4(place),
    slate: place.clone().multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.2, -0.27, 0, 'YXZ')).setPosition(cm(SLATE))),
  };
}

// ------------------------------------------------------------------ ciak

/** Larghezza e altezza della tavola, altezza dell'asticella. */
export const SLATE_SIZE = { w: 27 * CM, h: 19.5 * CM, stick: 3.4 * CM };

/** Tavola e asticelle disegnate in una striscia sola: sopra le righe, sotto i dati della ripresa, che sono quelli del progetto. */
export function slateMap(project: ProjectEntry): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 864;
  canvas.height = 736;
  const pen = canvas.getContext('2d')!;
  const { width } = canvas;
  pen.fillStyle = '#15151a';
  pen.fillRect(0, 0, width, 736);
  pen.fillStyle = '#e9e4d6';
  for (let i = -1; i < 9; i++) {
    pen.beginPath();
    pen.moveTo(i * 108, 0);
    pen.lineTo(i * 108 + 54, 0);
    pen.lineTo(i * 108 + 104, 104);
    pen.lineTo(i * 108 + 50, 104);
    pen.fill();
  }
  const ink = '#ece7da';
  pen.strokeStyle = ink;
  pen.lineWidth = 4;
  const cell = (x: number, y: number, w: number, h: number, name: string, value: string, size = 46): void => {
    pen.strokeRect(x, y, w, h);
    pen.fillStyle = 'rgba(236,231,218,0.72)';
    pen.font = '400 21px "Albert Sans", sans-serif';
    pen.fillText(name, x + 16, y + 30);
    pen.fillStyle = ink;
    pen.font = `600 ${size}px "Albert Sans", sans-serif`;
    pen.fillText(value, x + 16, y + h - 22, w - 30);
  };
  const camera = project.facts.find(({ label }) => label === 'Macchina da presa')?.value ?? '';
  const [, stop, shutter, white, guides] = /(T [\d.]+).*?([\d,]+°).*?(\d+ K).*?([\d.]+:\d)/.exec(camera) ?? [];
  const top = 128;
  cell(18, top, width - 36, 150, project.kind, project.title, 64);
  cell(18, top + 150, 414, 140, 'Durata', project.facts[0]?.value.split(',')[0] ?? '', 52);
  cell(432, top + 150, 414, 140, 'Guide', guides ?? '', 58);
  cell(18, top + 290, 276, 130, 'Diaframma', stop ?? '');
  cell(294, top + 290, 276, 130, 'Otturatore', shutter ?? '');
  cell(570, top + 290, 276, 130, 'Bianco', white ?? '');
  cell(18, top + 420, width - 36, 124, 'Girato il', project.period, 42);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 8;
  return map;
}
