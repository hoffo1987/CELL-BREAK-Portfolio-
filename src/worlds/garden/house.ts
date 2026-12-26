import * as THREE from 'three/webgpu';
import { abs, attribute, clamp, cos, float, int, length, mix, sin, smoothstep, step, uniform, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type KindName, tonesOf } from './colors';
import { corner, CubeList, oneOf, perCube, placeCube, sphereAt, type Turn } from './cubes';
import { CELL, LAWN, MID } from './grid';
import { K } from './kinds';
import { HOUSE } from './land';
import type { Matter } from './matter';
import { hash3 } from './noise';

/**
 * Le cose che si muovono alla casa da tè: le porte di carta che si aprono a cubi, la tenda, il campanello di vetro, la canna che
 * si riempie d'acqua e batte sul sasso, un gatto che dorme sulla veranda. Ogni pezzo è appeso a un perno.
 */

const PIECE = { still: 0, paper: 1, curtain: 2, bell: 3, ribbon: 4, cane: 5, cat: 6, head: 7, tail: 8 } as const;
const FLOOR = 11;
const FRONT = HOUSE.z1 + 0.5;
/** Dove si toccano, in cubi: centro e raggio. */
export const CHIME = { x: 46.5, y: 17.4, z: 9.4, r: 3 };
export const CAT = { x: 52.5, y: 12.4, z: 7, r: 3 };
const HINGE = { x: 63.5, y: 11.6, z: 10.4 };
/** La canna: su a riposo, giù quando è piena. Quanto ci mette a riempirsi. */
const [RESTING, SPILLING] = [0.3, -0.5];
const FILL_SECONDS = 11;

