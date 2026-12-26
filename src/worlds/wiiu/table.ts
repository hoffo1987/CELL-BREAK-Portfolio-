import * as THREE from 'three/webgpu';
import { circlePoints } from '../../engine/artifacts/kit';
import { card, Cutter, LAYER, peg, type Workshop } from './cutter';
import type { Labels } from './labels';
import { random } from './paper';
import type { Tier } from './objectives';
import { FLOOR } from './sea';
import { type Pt, waveRow } from './shapes';

/** Il tavolo di chi l'ha costruito: la carta nautica con uno spillo per obiettivo, gli attrezzi, i ritagli avanzati. */

export const TABLE = FLOOR - 0.29;
/** Centro della carta nautica sul tavolo. */
export const CHART = { x: -0.35, z: 7.35, side: 6.3 };
const RING = 2.12;
const PIN = 0.05;
const NEEDLE = 0.25;
/** Di quanto la rosa è fuori strada finché non la si guarda, in radianti. */
const ASTRAY = -2.7;

/** Quanti obiettivi per ogni metallo: 53, 47 e 10, nell'ordine del quadrante della scheda. */
export type Counts = readonly { tier: Tier; count: number }[];

export interface Table {
  /** Pianta gli spilli fino a `planted` (0-1), alza quelli del metallo indicato da `cue` e fa girare la rosa col vento. */
  update(planted: number, cue: string | null, wind: number, dt: number, reducedMotion: boolean): void;
}

const METALS: Record<Tier, string> = { bronzo: '#D9853F', argento: '#A9B8C6', oro: '#FFC02E' };

