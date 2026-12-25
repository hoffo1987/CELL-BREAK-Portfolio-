import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, floor, fract, hash, instanceIndex, length, max, mix, normalLocal, positionLocal, positionWorld, sin, smoothstep, step, texture, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import { statoLuna, TAGLIO } from '../../worlds/fog/luna';
import type { FloatNode, Vec2Node, Vec3Node } from '../celPipeline';
import { type SlotName, slotIndex } from '../palette';
import { clamp, random, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext, SetLamp } from './types';

/**
 * BEYOND THE FOG, "Il villaggio che ti guarda": una strada di notte tra case a cubi, dentro la nebbia lavanda.
 * Nel buio tra una casa e l'altra ci sono occhi che seguono il puntatore; sul sentiero tre amici uguali, uno copiato male;
 * in fondo, più alta dei pini, una presenza che c'è soltanto quando stai fermo. Se la luna perde un anello si crepa il cielo.
 */

type Vec3 = readonly [number, number, number];
/** Misure in blocchi: centro in x e z, base in y. */
type Cell = readonly [x: number, y: number, z: number, w: number, h: number, d: number];
type Put = (slot: SlotName, cell: Cell, style?: SetPlacement) => void;

const GROUND = -2.2;
/** Lato di un blocco nel piano vicino. */
const B = 0.5;
/** Un "pixel" della pelle degli amici: la figura è alta 32. */
const P = 0.0295;

// ------------------------------------------------------------------ cubi al chiaro di luna

/**
 * Qui la luce viene dalla luna, in mezzo alla strada, ma la vernice conosce solo quella del sito. Si piegano le normali dei
 * cubi: i fianchi, che da qui si vedono solo verso la strada, sono in luce; le facciate restano a mezza tinta.
 * Nell'ordine delle facce di BoxGeometry: +x, -x, +y, -y, +z, -z.
 */
const MOONLIT: readonly Vec3[] = [[-0.66, 0.75, 0], [-0.66, 0.75, 0], [0, 1, 0], [0, -1, 0], [0.25, -0.3, 0.92], [0, 0, -1]];
/** Per ciò che deve restare buio: niente luce piena, che sulle tinte scure lascia setole bianche. */
const DIM: readonly Vec3[] = [[0.35, 0.93, 0], [-0.1, 0.4, 0], [0.4, 0.9, 0], [0, -1, 0], [0.5, -0.55, 0.67], [0, 0, -1]];
/** Davanti c'è una lanterna: valgono le normali vere. */
const LAMPLIT = null;

/** Muratore: posa blocchi in un pezzo a partire da un angolo di mondo. */
function mason(piece: SetPiece, b: number, [ox, oy, oz]: Vec3 = [0, 0, 0], light: readonly Vec3[] | null = MOONLIT): Put {
  return (slot, [x, y, z, w, h, d], style = {}) => {
    const geometry = new THREE.BoxGeometry(w * b, h * b, d * b);
    const normal = geometry.getAttribute('normal');
    for (let i = 0; light && i < normal.count; i++) {
      const face = light[Math.floor(i / 4)]!;
      normal.setXYZ(i, face[0], face[1], face[2]);
    }
    piece.add(geometry, slot, { ...style, at: [ox + x * b, oy + (y + h / 2) * b, oz + z * b] });
  };
}

const ease = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ sentiero

/** Il sentiero si divide: a sinistra verso gli amici, a destra verso la porta. `s` è la distanza verso il fondo. */
const LEFT_PATH = (s: number): number => 0.5 - 2.8 * ease(-1.6, 3, s) + 2.9 * ease(4.6, 12, s);
const RIGHT_PATH = (s: number): number => 0.5 + 3.1 * ease(-0.6, 5, s);
const PACE = 0.42;

// ------------------------------------------------------------------ cielo che si rompe

/** Lato di un blocco di cielo: 1 = metà altezza dello schermo. */
const SKY_BLOCK = 0.07;
/** Metà altezza dello schermo alla distanza dello sfondo: la stessa misura usata da `kit.sky`. */
const SKY_HALF = 38.1 * Math.tan((19 * Math.PI) / 180);
/** Centro della luna, nelle stesse unità. */
const MOON = { x: 0.045, y: 0.02 } as const;
const TORN = { width: 64, height: 24, left: 32, below: 4 } as const;
const RINGS = 7;
/** Verso dove si apre ogni crepa, in gradi. Per prime le direzioni che si vedono sopra il titolo. */
const BEARINGS = [57, 122, 88, 26, 154, 40, 138] as const;

/**
 * Le ferite del cielo, disegnate una volta: ogni punto è un blocco. Rosso = a quale anello cade, verde = la cicatrice
 * del taglio, dal centro verso fuori. 255 = mai.
 */
function wounds(): THREE.DataTexture {
  const { width, height, left, below } = TORN;
  const data = new Uint8Array(width * height * 4).fill(255);
  const rnd = random(77);
  const open = (x: number, y: number, when: number, channel: number): void => {
    const i = Math.floor(x / SKY_BLOCK) + left;
    const j = Math.floor(y / SKY_BLOCK) + below;
    if (i < 1 || j < 1 || i >= width - 1 || j >= height - 1) return;
    const at = (j * width + i) * 4 + channel;
    data[at] = Math.min(data[at]!, Math.round(clamp(when, 0, 0.98) * 250));
  };
  const walk = (angle: number, from: number, to: number, ring: number, start: number, branches: number): void => {
    let x = MOON.x + Math.cos(angle) * from;
    let y = MOON.y + Math.sin(angle) * from;
    let heading = angle;
    for (let r = from; r < to; r += SKY_BLOCK * 0.5) {
      const along = start + (1 - start) * ((r - from) / (to - from));
      const when = (ring + 0.1 + along * 0.85) / RINGS;
      open(x, y, when, 0);
      if (r < from + (to - from) * 0.45) open(x + SKY_BLOCK, y, when + 0.02, 0);
      heading += rnd(-0.75, 0.75) + (angle - heading) * 0.35;
      x += Math.cos(heading) * SKY_BLOCK * 0.62;
      y += Math.sin(heading) * SKY_BLOCK * 0.62;
      if (branches > 0 && rnd() < 0.09) walk(angle + (rnd() < 0.5 ? -0.8 : 0.8), r, Math.min(to, r + 0.42), ring, along, branches - 1);
    }
  };
  BEARINGS.forEach((degrees, ring) => walk((degrees * Math.PI) / 180, 0.78, 2, ring, 0, 2));
  for (let r = 0.6; r < 2; r += SKY_BLOCK * 0.25) open(MOON.x + Math.cos(TAGLIO) * r, MOON.y + Math.sin(TAGLIO) * r, (r - 0.6) / 1.4, 1);
  const map = new THREE.DataTexture(data, width, height);
  map.needsUpdate = true;
  return map;
}

// ------------------------------------------------------------------ cartello

/** Lettere a blocchi, 5 righe di 4 bit: solo quelle che servono. */
const LETTERS: Readonly<Record<string, readonly [rows: string, width: number]>> = {
  A: ['69F99', 4], D: ['E999E', 4], E: ['F8E8F', 4], F: ['F8E88', 4], G: ['78B97', 4], I: ['88888', 1], N: ['9DB99', 4], O: ['69996', 4], R: ['E9EA9', 4], T: ['E4444', 3], U: ['99996', 4],
};
const BOARD = { width: 36, height: 25 } as const;

/** I due versi del cartello, uno accanto all'altro. Chi legge davanti e chi legge dietro non leggono la stessa cosa. */
function sayings(): THREE.DataTexture {
  const { width, height } = BOARD;
  const data = new Uint8Array(width * 2 * height * 4);
  const dot = (x: number, y: number): void => {
    if (x >= 0 && x < width * 2 && y >= 0 && y < height) data[((height - 1 - y) * width * 2 + x) * 4] = 255;
  };
  const write = (text: string, row: number, from: number, extra = 0): void => {
    const size = (letter: string): number => (letter === ' ' ? 2 : LETTERS[letter]![1] + 1);
    let x = from + Math.round((width - ([...text].reduce((sum, letter) => sum + size(letter), 0) + extra - 1)) / 2);
    for (const letter of text) {
      const glyph = LETTERS[letter];
      for (let y = 0; glyph && y < 5; y++) for (let k = 0; k < glyph[1]; k++) if (parseInt(glyph[0][y]!, 16) & (8 >> k)) dot(x + k, 3 + row * 7 + y);
      x += size(letter);
    }
    // Il nome dell'amico è stato grattato via.
    for (let k = 1; k < extra; k++) for (let y = 0; y < 5; y++) if ((k * 7 + y * 5 + ((k * y) % 3)) % 6 !== 0) dot(x + k, 3 + row * 7 + y);
  };
  write('NON', 0, 0);
  write('FIDARTI', 1, 0);
  write('DI', 2, 0, 17);
  write('GUARDA', 0, width);
  write('DIETRO', 1, width);
  write('DI TE', 2, width);
  const map = new THREE.DataTexture(data, width * 2, height);
  map.needsUpdate = true;
  return map;
}

