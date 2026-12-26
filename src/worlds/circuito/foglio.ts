import * as THREE from 'three/webgpu';
import { attribute, clamp, float, floor, Fn, instanceIndex, min, mix, normalize, smoothstep, step, texture, uniform, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import type { ProjectEntry } from '../../types/project';
import { withNodes, withNumbers } from './calcolo';
import { PAGE_Y, PAPER, sheetLift, SQUARE } from './forme';
import { hex, K, type Light, matteMaterial, mirror, toView } from './luce';
import type { Enamel } from './marchio';
import { drawSign, penPath } from './segno';

/**
 * Il foglio dell'editor: un A5 a quadretti con quello che ci si può mettere, cioè testo, foto e disegno a mano libera.
 * I quadretti li fanno le strisce del fascio (`quadretti` in `forme.ts`); qui c'è la carta sotto, ciò che c'è sopra e la matita.
 */

const COLS = PAPER.w / SQUARE;
const ROWS = PAPER.h / SQUARE;
/** Da quadretti a unità del sito. */
const px = (col: number): number => (col - COLS / 2) * SQUARE + PAPER.x;
const pz = (row: number): number => (row - ROWS / 2) * SQUARE + PAPER.z;

/** Dove sta il testo, in quadretti: la riga di scrittura è alta due. */
const TEXT = { col: 2, row: 5, wide: 22, lines: 3 } as const;
const LINE_ROWS = 2;
const PHOTO = { col: 21.4, row: 17.6, wide: 12, turn: 0.06 } as const;
const SIGN = { col: 10.7, row: 26.1, r: 5.4 } as const;
/** Dove si posa la matita quando ha finito, e il raggio del fusto in unità mondo. */
const REST = { col: 18.6, row: 26.4 } as const;
const BARREL = 0.095;
/** Il verso della matita, dalla punta alla testa: in mano a chi scrive, e coricata. */
const HELD = new THREE.Vector3(0.62, 0.5, 0.6).normalize();
const LAID = new THREE.Vector3(1, 0, 0.1).normalize();
const UPRIGHT = new THREE.Vector3(0, 1, 0);

const V = (n: unknown): Vec3Node => n as Vec3Node;

/** La frase del progetto, scritta sulle righe. */
function writeText(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const cell = 1024 / TEXT.wide;
  canvas.width = 1024;
  canvas.height = Math.round(cell * LINE_ROWS * TEXT.lines);
  const c = canvas.getContext('2d')!;
  c.font = `600 ${Math.round(cell * 1.55)}px "Bricolage Grotesque", "Instrument Sans", sans-serif`;
  c.fillStyle = '#fff';
  c.textBaseline = 'alphabetic';
  let line = '';
  let row = 0;
  const put = (): void => {
    c.fillText(line, 4, (row + 1) * LINE_ROWS * cell - cell * 0.42);
    row += 1;
  };
  for (const word of text.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (c.measureText(longer).width > canvas.width - 8) {
      put();
      line = word;
    } else line = longer;
  }
  put();
  const map = new THREE.CanvasTexture(canvas);
  map.flipY = false;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 8;
  return map;
}

/** Punto del foglio, in unità del sito: altezza e normale vengono dalla stessa piega che muove le strisce. */
const onSheet = Fn(([x, z]: [FloatNode, FloatNode]) => {
  const d = 0.05;
  const y = sheetLift(withNodes, x, z).toVar();
  const slope = vec2(sheetLift(withNodes, x.add(d) as unknown as FloatNode, z).sub(y), sheetLift(withNodes, x, z.add(d) as unknown as FloatNode).sub(y)).div(d);
  return vec4(y, slope, 0);
}) as unknown as (x: FloatNode, z: FloatNode) => THREE.Node<'vec4'>;

const MAX_POINTS = 1600;
/** Da quanto lontano arriva il foglio, in unità mondo. */
const SLIDE = 6;
/** Secondi che bastano a scrivere e a disegnare tutto. */
const DONE = 4;

/** Col movimento ridotto (`isCalm`) il foglio è già scritto e disegnato, e la matita passa da un posto all'altro senza strada in mezzo. */
export function createSheet(light: Light, { polished }: Enamel, words: THREE.Texture, project: ProjectEntry, isCalm: boolean) {
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => (trash.push(thing), thing);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, castShadow = true): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(geometry), material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  /** Quanto è scritto il testo e quanto è disegnato il segno, 0-1. */
  const typed = uniform(0);
  const drawn = uniform(0);

  const paper = light.day(hex('#F8F5EC'), hex('#2C544D'));
  const copper = light.day(hex('#C77A3E'), hex('#E39A5E'));
  const ink = light.day(hex('#0C1D1A'), hex('#EAF4EC'));
  const lay = (material: THREE.MeshLambertNodeMaterial, tint: Vec3Node, n: Vec3Node, metal: FloatNode | null = null): void => {
    const halo = light.fromHalo(n);
    const soft = tint.mul(light.ambient(n).add(halo.same).add(halo.behind.mul(0.4)));
    material.normalNode = toView(n);
    material.colorNode = vec4(tint, 1);
    const shine = light.studio(mirror(n), 0.34).mul(copper);
    material.emissiveNode = V((metal ? mix(soft, shine, metal) : soft).add(light.mint.mul(light.wave).mul(0.3)));
  };

  // ---------------------------------------------------------------- la carta: il foglio e due bozze sotto
  const vPage = varyingProperty('vec3', 'vFoglio');
  const vUp = varyingProperty('vec3', 'vFoglioSu');
  const page = matteMaterial({ through: float(0.4) as unknown as FloatNode });
  const COPIES = 3;
  page.positionNode = Fn(() => {
    const at = attribute<'vec3'>('position', 'vec3');
    const under = float(instanceIndex);
    // Le bozze sotto sono girate di poco, una di qua e una di là.
    const turn = under.mul(under.sub(1.5)).mul(0.085).toVar();
    const [c, s] = [turn.cos().toVar(), turn.sin().toVar()];
    const flat = vec2(at.x.sub(PAPER.x), at.z.sub(PAPER.z)).toVar();
    const x = flat.x.mul(c).sub(flat.y.mul(s)).add(PAPER.x).add(under.mul(0.16)).toVar();
    const z = flat.x.mul(s).add(flat.y.mul(c)).add(PAPER.z).toVar();
    const isTop = step(under, 0.5).toVar();
    const bent = onSheet(F(x), F(z)).mul(isTop).toVar();
    vPage.assign(vec3(at.x.sub(PAPER.x).div(SQUARE).add(COLS / 2), at.z.sub(PAPER.z).div(SQUARE).add(ROWS / 2), isTop));
    vUp.assign(normalize(vec3(bent.y.negate(), 1, bent.z.negate())));
    return vec3(x, bent.x.add(PAGE_Y + 0.02).sub(under.mul(0.05)), z).mul(K);
  })() as unknown as Vec3Node;
  const [col, row] = [vPage.x, vPage.y];
  const rim = min(min(col, float(COLS).sub(col)), min(row, float(ROWS).sub(row)));
  const isCopper = smoothstep(0.13, 0.09, rim);
  const fibre = texture(words, vec2(col, row).mul(0.031)).b;
  lay(page, V(mix(paper.mul(fibre.mul(0.12).add(0.95)), copper, isCopper)), V(normalize(vUp)), isCopper as unknown as FloatNode);
  page.side = THREE.DoubleSide;
  keep(page);
  const sheet = add(new THREE.PlaneGeometry(PAPER.w, PAPER.h, 30, 42).rotateX(-Math.PI / 2).translate(PAPER.x, 0, PAPER.z), page);
  sheet.count = COPIES;

  // ---------------------------------------------------------------- il testo, sopra ai quadretti
  const text = keep(writeText(project.tagline));
  const vText = varyingProperty('vec2', 'vTesto');
  const letters = matteMaterial({});
  letters.positionNode = Fn(() => {
    const at = attribute<'vec3'>('position', 'vec3');
    vText.assign(vec2(at.x, at.y));
    const [x, z] = [at.x.mul(TEXT.wide * SQUARE).add(px(TEXT.col)).toVar(), at.y.mul(LINE_ROWS * TEXT.lines * SQUARE).add(pz(TEXT.row)).toVar()];
    return vec3(x, sheetLift(withNodes, F(x), F(z)).add(PAGE_Y + 0.09), z).mul(K);
  })() as unknown as Vec3Node;
  lay(letters, ink, V(vec3(0, 1, 0)));
  // Si scrive riga dopo riga, da sinistra a destra.
  const written = step(vText.x.add(floor(vText.y.mul(TEXT.lines))), typed.mul(TEXT.lines + 0.02));
  // Di notte l'inchiostro è corrente: la frase si legge anche dove non arriva la lampada.
  letters.emissiveNode = V(V(letters.emissiveNode).add(ink.mul(light.night).mul(light.lit).mul(0.42)));
  letters.opacityNode = texture(text, vText).a.mul(written) as unknown as FloatNode;
  letters.transparent = true;
  letters.depthWrite = false;
  letters.side = THREE.DoubleSide;
  keep(letters);
  add(new THREE.PlaneGeometry(1, 1, 12, 5).translate(0.5, 0.5, 0), letters, false);

  // ---------------------------------------------------------------- la foto, con un pezzo di nastro
  const print = new THREE.TextureLoader().load(project.shots[0]!.src);
  print.colorSpace = THREE.SRGBColorSpace;
  print.generateMipmaps = true;
  print.anisotropy = 8;
  keep(print);
  const vPrint = varyingProperty('vec3', 'vFoto');
  const vPrintUp = varyingProperty('vec3', 'vFotoSu');
  const photo = matteMaterial({});
  const [halfW, halfH] = [(PHOTO.wide * SQUARE) / 2, (PHOTO.wide * SQUARE * 0.66) / 2];
  photo.positionNode = Fn(() => {
    // x, y = posto nel pezzo da −1 a 1; z = 0 stampa, 1 nastro.
    const at = attribute<'vec3'>('position', 'vec3');
    const isTape = at.z.toVar();
    const local = mix(vec2(at.x.mul(halfW), at.y.mul(halfH)), vec2(at.x.mul(0.62).add(at.y.mul(0.05)), at.y.mul(0.2).add(at.x.mul(-0.05)).sub(halfH)), isTape).toVar();
    const [c, s] = [Math.cos(PHOTO.turn), Math.sin(PHOTO.turn)];
    const x = local.x.mul(c).sub(local.y.mul(s)).add(px(PHOTO.col)).toVar();
    const z = local.x.mul(s).add(local.y.mul(c)).add(pz(PHOTO.row)).toVar();
    // La stampa tende a riarrotolarsi: i due lati corti restano sollevati. Non `pow`: a sinistra la base è negativa, e lì non è definito.
    const curl = local.x.div(halfW).pow4().mul(0.16).mul(isTape.oneMinus()).toVar();
    vPrint.assign(vec3(at.x, at.y, isTape));
    vPrintUp.assign(normalize(vec3(local.x.div(halfW).pow3().mul(-0.36).mul(isTape.oneMinus()), 1, 0)));
    return vec3(x, sheetLift(withNodes, F(x), F(z)).add(curl).add(PAGE_Y + 0.085).add(isTape.mul(0.03)), z).mul(K);
  })() as unknown as Vec3Node;
  const face = vec2(vPrint.x.mul(0.545).add(0.5), vPrint.y.mul(0.6).add(0.47).oneMinus());
  const framed = step(0, face.x).mul(step(face.x, 1)).mul(step(0, face.y)).mul(step(face.y, 1));
  const picture = mix(light.day(hex('#FFFFFF'), hex('#7E9A92')), texture(print, clamp(face, 0, 1) as unknown as Vec2Node).rgb.mul(1.5), framed);
  const tape = mix(light.day(hex('#0B7F70'), hex('#0B7F70')), copper, smoothstep(0.7, 0.74, vPrint.y.abs()));
  lay(photo, V(mix(picture, tape, vPrint.z)), V(normalize(vPrintUp)));
  // La stampa è lucida: di taglio riflette la finestra.
  photo.emissiveNode = V(V(photo.emissiveNode).add(light.studio(mirror(V(normalize(vPrintUp))), 0.2).mul(0.05)));
  photo.side = THREE.DoubleSide;
  keep(photo);
  const flat = (z: number): THREE.BufferGeometry => new THREE.PlaneGeometry(2, 2, 16, 1).translate(0, 0, z);
  add(mergeGeometries([flat(0), flat(1)]), photo);

  // ---------------------------------------------------------------- la matita e il suo segno
  const vMark = varyingProperty('vec2', 'vSegno');
  const pencilInk = matteMaterial({});
  pencilInk.positionNode = Fn(() => {
    // x, z in unità del sito; y = a che punto del disegno sta.
    const at = attribute<'vec3'>('position', 'vec3');
    vMark.assign(vec2(at.y, attribute<'float'>('lato', 'float')));
    return vec3(at.x, sheetLift(withNodes, F(at.x), F(at.z)).add(PAGE_Y + 0.1), at.z).mul(K);
  })() as unknown as Vec3Node;
  const lead = light.day(hex('#BC5A26'), hex('#F0A766'));
  lay(pencilInk, V(lead.mul(texture(words, vec2(vMark.x.mul(9), vMark.y.mul(0.03))).b.mul(0.7).add(0.7))), V(vec3(0, 1, 0)));
  pencilInk.emissiveNode = V(V(pencilInk.emissiveNode).add(lead.mul(light.night).mul(light.lit).mul(0.3)));
  // Il tratto si ferma dove è arrivata la matita.
  pencilInk.maskNode = vMark.x.lessThan(drawn) as unknown as THREE.Node<'bool'>;
  pencilInk.side = THREE.DoubleSide;
  keep(pencilInk);

  const path = penPath(drawSign(SIGN.col, SIGN.row, SIGN.r));
  add(ribbon(path.map(({ x, y, down }) => ({ x: px(x), z: pz(y), down }))), pencilInk, false);
  const hand = freehand();
  const scribble = add(hand.geometry, pencilInk, false);

  const pencil = add(pencilGeometry(), keep(pencilMaterial(polished)));
  pencil.matrixAutoUpdate = true;
  const tip = new THREE.Vector3();
  const goal = new THREE.Vector3();
  /** Secondi da quando il foglio è davanti agli occhi. */
  let clock = 0;
  let isHeld = false;
  /** Il puntatore è sul foglio. */
  let isOver = false;
  /** Altezza della punta sul foglio, in unità mondo. */
  let hover = 1;
  /** 0 = in mano, 1 = posata sul foglio. */
  const laid = new Spring({ stiffness: 46, damping: 9.5 });
  const lean = new THREE.Vector3();
  /** Quanta strada fa la matita in un fotogramma, a `speed` al secondo. */
  const pace = (speed: number, dt: number): number => (isCalm ? 1 : Math.min(1, dt * speed));

  /** Il punto del foglio sotto il raggio, in unità del sito, o null se è fuori. */
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(PAGE_Y + 0.1) * K);
  const spot = new THREE.Vector3();
  const under = (ray: THREE.Raycaster): THREE.Vector3 | null => {
    if (!ray.ray.intersectPlane(plane, spot)) return null;
    spot.divideScalar(K);
    const isInside = Math.abs(spot.x - PAPER.x) < PAPER.w / 2 - 0.1 && Math.abs(spot.z - PAPER.z) < PAPER.h / 2 - 0.1;
    return isInside ? spot : null;
  };

  return {
    group,
    under,
    /** La matita segue la mano; premuta, scrive. */
    point(at: THREE.Vector3 | null): void {
      if (at) goal.copy(at);
      isOver = at !== null;
    },
    press(at: THREE.Vector3): void {
      isHeld = true;
      goal.copy(at);
      hand.start(at.x, at.z);
    },
    draw(at: THREE.Vector3): void {
      // Uscita dal bordo e rientrata, la mano comincia un altro tratto.
      if (!isHeld) hand.start(at.x, at.z);
      isHeld = true;
      goal.copy(at);
      hand.add(at.x, at.z);
    },
    lift(): void {
      isHeld = isOver = false;
    },
    reset(): void {
      clock = 0;
      isHeld = isOver = false;
      laid.snap(0);
      hand.clear();
    },
    /** `amount`: quanto si è dentro il posto. Il disegno comincia quando ci si è fermati. */
    update(amount: number, dt: number): void {
      // Arrivano nella seconda metà del viaggio, a strisce già in discesa: il foglio scivola sul tavolo, la matita cala dall'alto.
      const away = 1 - THREE.MathUtils.smoothstep(amount, 0.4, 0.94);
      group.visible = away < 1;
      group.position.x = away * -SLIDE;
      scribble.visible = hand.isDrawn();
      if (!group.visible) {
        clock = 0;
        return;
      }
      if (amount > 0.7) clock += isCalm ? DONE : dt;
      typed.value = Math.min(1, Math.max(0, clock - 0.1) / 1.6);
      const p = Math.min(1, Math.max(0, clock - 0.5) / 3.4);
      drawn.value = p;
      const index = Math.min(path.length - 1, Math.floor(p * (path.length - 1)));
      const { x, y, down } = path[index]!;
      const isAlone = p < 1 && !isHeld;
      // Finito il disegno, se nessuno la prende, la matita si posa lì accanto: sul foglio resta tutto in vista.
      const isIdle = !isAlone && !isHeld && !isOver;
      if (isAlone) goal.set(px(x), 0, pz(y));
      else if (isIdle) goal.set(px(REST.col), 0, pz(REST.row));
      const height = isAlone ? (down ? 0 : 0.12) : isHeld || isIdle ? 0 : 0.1;
      hover += (height - hover) * pace(isAlone ? 26 : 14, dt);
      laid.target = isIdle ? 1 : 0;
      if (isCalm) laid.snap(laid.target);
      const flat = laid.step(dt);
      tip.lerp(goal, pace(isHeld || isAlone ? 40 : isIdle ? 5 : 14, dt));
      if (clock === 0) tip.copy(goal);
      pencil.position.set(tip.x * K + away * (SLIDE + 1.5), (PAGE_Y + 0.1 + sheetLift(withNumbers, tip.x, tip.z)) * K + hover + flat * BARREL + away * 3.5, tip.z * K);
      // Scrivendo si inclina appena verso dove va.
      lean.copy(HELD).lerp(LAID, flat);
      lean.x += (goal.x - tip.x) * 0.05 * (1 - flat);
      lean.z += (goal.z - tip.z) * 0.05 * (1 - flat);
      pencil.quaternion.setFromUnitVectors(UPRIGHT, lean.normalize());
    },
    dispose: () => trash.forEach((thing) => thing.dispose()),
  };
}

