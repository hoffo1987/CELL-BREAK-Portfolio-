import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  clamp,
  cos,
  dot,
  float,
  Fn,
  fract,
  hash,
  int,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  normalWorld,
  positionLocal,
  screenSize,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { BURST, easeOutExpo, edges, LETTERING, paintLettering, place, REST, SHOTS, type Shot } from './page';
import { BURST_HOLD, BURST_OPEN, POWERS, SLANT, type VialState } from './powers';

/**
 * PLUS ULTRA, "La tavola": una pagina di manga stampata in nero e in un solo colore, quello del potere nella fiala.
 * La scena 3D non ha luci né colori: scrive dati (quanto nero, dove va il colore, dove finisce un pezzo) e la passata
 * finale fa da tipografia. Le vignette sono la stessa fiala ripresa da altre camere in un piccolo atlante.
 */

const GREY = '#808080';
const PALETTE: WorldPalette = { body: GREY, chalk: GREY, accent: GREY, secondary: GREY, steel: GREY, gunmetal: GREY, rubber: GREY, copper: GREY, tint1: GREY, tint2: GREY, tint3: GREY, glow: GREY, signal: GREY, glass: GREY, cream: GREY, board: GREY };

const CELL = 512;
const GRID = 3;

export async function loadScene(): Promise<WorldFactory> {
  // Le lettere si disegnano su tela: senza il carattere già in memoria uscirebbero con quello di sistema.
  await document.fonts.load("80px 'Reggae One'").catch(() => undefined);
  return createWorld;
}

const linear = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