// ------------------------------------------------------------------ occhi

/** Coppie d'occhi nel buio: posto nel mondo e misura. Le prime stanno vicino alla lanterna, dove si guarda di più. */
const SPOTS: readonly (readonly [x: number, y: number, z: number, size: number])[] = [
  [-3.5, -0.62, -6.6, 0.17],
  [-3.02, -1.1, -6.6, 0.13],
  [4.27, -0.14, -5.7, 0.13],
  [-3.66, -1.24, -6.6, 0.11],
  [2.92, -0.72, -7, 0.14],
  [6.75, -1.12, -6.4, 0.16],
  [-3.3, 0.35, -6.6, 0.14],
  [-7.7, -0.3, -4.7, 0.18],
  [5.5, 1.2, -9.4, 0.17],
  [2.95, -1.42, -7, 0.1],
  [-5.2, 1.9, -9.2, 0.16],
  [7.6, 0.5, -4.7, 0.18],
  [-8.4, 1.9, -4.7, 0.16],
  [8.5, 2, -4.7, 0.15],
  [6.4, 2.9, -9.4, 0.15],
  [-6.6, 3.1, -9.4, 0.15],
  [-9.2, 0.5, -9.4, 0.17],
  [9.6, 0.1, -9.4, 0.17],
];
/** Quante coppie sono aperte di solito, e quante quando si spegne la lanterna. */
const WATCHING = 7;
const ALARM = 10;

/** Due occhi quadrati: `aPart` 0 = bianco, 1 = pupilla, 2 = riflesso; `aSide` = da che parte sta l'occhio. */
function pairOfEyes(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (const [part, size, x, y] of [[0, 1, 0, 0], [1, 0.52, 0, 0], [2, 0.18, -0.12, 0.13]] as const) {
      const quad = new THREE.PlaneGeometry(size, size).translate(x, y, part * 0.012);
      const { count } = quad.getAttribute('position');
      quad.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(count).fill(part), 1));
      quad.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(count).fill(side), 1));
      parts.push(quad);
    }
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/** Copie tutte uguali, tenute ferme: le muove lo shader. */
function crowd(geometry: THREE.BufferGeometry, material: THREE.Material, count: number): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const still = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  return mesh;
}