export type Sheet = ReturnType<typeof createSheet>;

const F = (n: unknown): FloatNode => n as FloatNode;

/** Un nastro piatto lungo un percorso, più sottile dove la mano parte e dove stacca. */
function ribbon(path: readonly { x: number; z: number; down: boolean }[]): THREE.BufferGeometry {
  const position: number[] = [];
  const side: number[] = [];
  const index: number[] = [];
  path.forEach((point, i) => {
    const [a, b] = [path[Math.max(0, i - 1)]!, path[Math.min(path.length - 1, i + 1)]!];
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const ends = Math.min(startOf(path, i), endOf(path, i));
    const half = (0.045 + 0.016 * Math.sin(i * 0.37)) * Math.min(1, 0.45 + ends * 0.2);
    const [nx, nz] = [(-(b.z - a.z) / length) * half, ((b.x - a.x) / length) * half];
    const t = i / (path.length - 1);
    position.push(point.x + nx, t, point.z + nz, point.x - nx, t, point.z - nz);
    side.push(1, -1);
    if (point.down && path[i + 1]?.down) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  });
  return strip(new Float32Array(position), new Float32Array(side), index);
}
const startOf = (path: readonly { down: boolean }[], i: number): number => {
  let n = 0;
  while (path[i - n]?.down && n < 6) n++;
  return n;
};
const endOf = (path: readonly { down: boolean }[], i: number): number => {
  let n = 0;
  while (path[i + n]?.down && n < 6) n++;
  return n;
};