export function buildTable(shop: Workshop, parent: THREE.Object3D, labels: Labels, chartPaper: THREE.Material, pinMaterial: THREE.Material, counts: Counts): Table {
  const group = new THREE.Group();
  parent.add(group);

  // ---------------------------------------------------------------- piano di assi
  const next = random(9);
  const top = new Cutter();
  const BOARD = 3.4;
  for (let i = 0; i < 17; i++) {
    const z = 22 - i * BOARD;
    const tint = ['#A9774A', '#9F6E43', '#B28152', '#A47146'][Math.floor(next() * 4)]!;
    top.block(92, 0.5, BOARD - 0.035, tint, { at: [0, TABLE - 0.25, z], along: 'x' });
  }
  shop.put(top, group, [0, 0, 0], false);

  // ---------------------------------------------------------------- carta nautica
  const { x: cx, z: cz, side } = CHART;
  const sheet = shop.keep(new THREE.PlaneGeometry(side, side, 26, 26));
  const { position } = sheet.attributes as Record<string, THREE.BufferAttribute>;
  for (let i = 0; i < position!.count; i++) {
    const [x, y] = [position!.getX(i) / (side / 2), position!.getY(i) / (side / 2)];
    // È rimasta arrotolata a lungo: gli angoli si alzano e una piega la attraversa.
    const corner = Math.max(0, Math.abs(x) + Math.abs(y) - 1.32);
    position!.setZ(i, corner * corner * 0.95 + Math.exp(-((x * 14) ** 2)) * 0.012 + Math.exp(-((y * 14) ** 2)) * 0.012);
  }
  sheet.computeVertexNormals();
  const chart = new THREE.Mesh(sheet, chartPaper);
  chart.rotation.x = -Math.PI / 2;
  chart.position.set(cx, TABLE + 0.02, cz);
  chart.castShadow = true;
  chart.receiveShadow = true;
  chart.layers.enable(LAYER.wide);
  group.add(chart);

  // ---------------------------------------------------------------- spilli, uno per obiettivo
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  const pins = new THREE.InstancedMesh(shop.keep(pinShape()), pinMaterial, total);
  /** Pendono come capita: dall'alto è l'inclinazione a far vedere l'ago. */
  const heads: { tier: Tier; x: number; z: number; lean: number; tip: number; lift: number }[] = [];
  for (const { tier, count } of counts) {
    const color = new THREE.Color(METALS[tier]);
    for (let i = 0; i < count; i++) {
      const a = ((heads.length + 0.5) / total) * Math.PI * 2;
      pins.setColorAt(heads.length, color);
      heads.push({ tier, x: cx + Math.sin(a) * RING, z: cz - Math.cos(a) * RING, lean: 0.1 + next() * 0.34, tip: (next() - 0.62) * 0.5, lift: 0 });
    }
  }
  pins.castShadow = true;
  pins.receiveShadow = true;
  pins.layers.enable(LAYER.wide);
  pins.frustumCulled = false;
  group.add(pins);

  // ---------------------------------------------------------------- rosa dei venti
  const star = new Cutter();
  star.sheet(circlePoints(1.62, 64), { top: '#FFF6DD' }, { depth: 0.03, holes: [circlePoints(1.5, 60)], at: [0, 0, 0.02] });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const isMain = i % 2 === 0;
    const [long, half] = isMain ? [1.46, 0.27] : [0.98, 0.2];
    const at = (r: number, side: number): Pt => [Math.sin(a) * r + Math.cos(a) * side, Math.cos(a) * r - Math.sin(a) * side];
    const root = isMain ? 0.36 : 0.32;
    const colors = i === 0 ? ['#DB4334', '#A92F24'] : isMain ? ['#1C86BE', '#0B4C86'] : ['#F0C250', '#C98F2E'];
    // Ogni punta ha due falde, una in luce e una in ombra: è piegata a metà.
    star.sheet([at(0, 0), at(root, -half), at(long, 0)].reverse(), { top: colors[0]! }, { depth: 0.03, at: [0, 0, isMain ? 0.09 : 0.055], rim: 0.004 });
    star.sheet([at(0, 0), at(long, 0), at(root, half)].reverse(), { top: colors[1]! }, { depth: 0.03, at: [0, 0, isMain ? 0.09 : 0.055], rim: 0.004 });
  }
  star.sheet(circlePoints(0.2, 30), { top: '#F0C250' }, { depth: 0.05, at: [0, 0, 0.13] });
  star.solid(new THREE.SphereGeometry(0.075, 16, 12), 'thread', '#C98F2E', { at: [0, 0, 0.17] });
  const rose = shop.put(star, group, [cx, TABLE + 0.05, cz]);
  rose.rotation.x = -Math.PI / 2;

  // ---------------------------------------------------------------- attrezzi
  const tools = new Cutter();
  const lay = TABLE;
  /** Matita esagonale con la punta temperata a mano. */
  const pencil = (x: number, z: number, angle: number, color: string, long = 5.6): void => {
    const at = (t: number, lift = 0): readonly [number, number, number] => [x + Math.cos(angle) * t, lay + 0.115 + lift, z - Math.sin(angle) * t];
    tools.solid(new THREE.CylinderGeometry(0.115, 0.115, long, 6), 'print', color, { at: at(0), rot: [Math.PI / 2, 0, Math.PI / 2 + angle], along: 'y' });
    tools.solid(new THREE.CylinderGeometry(0.03, 0.115, 0.46, 12), 'wood', '#E8C795', { at: at(long / 2 + 0.23), rot: [0, angle, -Math.PI / 2], along: 'y' });
    tools.solid(new THREE.CylinderGeometry(0.004, 0.032, 0.14, 10), 'thread', '#3B3A3C', { at: at(long / 2 + 0.52), rot: [0, angle, -Math.PI / 2] });
    tools.solid(new THREE.CylinderGeometry(0.12, 0.12, 0.26, 14), 'thread', '#C9CDD0', { at: at(-long / 2 - 0.1), rot: [0, angle, -Math.PI / 2] });
    tools.solid(new THREE.CylinderGeometry(0.115, 0.115, 0.24, 14), 'thread', '#E58A83', { at: at(-long / 2 - 0.32), rot: [0, angle, -Math.PI / 2] });
  };
  pencil(-4.9, 8.6, 1.32, '#2C8FC2');
  pencil(3.75, 6.2, 1.86, '#DB4334', 4.6);
  // Righello di legno lungo il bordo basso della carta.
  const flat = [-Math.PI / 2, 0, 0.035] as const;
  tools.sheet(card(7.8, 0.48), { top: '#F3D58E' }, { depth: 0.05, art: labels.ruler, at: [cx - 1.3, lay + 0.03, cz + 3.5], rot: flat });
  // Rotolo di nastro di carta.
  for (const [r, y, color] of [[0.98, 0.36, '#EAD9A6'], [0.72, 0.37, '#C9A36B']] as const) {
    const holes = [circlePoints(r - 0.2, 40)];
    tools.sheet(circlePoints(r, 44), { top: color, back: color }, { depth: 0.62, holes, at: [-4.35, lay + y, 5.15], rot: [-Math.PI / 2, 0, 0.3] });
  }
  scissors(tools, [-5.9, lay + 0.05, 6.9], 0.5);
  // Colla in stick, sdraiata col tappo accanto.
  tools.solid(new THREE.CylinderGeometry(0.4, 0.4, 2.1, 28), 'print', '#F6F1E4', { at: [4.4, lay + 0.4, 9.2], rot: [Math.PI / 2, 0, 0.5] });
  tools.solid(new THREE.CylinderGeometry(0.41, 0.41, 0.8, 28), 'print', '#1C86BE', { at: [4.4, lay + 0.41, 9.2], rot: [Math.PI / 2, 0, 0.5] });
  // Ritagli: ciò che resta quando si taglia un'onda, più qualche striscia.
  const scrap = (points: readonly Pt[], color: string, x: number, z: number, angle: number, lift: number): void => {
    tools.sheet(points, { top: color }, { depth: 0.04, at: [x, lay + 0.025 + lift, z], rot: [-Math.PI / 2, 0, angle] });
  };
  const leftover = waveRow(2, 0.6, 0.05).body.map(([x, y]): Pt => [x, 0.9 - y]).reverse();
  scrap(leftover, '#2C8FC2', -3.6, 10.7, 0.4, 0);
  scrap(leftover, '#4CBDBB', -5.5, 10.2, -0.7, 0.05);
  scrap(leftover, '#0F6AA4', 3.3, 4.7, 2.7, 0);
  for (const foam of waveRow(3, 0.7, 0).foam) scrap(foam, '#FFF6DF', -5.1, 4.2, 0.9, 0.02);
  for (let i = 0; i < 26; i++) {
    const [w, h] = [0.05 + next() * 0.24, 0.03 + next() * 0.09];
    const color = ['#2C8FC2', '#FFF6DF', '#4CBDBB', '#F0C250', '#DB4334', '#0F6AA4'][Math.floor(next() * 6)]!;
    const [x, z] = next() > 0.35 ? [-6.6 + next() * 3.1, 4.4 + next() * 6.6] : [2.9 + next() * 3, 4.3 + next() * 6.4];
    scrap([[-w, -h], [w, -h * 0.8], [w * 0.9, h], [-w * 0.8, h * 0.9]], color, x, z, next() * 6, next() * 0.02);
  }
  for (const [x, z, a] of [[-6.9, 3.5, 0.4], [4.6, 7.6, -0.8], [-2.9, 11.6, 1.2]] as const) {
    const loose = new Cutter();
    peg(loose, [0, 0, 0], 1.1);
    shop.put(loose, group, [x, lay + 0.07, z]).rotation.set(Math.PI / 2, 0, a);
  }
  shop.put(tools, group);

  // ---------------------------------------------------------------- spilli in movimento
  const place = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const tilt = new THREE.Euler();
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  let settled = -1;
  const plant = (planted: number, raised: Tier | null, ease: number): void => {
    // Sono centodieci e il motore non li scarta da solo: finché non servono non si disegnano.
    pins.visible = planted > 0;
    if (!pins.visible) return;
    let isMoving = planted !== settled;
    settled = planted;
    for (const head of heads) {
      const goal = head.tier === raised ? 0.16 : 0;
      if (Math.abs(goal - head.lift) <= 0.0005) continue;
      head.lift += (goal - head.lift) * ease;
      isMoving = true;
    }
    if (!isMoving) return;
    for (let i = 0; i < total; i++) {
      const { x, z, lean, tip, lift } = heads[i]!;
      const t = THREE.MathUtils.clamp(planted * (total + 9) - i, 0, 9) / 9;
      // Cade dall'alto e si pianta di colpo.
      at.set(x, TABLE + 0.02 + lift + (1 - t * t) * 1.1, z);
      size.setScalar(t > 0 ? 1 : 0);
      place.compose(at, quaternion.setFromEuler(tilt.set(lean, 0, tip)), size);
      pins.setMatrixAt(i, place);
    }
    pins.instanceMatrix.needsUpdate = true;
  };
  let turn = 0;
  let speed = 0;
  return {
    update(planted, cue, wind, dt, reducedMotion) {
      plant(planted, cue === 'bronzo' || cue === 'argento' || cue === 'oro' ? cue : null, reducedMotion ? 1 : Math.min(1, dt * 11));
      // Aspetta fuori strada e trova il nord quando si arriva, come un ago vero; il vento la rimette in moto.
      if (planted === 0) {
        turn = ASTRAY;
        speed = 0;
      }
      speed += (-turn * 19 - speed * 4.6 - wind * 26) * dt;
      turn = reducedMotion ? 0 : turn + speed * dt;
      rose.rotation.z = turn;
    },
  };
}