export function create({ kit, rig, materials, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(31);
  const moon = statoLuna(rig.root);
  /** Velocità di ciò che scorre da solo. */
  const flow = reducedMotion ? 0 : 1;
  /** 0 = nebbia lavanda, 1 = il cielo è appena stato rotto e la luce è rossa. */
  const heat = uniform(0);
  const redden = (color: Vec3Node, slot: SlotName, tone: number, amount: number): Vec3Node => mix(color, kit.tone(slot, tone), heat.mul(amount)) as unknown as Vec3Node;

  // ---------------------------------------------------------------- cielo a blocchi: la luna fa alone nella nebbia
  /** Quanto cielo è caduto, 0-1: un settimo per anello. */
  const torn = uniform(0);
  /** La cicatrice d'argento del taglio, 0-1. */
  const scar = uniform(0);
  const woundMap = wounds();
  const skyCell = (at: Vec2Node): Vec2Node => floor(at.div(SKY_BLOCK)).add(0.5) as unknown as Vec2Node;
  const reachOf = (cell: Vec2Node): FloatNode =>
    length(cell.mul(SKY_BLOCK).sub(vec2(MOON.x, MOON.y)).mul(vec2(0.92, 1))).add(kit.grain(cell.mul(SKY_BLOCK * 0.9) as unknown as Vec2Node).r.sub(0.5).mul(0.2)) as unknown as FloatNode;
  const woundAt = (cell: Vec2Node): Vec2Node => {
    const wound = texture(woundMap, cell.add(vec2(TORN.left, TORN.below)).div(vec2(TORN.width, TORN.height)));
    return vec2(step(wound.r, torn), step(wound.g, scar)) as unknown as Vec2Node;
  };
  const HALOS = [[1.66, -0.7, 0.7], [1.34, -0.5, 0.75], [1.08, -0.3, 0.8], [0.86, -0.06, 0.85]] as const;
  const sky = kit.sky({
    stops: [
      { at: -1, slot: 'accent', tone: 0 },
      { at: 0.1, slot: 'accent', tone: -0.4 },
      { at: 0.4, slot: 'accent', tone: -0.78 },
      { at: 0.95, slot: 'accent', tone: -0.95 },
    ],
    rough: 0.05,
    soft: 0.22,
    over: (at, color) => {
      const cell = skyCell(at).toVar() as unknown as Vec2Node;
      const reach = reachOf(cell).toVar();
      const wound = woundAt(cell).toVar();
      let lit = redden(color, 'tint2', 0, 0.6);
      for (const [radius, tone, amount] of HALOS) {
        lit = mix(lit, redden(kit.tone('accent', tone), 'secondary', tone - 0.1, 0.72), step(reach, radius).mul(amount)) as unknown as Vec3Node;
      }
      const mosaic = hash(cell.x.add(cell.y.mul(131)).add(90000)).mul(0.08).add(0.96);
      // Oltre il cielo c'è il rosso; quando si raffredda resta un buco scuro.
      const beyond = mix(kit.tone('tint2', -0.25), kit.tone('signal', 0.12), heat);
      const broken = mix(lit.mul(mosaic), beyond, wound.x);
      return mix(broken, kit.tone('steel', 0.45), wound.y) as unknown as Vec3Node;
    },
  });
  {
    // Le ferite hanno un segno proprio: si leggono anche fuori dal taglio della pagina, a gesso.
    const wound = woundAt(skyCell(positionLocal.xy.div(SKY_HALF) as unknown as Vec2Node));
    (sky.material as THREE.MeshBasicNodeMaterial).mrtNode = materials.layer('set', wound.x.mul(5).add(wound.y.mul(8)).add(199) as unknown as FloatNode);
  }

  // ---------------------------------------------------------------- terreno: erba, sentiero e impronte
  const TILE = 0.25;
  /** Dove è arrivato chi cammina senza farsi vedere: dalla porta verso chi guarda. */
  const walker = uniform(20);
  kit.ground(GROUND, 'accent', {
    tone: -0.72,
    pattern: (at, base) => {
      const p = vec2(at.x, at.y.add(24)).toVar();
      const id = floor(p.div(TILE)).toVar();
      const c = id.add(0.5).mul(TILE).toVar();
      const speck = hash(id.x.add(id.y.mul(131)).add(40000)).toVar();
      const big = hash(floor(c.x.div(B)).add(floor(c.y.div(B)).mul(71)).add(9000));
      const s = c.y;
      // Lontano i blocchi si schiacciano in strisce: lì il terreno si calma.
      const near = smoothstep(9, 1, s).toVar();
      const left = float(0.5).sub(smoothstep(-1.6, 3, s).mul(2.8)).add(smoothstep(4.6, 12, s).mul(2.9));
      const right = float(0.5).add(smoothstep(-0.6, 5, s).mul(3.1));
      const ragged = speck.sub(0.5).mul(0.5);
      const onLeft = step(c.x.sub(left).abs().add(ragged), 0.95);
      const onRight = step(c.x.sub(right).abs().add(ragged), 0.66).mul(step(s, 6));
      const path = max(onLeft, onRight);
      const grass = base.mul(speck.sub(0.5).mul(0.36).add(big.sub(0.5).mul(0.34)).mul(near).add(1));
      const gravel = kit.tone('tint1', -0.42).mul(speck.sub(0.5).mul(near).mul(0.4).add(0.94));
      // Impronte di cenere: un passo per volta, le più vecchie si perdono.
      const pace = floor(p.y.div(PACE)).toVar();
      const middle = pace.add(0.5).mul(PACE).toVar();
      const foot = fract(pace.mul(0.5)).mul(4).sub(1);
      const lane = float(0.5).add(smoothstep(-0.6, 5, middle).mul(3.1)).add(foot.mul(0.15));
      const print = step(p.x.sub(lane).abs(), 0.075).mul(step(p.y.sub(middle).abs(), 0.14)).mul(step(walker, middle)).mul(float(1).sub(smoothstep(2, 5, middle.sub(walker))));
      const trodden = mix(mix(grass, gravel, path), kit.tone('body', -0.3), print.mul(0.8));
      // In mezzo alla strada arriva la luna; davanti, sotto chi guarda, è buio.
      const glow = smoothstep(9.5, 1.5, length(c.sub(vec2(0, 7.5)).mul(vec2(1.25, 0.6))));
      const dusk = smoothstep(-3.6, 1.8, s).mul(0.5).add(0.5);
      return redden(trodden.mul(glow.mul(0.6).add(1)).mul(dusk) as unknown as Vec3Node, 'secondary', -0.35, 0.3);
    },
  });

  // ---------------------------------------------------------------- pini a cubi
  /** Un palco è a filo e non ha linee dentro: si stacca solo da quello sotto. I blocchi appesi alle punte fanno pendere i rami. */
  const pine = (piece: SetPiece, at: Vec3, b: number, tiers: number, slot: SlotName, tone: number, light = MOONLIT): void => {
    const put = mason(piece, b, at, light);
    const leaf = kit.nextSeed();
    put('rubber', [0, 0, 0, 1, 3, 1], { tone: -0.1 });
    let y = 2 + tiers * 3;
    put(slot, [0, y, 0, 0.8, 1.7, 0.8], { outline: leaf, tone: tone + 0.05 });
    for (let t = 0; t < tiers; t++) {
      const shift = rnd(-0.2, 0.2);
      const deep = 2 + t * 0.5;
      for (let layer = 0; layer < 3; layer++) {
        const half = 0.62 + t * 0.4 + layer * 0.52;
        y -= 1;
        put(slot, [shift, y, 0, half * 2, 1, deep], { outline: leaf, tone: tone + (layer - 1) * 0.05 });
        if (layer < 2) continue;
        for (const side of [-1, 1]) {
          if (rnd() < 0.8) put(slot, [shift + side * (half - 0.45), y - 0.7, 0, 0.9, 0.8, deep * 0.8], { outline: leaf, tone: tone + 0.05 });
        }
      }
    }
  };

  const far = kit.piece('bosco-fondo', { at: [0, GROUND, -20], entrance: 'back', loose: 0.1 });
  for (const [x, z, b, tiers] of [[-15.6, -2, 0.46, 6], [-13, 0, 0.44, 7], [-10.8, -2, 0.42, 5], [-8.6, 0, 0.4, 6], [-6.6, -2, 0.36, 5], [-4.9, -3, 0.32, 5], [5.6, -3, 0.32, 5], [7.4, -1, 0.38, 5], [9.2, -2, 0.42, 5], [11.4, 0, 0.44, 7], [14, -2, 0.44, 6], [16.4, 0, 0.44, 6]] as const) {
    pine(far, [x, 0, z], b, tiers, 'accent', -0.62);
  }
  const mid = kit.piece('bosco-mezzo', { at: [0, GROUND, -10.5], entrance: 'rise', delay: 0.12, loose: 0.3 });
  for (const [x, z, b, tiers] of [[-11.4, 0, 0.36, 7], [-9.3, -1.4, 0.34, 6], [-7.3, -0.4, 0.34, 7], [-5.4, -1.8, 0.31, 6], [-4, 0.4, 0.3, 7], [4.9, -0.6, 0.3, 6], [6.3, 0.3, 0.34, 7], [8.2, -1.4, 0.32, 6], [10.2, 0, 0.36, 7], [12.4, -0.8, 0.34, 6]] as const) {
    pine(mid, [x, 0, z], b, tiers, 'accent', -0.84);
  }
  // Il buio in cui stanno gli occhi: due abeti scuri accanto alle case.
  const thicket = kit.piece('macchia', { at: [0, GROUND, -7.6], entrance: 'rise', delay: 0.18, loose: 0.4 });
  pine(thicket, [-3.6, -0.35, 0], 0.29, 6, 'body', -0.45, DIM);
  pine(thicket, [3.2, -0.35, -0.6], 0.25, 5, 'body', -0.45, DIM);
  for (const side of [-1, 1]) {
    const wing = kit.piece(side < 0 ? 'quinta-sinistra' : 'quinta-destra', { at: [side * 9.2, GROUND, -5.8], entrance: side < 0 ? 'left' : 'right', delay: 0.1, loose: 0.3 });
    pine(wing, [0, 0, 0], 0.4, 7, 'body', -0.35, DIM);
    pine(wing, [side * 2.4, 0, 1.2], 0.42, 7, 'body', -0.6, DIM);
  }

  // ---------------------------------------------------------------- case
  /** Finestra accesa: due quadrati di luce uno nell'altro, telaio, davanzale e architrave. */
  const lattice = (put: Put, x: number, y: number, z: number, size = 1): void => {
    put('copper', [x, y, z, size, size, 0.06], { glow: 1, tone: 0.05 });
    put('cream', [x - size * 0.04, y + size * 0.16, z + 0.02, size * 0.56, size * 0.6, 0.06], { glow: 1 });
    put('rubber', [x, y, z + 0.06, 0.12, size, 0.06]);
    put('rubber', [x, y + size * 0.44, z + 0.06, size, 0.12, 0.06]);
    for (const side of [-1, 1]) put('rubber', [x + side * (size / 2 + 0.06), y - 0.1, z + 0.05, 0.16, size + 0.2, 0.2], { tone: 0.1 });
    put('rubber', [x, y - 0.16, z + 0.08, size + 0.5, 0.16, 0.34], { tone: 0.12 });
    put('rubber', [x, y + size, z + 0.06, size + 0.3, 0.16, 0.24], { tone: 0.1 });
  };
  /** Muro di assi: ogni corso ha la sua linea, i blocchi dentro cambiano solo di tono. */
  const planks = (put: Put, slot: SlotName, tone: number, x: number, y: number, z: number, w: number, h: number, d: number): void => {
    for (let k = 0; k < h * 2 - 0.01; k++) {
      const seed = kit.nextSeed();
      for (let from = -w / 2; from < w / 2 - 0.01; ) {
        const size = Math.min(w / 2 - from, 1 + Math.floor(rnd(0, 2)));
        put(slot, [x + from + size / 2, y + k * 0.5, z - d / 2, size, 0.5, d], { outline: seed, tone: tone + rnd(-0.07, 0.07) });
        from += size;
      }
    }
  };
  /** Coppi a gradini: due rossi scuri mescolati. */
  const tile = (put: Put, cell: Cell, outline: number): void => put(rnd() < 0.3 ? 'tint2' : 'board', cell, { outline, tone: rnd(-0.62, -0.3) });

  const long = kit.piece('casa-lunga', { at: [-6.75, GROUND, -7.4], rot: [0, -0.1, 0.012], entrance: 'fold', delay: 0.16, loose: 0.4 });
  {
    const put = mason(long, B);
    planks(put, 'accent', -0.74, 0, 0.5, 0, 7, 2.2, 5);
    for (let i = 0; i < 8; i++) put('tint3', [-3.1 + i * 0.88, 0, 0.1, 0.88, 0.6, 0.5], { tone: rnd(-0.4, 0) });
    for (const x of [-3.5, 0.2, 3.5]) put('body', [x, 0, 0.12, 0.62, 2.9, 0.62], { tone: -0.2 });
    put('body', [0, 2.5, 0.16, 7.9, 0.5, 0.6], { tone: -0.1 });
    lattice(put, 2, 1, 0.06);
    lattice(put, -1.7, 1, 0.06);
    for (let k = 0; k < 7; k++) {
      const seed = kit.nextSeed();
      for (let i = 0; i < 9; i++) tile(put, [-4 + i, 2.6 + k * 0.5, 0.75 - k * 0.5, 1, 0.5, 1.2], seed);
    }
    put('tint3', [2.4, 4.5, -2.4, 1.1, 3, 1.1], { tone: -0.3 });
    put('tint3', [2.4, 7.5, -2.4, 1.5, 0.4, 1.5], { tone: -0.2 });
  }

  const cottage = kit.piece('casa-porta', { at: [4.18, GROUND, -6.4], rot: [0, 0.16, -0.016], entrance: 'fold', delay: 0.2, loose: 0.4, tap: 'Bussa alla porta' });
  const hinge = cottage.moving('anta', [-1.6 * B, 0.05 * B, 0.3 * B]);
  const guest = cottage.moving('ospite', [-1.08 * B, 0.03, -0.24]);
  {
    const put = mason(cottage, B);
    // Il muro lascia aperto il vano della porta: dentro è nero.
    planks(put, 'accent', -0.68, 0.75, 0.4, 0, 2.9, 2, 5);
    planks(put, 'accent', -0.68, -1.95, 0.4, 0, 0.5, 2, 5);
    put('rubber', [-1.05, 0, -1.2, 1.4, 2.4, 0.2], { tone: -0.8 });
    put('rubber', [-1.05, 0, -0.5, 1.4, 0.05, 1.4], { tone: -0.6 });
    for (let i = 0; i < 4; i++) put('tint3', [-0.05 + i * 0.7, 0, 0.1, 0.7, 0.5, 0.4], { tone: rnd(-0.4, 0) });
    for (const x of [-2.2, 2.2]) put('body', [x, 0, 0.1, 0.6, 2.7, 0.6], { tone: -0.2 });
    for (const x of [-1.68, -0.42]) put('rubber', [x, 0, 0.16, 0.2, 2.25, 0.4], { tone: 0.1 });
    put('rubber', [-1.05, 2.1, 0.16, 1.46, 0.2, 0.44], { tone: 0.1 });
    put('body', [0, 2.35, 0.14, 5, 0.45, 0.6], { tone: -0.1 });
    for (let k = 0; k < 4; k++) put('accent', [0, 2.8 + k * 0.5, -2.4, 4.4 - k, 0.5, 4.9], { tone: -0.64 + rnd(-0.05, 0.05) });
    for (let k = 0; k < 6; k++) for (const side of [-1, 1]) tile(put, [side * (2.75 - k * 0.5), 2.2 + k * 0.5, -2.1, 1, 0.5, 6.2], kit.nextSeed());
    tile(put, [0, 4.95, -2.1, 1.2, 0.5, 6.4], kit.nextSeed());
    lattice(put, 1, 1, 0.06);
    // Finestrella nel timpano: è buia, ma qualcuno ci guarda fuori.
    put('rubber', [0, 3, 0.1, 1.1, 0.75, 0.1], { tone: -0.4 });
    // Due gradini e una lanterna accanto alla porta.
    put('tint3', [-1.05, 0, 0.72, 1.5, 0.24, 0.8], { tone: -0.1 });
    put('tint3', [-1.05, 0, 1.3, 1.9, 0.12, 0.7], { tone: -0.25 });
    put('rubber', [-0.06, 1.95, 0.24, 0.34, 0.1, 0.34]);
    put('copper', [-0.06, 1.62, 0.24, 0.26, 0.33, 0.26], { glow: 1, tone: 0.25 });
    put('rubber', [-0.06, 1.54, 0.24, 0.34, 0.08, 0.34]);
    const leaf = mason(hinge, B);
    leaf('copper', [0.55, 0, 0, 1.06, 2, 0.16], { tone: -0.7 });
    for (const y of [0.32, 1]) leaf('copper', [0.55, y, 0.05, 0.74, 0.46, 0.14], { tone: -0.78 });
    for (const x of [0.33, 0.77]) leaf('rubber', [x, 1.55, 0.05, 0.28, 0.3, 0.12]);
    leaf('steel', [0.94, 0.86, 0.12, 0.12, 0.16, 0.12], { tone: -0.2 });
  }

  // Staccionate ai due capi del paese: fuori dal dipinto restano poche righe pulite.
  const fence = kit.piece('staccionata', { at: [0, GROUND, 0], entrance: 'rise', delay: 0.26, loose: 0.7 });
  {
    const put = mason(fence, B);
    for (const [from, posts, z] of [[-17.6, 5, -9.6], [11.6, 5, -10.2]] as const) {
      for (let i = 0; i < posts; i++) put('body', [from + i * 2, 0, z, 0.34, 1.25 + (i % 2) * 0.12, 0.34], { tone: -0.1 });
      for (const y of [0.42, 0.88]) put('body', [from + posts - 1, y, z, posts * 2 - 1.2, 0.2, 0.16], { tone: -0.2 });
    }
  }

  // ---------------------------------------------------------------- lampione
  const LAMP = { x: -3, y: -0.98, z: -3, radius: 2.7 } as const;
  const lampAt: [number, number, number] = [LAMP.x, LAMP.y, LAMP.z];
  const lampLight: SetLamp = { at: lampAt, radius: LAMP.radius, slot: 'copper', tone: 0.2 };
  const post = kit.piece('lanterna', { at: [-3.44, GROUND, -3.2], rot: [0, 0, 0.03], entrance: 'drop', delay: 0.4, loose: 0.8, apart: [-0.9, 0, 0], tap: 'Spegni la lanterna' });
  {
    const put = mason(post, B, undefined, LAMPLIT);
    put('tint3', [0, 0, 0, 0.62, 0.5, 0.62], { tone: -0.2 });
    put('body', [0, 0.5, 0, 0.26, 3, 0.26], { tone: -0.2 });
    put('body', [0.42, 3.2, 0, 1.3, 0.22, 0.24], { tone: -0.1 });
    put('body', [0.3, 2.86, 0, 0.2, 0.36, 0.2], { tone: -0.2 });
  }
  const lantern = post.moving('luce', [0.92 * B, 3.2 * B, 0]);
  {
    const put = mason(lantern, B, undefined, LAMPLIT);
    put('rubber', [0, -0.3, 0, 0.08, 0.32, 0.08]);
    put('rubber', [0, -0.42, 0, 0.3, 0.14, 0.3]);
    put('rubber', [0, -0.54, 0, 0.5, 0.14, 0.5]);
    put('copper', [0, -1, 0, 0.4, 0.48, 0.4], { glow: 1, tone: 0.3 });
    put('cream', [0, -0.92, 0.02, 0.2, 0.3, 0.4], { glow: 1, tone: 0.4 });
    put('rubber', [0, -1.12, 0, 0.5, 0.13, 0.5]);
  }
  /** Alone a gradini quadrati, come la luce del gioco. Non si tocca: allargherebbe il bersaglio. */
  const glare = (piece: SetPiece, size: number, slot: SlotName, strength: number, power: FloatNode, place: { at: Vec3; rot?: Vec3 }): THREE.Mesh => {
    const at = uv().sub(0.5).mul(2);
    const reach = max(at.x.abs(), at.y.abs()).mul(0.55).add(length(at).mul(0.45));
    const steps = floor(smoothstep(1, 0.1, reach).mul(4)).div(4);
    const mesh = piece.mesh(new THREE.PlaneGeometry(size, size), kit.veil(kit.tone(slot, 0.1), steps.mul(strength).mul(power) as unknown as FloatNode, { additive: true }), place);
    mesh.raycast = () => {};
    return mesh;
  };
  /** 1 = accesa. */
  const flame = uniform(1);
  glare(lantern, 1.7, 'copper', 0.42, flame as unknown as FloatNode, { at: [0, -0.8 * B, -0.12] });

  // ---------------------------------------------------------------- gli amici, tutti uguali
  /** `isStatue`: tutto in un pezzo solo, per chi sta fermo nel buio. */
  const outfit = (body: SetPiece, { isLong = false, isStatue = false } = {}): { head: SetPiece; arms: readonly [SetPiece, SetPiece] } => {
    const put = mason(body, P, undefined, LAMPLIT);
    const limb = (name: string, at: Vec3): [SetPiece, Put] => {
      const piece = isStatue ? body : body.moving(name, at);
      return [piece, mason(piece, P, isStatue ? at : undefined, LAMPLIT)];
    };
    for (const side of [-1, 1]) {
      put('tint3', [side * 2.02, 1.6, 0, 3.9, 10.4, 4], { tone: -0.35 });
      put('rubber', [side * 2.02, 0, 0.4, 3.9, 2, 5]);
    }
    put('secondary', [0, 12, 0, 8, 12, 4]);
    put('secondary', [0, 12, 0.1, 8.2, 1.4, 4.2], { tone: -0.35 });
    put('tint1', [0, 16.4, 2, 3, 3, 0.3], { tone: 0.2 });
    put('secondary', [0, 15, 2.05, 1.4, 1.4, 0.3]);
    const arm = (side: number): SetPiece => {
      const [piece, down] = limb(side < 0 ? 'braccio-sinistro' : 'braccio-destro', [side * 6 * P, 23 * P, 0]);
      const reach = isLong ? 21 : 11;
      down('secondary', [0, 5 - reach - (isLong ? -6 : 0), 0, 3.8, reach - 4 - (isLong ? 6 : 0), 4], { tone: -0.12 });
      down('cream', [0, -reach, 0, 3.4, isLong ? 11 : 5, 3.6], { tone: -0.16 });
      return piece;
    };
    const [head, face] = limb('testa', [0, 24 * P, 0]);
    face('cream', [0, 0, 0, 8, 8, 8], { tone: -0.1 });
    const hair = kit.nextSeed();
    face('rubber', [0, 6, 0, 8.7, 2.6, 8.7], { outline: hair });
    face('rubber', [0, 1.2, -3.4, 8.7, 5, 1.9], { outline: hair });
    for (const side of [-1, 1]) {
      face('rubber', [side * 3.8, 4, -0.6, 1.1, 2.4, 6], { outline: hair });
      face('chalk', [side * 1.9, 2.9, 4, 2.2, 2.2, 0.3]);
      face('rubber', [side * 1.7, 3, 4.15, 1.2, 1.7, 0.3]);
      face('tint2', [side * 1.5, 1.6, 4, 0.7, 0.7, 0.24]);
    }
    face('tint2', [0, 1.1, 4, 2.6, 0.7, 0.24]);
    return { head, arms: [arm(-1), arm(1)] };
  };
  const friends = [-2.99, -2.51, -2.03].map((x, i) => {
    const isWrong = i === 2;
    const piece = kit.piece(`amico-${i}`, { at: [x, GROUND, -2.6], entrance: 'grow', delay: 0.45 + i * 0.07, loose: 1.3, apart: [-0.9, 0, 0], tap: isWrong ? "Chiama l'amico" : "Saluta l'amico" });
    return {
      piece,
      ...outfit(piece, { isLong: isWrong }),
      isWrong,
      wave: new Spring({ stiffness: 120, damping: 11 }),
      wait: -1,
      hold: 0,
      /** Di quanto è girata la testa: quella sbagliata sta al contrario. */
      turn: new Spring({ stiffness: 700, damping: 34 }, isWrong ? Math.PI : 0),
      /** 1 = in piedi, 0 = non c'è. */
      stand: new Spring({ stiffness: 170, damping: 13 }, 1),
    };
  });
  const wrong = friends[2]!;
  // Il quarto uguale, dietro la porta.
  outfit(guest, { isStatue: true });
  guest.group.visible = false;

  // ---------------------------------------------------------------- cartello e Faro di Stabilità, in primo piano
  const sayingMap = sayings();
  const sign = kit.piece('cartello', { at: [-1.13, GROUND, -0.6], rot: [0, 0.1, -0.05], entrance: 'drop', delay: 0.56, loose: 1.4, apart: [-0.8, 0, 0], tap: 'Gira il cartello' });
  {
    const S = 0.0172;
    const put = mason(sign, S, undefined, LAMPLIT);
    put('copper', [0, 0, 0, 3.4, 12, 3.4], { tone: -0.82 });
    put('copper', [0, 9, 0, BOARD.width + 2, BOARD.height + 1, 3], { tone: -0.62 });
    const faces = [0, 1].map((back) => {
      const face = new THREE.PlaneGeometry(BOARD.width * S, BOARD.height * S);
      const at = face.getAttribute('uv');
      for (let i = 0; i < at.count; i++) at.setX(i, at.getX(i) * 0.5 + back * 0.5);
      return face.translate(0, (9 + (BOARD.height + 1) / 2) * S, 1.62 * S).rotateY(back * Math.PI);
    });
    const ink = texture(sayingMap, uv()).r;
    const board = mix(kit.tone('copper', -0.44), kit.tone('copper', -0.52), step(0.5, fract(uv().y.mul(3.02))));
    sign.mesh(mergeGeometries(faces), kit.custom(mix(redden(board as unknown as Vec3Node, 'secondary', -0.3, 0.4), kit.tone('rubber', -0.4), ink) as unknown as Vec3Node));
    for (const face of faces) face.dispose();
  }
  const beacon = kit.piece('faro', { at: [1.4, GROUND, -0.7], rot: [0, -0.42, 0.02], entrance: 'drop', delay: 0.62, loose: 1.1, apart: [0.9, 0, 0], tap: 'Accendi il Faro' });
  {
    const b = 0.4;
    const put = mason(beacon, b, undefined, LAMPLIT);
    put('accent', [0, 0, 0, 1, 1, 1], { tone: -0.3 });
    // Sfaccettature d'ametista: scaglie appena sporgenti, chiare e scure.
    for (const [u, v, w, h, tone] of [[-0.28, 0.6, 0.34, 0.3, 0.25], [0.2, 0.68, 0.44, 0.22, -0.05], [0.26, 0.16, 0.28, 0.36, 0.1], [-0.18, 0.12, 0.4, 0.26, -0.6]] as const) {
      put('accent', [u, v, 0.5, w, h, 0.06], { tone });
      put('accent', [-0.5, v, -u, 0.06, h, w], { tone: tone + 0.1 });
    }
    put('rubber', [0, 1, 0, 0.5, 0.1, 0.5]);
    put('glass', [0, 1.1, 0, 0.38, 0.4, 0.38], { glow: 1, tone: 0.2 });
    for (const x of [-1, 1]) for (const z of [-1, 1]) put('rubber', [x * 0.2, 1.1, z * 0.2, 0.08, 0.4, 0.08]);
    put('rubber', [0, 1.5, 0, 0.5, 0.1, 0.5]);
    put('rubber', [0, 1.6, 0, 0.24, 0.12, 0.24]);
  }
  /** Quanto è acceso il Faro, 0-1. */
  const calm = uniform(0);
  const pool = glare(beacon, 5.2, 'glass', 0.5, calm as unknown as FloatNode, { at: [0, 0.02, 0], rot: [-Math.PI / 2, 0, 0.42] });

  // ---------------------------------------------------------------- erba
  const grass = kit.piece('erba', { at: [0, GROUND, 0], entrance: 'none', loose: 0.5 });
  {
    const put = mason(grass, 1);
    const blade = kit.nextSeed();
    for (let i = 0, tries = 0; i < 76 && tries < 900; tries++) {
      const s = rnd(-1.7, 6.5);
      const x = rnd(-0.75, 0.75) * (7.1 + s) * 0.86;
      const fromLeft = Math.abs(x - LEFT_PATH(s));
      const fromRight = Math.abs(x - RIGHT_PATH(s));
      if (fromLeft < 1.15 || fromRight < 0.9 || (fromLeft > 2.6 && fromRight > 2.4 && rnd() < 0.7)) continue;
      i++;
      const tone = rnd(-0.75, -0.45);
      for (let k = 0; k < 4; k++) put('accent', [x + (k - 1.5) * 0.055, 0, -s + rnd(-0.05, 0.05), 0.045, rnd(0.08, 0.26), 0.04], { outline: blade, tone, sway: (_x, y) => y * 0.3 });
    }
  }

  // ---------------------------------------------------------------- occhi nel buio
  // L'ultima coppia è un occhio solo, enorme, dietro la porta.
  const PAIRS = SPOTS.length + 1;
  const BEHIND_DOOR = SPOTS.length;
  const doorEye: readonly [number, number, number, number] = [3.6, -1.62, -6.55, 0.38];
  const eyePlace = new THREE.InstancedBufferAttribute(new Float32Array([...SPOTS.flat(), ...doorEye]), 4);
  const eyeState = new THREE.InstancedBufferAttribute(new Float32Array(PAIRS * 4), 4);
  {
    eyeState.setUsage(THREE.DynamicDrawUsage);
    const geometry = pairOfEyes();
    geometry.setAttribute('aEye', eyeState);
    geometry.setAttribute('aPlace', eyePlace);
    const part = attribute<'float'>('aPart', 'float');
    const eye = attribute<'vec4'>('aEye', 'vec4');
    const place = attribute<'vec4'>('aPlace', 'vec4');
    const isPupil = step(0.5, part);
    const x = attribute<'float'>('aSide', 'float').mul(eye.w).add(positionLocal.x).add(isPupil.mul(eye.y).mul(0.24));
    const y = positionLocal.y.add(isPupil.mul(eye.z).mul(0.22)).mul(eye.x);
    const inside = varying(part, 'vEyePart');
    const white = redden(kit.tone('chalk', -0.04), 'secondary', 0.55, 0.5);
    const color = mix(white, mix(kit.tone('rubber', -0.4), white, step(1.5, inside)), step(0.5, inside)) as unknown as Vec3Node;
    const material = kit.custom(color, { airy: false, position: vec3(place.x.add(x.mul(place.w)), place.y.add(y.mul(place.w)), place.z.add(positionLocal.z)) as unknown as Vec3Node });
    material.mrtNode = materials.layer('set', inside.mul(5).add(905) as unknown as FloatNode);
    kit.piece('occhi', { entrance: 'none', loose: 0 }).group.add(crowd(geometry, material, PAIRS));
  }

  // ---------------------------------------------------------------- la presenza
  /** 0 = è solo nebbia. */
  const there = uniform(0);
  /** Dove torna ogni volta che la nebbia si richiude, e quanto è grande: si avvicina. */
  const HAUNTS = [{ x: 5.25, size: 1 }, { x: -3.95, size: 1.06 }, { x: 4.1, size: 1.16 }] as const;
  const figure = kit.piece('presenza', { at: [0, GROUND, -18.4], entrance: 'none', loose: 0 });
  {
    const U = 0.355;
    /** Rettangoli affiancati e mai sovrapposti, in blocchi: x da sinistra, y dal basso. L'ultimo numero dice se è luce. */
    const shape: readonly (readonly [x: number, y: number, w: number, h: number, light: number])[] = [
      [-1.7, 27, 3.4, 3.7, 0], [-0.6, 25.9, 1.2, 1.1, 0],
      [-3.3, 24.7, 6.6, 1.2, 0], [-1.8, 20.5, 3.6, 4.2, 0], [-1.5, 16.5, 3, 4, 0],
      [-3.7, 17, 1.1, 7.7, 0], [-4, 9.4, 1.1, 7.6, 0], [2.6, 17.6, 1.1, 7.1, 0], [2.9, 8.4, 1.1, 9.2, 0],
      [-4.4, 8.4, 1.8, 1, 0], [-4.4, 6, 0.4, 2.4, 0], [-3.7, 5.4, 0.4, 3, 0], [-3, 6.2, 0.4, 2.2, 0],
      [2.6, 7.4, 1.8, 1, 0], [2.6, 5, 0.4, 2.4, 0], [3.3, 4.4, 0.4, 3, 0], [4, 5.4, 0.4, 2, 0],
      [-1.5, 8, 1.1, 8.5, 0], [-1.7, 0, 1.1, 8, 0], [0.4, 8, 1.1, 8.5, 0], [0.6, 0, 1.1, 8, 0],
      // La faccia è quella della luna: due occhi di misura diversa e una bocca verticale.
      [-1.1, 28.9, 0.85, 0.85, 1], [0.45, 29, 0.6, 0.6, 1], [-0.1, 27.4, 0.22, 1.5, 0.55],
    ];
    const quads = shape.map(([x, y, w, h, light]) => {
      const quad = new THREE.PlaneGeometry(w * U, h * U).translate((x + w / 2) * U, (y + h / 2) * U, 0);
      quad.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(4).fill(light), 1));
      return quad;
    });
    const geometry = mergeGeometries(quads);
    for (const quad of quads) quad.dispose();
    const light = varying(attribute<'float'>('aLight', 'float'), 'vLight');
    const mist = kit.grain(positionLocal.xy.mul(0.11).add(vec2(kit.time.mul(0.01 * flow), 0)) as unknown as Vec2Node).r;
    // Si forma e si disfa a macchie, non come una dissolvenza.
    const alpha = smoothstep(0, 0.34, there.mul(1.34).sub(mist)).mul(smoothstep(0, 5, positionLocal.y).mul(0.92));
    const color = mix(redden(kit.tone('accent', -0.96), 'tint2', -0.7, 0.8), kit.tone('chalk'), light) as unknown as Vec3Node;
    figure.mesh(geometry, kit.veil(color, alpha as unknown as FloatNode));
  }

  // ---------------------------------------------------------------- fumo a cubi dal camino
  {
    const PUFFS = 14;
    const id = instanceIndex;
    const life = fract(hash(id.add(20)).mul(0.05).add(float(id).div(PUFFS)).add(kit.time.mul(0.042 * flow)));
    const size = life.mul(0.6).add(0.16).mul(float(1).sub(smoothstep(0.72, 1, life))).mul(smoothstep(0, 0.05, life));
    const drift = life.pow(1.25).mul(6.4).add(sin(life.mul(11).add(hash(id).mul(6))).mul(0.14));
    const top = step(0.5, normalLocal.y).add(step(0.5, normalLocal.x)).min(1);
    const color = redden(mix(kit.tone('tint1', -0.42), kit.tone('tint1', -0.08), top) as unknown as Vec3Node, 'secondary', 0.1, 0.5);
    const position = vec3(positionLocal.x.mul(size).add(drift), positionLocal.y.mul(size).add(life.mul(5.6)), positionLocal.z.mul(size)) as unknown as Vec3Node;
    kit.piece('fumo', { at: [-5.4, GROUND + 4, -8.7], entrance: 'none', loose: 0 }).group.add(crowd(new THREE.BoxGeometry(1, 1, 1), kit.custom(color, { position }), PUFFS));
  }

  // ---------------------------------------------------------------- blocchi di cielo che cadono dalla crepa
  /** Secondi dall'ultima rottura e verso dove si è aperta. */
  const since = uniform(9);
  const bearing = uniform(new THREE.Vector2(0.55, 0.84));
  {
    const id = instanceIndex;
    const t = since.sub(hash(id.add(3)).mul(0.55)).max(0).toVar();
    const reach = hash(id.add(11)).mul(0.6).add(0.95).mul(7.6);
    const spread = hash(id.add(29)).sub(0.5).mul(1.8);
    const x = bearing.x.mul(reach).add(spread).add(t.mul(spread).mul(0.4));
    const y = bearing.y.mul(reach).sub(t.mul(t).mul(5.2));
    const size = hash(id.add(41)).mul(0.26).add(0.3).mul(step(0.001, t)).mul(step(GROUND, y));
    const top = step(0.5, normalLocal.y).add(step(0.5, normalLocal.x.abs())).min(1);
    const color = redden(mix(kit.tone('accent', -0.7), kit.tone('accent', -0.2), top) as unknown as Vec3Node, 'secondary', 0.05, 0.6);
    const position = vec3(positionLocal.x.mul(size).add(x), positionLocal.y.mul(size).add(y), positionLocal.z.mul(size)) as unknown as Vec3Node;
    kit.piece('schegge', { at: [0, 0, -15], entrance: 'none', loose: 0 }).group.add(crowd(new THREE.BoxGeometry(1, 1, 1), kit.custom(color, { position }), 14));
  }

  // ---------------------------------------------------------------- nebbia a piani
  /** Il puntatore scosta la nebbia; chi sta fermo la lascia richiudere. */
  const hand = uniform(new THREE.Vector2(0, 0));
  const touch = uniform(0);
  /** Un colpo soffia via la nebbia per un momento. */
  const gust = uniform(0);
  /** Un banco ha tre creste che scorrono, una dietro l'altra, come passate di tempera. Al piede si perde, se no taglia il terreno con una riga. */
  const fog = (name: string, z: number, [w, h]: readonly [number, number], seed: number, speed: number, strength: number, tone: number): void => {
    const p = positionLocal.xy;
    const t = kit.time.mul(speed * flow);
    const high = uv().y;
    const roll = kit.grain(vec2(p.x.mul(0.021).add(t).add(seed), seed * 3.1) as unknown as Vec2Node).r;
    const curl = kit.grain(vec2(p.x.mul(0.07).add(t.mul(1.7)).add(seed), p.y.mul(0.16).add(seed)) as unknown as Vec2Node).r;
    const wide = kit.grain(vec2(p.x.mul(0.014).sub(t.mul(0.5)).add(seed * 2.3), p.y.mul(0.03).add(seed)) as unknown as Vec2Node).a;
    const crest = roll.mul(0.42).add(curl.mul(0.26)).add(0.24).sub(high).toVar();
    // Dove cade questo punto sul piano del puntatore, visto da chi guarda.
    const seen = varying(cameraPosition.xy.add(positionWorld.xy.sub(cameraPosition.xy).mul(cameraPosition.z.div(cameraPosition.z.sub(positionWorld.z)))), `vSeen${Math.round(seed * 100)}`) as unknown as Vec2Node;
    const hole = float(1).sub(smoothstep(0.25, 1.25, length(seen.sub(hand)).add(curl.sub(0.5).mul(0.5)))).mul(touch);
    const body = smoothstep(0, 0.07, crest).mul(0.4).add(smoothstep(0.13, 0.21, crest).mul(0.32)).add(smoothstep(0.28, 0.42, crest).mul(0.28)).toVar();
    const thin = float(1).sub(hole.mul(0.85)).mul(float(1).sub(gust.mul(0.7))).mul(float(1).sub(heat.mul(0.4)));
    const alpha = body.mul(wide.mul(0.45).add(0.6)).mul(smoothstep(0, 0.14, high)).mul(float(1).sub(smoothstep(0.86, 1, high))).mul(thin).mul(strength);
    const color = mix(redden(kit.tone('tint1', 0.05), 'secondary', 0.42, 0.75), redden(kit.tone('accent', tone), 'secondary', 0.05, 0.75), smoothstep(0.02, 0.36, crest)) as unknown as Vec3Node;
    const bank = kit.piece(name, { at: [0, GROUND + h / 2 - h * 0.06, z], entrance: 'none', loose: 0 });
    bank.mesh(new THREE.PlaneGeometry(w, h), kit.veil(color, alpha as unknown as FloatNode));
  };
  fog('nebbia-fondo', -16.5, [40, 5], 0.13, 0.004, 0.95, 0);
  fog('nebbia-mezzo', -4.75, [22, 1.9], 0.41, 0.007, 0.8, 0);
  fog('nebbia-vicina', -1.7, [15, 0.85], 0.77, 0.01, 0.55, 0.05);

  // ---------------------------------------------------------------- stato
  const swing = new Spring({ stiffness: 26, damping: 1.7 });
  const doorway = new Spring({ stiffness: 90, damping: 11 });
  const flip = new Spring({ stiffness: 60, damping: 6.5 });
  const shine = new Spring({ stiffness: 60, damping: 10 });
  /** Secondi che mancano al rientro: lanterna spenta, porta aperta, testa girata, Faro acceso. */
  let dark = 0;
  let ajar = 0;
  let stare = 0;
  let safe = 0;
  let isSlamming = false;
  let knocks = 0;
  let calls = 0;
  let hot = 0;
  let broken = 0;
  let still = 9;
  let shown = 0;
  let haunt = 0;
  let isHeld = false;
  let hush = 0;
  /** Secondi alla prossima passeggiata, e se chi cammina si sente. */
  let stroll = 7;
  let isHeard = false;
  let lastPace = 99;
  let isNarrow = false;
  const pointerWas = new THREE.Vector2();
  const lids = Array.from({ length: PAIRS }, (_, i) => ({ open: 0, want: i < WATCHING ? 1 : 0, rest: 2 + i * 0.4, blink: rnd(1, 5), x: 0, y: 0 }));

  // ---------------------------------------------------------------- aria: è lei a portare il rosso sulle case
  const AIR = { slot: 'accent', tone: -0.3, from: 12, to: 31, max: 0.8 } as const;
  const { air, airRange, bands, ink, back } = materials.uniforms;
  const airRest = new THREE.Vector3();
  const airHot = new THREE.Vector3();
  const tintAir = (): void => {
    airRest.copy(bands.lit[slotIndex(AIR.slot)]!);
    airRest.lerp(airHot.copy(airRest).multiplyScalar(0.1).addScaledVector(ink.value, 0.5), -AIR.tone);
    air.value.copy(airRest).lerp(airHot.copy(bands.lit[slotIndex('secondary')]!), heat.value * 0.7);
    airRange.value.x = AIR.from - heat.value * 6;
  };

  /** Su uno schermo stretto i lati non si vedono: chi racconta si avvicina al centro. */
  const huddle: readonly (readonly [SetPiece, number])[] = [[post, 1.1], ...friends.map(({ piece }) => [piece, 1.1] as const), [cottage, -1.8], [long, 1.9]];
  const gather = (): void => {
    for (const [piece, shift] of huddle) piece.group.position.x = isNarrow ? shift : 0;
    for (let i = 0; i < PAIRS; i++) {
      const x = i === BEHIND_DOOR ? doorEye[0] : SPOTS[i]![0];
      eyePlace.setX(i, isNarrow ? (i === BEHIND_DOOR ? x - 1.8 : x * 0.76) : x);
    }
    eyePlace.needsUpdate = true;
  };

  // ---------------------------------------------------------------- sguardi
  const peek = (i: number, seconds: number): void => {
    lids[i]!.want = 1;
    lids[i]!.rest = seconds;
  };
  /** Un'altra coppia chiusa, lontana dal puntatore, si apre al posto di questa. */
  const peekElsewhere = (from: number): void => {
    for (let k = 1; k < SPOTS.length; k++) {
      const i = (from + k * 5) % SPOTS.length;
      if (lids[i]!.want === 1 || Math.abs(eyePlace.getX(i) * 0.5 - hand.value.x) < 0.8) continue;
      peek(i, 4 + (i % 5));
      return;
    }
  };
  const watch = (tick: number, time: number, gazeX: number, gazeY: number, presence: number): void => {
    const cameraZ = 7.1 + back.value;
    const ox = gazeX * 0.46;
    const oy = gazeY * 0.2;
    let awake = 0;
    for (let i = 0; i < SPOTS.length; i++) awake += lids[i]!.want;
    for (let i = 0; i < PAIRS; i++) {
      const lid = lids[i]!;
      const isBig = i === BEHIND_DOOR;
      const scale = cameraZ / (cameraZ - eyePlace.getZ(i));
      const dx = hand.value.x - (ox + (eyePlace.getX(i) - ox) * scale);
      const dy = hand.value.y - (oy + (eyePlace.getY(i) - oy) * scale);
      lid.rest -= tick;
      lid.blink -= tick;
      if (isBig) lid.want = doorway.value < -0.7 && !isSlamming && !guest.group.visible ? 1 : 0;
      else if (hush > 0 || safe > 0) lid.want = 0;
      else if (lid.want === 1 && presence > 0.3 && dx * dx + dy * dy < 0.2) {
        lid.want = 0;
        lid.rest = 2.5 + (i % 3);
        peekElsewhere(i);
      } else if (lid.rest <= 0) {
        // Chi è aperto si stanca, chi è chiuso si affaccia se non sono già in troppi.
        if (lid.want === 1 && awake > 4 && !reducedMotion && dark <= 0 && !isHeld) {
          lid.want = 0;
          awake--;
        } else if (lid.want === 0 && awake < WATCHING) {
          lid.want = 1;
          awake++;
        }
        lid.rest = lid.want === 1 ? 5 + rnd(0, 6) : 1.5 + rnd(0, 4);
      }
      if (lid.blink <= 0) lid.blink = 2.2 + rnd(0, 5);
      const isShut = !reducedMotion && !isHeld && lid.blink < 0.16;
      const goal = isShut ? 0.08 : lid.want;
      lid.open = reducedMotion ? goal : lid.open + clamp(goal - lid.open, -0.5, 0.34);
      // Col puntatore lontano gli occhi vagano; se il cielo si rompe guardano in su, se reggi lo sguardo guardano te.
      const wander = Math.sin(time * 0.5 + i * 2.4);
      let lx = Math.abs(wander) > 0.72 ? Math.sign(wander) : 0;
      let ly = 0;
      if (isHeld) lx = 0;
      else if (heat.value > 0.35) {
        lx = clamp(-eyePlace.getX(i) * 0.18, -0.7, 0.7);
        ly = 1;
      } else if (presence > 0.2) {
        lx = clamp(dx / 1.3, -1, 1);
        ly = clamp(dy / 1.1, -1, 1);
      }
      lid.x += (Math.round(lx * 3) / 3 - lid.x) * 0.6;
      lid.y += (Math.round(ly * 3) / 3 - lid.y) * 0.6;
      eyeState.setXYZW(i, lid.open < 0.02 ? 0 : lid.open, lid.x, lid.y, isBig ? 0 : 0.8);
    }
    eyeState.needsUpdate = true;
  };

  /** Impronte dalla porta fin sotto chi guarda. */
  const summon = (isLoud: boolean): void => {
    walker.value = 5.4;
    lastPace = 99;
    isHeard = isLoud;
    stroll = 26;
  };

  return {
    air: AIR,
    lamp: lampLight,
    shadow: 0.8,
    wind: 0.8,
    update({ dt, time, onTwos, audio, gaze, pointer, presence }) {
      const isTight = back.value > 3;
      if (isTight !== isNarrow) {
        isNarrow = isTight;
        gather();
      }

      // ---- chi guarda si muove o sta fermo?
      const moved = Math.hypot(pointer.x - pointerWas.x, pointer.y - pointerWas.y);
      pointerWas.set(pointer.x, pointer.y);
      still = moved > dt * 0.7 ? 0 : still + dt;
      hand.value.set(pointer.x, pointer.y);
      const wantsThere = still > 1.2 && safe <= 0;
      if (shown === 0 && wantsThere) {
        const { x, size } = HAUNTS[haunt++ % HAUNTS.length]!;
        // Cresce ma la testa resta alla stessa altezza: è solo più vicina.
        figure.group.position.set(isNarrow ? x * 0.6 : x, -10.9 * (size - 1), 0);
        figure.group.scale.setScalar(size);
      }
      shown = reducedMotion ? 1 : clamp(shown + (wantsThere ? dt * 0.6 : -dt * 3), 0, 1);
      there.value = shown;
      touch.value += (presence * (1 - shown) - touch.value) * Math.min(1, dt * 5);

      // ---- cielo rotto e luce rossa
      hot = Math.max(0, hot - dt);
      const isWounded = hot > 0 || (moon.dalTaglio >= 0 && moon.dalTaglio < 9);
      const warmth = clamp(heat.value + (isWounded ? dt * 3.2 : -dt * 0.42), 0, 1);
      if (warmth !== heat.value) {
        heat.value = warmth;
        tintAir();
      }
      if (moon.rotti > broken) {
        const angle = (BEARINGS[Math.min(moon.rotti, RINGS) - 1]! * Math.PI) / 180;
        bearing.value.set(Math.cos(angle), Math.sin(angle));
        since.value = reducedMotion ? 9 : 0;
      }
      broken = moon.rotti;
      since.value = Math.min(9, since.value + dt);
      const gap = (moon.rotti / RINGS) * 0.985;
      torn.value += (gap - torn.value) * Math.min(1, dt * (gap > torn.value ? 3.4 : 2));
      scar.value = clamp(scar.value + (moon.scivolo > 0.02 ? dt * 1.4 : -dt * 1.4), 0, 0.99);
      gust.value = Math.max(0, gust.value - dt * 0.8);
      hush = Math.max(0, hush - dt);

      // ---- lanterna
      swing.step(dt);
      const breeze = reducedMotion ? 0 : Math.sin(time * 1.35) * 0.07 + Math.sin(time * 0.53) * 0.05;
      if (dark > 0) {
        dark -= dt;
        if (dark <= 0) emit({ type: 'sfx', id: 'lantern_door', gain: 0.35, rate: 1.15 });
      }
      flame.value += ((dark > 0 ? 0 : 1) - flame.value) * Math.min(1, dt * (dark > 0 ? 16 : 5));

      // ---- porta
      doorway.step(dt);
      if (ajar > 0) {
        ajar -= dt;
        if (ajar <= 0) {
          isSlamming = true;
          doorway.target = 0;
          doorway.kick(9);
        }
      }
      if (doorway.value > 0) {
        // Batte sul telaio e rimbalza un poco.
        if (isSlamming) {
          isSlamming = false;
          guest.group.visible = false;
          emit({ type: 'sfx', id: 'wood_block', gain: 0.6, rate: 0.6 });
          kit.nudge('casa-porta', 0.9);
        }
        doorway.value = 0;
        doorway.velocity *= -0.18;
      }

      // ---- passi di nessuno, dalla porta fin qui
      stroll -= dt;
      if (stroll <= 0) summon(false);
      if (reducedMotion) walker.value = 0.4;
      else if (walker.value < 6) {
        walker.value = Math.max(-7, walker.value - dt * (isHeard ? 1.9 : 0.85));
        const pace = Math.ceil(walker.value / PACE);
        if (isHeard && pace < lastPace && walker.value > -2) emit({ type: 'sfx', id: 'wood_block', gain: 0.1, rate: 0.42 + (pace & 1) * 0.05 });
        lastPace = pace;
      }

      // ---- cartello, Faro e copie
      flip.step(dt);
      shine.step(dt);
      if (safe > 0) {
        safe -= dt;
        if (safe <= 0) {
          shine.target = 0;
          for (const friend of friends) friend.stand.target = 1;
          emit({ type: 'sfx', id: 'lantern_door', gain: 0.4, rate: 0.75 });
        }
      }
      if (stare > 0) {
        stare -= dt;
        if (stare <= 0) for (const friend of friends) friend.turn.target = friend.isWrong ? Math.PI : 0;
      }
      for (const friend of friends) {
        friend.wave.step(dt);
        friend.turn.step(dt);
        friend.stand.step(dt);
        if (friend.wait >= 0) {
          friend.wait -= dt;
          if (friend.wait < 0) {
            friend.wave.target = 1;
            friend.hold = 1.5;
          }
        } else if (friend.hold > 0) {
          friend.hold -= dt;
          if (friend.hold <= 0) friend.wave.target = 0;
        }
      }
      if (!onTwos) return;

      watch(1 / 12, time, gaze.x, gaze.y, presence);
      const lean = swing.value + breeze;
      lantern.group.rotation.z = lean;
      lampAt[0] = LAMP.x + Math.sin(lean) * 0.4 + (isNarrow ? 1.1 : 0);
      lampLight.radius = 0.001 + LAMP.radius * flame.value;
      lantern.setGlow(flame.value);
      hinge.group.rotation.y = doorway.value;
      sign.group.rotation.y = flip.value;
      sign.group.rotation.z = reducedMotion ? 0 : Math.sin(time * 1.1) * 0.012 + flip.velocity * 0.012;
      const glow = clamp(shine.value, 0, 1);
      calm.value = glow;
      beacon.setGlow(0.12 + glow);
      pool.scale.setScalar(0.2 + shine.value * 0.8);
      const beat = audio.live ? audio.bass : 0;
      for (const { piece, head, arms, isWrong, wave, turn, stand } of friends) {
        // I copiati respirano insieme; quello sbagliato è un attimo in ritardo.
        const breath = reducedMotion ? 0 : Math.sin(time * 1.9 - (isWrong ? 0.8 : 0));
        const look = reducedMotion ? 0 : gaze.x * 0.55 * presence;
        const flap = wave.value > 0.6 && !reducedMotion ? Math.sin(time * 13) * 0.24 : 0;
        head.group.rotation.set(-gaze.y * 0.2 * presence - heat.value * 0.35, turn.value + look, (isWrong ? 0.1 : 0) + breath * 0.02);
        arms[0].group.rotation.z = -0.03 - breath * 0.02 - (isWrong ? wave.value * 2.7 + flap : 0);
        arms[1].group.rotation.z = 0.03 + breath * 0.02 + (isWrong ? 0 : wave.value * 2.7 + flap);
        const height = Math.max(0.001, stand.value);
        piece.group.scale.set(1 + (1 - height) * 0.3, height, 1 + (1 - height) * 0.3);
        piece.group.visible = height > 0.03;
        piece.group.position.y = beat * 0.05 + Math.max(0, breath) * 0.008;
      }
      figure.group.rotation.z = reducedMotion ? 0 : Math.sin(time * 0.4) * 0.012;
    },
    onEvent(event) {
      if (event.type === 'rim') {
        isHeld = event.power > 1;
        for (let i = 0; isHeld && i < SPOTS.length; i++) peek(i, 3 + (i % 4) * 0.4);
      } else if (event.type === 'sfx' && event.id === 'bone_crack') {
        hot = 2.6;
        swing.kick(1.6);
      }
    },
    onImpact(_origin, strength) {
      gust.value = Math.min(1, 0.5 + strength * 0.6);
      swing.kick(2.4 * strength);
      hush = 0.5;
    },
    onTap(name) {
      if (name === 'lanterna') {
        dark = 2.4;
        swing.kick(3.4);
        emit({ type: 'sfx', id: 'lantern_door', gain: 0.6 });
        for (let i = 0; i < ALARM; i++) peek(i, 1.5 + i * 0.09);
      } else if (name === 'casa-porta') {
        if (ajar > 0) return;
        knocks++;
        ajar = 1.9;
        guest.group.visible = knocks % 3 === 0;
        doorway.target = -1.85;
        emit({ type: 'sfx', id: 'lantern_door', gain: 0.45, rate: 0.7 });
      } else if (name === 'cartello') {
        flip.target += Math.PI;
        emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 0.9 });
        // «Guarda dietro di te»: intanto qualcuno arriva.
        if (Math.round(flip.target / Math.PI) % 2 === 1) summon(true);
      } else if (name === 'faro') {
        if (safe > 0) return;
        safe = 5;
        shine.target = 1;
        gust.value = 0.6;
        // Vicino al Faro le copie non reggono: resta solo l'amico vero.
        for (const friend of friends.slice(1)) friend.stand.target = 0;
        emit({ type: 'sfx', id: 'glass_clink', gain: 0.5, rate: 0.7 });
      } else if (name === 'amico-2') {
        calls++;
        stare = 2.2;
        wrong.turn.target = 0;
        // A forza di chiamarlo, si girano gli altri.
        if (calls % 3 === 0) for (const friend of friends) friend.turn.target = friend.isWrong ? 0 : Math.PI;
        emit({ type: 'sfx', id: 'bone_crack', gain: 0.35, rate: 1.35 });
      } else friends.forEach((friend, i) => (friend.wait = i * 0.14 + (friend.isWrong ? 0.4 : 0)));
    },
    onEnter() {
      hot = dark = ajar = stare = safe = hush = shown = 0;
      isHeld = isSlamming = isHeard = false;
      heat.value = gust.value = there.value = calm.value = 0;
      broken = moon.rotti;
      torn.value = (broken / RINGS) * 0.985;
      scar.value = moon.scivolo > 0.02 ? 0.99 : 0;
      since.value = 9;
      still = 0.5;
      flame.value = 1;
      for (const spring of [swing, doorway, flip, shine]) spring.snap(0);
      guest.group.visible = false;
      walker.value = 20;
      stroll = 7;
      for (const friend of friends) {
        friend.wave.snap(0);
        friend.stand.snap(1);
        friend.turn.snap(friend.isWrong ? Math.PI : 0);
        friend.wait = -1;
        friend.hold = 0;
      }
    },
    dispose() {
      woundMap.dispose();
      sayingMap.dispose();
    },
  };
}