function strip(position: Float32Array, side: Float32Array, index: number[] | Uint16Array): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(position.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute('lato', new THREE.BufferAttribute(side, 1));
  geometry.setIndex(index instanceof Uint16Array ? new THREE.BufferAttribute(index, 1) : index);
  return geometry;
}

/** I tratti di chi prova: un nastro con posto per milleseicento punti, scritto un pezzo alla volta. */
function freehand() {
  const position = new Float32Array(MAX_POINTS * 6);
  const index = new Uint16Array(MAX_POINTS * 6);
  const side = new Float32Array(MAX_POINTS * 2).map((_, i) => (i % 2 ? -1 : 1));
  const geometry = strip(position, side, index);
  // Sotto zero: la maschera del disegno non li tocca.
  for (let i = 1; i < position.length; i += 3) position[i] = -1;
  // La prova generale del motore disegna tutto prima che qualcuno abbia scritto: un triangolo vuoto non si vede e non fa protestare WebGPU.
  geometry.setDrawRange(0, 3);
  let count = 0;
  let indices = 0;
  let isFirst = true;
  let [lastX, lastZ, width] = [0, 0, 0.03];
  const put = (x: number, z: number, nx: number, nz: number): void => {
    position[count * 6] = x + nx;
    position[count * 6 + 2] = z + nz;
    position[count * 6 + 3] = x - nx;
    position[count * 6 + 5] = z - nz;
    if (!isFirst) {
      const a = (count - 1) * 2;
      index[indices++] = a;
      index[indices++] = a + 1;
      index[indices++] = a + 2;
      index[indices++] = a + 2;
      index[indices++] = a + 1;
      index[indices++] = a + 3;
    }
    count += 1;
    isFirst = false;
    geometry.setDrawRange(0, indices);
    geometry.attributes.position!.needsUpdate = true;
    geometry.index!.needsUpdate = true;
  };
  return {
    geometry,
    isDrawn: (): boolean => indices > 0,
    start(x: number, z: number): void {
      isFirst = true;
      [lastX, lastZ, width] = [x, z, 0.02];
    },
    add(x: number, z: number): void {
      const length = Math.hypot(x - lastX, z - lastZ);
      if (length < 0.05 || count >= MAX_POINTS - 1) return;
      // Più si va svelti, più il segno è sottile.
      width += (Math.min(0.075, 0.03 + 0.012 / length) - width) * 0.35;
      const [nx, nz] = [(-(z - lastZ) / length) * width, ((x - lastX) / length) * width];
      if (isFirst) put(lastX, lastZ, nx * 0.5, nz * 0.5);
      put(x, z, nx, nz);
      [lastX, lastZ] = [x, z];
    },
    clear(): void {
      count = indices = 0;
      isFirst = true;
    },
  };
}