function createWorld({ rig, renderer, camera, reducedMotion, signal }: WorldContext): World {
  const state = rig.root.userData.plus as VialState;
  const environment = new THREE.Group();

  // ---------------------------------------------------------------- la fiala, scritta come dati di stampa
  const slots = slotInputs(PALETTE);
  const isColor = slotValue({ accent: 1, tint1: 1, tint2: 1, tint3: 1 }, 0);
  const isMetal = slotValue({ steel: 1 }, 0);
  const isGlass = slotValue({ glass: 1 }, 0);
  const isDark = slotValue({ gunmetal: 1 }, 0);
  const isBlack = slotValue({ rubber: 1, secondary: 1 }, 0);
  const facing = dot(normalWorld, vec3(-0.52, 0.62, 0.59));
  const shade = mix(mix(float(0.62), float(0.3), step(0.02, facing)), float(0), step(0.42, facing));
  // I riflessi del metallo a china: una fascia nera obliqua e un filo accanto.
  const sweep = fract(positionLocal.x.mul(0.9).add(positionLocal.y.mul(1.25)).add(positionLocal.z.mul(0.5)).add(slots.seed.mul(0.37)));
  const streak = max(step(0.62, sweep).mul(step(sweep, 0.8)), step(0.84, sweep).mul(step(sweep, 0.87)));
  const metal = max(shade, streak.mul(0.96).mul(step(-0.3, facing)));
  const dark = max(shade.add(0.55), float(0.62)).sub(step(0.9, sweep).mul(0.6)).clamp(0, 1);
  // Il liquido ha la trama della texture originale: chiaro in alto, scuro in basso, un pixel bianco ogni cinque in diagonale.
  const cell = vec2(positionLocal.x.add(positionLocal.z), positionLocal.y).div(0.1125).floor();
  // Solo il liquido è acceso: targhette e scintille restano a tinta piena.
  const isLiquid = step(0.01, slots.glow).mul(isColor);
  const pixel = step(fract(cell.x.add(cell.y).div(5).add(0.01)), 0.15);
  const liquid = max(shade.mul(0.8), smoothstep(1.05, -0.1, positionLocal.y).mul(0.42).mul(isLiquid));
  const glass = max(float(0.1), step(0.55, sweep).mul(step(sweep, 0.75)).mul(0.22));
  const ink = mix(mix(mix(mix(shade, metal, isMetal), dark, isDark), glass, isGlass), liquid, isColor);
  const solid = new THREE.MeshBasicNodeMaterial();
  // Nero, colore, un numero che cambia da un pezzo all'altro e da una faccia all'altra, e 0 dove c'è la fiala (il fondo scrive 1).
  solid.outputNode = vec4(
    max(ink, isBlack),
    max(isColor.mul(mix(1, 0, pixel.mul(isLiquid).mul(step(ink, 0.36)))), slots.hover.mul(0.55)),
    // Le colonne del liquido sono una cosa sola: tra l'una e l'altra non deve correre nessuna riga.
    mix(fract(slots.seed.mul(0.6180339).add(dot(normalWorld, vec3(0.23, 0.13, 0.07)))), 0.5, isLiquid),
    0,
  );

  // ---------------------------------------------------------------- atlante delle vignette
  const atlas = new THREE.RenderTarget(CELL * GRID, CELL * GRID, { type: THREE.UnsignedByteType, samples: 4 });
  atlas.texture.name = 'output';
  const lens = new THREE.PerspectiveCamera(32, 1, 0.05, 30);
  const point = new THREE.Vector3();
  const seat = new THREE.Vector3();
  const star = rig.root.getObjectByName('stella')!;
  // WebGPU pulisce tutto l'atlante in una volta, WebGL2 solo il riquadro in cui si disegna.
  const clearsByCell = 'isWebGLBackend' in renderer.backend;

  function shoot(shots: readonly Shot[]): void {
    const scene = environment.parent as THREE.Scene | null;
    if (!scene) return;
    const before = renderer.getRenderTarget();
    // Nelle inquadrature strette la stella sarebbe solo una macchia nera.
    const hadStar = star.visible;
    star.visible = false;
    const { autoClear } = renderer;
    renderer.setRenderTarget(atlas);
    atlas.scissorTest = true;
    for (let i = 1; i < shots.length; i++) {
      const { aim, from, fov } = shots[i]!;
      const box = boxValues[i]!;
      lens.fov = fov;
      lens.aspect = box.z / box.w;
      lens.updateProjectionMatrix();
      rig.root.localToWorld(point.set(aim[0], aim[1], aim[2]));
      lens.position.copy(point).add(seat.set(from[0], from[1], from[2]));
      lens.lookAt(point);
      const x = (i % GRID) * CELL;
      const y = Math.floor(i / GRID) * CELL;
      atlas.viewport.set(x, y, CELL, CELL);
      atlas.scissor.set(x, y, CELL, CELL);
      renderer.autoClear = i === 1 || clearsByCell;
      renderer.render(scene, lens);
    }
    star.visible = hadStar;
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(before);
  }

  // ---------------------------------------------------------------- valori della tavola
  const spotColor = uniform(new THREE.Color(POWERS[0]!.hex));
  const charge = uniform(0);
  const beat = uniform(0);
  const freeze = uniform(0);
  /** Centro della fiala sulla pagina. */
  const focus = uniform(new THREE.Vector2(0.5, 0.4));
  /** Raggio libero intorno alla fiala, in altezze di pagina. */
  const reach = uniform(0.4);
  const FAR = 99;
  const edgeValues = Array.from({ length: SHOTS * 4 }, () => new THREE.Vector3(0, 0, FAR));
  /** Centro e misura del riquadro che ogni inquadratura riempie. */
  const boxValues = Array.from({ length: SHOTS }, () => new THREE.Vector4(0, 0, 1, 1));
  /** Fondo, linee, colore, seme. */
  const lookValues = Array.from({ length: SHOTS }, () => new THREE.Vector4());
  /** Rumori della carica: posizione, larghezza e giro. */
  const humValues = Array.from({ length: 3 }, () => new THREE.Vector4());
  const panelEdges = uniformArray(edgeValues, 'vec3');
  const panelMap = uniformArray(boxValues, 'vec4');
  const panelLook = uniformArray(lookValues, 'vec4');
  const hums = uniformArray(humValues, 'vec4');
  const canvas = document.createElement('canvas');
  canvas.width = LETTERING.w;
  canvas.height = LETTERING.h;
  const pen = canvas.getContext('2d', { willReadFrequently: false })!;
  const letters = new THREE.CanvasTexture(canvas);
  letters.generateMipmaps = true;
  letters.minFilter = THREE.LinearMipmapLinearFilter;
  letters.anisotropy = 4;
  /** Posizione, larghezza e giro del rumore grande. */
  const bang = uniform(new THREE.Vector4(0, 0, 0, 0));
  /** Quanto si legge il rumore grande: quelli della carica gli lasciano il posto. */
  const loud = uniform(0);

  // ---------------------------------------------------------------- tipografia
  /** Un punto tipografico: un settecentoventesimo dell'altezza, meno se la tavola è piccola come sul telefono. */
  const point720 = uniform(1 / 720);
  const pt = (size: number): FloatNode => point720.mul(size) as unknown as FloatNode;

  /** Da coordinate di pagina a coordinate 0-1 dello schermo. */
  const toUv = (p: Vec2Node): Vec2Node => vec2(p.x.mul(screenSize.y).div(screenSize.x), p.y) as unknown as Vec2Node;

  /** Retino a 45 gradi: il punto cresce con il tono, oltre l'85% è nero pieno. */
  const screentone = Fn(([p, tone, size]: [Vec2Node, FloatNode, FloatNode]) => {
    const px = float(1).div(screenSize.y);
    const turned = vec2(p.x.add(p.y), p.y.sub(p.x)).mul(Math.SQRT1_2).div(size);
    const d = length(fract(turned).sub(0.5)).mul(size);
    const r = sqrt(tone.clamp(0, 1).div(Math.PI)).mul(size).mul(1.06);
    const dots = smoothstep(r.add(px.mul(0.8)), r.sub(px.mul(0.8)), d).mul(step(0.02, tone));
    return max(dots, smoothstep(0.84, 0.88, tone));
  }) as unknown as (p: Vec2Node, tone: FloatNode, size: FloatNode) => FloatNode;

  /** Linee di concentrazione: cunei che si allargano verso i bordi, con inizio e spessore a caso. */
  const burstLines = Fn(([d, inner, thickness, count, seed]: [Vec2Node, FloatNode, FloatNode, FloatNode, FloatNode]) => {
    const px = float(1).div(screenSize.y);
    const r = length(d);
    const turn = atan(d.y, d.x).div(Math.PI * 2).add(0.5).mul(count);
    const id = turn.floor();
    const roll = hash(id.add(seed.mul(131)));
    const width = hash(id.mul(3.7).add(seed.mul(57)).add(11));
    const start = inner.mul(roll.mul(0.85).add(0.78));
    const half = smoothstep(0, 0.55, r.sub(start)).mul(thickness).mul(width.mul(0.9).add(0.35));
    const off = abs(fract(turn).sub(0.5).add(roll.sub(0.5).mul(0.35)));
    const soft = px.mul(count).div(r.max(0.02).mul(Math.PI * 2));
    return smoothstep(half.add(soft), half.sub(soft), off).mul(step(start, r));
  }) as unknown as (d: Vec2Node, inner: FloatNode, thickness: FloatNode, count: FloatNode, seed: FloatNode) => FloatNode;

  /** Linee parallele inclinate come i pannelli, con interruzioni. */
  const speedLines = Fn(([p, seed]: [Vec2Node, FloatNode]) => {
    const across = p.x.mul(0.34).add(p.y).mul(130);
    const id = across.floor();
    const roll = hash(id.add(seed.mul(91)));
    const run = fract(p.x.sub(p.y.mul(0.34)).mul(1.4).add(roll.mul(7)).add(seed.mul(0.31)));
    const half = roll.mul(0.34).mul(smoothstep(0, 0.35, run)).mul(smoothstep(1, 0.75, run));
    return smoothstep(half.add(0.12), half.sub(0.12), abs(fract(across).sub(0.5))).mul(step(0.35, roll));
  }) as unknown as (p: Vec2Node, seed: FloatNode) => FloatNode;

  /** Ciò che la fiala lascia sulla carta: nero, colore, e quanto copre. */
  interface Print {
    ink: FloatNode;
    spot: FloatNode;
    cover: FloatNode;
  }

  /** Inchiostra un'inquadratura: contorno grosso fuori, sottile sugli spigoli, retino nelle ombre. */
  function print(read: (p: Vec2Node) => Vec4Node, p: Vec2Node, weight: number, halo: number): Print {
    const here = read(p).toVar();
    const solidHere = here.a.oneMinus();
    // La mano non è ferma: lo spessore cambia lungo la linea.
    const hand = mx_noise_float(vec3(p.mul(26), beat)).mul(0.35).add(1);
    const wide = hand.mul(pt(2.5 * weight));
    const thin = hand.mul(pt(1.15 * weight));
    let most: FloatNode = solidHere as unknown as FloatNode;
    let least: FloatNode = solidHere as unknown as FloatNode;
    let crease: FloatNode = float(0) as unknown as FloatNode;
    let paper: FloatNode = solidHere as unknown as FloatNode;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const dir = vec2(Math.cos(a), Math.sin(a));
      const there = read(p.add(dir.mul(wide)) as unknown as Vec2Node).a.oneMinus();
      most = max(most, there) as unknown as FloatNode;
      least = min(least, there) as unknown as FloatNode;
      if (halo > 0) paper = max(paper, read(p.add(dir.mul(pt(halo))) as unknown as Vec2Node).a.oneMinus()) as unknown as FloatNode;
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.6;
      const there = read(p.add(vec2(Math.cos(a), Math.sin(a)).mul(thin)) as unknown as Vec2Node);
      const isOther = smoothstep(0.006, 0.03, abs(there.b.sub(here.b)));
      crease = max(crease, isOther.mul(there.a.oneMinus()).mul(solidHere)) as unknown as FloatNode;
    }
    // Nel fermo immagine i mezzi toni spariscono: solo bianco, nero e colore.
    const tone = mix(here.r, step(0.5, here.r), freeze);
    const dots = screentone(p, tone as unknown as FloatNode, pt(5.4 * weight));
    const outline = most.sub(least);
    const line = max(outline, crease);
    return {
      ink: max(line, dots.mul(solidHere)) as unknown as FloatNode,
      // La lastra del colore è un filo fuori registro, come nelle stampe economiche.
      spot: read(p.add(vec2(pt(1.6), pt(-1.2))) as unknown as Vec2Node).g as unknown as FloatNode,
      cover: max(paper, outline) as unknown as FloatNode,
    };
  }

  const isRunning = (kind: number, value: FloatNode): FloatNode => step(abs(value.sub(kind)), 0.25) as unknown as FloatNode;

  // ---------------------------------------------------------------- stato della pagina
  const spot = new THREE.Color();
  let layout: readonly Shot[] = REST;
  /** Secondi da quando le vignette hanno cominciato a cadere al loro posto. */
  let landed = 9;
  let layoutKey = '';
  let nextCheck = 0;
  let power = -1;
  let lastShot = -1;
  let hasFrozen = false;
  let aspect = 1.78;
  const area = { x: 0, y: 0, w: 1, h: 0.795 };
  const corners = new Float32Array(12);
  const sent = new Map<string, number>();
  const tagNames = rig.parts.map((_, i) => [`--pu-x${i}`, `--pu-y${i}`] as const);

  function send(name: `--${string}`, value: number): void {
    if (Math.abs((sent.get(name) ?? Number.NaN) - value) < 0.0008) return;
    sent.set(name, value);
    signal(name, value);
  }

  function measure(): void {
    const { left, top, right, bottom } = freeArea();
    aspect = camera.aspect;
    const key = [left, top, right, bottom, aspect].map((v) => v.toFixed(3)).join();
    if (key === layoutKey) return;
    layoutKey = key;
    area.x = left * aspect;
    area.y = top;
    area.w = (right - left) * aspect;
    area.h = bottom - top;
    focus.value.set(area.x + area.w / 2, area.y + area.h / 2);
    reach.value = Math.min(area.w, area.h) * 0.5;
    point720.value = THREE.MathUtils.clamp(reach.value * 2.7, 0.68, 1) / 720;
    lay();
  }

  /** Mette ogni vignetta al suo posto; appena cambiata la pagina arrivano una dopo l'altra, da fuori misura. */
  function lay(): void {
    for (let i = 0; i < SHOTS; i++) {
      const shot = layout[i];
      const t = shot ? easeOutExpo(Math.max(0, (landed - i * 0.04) / 0.22)) : 0;
      const isIn = shot && t > 0;
      if (!shot || !isIn) {
        for (let e = 0; e < 4; e++) edgeValues[i * 4 + e]!.set(0, 0, FAR);
        continue;
      }
      const quad = place(shot.quad, area);
      const minX = Math.max(0, Math.min(quad[0]![0], quad[3]![0]));
      const maxX = Math.max(quad[1]![0], quad[2]![0]);
      const minY = Math.max(0, Math.min(quad[0]![1], quad[1]![1]));
      const maxY = Math.max(quad[2]![1], quad[3]![1]);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const size = 1 + (1 - t) * 0.45;
      edges(quad.map(([x, y]) => [cx + (x - cx) * size, cy + (y - cy) * size] as const), corners);
      for (let e = 0; e < 4; e++) edgeValues[i * 4 + e]!.set(corners[e * 3]!, corners[e * 3 + 1]!, corners[e * 3 + 2]!);
      boxValues[i]!.set(cx, cy, (maxX - minX) * size, (maxY - minY) * size);
      lookValues[i]!.set(shot.tone, shot.lines, shot.spot, i * 1.7);
    }
  }

  function turnPage(next: readonly Shot[]): void {
    layout = next;
    landed = reducedMotion ? 9 : 0;
    lastShot = -1;
    lay();
  }

  measure();

  return {
    environment,
    background: vec4(0, 0, 0, 1),
    solid,
    compose({ uv, color }) {
      const page = Fn(() => {
        const px = float(1).div(screenSize.y).toVar();
        const p = vec2(uv.x.mul(screenSize.x).div(screenSize.y), uv.y).toVar();
        // I bordi delle vignette sono tirati a mano libera con la riga: quasi dritti.
        const drift = mx_noise_float(vec3(p.mul(3.1), 4)).mul(pt(1.6));
        const depth = float(-9).toVar();
        const index = float(0).toVar();
        for (let i = 0; i < SHOTS; i++) {
          let inside: FloatNode = float(FAR) as unknown as FloatNode;
          for (let e = 0; e < 4; e++) {
            const edge = panelEdges.element(i * 4 + e) as unknown as Vec3Node;
            inside = min(inside, dot(edge.xy, p).sub(edge.z)) as unknown as FloatNode;
          }
          index.assign(mix(index, float(i), step(depth, inside)));
          depth.assign(max(depth, inside));
        }
        depth.addAssign(drift);
        const box = panelMap.element(int(index.add(0.5))) as unknown as Vec4Node;
        const look = panelLook.element(int(index.add(0.5))) as unknown as Vec4Node;
        const isHero = step(index, 0.5);
        const inPanel = smoothstep(px.negate(), px, depth);

        // --- dentro la vignetta: fondo
        const fromFocus = p.sub(mix(box.xy, focus, isHero)).toVar();
        // Intorno alla fiala, che è alta e stretta, il vuoto è un ovale inclinato come lei.
        const oval = vec2(fromFocus.x.add(fromFocus.y.mul(SLANT)).mul(1.28), fromFocus.y);
        const seed = beat.add(look.w);
        const calm = burstLines(oval as unknown as Vec2Node, mix(reach.mul(1.12), reach.mul(0.62), charge) as unknown as FloatNode, mix(0.3, 0.62, charge) as unknown as FloatNode, float(120) as unknown as FloatNode, seed as unknown as FloatNode);
        const fierce = burstLines(oval as unknown as Vec2Node, reach.mul(0.74) as unknown as FloatNode, float(0.8) as unknown as FloatNode, float(64) as unknown as FloatNode, seed.add(3) as unknown as FloatNode);
        const heroInk = max(calm, fierce.mul(smoothstep(0.55, 1, charge)).mul(step(0.5, charge)));
        const smallRadial = burstLines(fromFocus.mul(1.6) as unknown as Vec2Node, box.w.mul(0.34) as unknown as FloatNode, float(0.55) as unknown as FloatNode, float(54) as unknown as FloatNode, seed as unknown as FloatNode);
        const parallel = speedLines(p, seed as unknown as FloatNode);
        const lines = max(max(heroInk.mul(isHero), smallRadial.mul(isRunning(1, look.y as unknown as FloatNode)).mul(isHero.oneMinus())), parallel.mul(isRunning(2, look.y as unknown as FloatNode)));
        // Il retino del fondo sfuma dal basso, come una foglia adesiva tagliata a mano.
        const fade = smoothstep(0.05, -0.6, p.y.sub(box.y).div(box.w)).mul(0.24);
        const backTone = mix(look.x.mul(step(look.x, 0.9)), fade, isHero.mul(step(look.x, 0.5)));
        const isNight = step(0.9, look.x);
        const backInk = max(screentone(p, backTone as unknown as FloatNode, pt(7)), abs(lines.sub(isNight))).toVar();
        const backSpot = look.z.toVar();

        // --- dentro la vignetta: la stessa fiala da un'altra parte
        const slot = vec2(index.mod(GRID), index.div(GRID).floor());
        const readShot = (at: Vec2Node): Vec4Node => {
          const local = at.sub(box.xy).div(box.zw).add(0.5).clamp(0.004, 0.996);
          return texture(atlas.texture, slot.add(local).div(GRID) as unknown as Vec2Node, float(0) as unknown as FloatNode) as unknown as Vec4Node;
        };
        const small = print(readShot, p as unknown as Vec2Node, 0.86, 0);
        const smallCover = small.cover.mul(isHero.oneMinus());
        backInk.assign(mix(backInk, small.ink, smallCover));
        backSpot.assign(mix(backSpot, small.spot, smallCover));

        // --- carta e bordi
        const border = smoothstep(pt(3.1), pt(1.7), abs(depth.sub(pt(1.4))));
        const inkOut = mix(float(0), backInk, inPanel).toVar();
        const spotOut = mix(float(0), backSpot, inPanel).toVar();
        inkOut.assign(max(inkOut, border));

        // --- rumori della carica, sopra le vignette e sotto la fiala
        const stamp = (at: Vec4Node, { x: left, y: top, w, h }: { x: number; y: number; w: number; h: number }, show: FloatNode): void => {
          const c = cos(at.w);
          const s = sin(at.w);
          const d = p.sub(at.xy);
          const high = (at.z as unknown as FloatNode).mul(h / w).max(0.0001);
          const local = vec2(d.x.mul(c).add(d.y.mul(s)).div(at.z.max(0.0001)), d.y.mul(c).sub(d.x.mul(s)).div(high)).add(0.5);
          const isIn = step(0, local.x).mul(step(local.x, 1)).mul(step(0, local.y)).mul(step(local.y, 1)).mul(step(0.001, at.z));
          const spotOn = local.mul(vec2(w, h)).add(vec2(left, top)).div(vec2(LETTERING.w, LETTERING.h));
          const sample = texture(letters, vec2(spotOn.x, spotOn.y.oneMinus())).rgb.mul(isIn);
          const cover = max(sample.r, sample.g).mul(show);
          inkOut.assign(mix(inkOut, sample.r, cover));
          spotOut.assign(mix(spotOut, sample.b, cover));
        };
        for (let i = 0; i < 3; i++) stamp(hums.element(i) as unknown as Vec4Node, LETTERING.hum, loud.oneMinus() as unknown as FloatNode);

        // --- la fiala vera, che esce dalla sua vignetta
        const live = print((at) => color(toUv(at)), p as unknown as Vec2Node, 1.12, 7);
        inkOut.assign(mix(inkOut, live.ink, live.cover));
        spotOut.assign(mix(spotOut, live.spot, live.cover));
        // Il rumore dello scoppio passa davanti a tutto: è la prima cosa che si legge.
        stamp(bang as unknown as Vec4Node, LETTERING.bang, loud as unknown as FloatNode);

        // --- stampa: carta, lastra del colore, lastra del nero
        const grain = mx_noise_float(vec3(p.mul(420), 1)).mul(0.012).add(mx_noise_float(vec3(p.mul(vec2(38, 90)), 2)).mul(0.008));
        const sheet = linear('#FCFBF7').add(grain);
        // Sotto il mezzo tono il colore va a punti anche lui: è il segno sul pezzo sotto il cursore.
        const spotDots = screentone(p.add(pt(2)) as unknown as Vec2Node, spotOut.mul(0.62) as unknown as FloatNode, pt(5.4));
        const plate = mix(spotDots, float(1), smoothstep(0.72, 0.9, spotOut)).mul(step(0.12, spotOut));
        const colored = mix(sheet, sheet.mul(spotColor), plate);
        const black = linear('#0B0C10').add(grain.mul(0.25));
        return mix(colored, black, inkOut.clamp(0, 1));
      });
      return page() as unknown as Vec3Node;
    },
    wipeSeconds: 0.8,
    wipe(uv, progress) {
      return diagnosis(uv, progress);
    },
    view: { elevation: 0.05, yaw: -0.34, pitch: 0.04 },
    onEnter() {
      layoutKey = '';
      nextCheck = 0;
      sent.clear();
      turnPage(REST);
      landed = reducedMotion ? 9 : -0.42;
    },
    onLeave() {
      star.visible = true;
      sent.clear();
    },
    update({ dt, time, tick12, onTwos, explode }) {
      if (time > nextCheck || camera.aspect !== aspect) {
        nextCheck = time + 0.3;
        measure();
      }
      if (state.power !== power) {
        power = state.power;
        const { bang: loud, hum, hex } = POWERS[power]!;
        paintLettering(pen, loud, hum);
        letters.needsUpdate = true;
        spot.set(hex);
        lastShot = -1;
      }
      spotColor.value.lerp(spot, reducedMotion ? 1 : Math.min(1, dt * 14));

      const isOut = state.burst >= 0 && state.burst < BURST_HOLD;
      // Voltare pagina è un lampo a tutta tavola: con movimento ridotto si resta su questa e il rumore grande sfuma.
      const isTurned = isOut && !reducedMotion;
      const isStill = reducedMotion || (isOut && state.burst > BURST_OPEN);
      // Allo scoppio il fondo è già nero a raggiera: la stella coprirebbe le altre vignette.
      star.visible = !isTurned;
      if (isTurned && layout !== BURST) turnPage(BURST);
      if (!isTurned && layout === BURST) {
        turnPage(REST);
        hasFrozen = false;
      }
      // Dopo sei decimi anche l'ultima vignetta è al suo posto.
      if (landed < 0.6) {
        landed += dt;
        lay();
      }
      charge.value = isOut ? 1 : state.charge * (1 - explode);
      freeze.value = isTurned ? 1 : 0;
      loud.value = reducedMotion ? THREE.MathUtils.clamp(loud.value + (isOut ? dt : -dt) * 2.5, 0, 1) : isOut ? 1 : 0;
      // Le linee si ridisegnano a scatti: piano a riposo, a ogni disegno quando la fiala trema.
      if (onTwos && !isStill && tick12 % (state.charge > 0.05 ? 1 : 5) === 0) beat.value = (beat.value + 1) % 97;

      if (isOut) {
        const t = reducedMotion ? 1 : easeOutExpo(Math.min(1, Math.max(0, state.burst - 0.12) / 0.2));
        const wide = area.w * 0.9;
        bang.value.set(area.x + area.w * 0.47, area.y + area.h * 0.83, t > 0 ? wide * (1.5 - t * 0.5) : 0, -0.13);
      }
      if (isTurned) {
        if (!hasFrozen && state.burst >= BURST_OPEN) {
          hasFrozen = true;
          shoot(BURST);
        } else if (state.burst < BURST_OPEN) shoot(BURST);
      } else if (lastShot < 0 || (onTwos && !reducedMotion && tick12 !== lastShot)) {
        lastShot = tick12;
        shoot(REST);
      }
      // I rumori piccoli compaiono uno per volta mentre la carica sale.
      for (let i = 0; i < 3; i++) {
        const open = easeOutExpo(Math.min(1, Math.max(0, charge.value - 0.12 - i * 0.26) / 0.1));
        const shiver = isStill ? 0 : ((tick12 * 7 + i * 5) % 5) * 0.002 - 0.004;
        const [u, v, size, turn] = HUMS[i]!;
        humValues[i]!.set(area.x + area.w * u + shiver, area.y + area.h * v - shiver, open * area.w * size * (1 + state.charge * 0.25), turn);
      }

      send('--pu-charge', state.charge);
      send('--pu-ghost', state.ghost);
      send('--pu-power', state.power);
      send('--pu-burst', isOut ? 1 : 0);
      if (explode > 0.02) {
        for (let i = 0; i < rig.parts.length; i++) {
          const { anchor, object } = rig.parts[i]!;
          object.localToWorld(point.copy(anchor)).project(camera);
          send(tagNames[i]![0], point.x * 0.5 + 0.5);
          send(tagNames[i]![1], 0.5 - point.y * 0.5);
        }
      }
    },
    dispose() {
      solid.dispose();
      atlas.dispose();
      letters.dispose();
    },
  };
}

