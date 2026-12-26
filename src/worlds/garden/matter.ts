import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  dot,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  hash,
  If,
  int,
  ivec2,
  ivec3,
  Loop,
  max,
  min,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalize,
  normalLocal,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  select,
  sign,
  sin,
  smoothstep,
  step,
  texture3D,
  texture3DLoad,
  textureLoad,
  transformNormalToView,
  uniform,
  userData,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Garden } from './forge';
import { CELL, LAWN, MID } from './grid';
import { COVER, FIRST_BARE, OPAQUE, PALETTE, TRAIT } from './kinds';
import { MARK, MARK_STEP, type MeshData } from './mesher';
import type { Sky } from './sky';

/**
 * La materia dei cubi. La geometria sa solo la forma: chi è ogni cubo lo dice una texture a tre dimensioni, e da lì vengono colore
 * della stagione, neve, petali posati, luce delle lanterne, riflessi. Così una faccia larga dieci cubi è un rettangolo solo e
 * il cambio di stagione passa cubo per cubo senza toccare un vertice.
 */

/** Durate dell'originale: un cubo cambia colore in 1,4 secondi; qui l'onda ne impiega un altro ad attraversare l'isola. */
const CUBE_SECONDS = 1.4;
const WAVE_SECONDS = 1;
const JITTER_SECONDS = 0.3;
export const SWEEP_SECONDS = CUBE_SECONDS + WAVE_SECONDS + JITTER_SECONDS;
/** Il ciliegio grande, da cui parte l'onda delle stagioni, e la punta della guglia, da cui parte la neve. */
const ORIGIN = { x: -44, z: 34, top: 132 };
/** Sotto questa quota la luce ferma è quella dei cristalli. */
const CAVE = -2;
/** Lato in cubi del blocco che si accende sotto il dito e che salta fuori. */
export const BLOCK = 4;
/** Quanta luce perde ciò che la scheda non sta indicando. */
const DIMMED = 0.68;
/** Quanti piani di cubi nascosti si vedono in trasparenza nel taglio. */
const LAYERS = 5;