/** Matita esagonale: mina di rame, legno, smalto, ghiera e testa. La punta è nell'origine, il fusto sale lungo y. */
function pencilGeometry(): THREE.BufferGeometry {
  const parts: [from: number, to: number, r0: number, r1: number, sides: number, tint: number][] = [
    [0, 0.14, 0.004, 0.03, 12, 0],
    [0.14, 0.46, 0.03, BARREL, 12, 1],
    [0.46, 3.72, BARREL, BARREL, 6, 2],
    [3.72, 3.78, 0.099, 0.099, 20, 0],
    [3.78, 3.9, 0.094, 0.094, 20, 2],
    [3.9, 3.96, 0.099, 0.099, 20, 0],
    [3.96, 4.2, 0.088, 0.08, 20, 1],
  ];
  return mergeGeometries(
    parts.map(([from, to, r0, r1, sides, tint]) => {
      const piece = new THREE.CylinderGeometry(r1, r0, to - from, sides, 1).translate(0, (from + to) / 2, 0).toNonIndexed();
      piece.computeVertexNormals();
      piece.setAttribute('tinta', new THREE.Float32BufferAttribute(new Float32Array(piece.attributes.position!.count).fill(tint), 1));
      return piece;
    }),
  );
}

function pencilMaterial(polished: Enamel['polished']): THREE.MeshPhysicalNodeMaterial {
  const tint = attribute<'float'>('tinta', 'float');
  const color = mix(mix(hex('#D98A48'), hex('#EAD9B8'), clamp(tint, 0, 1)), hex('#0B7466'), clamp(tint.sub(1), 0, 1));
  const material = polished(V(color), 0.32, 0);
  material.metalnessNode = clamp(float(1).sub(tint), 0, 1).mul(0.9) as unknown as FloatNode;
  return material;
}