function build(): { cubes: CubeList; glow: number[] } {
  const cubes = new CubeList();
  const glow: number[] = [];
  const add = (piece: keyof typeof PIECE, x: number, y: number, z: number, hex: string, size = 0.5, light = 0): void => {
    cubes.add(x, y, z, hex, PIECE[piece], size);
    glow.push(light);
  };
  const tone = (name: KindName, x: number, y: number, z = 0): string => oneOf(tonesOf(name, 0), hash3(x, y, z, 801));

  // ---- porte: telaio, zoccolo di legno, listelli e carta
  for (const [x0, x1] of [[39, 46], [47, 53], [54, 61]] as const) {
    const wide = (x1 - x0) * 2;
    for (let j = 0; j < 16; j++)
      for (let i = 0; i < wide; i++) {
        const isFrame = i === 0 || i === wide - 1 || j === 0 || j === 15 || j === 4;
        const isSlat = i % 4 === 2 || j % 4 === 0;
        const [x, y] = [x0 + 0.25 + i / 2, FLOOR + 0.25 + j / 2];
        if (isFrame) add('paper', x, y, FRONT, tone('legnoScuro', i, j));
        else if (j < 4) add('paper', x, y, FRONT, tone('legnoRosso', i >> 1, 0));
        else add('paper', x, y, FRONT - (isSlat ? 0 : 0.12), isSlat ? tone('legnoChiaro', i, j) : tone('cartaRiso', i, j), 0.5, isSlat ? 0.25 : 1);
      }
  }

  // ---- tenda: tre strisce blu con un cerchio bianco
  for (let i = 0; i < 14; i++)
    for (let j = 0; j < 9; j++) {
      if (i === 4 || i === 9) continue;
      const isMark = abs2(i - 6.5, j - 4.5) < 9 && abs2(i - 6.5, j - 4.5) > 2.5;
      add('curtain', 39.25 + i / 2, 18.6 - j / 2, FRONT + 1.2, isMark ? 'f2ede2' : tone('tendaBlu', i, j), 0.48);
    }

  // ---- campanello: filo, campana di vetro, strisciolina di carta con un segno
  for (let i = 0; i < 6; i++) add('bell', 0, -0.4 * i, 0, 'c43a3a', 0.2);
  for (let y = 0; y < 4; y++)
    for (let k = -2; k < 2; k++)
      for (let i = -2; i < 2; i++) {
        const isCorner = (i === -2 || i === 1) && (k === -2 || k === 1);
        const isShell = y === 0 || i === -2 || i === 1 || k === -2 || k === 1;
        if (!isShell || (isCorner && y < 3) || (y === 0 && (isCorner || i === -2 || i === 1 || k === -2 || k === 1))) continue;
        add('bell', (i + 0.5) * 0.5, -2.6 - y * 0.5, (k + 0.5) * 0.5, y === 2 ? 'ff9ec6' : hash3(i, y, k, 802) < 0.5 ? 'bfe9f7' : '9fdcf2', 0.5, 0.3);
      }
  for (let i = 0; i < 3; i++) add('ribbon', 0, -0.4 * i, 0, 'c43a3a', 0.18);
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 3; i++) add('ribbon', (i - 1) * 0.45, -1.3 - j * 0.45, 0, i === 1 && j > 1 && j < 7 && j !== 4 ? '2f4f9c' : 'fbf6ea', 0.45);

  // ---- la canna che batte: perni, vaschetta, sasso, beccuccio
  const { x, z } = HINGE;
  for (const side of [-1.1, 1.1]) for (let i = 0; i < 6; i++) add('still', x, LAWN + 0.3 + i * 0.6, z + side, tone('legnoScuro', i, 1), 0.6);
  for (let i = 0; i < 15; i++)
    for (const [dy, dz] of [[-0.28, -0.28], [-0.28, 0.28], [0.28, -0.28], [0.28, 0.28]] as const) {
      // La punta è tagliata di sbieco.
      if (i > 12 && dy > 0) continue;
      add('cane', (i - 7) * 0.52, dy, dz, i % 5 === 1 ? '6fa13f' : tone('cannaBambu', i, 2), 0.56);
    }
  for (let i = 0; i < 12; i++) add('still', x + 3.9 + (i > 8 ? (i - 8) * -0.5 : 0), LAWN + 0.3 + Math.min(i, 8) * 0.62, z, tone('cannaBambu', i, 3), 0.62);
  for (let k = -3; k <= 3; k++)
    for (let i = -3; i <= 3; i++)
      if (abs2(i, k) < 11) add('still', x + 2.6 + i * 0.55, LAWN + (abs2(i, k) > 5 ? 0.75 : 0.35), z + k * 0.55, abs2(i, k) > 5 ? tone('masso', i, k) : '6fc2df', 0.55);
  for (let i = 0; i < 9; i++) add('still', x - 3.6 + (i % 3) * 0.6, LAWN + 0.3 + (i % 2) * 0.3, z + (Math.floor(i / 3) - 1) * 0.6, tone('rocciaGrigia', i, 4), 0.72);

  // ---- il gatto: tricolore, arrotolato, con la testa sulle zampe
  const coat = (i: number, j: number, k: number): string => {
    const patch = hash3((i + 20) >> 2, (j + 20) >> 1, (k + 20) >> 1, 803);
    return patch < 0.3 ? 'e8892f' : patch < 0.5 ? '2c2a30' : 'fbf7ef';
  };
  for (let j = 0; j < 5; j++)
    for (let k = -4; k <= 4; k++)
      for (let i = -6; i <= 6; i++) {
        const d = (i / 6.2) ** 2 + ((j - 0.6) / 4.1) ** 2 + (k / 4.1) ** 2;
        if (d < 1 && d > 0.45) add('cat', i * 0.42, j * 0.42 + 0.2, k * 0.42, coat(i, j, k), 0.42);
      }
  for (let j = 0; j < 5; j++)
    for (let k = 0; k < 4; k++)
      for (let i = -2; i <= 2; i++) {
        if ((i === -2 || i === 2) && (j === 0 || j === 4)) continue;
        const isEye = k === 3 && j === 2 && (i === -1 || i === 1);
        const isNose = k === 3 && j === 1 && i === 0;
        add('head', i * 0.42, j * 0.42, k * 0.42, isEye ? '26242a' : isNose ? 'f29ab0' : i > 0 && j > 1 ? 'e8892f' : i < 0 && j > 2 ? '2c2a30' : 'fbf7ef', 0.42);
      }
  for (const i of [-1.6, 1.6]) for (let j = 0; j < 2; j++) add('head', i * 0.42, (5 + j * 0.8) * 0.42, 0.5, i > 0 ? 'e8892f' : '2c2a30', j ? 0.26 : 0.42);
  for (let i = 0; i < 11; i++) add('tail', Math.cos(i * 0.24) * i * 0.36, 0, Math.sin(i * 0.24) * i * 0.36, i > 8 ? 'fbf7ef' : i % 3 === 0 ? '2c2a30' : 'e8892f', 0.44);
  return { cubes, glow };
}