/** Forbici aperte: due lame d'acciaio e due anelli di plastica blu. */
function scissors(cutter: Cutter, [x, y, z]: readonly [number, number, number], angle: number): void {
  for (const side of [-1, 1]) {
    const a = angle + side * 0.2;
    const rot = [-Math.PI / 2, 0, a] as const;
    const blade = ([[0, -0.16], [3.05, -0.02], [2.9, 0.09], [0, 0.18], [-0.5, 0.12], [-0.5, -0.1]] as const).map(([px, py]): Pt => [px, py * side]);
    cutter.sheet(blade, { top: '#C3C8C7', back: '#9AA2A8' }, { depth: 0.05, rim: 0.02, at: [x, y + side * 0.03, z], rot });
    // L'anello sta in fondo alla lama e di fianco al suo asse: si apre con lei.
    const [hx, hz] = [x - Math.cos(a) * 1.5 - Math.sin(a) * side * 0.36, z + Math.sin(a) * 1.5 - Math.cos(a) * side * 0.36];
    const handle = circlePoints(0.62, 34).map(([px, py]): Pt => [px * 1.35, py]);
    const finger = circlePoints(0.42, 30).map(([px, py]): Pt => [px * 1.42, py]);
    cutter.sheet(handle, { top: '#0B4C86', back: '#0B4C86' }, { depth: 0.22, rim: 0.05, holes: [finger], at: [hx, y + 0.06, hz], rot });
  }
  cutter.solid(new THREE.CylinderGeometry(0.11, 0.11, 0.16, 18), 'thread', '#8B9298', { at: [x, y + 0.02, z] });
}