/** Dove si stampano i rumori della carica: posizione nel riquadro, larghezza e giro. */
const HUMS = [
  [0.83, 0.17, 0.21, -0.2],
  [0.24, 0.63, 0.19, -0.32],
  [0.76, 0.74, 0.27, -0.12],
] as const;

/**
 * Il passaggio è la striscia che nella mod annuncia la diagnosi: una fascia nera e cremisi a -6 gradi con la
 * radiografia di un dito e un'articolazione accesa. Entra da sinistra, sta un attimo, poi si apre sulla pagina.
 */
const diagnosis = (uv: Vec2Node, progress: FloatNode): { mask: FloatNode; front: Vec4Node } => {
  const q = vec2(uv.x.sub(0.5).mul(screenSize.x).div(screenSize.y), uv.y.sub(0.5));
  const c = Math.cos(0.1047);
  const s = Math.sin(0.1047);
  // Assi della fascia: `x` la percorre, `y` la attraversa.
  const x = q.x.mul(c).sub(q.y.mul(s));
  const y = q.y.mul(c).add(q.x.mul(s));
  const wide = screenSize.x.div(screenSize.y);
  const enter = smoothstep(0, 0.3, progress);
  const open = smoothstep(0.58, 1, progress);
  const gap = open.mul(open).mul(1.35);
  const px = float(1.2).div(screenSize.y);
  const reached = step(x, mix(wide.mul(-0.75), wide.mul(0.85), enter)).mul(step(0.0001, progress));
  const side = abs(y);
  const mask = step(side, gap).mul(step(0.0001, open));
  // Le due metà della fascia si allontanano insieme al varco.
  const half = float(0.18);
  const inside = side.sub(gap);
  const band = step(0, inside).mul(step(inside, half)).mul(reached);
  const under = step(0, inside).mul(step(abs(y.sub(0.014)).sub(gap), half.add(0.012))).mul(reached);
  const edge = smoothstep(px.mul(4), px.mul(3), abs(inside.sub(half.sub(0.012)))).mul(band);
  const row = y.mul(70);
  const roll = hash(row.floor().add(200));
  const dash = step(0.62, roll).mul(step(abs(fract(row).sub(0.5)), 0.1)).mul(step(0.45, fract(x.mul(0.7).add(roll.mul(9)).sub(progress.mul(3)))));
  // Lastra: metatarso, due falangi, un'articolazione sola accesa.
  const bone = (from: number, to: number, thick: number): FloatNode => {
    const t = clamp(x.sub(from).div(to - from), 0, 1);
    const flare = abs(t.sub(0.5)).mul(2).pow(3).mul(thick * 0.55);
    return smoothstep(px, px.negate(), length(vec2(x.sub(mix(from, to, t)), y)).sub(flare.add(thick))) as unknown as FloatNode;
  };
  const bones = max(max(bone(-0.3, -0.03, 0.026), bone(0.045, 0.16, 0.021)), bone(0.21, 0.27, 0.018));
  const film = step(abs(x.add(y.mul(SLANT))), 0.42).mul(step(side, 0.13));
  const grid = max(step(fract(x.mul(22)), 0.04), step(fract(y.mul(22)), 0.04));
  const joint = smoothstep(0.062, 0.03, length(vec2(x.sub(0.008), y)));
  const plate = film.mul(smoothstep(0.16, 0.3, progress)).mul(smoothstep(0.66, 0.58, progress));
  const night = linear('#0B0C10');
  const crimson = linear('#C8102E');
  const xray = mix(mix(linear('#131A22'), linear('#2A3846'), grid), linear('#DCE9F2'), bones.mul(0.92));
  let tint = mix(night, linear('#5A1220'), dash) as unknown as Vec3Node;
  tint = mix(tint, xray, plate) as unknown as Vec3Node;
  tint = mix(tint, linear('#FFD400'), joint.mul(plate)) as unknown as Vec3Node;
  tint = mix(tint, crimson, edge) as unknown as Vec3Node;
  const alpha = max(band, under);
  return { mask: mask as unknown as FloatNode, front: vec4(mix(crimson, tint, band).mul(alpha), alpha) as unknown as Vec4Node };
};
