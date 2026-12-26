import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { abs, attribute, fract, hash, mix, normalLocal, positionLocal, screenCoordinate, smoothstep, step, uv, vec2, vec3, vec4 } from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { col, FILM, gel, type Lume, PETROL, slab } from './luce';

/**
 * La stanza attorno al banco: pareti fatte di visori luminosi, con le pellicole appese ad asciugare.
 * Serve quando la camera si abbassa: le trasparenze hanno bisogno di qualcosa di chiaro anche dietro, non solo sotto.
 */

/** Metà larghezza e metà profondità, e da dove a dove vanno i visori: y dal vetro. */
const HALF = { x: 27, z: 23 };
const FLOOR = -8;
const CEILING = 15;
const VIEWER = { from: -0.35, to: 9.5, wide: 3.9 };

/** Le pellicole appese: parete, posto lungo la parete, altezza del bordo di sopra, misure. */
const HUNG: readonly (readonly [wall: 'dietro' | 'sinistra' | 'destra' | 'davanti', along: number, top: number, w: number, h: number, hex: string])[] = [
  ['dietro', -13.4, 8.6, 5.4, 6.6, FILM.blue],
  ['dietro', -9.2, 7.6, 3.2, 4.4, FILM.mint],
  ['dietro', 3.6, 8.8, 6.2, 5.2, FILM.mint],
  ['dietro', 8.4, 7.2, 3.4, 5.4, FILM.blue],
  ['dietro', 14.6, 8.2, 4.2, 6, FILM.amber],
  ['sinistra', -9, 8.4, 5, 6.4, FILM.mint],
  ['sinistra', -4.2, 7.6, 3.6, 5.2, FILM.blue],
  ['sinistra', 6.4, 8.8, 5.6, 4.6, FILM.blue],
  ['sinistra', 11.8, 7.4, 3, 5, FILM.amber],
  ['destra', -7.5, 8.6, 4.6, 6.6, FILM.blue],
  ['destra', 2.5, 8, 5.6, 4.8, FILM.mint],
  ['destra', 9.5, 8.8, 3.4, 6, FILM.blue],
  ['davanti', -12.5, 8.2, 4.4, 6.2, FILM.mint],
  ['davanti', -6.6, 8.8, 5.8, 5.4, FILM.blue],
  ['davanti', 4.6, 8.6, 6.4, 6.4, FILM.mint],
  ['davanti', 9.6, 7.4, 3.2, 4.6, FILM.amber],
];

export function createStanza(lume: Lume) {
  const group = new THREE.Group();

  // ---------------------------------------------------------------- pareti
  const wallMaterial = new THREE.MeshBasicNodeMaterial();
  wallMaterial.side = THREE.BackSide;
  const isSide = step(0.5, abs(normalLocal.x));
  const along = mix(positionLocal.x, positionLocal.z, isSide);
  const y = positionLocal.y;
  const seat = fract(along.div(VIEWER.wide)).sub(0.5).mul(VIEWER.wide);
  const frame = lume.inside(slab(vec2(seat, y.sub((VIEWER.from + VIEWER.to) / 2)) as unknown as Vec2Node, VIEWER.wide - 0.22, VIEWER.to - VIEWER.from, 0.06));
  // Ogni visore ha due tubi in piedi dietro l'opalino, e un bianco appena diverso dal vicino.
  const own = hash(along.div(VIEWER.wide).floor().add(isSide.mul(57)).add(200)).mul(0.03).add(0.965);
  const tubes = smoothstep(0.9, 0.1, abs(abs(seat).sub(0.95))).mul(0.03).add(0.965);
  const viewer = mix(col('#EDF4F6'), col('#FFFFFF'), tubes.mul(own).pow(3)).mul(own);
  const wall = mix(col('#C2D3DA'), col('#DDE8EC'), smoothstep(FLOOR, 2, y));
  const ledge = lume.inside(abs(y.sub(VIEWER.from - 0.2)).sub(0.09) as unknown as FloatNode);
  const isWall = step(abs(normalLocal.y), 0.5);
  const painted = mix(mix(wall, viewer, frame), col('#8FAAB6'), ledge);
  const plain = mix(col('#9CB4BF'), col('#EEF5F7'), step(normalLocal.y, 0));
  const lit = mix(plain, painted, isWall).add(hash(screenCoordinate.x.add(screenCoordinate.y.mul(4096))).sub(0.5).mul(0.006));
  wallMaterial.colorNode = vec4(lit.mul(lume.dusk), 1);
  const room = new THREE.BoxGeometry(HALF.x * 2, CEILING - FLOOR, HALF.z * 2);
  room.translate(0, (CEILING + FLOOR) / 2, 0);
  const walls = new THREE.Mesh(room, wallMaterial);
  group.add(walls);

  // ---------------------------------------------------------------- pellicole appese
  const sheets = HUNG.map(([side, spot, top, w, h, hex]) => {
    const sheet = new THREE.PlaneGeometry(w, h);
    const { count } = sheet.getAttribute('position');
    const tint = hexToLinear(hex);
    sheet.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, () => [...tint]).flat()), 3));
    sheet.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, () => [w, h]).flat()), 2));
    const cy = top - h / 2;
    if (side === 'dietro') sheet.translate(spot, cy, -HALF.z + 0.35);
    else if (side === 'davanti') sheet.rotateY(Math.PI).translate(spot, cy, HALF.z - 0.35);
    else if (side === 'sinistra') sheet.rotateY(Math.PI / 2).translate(-HALF.x + 0.35, cy, spot);
    else sheet.rotateY(-Math.PI / 2).translate(HALF.x - 0.35, cy, spot);
    return sheet;
  });
  const hung = mergeGeometries(sheets, false);
  for (const sheet of sheets) sheet.dispose();
  const hungMaterial = gel(new THREE.MeshBasicNodeMaterial());
  const size = attribute<'vec2'>('aSize', 'vec2') as unknown as Vec2Node;
  const tint = attribute<'vec3'>('aTint', 'vec3') as unknown as Vec3Node;
  const p = uv().sub(0.5).mul(size) as unknown as Vec2Node;
  const film = lume.inside(slab(p, size.x as unknown as FloatNode, size.y as unknown as FloatNode, 0.05));
  // Le due mollette in alto.
  const clip = vec2(abs(p.x).sub(size.x.mul(0.32)), p.y.sub(size.y.mul(0.5))) as unknown as Vec2Node;
  const clips = lume.inside(slab(clip, 0.5, 0.42, 0.05));
  hungMaterial.colorNode = vec4(mix(vec3(1), tint, film).mul(mix(vec3(1), col(PETROL), clips.mul(0.75))), 1);
  const films = new THREE.Mesh(hung, hungMaterial);
  films.renderOrder = 1;
  group.add(films);

  return {
    group,
    dispose() {
      for (const thing of [wallMaterial, room, hung, hungMaterial]) thing.dispose();
    },
  };
}