/** Ago e capocchia in una geometria sola. Il colore dello spillo vale per la capocchia: l'ago ne resta un'ombra scura. */
function pinShape(): THREE.BufferGeometry {
  const needle = new THREE.CylinderGeometry(0.011, 0.004, NEEDLE, 5).translate(0, NEEDLE / 2, 0);
  const head = new THREE.SphereGeometry(PIN, 12, 8).translate(0, NEEDLE + PIN * 0.4, 0);
  const parts = [needle, head].map((part) => part.toNonIndexed());
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'] as const) {
    merged.setAttribute(name, new THREE.Float32BufferAttribute(parts.flatMap((part) => [...part.attributes[name]!.array]), 3));
  }
  const shades = parts.flatMap((part, i) => Array.from({ length: part.attributes.position!.count * 3 }, () => (i === 0 ? 0.24 : 1)));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  for (const part of [needle, head, ...parts]) part.dispose();
  return merged;
}

/** La stampa della carta: quarantanove settori di mare, linee di rotta, bordo a tacche. */
export function chartPrint(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const paper = ctx.createRadialGradient(512, 512, 120, 512, 512, 760);
  paper.addColorStop(0, '#fbf1d6');
  paper.addColorStop(0.72, '#f1dfb4');
  paper.addColorStop(1, '#d9bb82');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, size, size);
  const [from, to] = [96, size - 96];
  const span = to - from;
  ctx.fillStyle = '#cfe6e3';
  ctx.fillRect(from, from, span, span);
  // Le onde della carta: file di archetti, più fitte verso il centro.
  ctx.strokeStyle = '#7fb9c4';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let row = 0; row < 40; row++) {
    for (let col = 0; col < 27; col++) {
      const x = from + 16 + col * 31 + (row % 2) * 15.5;
      const y = from + 14 + row * 21;
      if (x > to - 14 || y > to - 6) continue;
      ctx.moveTo(x - 8, y);
      ctx.quadraticCurveTo(x, y - 9, x + 8, y);
    }
  }
  ctx.stroke();
  // Sette settori per sette, come nella carta del gioco letta dal programma.
  ctx.strokeStyle = '#0b4c8699';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 7; i++) {
    const at = from + (span * i) / 7;
    ctx.moveTo(at, from);
    ctx.lineTo(at, to);
    ctx.moveTo(from, at);
    ctx.lineTo(to, at);
  }
  ctx.stroke();
  // Linee di rotta dal centro ai trentadue venti.
  ctx.save();
  ctx.beginPath();
  ctx.rect(from, from, span, span);
  ctx.clip();
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    ctx.strokeStyle = i % 4 === 0 ? '#a5402f80' : '#4c34224d';
    ctx.lineWidth = i % 4 === 0 ? 1.8 : 1;
    ctx.beginPath();
    ctx.moveTo(512, 512);
    ctx.lineTo(512 + Math.cos(a) * 700, 512 + Math.sin(a) * 700);
    ctx.stroke();
  }
  // Il cerchio degli spilli: fondo chiaro e una tacca per obiettivo.
  const pinned = (RING / CHART.side) * size;
  ctx.fillStyle = '#fbf1d6';
  ctx.beginPath();
  ctx.arc(512, 512, pinned + 34, 0, 7);
  ctx.arc(512, 512, pinned - 30, 0, 7, true);
  ctx.fill();
  ctx.strokeStyle = '#0b4c86';
  for (const [r, w] of [[pinned + 34, 4], [pinned - 30, 3], [pinned + 26, 1.4]] as const) {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(512, 512, r, 0, 7);
    ctx.stroke();
  }
  ctx.restore();
  // Bordo: due fili e le tacche alternate blu e oro.
  for (let i = 0; i < 28; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#0b4c86' : '#f0c250';
    const at = from + (span * i) / 28;
    const step = span / 28;
    ctx.fillRect(at, from - 20, step, 11);
    ctx.fillRect(at, to + 9, step, 11);
    ctx.fillRect(from - 20, at, 11, step);
    ctx.fillRect(to + 9, at, 11, step);
  }
  ctx.strokeStyle = '#4c3422';
  ctx.lineWidth = 2.4;
  ctx.strokeRect(from, from, span, span);
  ctx.strokeRect(from - 22, from - 22, span + 44, span + 44);
  ctx.fillStyle = '#4c3422';
  ctx.font = '700 30px Cinzel, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 7; i++) {
    const at = from + (span * (i + 0.5)) / 7;
    ctx.fillText(String.fromCharCode(65 + i), 48, at);
    ctx.fillText(String.fromCharCode(65 + i), size - 48, at);
    ctx.fillText(String(i + 1), at, 48);
    ctx.fillText(String(i + 1), at, size - 46);
  }
  // Pieghe consumate, al centro.
  for (const [x, y, w, h] of [[508, 0, 8, size], [0, 508, size, 8]] as const) {
    const fold = ctx.createLinearGradient(x, y, w === 8 ? x + 8 : x, h === 8 ? y + 8 : y);
    fold.addColorStop(0, '#fff6dd00');
    fold.addColorStop(0.5, '#fffaf0b3');
    fold.addColorStop(1, '#4c342226');
    ctx.fillStyle = fold;
    ctx.fillRect(x, y, w, h);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