const abs2 = (a: number, b: number): number => a * a + b * b;

export function createHouse(matter: Matter, time: FloatNode, wind: FloatNode, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const count = Object.keys(PIECE).length;
  /** Il perno di ogni pezzo e quanto è girato: di lato, poi attorno all'asse verticale. */
  const pins = Array.from({ length: count }, () => new THREE.Vector4(0, 0, 0, 0));
  const turns = Array.from({ length: count }, () => new THREE.Vector4(0, 1, 0, 0));
  const pin = (piece: keyof typeof PIECE, x: number, y: number, z: number): THREE.Vector4 => pins[PIECE[piece]]!.set(x, y, z, 0);
  const [bell, ribbon, cane] = [pin('bell', CHIME.x, 21.6, CHIME.z), pin('ribbon', CHIME.x, 17.2, CHIME.z), pin('cane', HINGE.x, HINGE.y, HINGE.z)];
  pin('cat', CAT.x, FLOOR, CAT.z);
  const head = pin('head', CAT.x - 2.1, FLOOR + 0.25, CAT.z + 1.5);
  const tail = pin('tail', CAT.x + 2, FLOOR + 0.3, CAT.z + 0.9);
  const [bellTurn, headTurn, tailTurn, catTurn] = [turns[PIECE.bell]!, turns[PIECE.head]!, turns[PIECE.tail]!, turns[PIECE.cat]!];
  cane.w = RESTING;

  /** 0 = porte chiuse, 1 = aperte. */
  const open = uniform(0);
  const at = attribute<'vec4'>('at', 'vec4');
  const paint = attribute<'vec4'>('paint', 'vec4');
  const who = int(paint.w.add(0.5));
  const hung = uniformArray(pins, 'vec4').element(who) as unknown as Vec4Node;
  const turned = uniformArray(turns, 'vec4').element(who) as unknown as Vec4Node;
  const is = (piece: number): FloatNode => step(abs(paint.w.sub(piece)), 0.5) as unknown as FloatNode;
  const isPaper = is(PIECE.paper);
  // Le porte si aprono dal centro: ogni cubo si stacca, fa un passo avanti e si chiude su se stesso.
  const wave = clamp(open.mul(1.9).sub(length(vec2(at.x.sub(50), at.y.sub(15))).div(13).mul(0.9)), 0, 1).mul(isPaper);
  const size = at.w.mul(float(1).sub(smoothstep(0.15, 1, wave)));
  const cloth = float(19).sub(at.y).mul(is(PIECE.curtain));
  const flutter = vec3(
    sin(time.mul(1.9).add(at.x.mul(0.6))).mul(0.05),
    0,
    sin(time.mul(2.4).add(at.x.mul(0.9)).sub(at.y.mul(0.35)))
      .mul(0.15)
      .add(0.12),
  )
    .mul(cloth)
    .mul(wind);
  const [cr, sr, cy, sy] = [cos(hung.w), sin(hung.w), cos(turned.x), sin(turned.x)];
  /** Attorno al perno: prima di lato, poi di giro. */
  const swung: Turn = (way) => {
    const [across, up] = [way.x.mul(cr).sub(way.y.mul(sr)), way.x.mul(sr).add(way.y.mul(cr)).mul(turned.y)];
    return vec3(across.mul(cy).add(way.z.mul(sy)), up, way.z.mul(cy).sub(across.mul(sy))) as unknown as Vec3Node;
  };
  const middle = swung(at.xyz.add(vec3(0, 0, wave.mul(float(1).sub(wave)).mul(5))) as unknown as Vec3Node).add(hung.xyz).add(flutter);
  const material = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 }));
  placeCube(material, middle.sub(vec3(0, MID, 0)).mul(CELL) as unknown as Vec3Node, size.mul(CELL) as unknown as FloatNode, swung);
  const color = varying(paint.rgb).mul(matter.veilOf(K.tendaBlu, K.cartaRiso));
  material.colorNode = vec4(color, 1) as unknown as Vec4Node;
  const lamp = matter.lampAt(varying(middle.add(vec3(0, 0, 1.4))) as unknown as Vec3Node);
  // Di sera la carta si accende da dentro.
  const lit = varying(attribute<'float'>('glow', 'float'))
    .mul(matter.u.lamps)
    .mul(matter.u.lampPower)
    .mul(mix(vec3(1, 0.55, 0.22), vec3(1, 0.8, 0.55), color.b))
    .mul(1.25);
  material.emissiveNode = color.mul(lamp.mul(0.8).add(lit).add(0.03)) as unknown as Vec3Node;
  const { cubes, glow } = build();
  const mesh = new THREE.Mesh(keep(cubes.geometry({ glow: perCube(glow, 1) }, corner())), material);
  mesh.geometry.boundingSphere = sphereAt(53, 16, 6, 21);
  mesh.castShadow = mesh.receiveShadow = true;

  /** Il campanello è un pendolo: un tocco lo spinge, il vento lo tiene appena vivo. */
  const swing = { angle: 0, speed: 0 };
  let filled = 4;
  let [tip, tipSpeed] = [RESTING, 0];
  /** Secondi in cui il gatto resta sveglio. */
  let awake = 0;
  let wake = 0;

  return {
    mesh,
    /** Sta cambiando forma: le ombre vanno rifatte. */
    get isMoving(): boolean {
      return open.value > 0.001 && open.value < 0.999;
    },
    ring(): void {
      swing.speed += 5.5;
    },
    pet(): void {
      awake = 4.5;
    },
    /** Dice se la canna ha appena battuto sul sasso. */
    update(dt: number, now: number, opened: number, breeze: number, isStill: boolean): boolean {
      open.value = opened;
      let hasKnocked = false;
      if (isStill) {
        headTurn.x = awake > 0 ? 0.5 : 0;
        head.y = FLOOR + (awake > 0 ? 1.5 : 0.25);
        awake = Math.max(0, awake - dt);
        return false;
      }
      swing.speed += (-26 * swing.angle - 0.9 * swing.speed + Math.sin(now * 1.7) * 0.9 * breeze) * dt;
      swing.angle += swing.speed * dt;
      bell.w = swing.angle * 0.5;
      bellTurn.x = Math.sin(now * 0.6) * 0.5;
      // La strisciolina è appesa al batacchio: arriva dopo ed esagera.
      ribbon.x = CHIME.x + Math.sin(bell.w) * 4.4;
      ribbon.w = swing.angle * 1.5 + Math.sin(now * 3.1) * 0.1 * breeze;
      turns[PIECE.ribbon]!.x = Math.sin(now * 1.3) * 0.7;

      filled += dt;
      const goal = filled > FILL_SECONDS ? SPILLING : RESTING;
      tipSpeed += ((goal - tip) * 46 - tipSpeed * 4) * dt;
      tip += tipSpeed * dt;
      if (filled > FILL_SECONDS + 0.75) filled = 0;
      if (tip > RESTING && tipSpeed > 0) {
        tip = RESTING;
        hasKnocked = tipSpeed > 1.2;
        tipSpeed *= -0.28;
      }
      cane.w = tip;

      awake = Math.max(0, awake - dt);
      wake += ((awake > 0 ? 1 : 0) - wake) * Math.min(1, dt * 5);
      head.y = FLOOR + 0.25 + wake * 1.35;
      headTurn.x = -0.5 + wake * (0.75 + Math.sin(now * 0.9) * 0.3);
      catTurn.y = 1 + Math.sin(now * 1.5) * 0.035;
      // Dormendo muove solo la punta della coda, ogni tanto.
      tailTurn.x = Math.sin(now * (1.2 + wake * 3)) * (0.06 + wake * 0.35) + Math.max(0, Math.sin(now * 0.7) - 0.9) * Math.sin(now * 9) * 2;
      tail.y = FLOOR + 0.3;
      return hasKnocked;
    },
    reset(): void {
      swing.angle = swing.speed = 0;
      awake = wake = 0;
      filled = 4;
      tip = cane.w = RESTING;
      tipSpeed = 0;
    },
  };
}