export function toBufferGeometry({ position, normal, corner, index }: MeshData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  geometry.setAttribute('corner', new THREE.BufferAttribute(corner, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  // Il motore misura l'ingombro dell'oggetto smontato da qui.
  geometry.computeBoundingBox();
  return geometry;
}

function volumeTexture(data: Uint8Array, format: THREE.PixelFormat, sx: number, sy: number, sz: number): THREE.Data3DTexture {
  // La griglia è ordinata x, z, y: la terza coordinata della texture è la quota.
  const map = new THREE.Data3DTexture(data as Uint8Array<ArrayBuffer>, sx, sz, sy);
  map.format = format;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.unpackAlignment = 1;
  map.needsUpdate = true;
  return map;
}

export function createMatter({ volume, light, palette }: Garden, sky: Sky, time: FloatNode, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const u = {
    /** Stagione di prima, stagione di adesso, secondi dal cambio. */
    from: uniform(0),
    to: uniform(0),
    sweep: uniform(SWEEP_SECONDS),
    /** Quante lanterne sono accese, dal basso verso l'alto. */
    lamps: uniform(0),
    /** Quanto conta la loro luce contro quella dell'ora: di giorno una lanterna accesa si vede appena. */
    lampPower: uniform(1),
    /** Quanto è buio: di giorno i cristalli e le finestre si vedono appena. */
    dark: uniform(0),
    /** Quanto cielo arriva sotto un tetto. */
    indoors: uniform(0.34),
    /** 0-1: nel taglio i cubi sepolti diventano solo contorni. */
    xray: uniform(0),
    /** Il blocco sotto il dito e quello saltato fuori: l'angolo più basso nella griglia, e quanto conta. */
    pointed: uniform(new THREE.Vector4(0, 0, 0, 0)),
    hole: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** 1 = brezza; di più quando si alza il vento. */
    wind: uniform(1),
    /** Un albero scosso: centro (x, z), raggio, forza. */
    shake: uniform(new THREE.Vector4(0, 0, 1, 0)),
    /**
     * Ciò che la scheda indica: il numero di un tipo di cubo, oppure zero e un quadrato di prato (x, z, metà lato) con ciò che ci
     * sta costruito sopra. `choice` dice quanto conta: il resto si fa scuro.
     */
    chosen: uniform(new THREE.Vector4(0, 0, 0, 0)),
    choice: uniform(0),
    /** 0-1: i contorni dei cubi sepolti si fanno più vivi. */
    outlined: uniform(0),
    /** Quanto sono accesi il sole e la luna che girano attorno all'isola. */
    sunGlow: uniform(1),
    moonGlow: uniform(0.5),
  };
  const s = sky.u;

  const { sx, sy, sz, cells } = volume;
  const grains = new Uint8Array(cells.length * 2);
  for (let i = 0; i < cells.length; i++) {
    grains[i * 2] = cells[i]!;
    grains[i * 2 + 1] = OPAQUE[cells[i]!]! * 255;
  }
  const ids = keep(volumeTexture(grains, THREE.RGFormat, sx, sy, sz));
  const still = keep(volumeTexture(light.data, THREE.RGBAFormat, light.sx, light.sy, light.sz));
  const paints = keep(new THREE.DataTexture(palette as Uint8Array<ArrayBuffer>, PALETTE.width, PALETTE.height));
  paints.colorSpace = THREE.SRGBColorSpace;
  paints.needsUpdate = true;
  const room = vec3(sx, sz, sy);

  // ---------------------------------------------------------------- vertici
  const corner = attribute<'vec4'>('corner', 'vec4');
  const marks = floor(corner.w.mul(127 / MARK_STEP).add(0.5));
  const hasMark = (mark: number): FloatNode => step(1, floor(marks.div(mark)).mod(2)) as unknown as FloatNode;
  const cube = positionLocal.div(CELL).add(vec3(0, MID, 0));
  // Le chiome ondeggiano poco e tutte insieme, un po' di più l'albero che qualcuno ha scosso.
  const shaken = smoothstep(1, 0.4, cube.xz.sub(u.shake.xy).length().div(u.shake.z)).mul(u.shake.w);
  const gust = sin(time.mul(1.4).add(cube.x.mul(0.09)).add(cube.y.mul(0.05))).mul(0.16).mul(u.wind).add(sin(time.mul(34).add(cube.y.mul(0.35))).mul(shaken).mul(0.8));
  const sway = vec3(gust, gust.mul(-0.35), sin(time.mul(1.1).add(cube.z.mul(0.08))).mul(0.12).mul(u.wind)).mul(CELL).mul(hasMark(MARK.sways));
  // I rettangoli si allargano di un capello: dove un lato lungo incontra due corti non passa la luce.
  const swollen = positionLocal.add(corner.xyz.mul(0.0004)).add(sway);

  // ---------------------------------------------------------------- quale cubo
  /** Da che parte si guarda, nelle misure dell'oggetto. */
  const into = varying(positionLocal.sub(modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz)).normalize() as unknown as Vec3Node;
  const spot = varying(cube.sub(vec3(volume.ox, volume.oy, volume.oz)).sub(normalLocal.mul(0.5)).sub(corner.xyz.mul(0.004))) as unknown as Vec3Node;
  const cell = floor(spot);
  const flags = varying(marks) as unknown as FloatNode;
  const flag = (mark: number): FloatNode => step(1, floor(flags.add(0.25).div(mark)).mod(2)) as unknown as FloatNode;
  const idAt = (at: Vec3Node): FloatNode => texture3DLoad(ids, ivec3(int(at.x), int(at.z), int(at.y))).r.mul(255) as unknown as FloatNode;
  const id = idAt(cell as unknown as Vec3Node);
  const over = idAt(vec3(cell.x, min(cell.y.add(1), sy - 1), cell.z) as unknown as Vec3Node);
  const number = int(cell.x).add(int(cell.z).mul(sx)).add(int(cell.y).mul(sx * sz));
  const r1 = hash(number);
  const r2 = hash(number.add(7919));
  const r3 = hash(number.add(104729));
  const y = cell.y.add(volume.oy);

  // ---------------------------------------------------------------- stagione
  // La neve arriva dalla guglia e scende fino al prato; le altre stagioni partono dal ciliegio grande e si allargano.
  const fromTree = vec3(cell.x.add(volume.ox - ORIGIN.x), 0, cell.z.add(volume.oz - ORIGIN.z)).length().div(140);
  const fromTop = float(ORIGIN.top).sub(y).div(170);
  const wave = clamp(mix(fromTree, fromTop, step(2.5, u.to)), 0, 1);
  const age = clamp(u.sweep.sub(wave.mul(WAVE_SECONDS)).sub(r2.mul(JITTER_SECONDS)).div(CUBE_SECONDS), 0, 1);
  const eased = age.mul(age).mul(float(3).sub(age.mul(2)));
  const tone = floor(r1.mul(8));
  const paintOf = (kind: FloatNode, season: FloatNode, row: FloatNode): Vec4Node =>
    textureLoad(paints, ivec2(int(kind.add(0.5)), int(season.mul(8).add(row).add(0.5)))) as unknown as Vec4Node;
  const after = paintOf(id, u.to as unknown as FloatNode, tone as unknown as FloatNode);
  const before = paintOf(id, u.from as unknown as FloatNode, tone as unknown as FloatNode);
  const trait = floor(after.a.mul(255 / 16).add(0.5));
  const is = (which: number): FloatNode => step(abs(trait.sub(which)), 0.5) as unknown as FloatNode;

  const around = spot.add(normalLocal).div(vec3(sx, sy, sz));
  const baked = texture3D(still, vec3(around.x, around.z, around.y)) as unknown as Vec4Node;
  const close = spot.add(normalLocal.mul(1));
  const contact = texture3D(ids, vec3(close.x, close.z, close.y).div(room)).g as unknown as FloatNode;

  // Neve, petali e foglie posati: sulla faccia di sopra e su un filo di quelle ai lati.
  const isTop = step(0.5, normalLocal.y);
  const upright = fract(spot.y);
  const deposit = (season: FloatNode): FloatNode => {
    const isSnow = step(2.5, season);
    const share = mix(baked.a.mul(mix(1, 0.16, step(0.5, season).mul(step(season, 1.5)))), 0.93, isSnow);
    const thick = mix(0.18, 0.36, isSnow);
    return step(r3, share).mul(max(isTop, step(float(1).sub(thick), upright).mul(step(normalLocal.y, 0.5).mul(step(-0.5, normalLocal.y))))) as unknown as FloatNode;
  };
  const canHold = step(id, FIRST_BARE - 0.5).mul(step(over, 0.5));
  const oldCover = deposit(u.from as unknown as FloatNode).mul(step(age, 0.22));
  const newCover = deposit(u.to as unknown as FloatNode).mul(step(0.46, age));
  const covered = max(oldCover, newCover).mul(canHold);
  const cover = paintOf(float(COVER) as unknown as FloatNode, mix(u.from, u.to, step(0.34, age)) as unknown as FloatNode, floor(r2.mul(8)) as unknown as FloatNode);

  // ---------------------------------------------------------------- da vicino: smussi, giunti, grana
  const inside = fract(spot).sub(0.5);
  const width = fwidth(spot);
  const pixel = max(max(width.x, width.y), width.z);
  const near = smoothstep(0.34, 0.06, pixel);
  const inFace = float(1).sub(abs(normalLocal));
  const lip = smoothstep(vec3(0.4), vec3(0.5), abs(inside)).mul(inFace);
  const joint = max(max(lip.x, lip.y), lip.z);
  const bevel = normalLocal.add(sign(inside).mul(lip).mul(near).mul(0.55));
  const grit = floor(spot.mul(5));
  const grain = hash(int(grit.x).add(int(grit.y).mul(877)).add(int(grit.z).mul(769 * 877))).sub(0.5).mul(smoothstep(0.1, 0.03, pixel));

  const paint = mix(mix(before.rgb, after.rgb, eased), cover.rgb, covered);
  const own = paint
    .mul(r2.sub(0.5).mul(0.15).add(1))
    .mul(float(1).sub(joint.mul(near).mul(0.16)))
    .mul(grain.mul(0.1).add(1));
  // Sotto le gronde e sotto l'isola arriva da sotto la luce che le nuvole rimandano: non diventano nere.
  // Dentro una chioma la luce filtra dai fiori: il buio è più chiaro che sotto un tetto.
  const shelter = mix(mix(u.indoors, 0.66, is(TRAIT.leaf)), 0.86, max(normalLocal.y.negate(), 0));
  const occlusion = clamp(float(1).sub(contact.mul(0.62)), 0, 1).mul(mix(shelter, 1, baked.b));
  const albedo = own.mul(mix(0.62, 1, float(1).sub(contact)));

  // ---------------------------------------------------------------- luce propria
  // Le lanterne si accendono una dopo l'altra, dal prato alla guglia.
  const order = baked.g.div(max(baked.r, 0.004));
  const lit = clamp(u.lamps.mul(1.2).sub(order).mul(9), 0, 1).mul(u.lamps).mul(u.lampPower);
  const isCave = step(y, CAVE);
  // Chi fa luce non prende addosso anche la propria: diventerebbe bianco.
  const isSource = max(is(TRAIT.crystal), max(is(TRAIT.lamp), is(TRAIT.pane)));
  const lamplight = mix(vec3(1, 0.47, 0.15).mul(lit).mul(3), vec3(0.2, 0.86, 0.92).mul(u.dark.mul(2.6).add(0.3)), isCave).mul(baked.r).mul(isSource.mul(-0.8).add(1));
  const flicker = sin(time.mul(7).add(r1.mul(40))).mul(0.12).add(0.95);
  // La carta delle finestre scalda la luce che ci passa.
  const paper = vec3(1, 0.8, 0.52).mul(is(TRAIT.pane).mul(lit).mul(1.35));
  const shine = paper.add(is(TRAIT.lamp).mul(lit).mul(2.6)).add(is(TRAIT.ember).mul(flicker).mul(2.6));
  const pulse = sin(time.mul(0.9).add(r1.mul(6.28))).mul(0.18).add(0.82);
  const crystal = is(TRAIT.crystal).mul(pulse).mul(u.dark.mul(0.75).add(0.42));

  const view = normalize(cameraPosition.sub(positionWorld));
  const grazing = pow(float(1).sub(clamp(dot(view, normalWorld), 0, 1)), 3);
  const mirrored = sky.airAt(reflect(view.negate(), normalWorld) as unknown as Vec3Node).mul(mix(0.45, 1, baked.b));
  const isGlazed = is(TRAIT.glazed).mul(float(1).sub(covered));
  const isGold = is(TRAIT.gold).mul(float(1).sub(covered));
  // Di fronte lacca e tegole riflettono pochissimo: un velo di cielo in più e in ombra il rosso diventa rosa spento.
  const reflection = mirrored.mul(isGlazed.mul(grazing.mul(0.66).add(0.025))).add(own.mul(mirrored).mul(isGold).mul(1.15));
  // Le foglie sottili contro luce si accendono da dietro.
  const through = pow(max(dot(view.negate(), s.star), 0), 3).mul(0.9).add(0.12);
  const backlit = own.mul(s.sun).mul(s.power).mul(through).mul(is(TRAIT.leaf)).mul(baked.b.mul(0.8).add(0.2)).mul(0.34);

  // ---------------------------------------------------------------- il taglio e il blocco sotto il dito
  const ghost = flag(MARK.buried).mul(u.xray);
  /**
   * Nel taglio i cubi che il giardino non disegna restano cavi: si vedono gli spigoli dei primi, e in trasparenza quelli dietro, piano dopo
   * piano. Ognuno ha il colore che avrebbe il cubo, e i cristalli sepolti fanno luce; un'onda lenta li ripassa da fuori a dentro.
   */
  const lattice = Fn(() => {
    const sum = vec3(0).toVar();
    If(ghost.greaterThan(0.004), () => {
      const facing = dot(into, normalLocal.negate());
      // Quanto ci si sposta di lato scendendo di un cubo.
      const slope = into.div(max(facing, 0.12));
      Loop(LAYERS, ({ i }) => {
        const n = float(i);
        const at = spot.add(slope.mul(n)) as unknown as Vec3Node;
        const edge = abs(fract(at).sub(0.5)).mul(inFace);
        const line = max(max(edge.x, edge.y), edge.z);
        const width = max(pixel.mul(n.mul(0.35).add(1.5)), 0.045);
        const kind = idAt(floor(at) as unknown as Vec3Node);
        const { rgb, a } = paintOf(kind, u.to as unknown as FloatNode, float(2) as unknown as FloatNode);
        const isGem = step(abs(a.mul(255 / 16).sub(TRAIT.crystal)), 0.5);
        const outer = smoothstep(0.1, 0.92, vec2(at.x.add(volume.ox).div(66), at.z.add(volume.oz).div(60)).length());
        const scan = pow(sin(time.mul(0.7).add(outer.mul(7)).sub(n.mul(0.5))).mul(0.5).add(0.5), 8);
        const ink = mix(rgb.mul(1.6), vec3(0.2, 0.62, 0.8), max(u.outlined.mul(0.8), scan.mul(0.22)));
        const glow = outer.mul(0.7).add(0.3).add(scan.mul(0.4)).mul(u.outlined.mul(0.5).add(0.7));
        // Da lontano una riga non può essere più stretta di un pixel: diventa più larga e altrettanto più fioca.
        const drawn = smoothstep(float(0.5).sub(width), 0.5, line).mul(min(float(0.085).div(width), 1)).mul(glow).add(isGem.mul(0.5));
        sum.addAssign(ink.mul(isGem.mul(1.4).add(1)).mul(drawn).mul(step(0.5, kind)).mul(pow(0.62, n)));
      });
      // Di striscio le righe si accavallano e farebbero una parete bianca.
      sum.mulAssign(smoothstep(0, 0.7, facing).mul(0.6).add(0.4));
    });
    return sum;
  });
  const inBlock = (from: Vec3Node): FloatNode => {
    const off = abs(cell.sub(from).sub((BLOCK - 1) / 2));
    return step(max(max(off.x, off.y), off.z), BLOCK / 2) as unknown as FloatNode;
  };
  const isPointed = inBlock(u.pointed.xyz as unknown as Vec3Node).mul(u.pointed.w);
  const hover = (userData('hover', 'float') as unknown as FloatNode).clamp(0, 1);
  // Il sole e la luna sono pezzi dell'oggetto come gli altri, ma fanno luce da soli: 1 e 2 al posto di zero. Meno uno è il blocco saltato fuori.
  const star = userData('star', 'float') as unknown as FloatNode;
  const isGone = inBlock(u.hole.xyz as unknown as Vec3Node).mul(step(0.5, u.hole.w)).mul(step(-0.5, star));
  const isStar = step(0.5, star);
  const [dx, dz] = [abs(cell.x.add(volume.ox + 0.5).sub(u.chosen.y)), abs(cell.z.add(volume.oz + 0.5).sub(u.chosen.z))];
  const isBuilt = step(max(dx, dz), u.chosen.w).mul(step(LAWN, y)).mul(float(1).sub(is(TRAIT.leaf)));
  const isChosen = mix(isBuilt, step(abs(id.sub(u.chosen.x)), 0.5), step(0.5, u.chosen.x));
  const veil = float(1).sub(u.choice.mul(DIMMED).mul(float(1).sub(isChosen)));
  const starlit = mix(vec3(1, 0.72, 0.3).mul(u.sunGlow), vec3(0.78, 0.85, 1).mul(u.moonGlow), step(1.5, star))
    .mul(r1.mul(0.22).add(0.86))
    .mul(normalWorld.y.mul(0.16).add(0.92))
    .mul(float(1).sub(joint.mul(near).mul(0.2)));

  const solid = keep(new THREE.MeshStandardNodeMaterial({ metalness: 0 }));
  solid.positionNode = swollen as unknown as Vec3Node;
  // L'ombra si legge dove il cubo sta da fermo: una chioma scossa se la porterebbe addosso da sola, e diventerebbe nera.
  solid.receivedShadowPositionNode = varying(modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz) as unknown as Vec3Node;
  solid.normalNode = transformNormalToView(normalize(bevel) as unknown as Vec3Node) as unknown as Vec3Node;
  solid.colorNode = vec4(mix(albedo.mul(veil), own.mul(0.08).add(vec3(0.006, 0.009, 0.022)), ghost).mul(float(1).sub(isStar)), 1);
  solid.roughnessNode = select(trait.equal(TRAIT.gold), 0.34, select(trait.equal(TRAIT.glazed), 0.42, 0.88)) as unknown as FloatNode;
  solid.metalnessNode = isGold.mul(0.8) as unknown as FloatNode;
  solid.aoNode = occlusion as unknown as FloatNode;
  solid.maskNode = isGone.lessThan(0.5) as unknown as typeof solid.maskNode;
  const glowing = albedo
    .mul(lamplight)
    .add(own.mul(shine.add(crystal)))
    .add(reflection)
    .add(backlit)
    .mul(veil)
    .add(own.mul(max(max(hover.mul(0.45), isPointed.mul(0.34)), isChosen.mul(u.choice).mul(0.5))));
  const contour = lattice();
  solid.emissiveNode = mix(mix(glowing, contour, ghost), starlit.mul(hover.mul(0.5).add(1)), isStar) as unknown as Vec3Node;

  /** Luce ferma in un punto, in cubi: lanterne, ordine d'accensione, cielo, petali. */
  const bakedAt = (at: Vec3Node): Vec4Node => {
    const uvw = at.sub(vec3(volume.ox, volume.oy, volume.oz)).div(vec3(sx, sy, sz));
    return texture3D(still, vec3(uvw.x, uvw.z, uvw.y)) as unknown as Vec4Node;
  };
  /** Quanto è pieno attorno a un punto, sfumato: 0 = aria. */
  const fullnessAt = (at: Vec3Node): FloatNode => {
    const uvw = at.sub(vec3(volume.ox, volume.oy, volume.oz)).div(vec3(sx, sy, sz));
    return texture3D(ids, vec3(uvw.x, uvw.z, uvw.y)).g as unknown as FloatNode;
  };
  /** La luce delle lanterne che arriva in un punto, già accese quelle che devono. */
  const lampAt = (at: Vec3Node): Vec3Node => {
    const here = bakedAt(at);
    const on = clamp(u.lamps.mul(1.2).sub(here.g.div(max(here.r, 0.004))).mul(9), 0, 1).mul(u.lamps).mul(u.lampPower);
    return vec3(1, 0.47, 0.15).mul(on).mul(3).mul(here.r) as unknown as Vec3Node;
  };
  /** Il colore di un tipo di cubo adesso, con la stagione che passa: `chance` 0-1 sceglie la tinta. */
  const tintOf = (kind: number, chance: FloatNode): Vec3Node => {
    const row = floor(chance.mul(7.99)) as unknown as FloatNode;
    const turned = smoothstep(0.3, 1.9, u.sweep);
    return mix(
      paintOf(float(kind) as unknown as FloatNode, u.from as unknown as FloatNode, row).rgb,
      paintOf(float(kind) as unknown as FloatNode, u.to as unknown as FloatNode, row).rgb,
      turned,
    ) as unknown as Vec3Node;
  };

  /** Quanto si scurisce ciò che non passa da questa materia, quando la scheda indica altro: `kinds` sono i tipi di cubo che rappresenta. */
  const veilOf = (...kinds: number[]): FloatNode => {
    let is: FloatNode = float(0) as unknown as FloatNode;
    for (const kind of kinds) is = max(is, step(abs(u.chosen.x.sub(kind)), 0.5)) as unknown as FloatNode;
    return float(1).sub(u.choice.mul(DIMMED).mul(float(1).sub(is))) as unknown as FloatNode;
  };

  return { solid, u, bakedAt, fullnessAt, lampAt, tintOf, veilOf };
}

export type Matter = ReturnType<typeof createMatter>;
