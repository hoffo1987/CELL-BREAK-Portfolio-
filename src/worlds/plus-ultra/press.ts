import * as THREE from 'three/webgpu';
import {
  abs, atan, cos, dot, float, Fn, fract, hash, If, int, length, max, min, mix,
  screenSize, sin, smoothstep, step, texture, uniform, uniformArray, vec2, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers } from '../../engine/worlds/types';
import type { Atlas } from './atlas';
import { PRINTED, SET } from './ink';
import { SHEET } from './letters';
import { PANELS } from './page';
import { SLANT } from './powers';
import { num, type Tones } from './tones';

/**
 * La composizione: vignette, fondi, linee, rumori e la fiala vera diventano tre lastre in una sola immagine.
 * Rosso = nero, verde = colore del potere, blu = cremisi, che serve solo alla striscia della diagnosi, alfa = carta libera:
 * 1 lo sfondo, metà un disegno, che è stampato e si crepa col foglio, 0 la fiala, che esce dal foglio e sta davanti alle crepe.
 */

/** Quante parole può portare una tavola: le prime stanno sotto alla fiala, le altre davanti a tutto. */
export const WORDS_UNDER = 4;
const WORDS_OVER = 4;
const WORDS_ALL = WORDS_UNDER + WORDS_OVER;
/** Una retta così lontana che la vignetta non c'è. */
export const FAR = 99;
/** Aria tra una vignetta raddrizzata e quelle che copre, in punti. */
const GUTTER = 7;

export type Press = ReturnType<typeof createPress>;

export function createPress({ reach, pt, noise, screentone, burstLines, speedLines }: Tones, letters: THREE.Texture, atlas: Atlas, boxes: readonly THREE.Vector4[]) {
  const values = {
    charge: uniform(0),
    beat: uniform(0),
    freeze: uniform(0),
    /** Centro della fiala sulla pagina, in altezze di pagina. */
    focus: uniform(new THREE.Vector2(0.5, 0.4)),
    /** La vignetta tirata fuori dalla fila, -1 se nessuna. */
    raised: uniform(-1),
    /** Le quarantotto linee dai bordi: quanto arrivano verso il centro. */
    rays: uniform(0),
    /** 1 = la fiala resta tutta dentro la sua vignetta. Nei primissimi piani coprirebbe anche i comandi. */
    keep: uniform(0),
    /** La striscia della diagnosi: centro, mezza lunghezza e mezza altezza. */
    strip: uniform(new THREE.Vector4()),
    /** Dove comincia e dove finisce la pellicola lungo la striscia, e quanto hanno corso i tratti. */
    film: uniform(new THREE.Vector3()),
    /** La vignetta con il piede e quella, nascosta, con le sue ossa. */
    plate: uniform(new THREE.Vector2(1, 2)),
    edges: Array.from({ length: PANELS * 4 }, () => new THREE.Vector3(0, 0, FAR)),
    /** Fondo, linee, colore, seme. */
    looks: Array.from({ length: PANELS }, () => new THREE.Vector4()),
    /** Bozza, ha una sua ripresa, colore fuori registro in punti. */
    moods: Array.from({ length: PANELS }, () => new THREE.Vector3()),
    /** Posizione, larghezza e giro di ogni parola, e il suo ritaglio sul foglio dei caratteri, 0-1. */
    words: Array.from({ length: WORDS_ALL }, () => new THREE.Vector4()),
    cuts: Array.from({ length: WORDS_ALL }, () => new THREE.Vector4(0, 0, 1, 1)),
  };
  const { charge, beat, freeze, focus, raised, rays, keep, strip, film, plate } = values;
  const panelEdges = uniformArray(values.edges, 'vec3');
  const panelMap = uniformArray(boxes as THREE.Vector4[], 'vec4');
  const panelLook = uniformArray(values.looks, 'vec4');
  const panelMood = uniformArray(values.moods, 'vec3');
  const panelCell = uniformArray(atlas.cells, 'vec4');
  const words = uniformArray(values.words, 'vec4');
  const cuts = uniformArray(values.cuts, 'vec4');

  /** Da coordinate di pagina a coordinate 0-1 dello schermo. */
  const toUv = (p: Vec2Node): Vec2Node => vec2(p.x.mul(screenSize.y).div(screenSize.x), p.y) as unknown as Vec2Node;
  const isRunning = (kind: number, value: FloatNode): FloatNode => step(abs(value.sub(kind)), 0.25) as unknown as FloatNode;

  /** Ciò che un'inquadratura lascia sulla carta: nero, colore, quanto copre tutto e quanto copre la sola fiala col suo alone. */
  interface Print {
    ink: FloatNode;
    spot: FloatNode;
    cover: FloatNode;
    vial: FloatNode;
    /** 1 = è stampato sulla pagina, come la stella dietro alla fiala: appartiene al foglio col suo contorno e il suo alone. */
    flat: FloatNode;
  }

  /** Inchiostra un'inquadratura: contorno grosso fuori, sottile sugli spigoli, retino nelle ombre. `night` = il fondo è nero. */
  function print(read: (p: Vec2Node) => Vec4Node, p: Vec2Node, weight: number, halo: number, draft: FloatNode, slip: FloatNode, night: FloatNode): Print {
    const here = read(p).toVar();
    const isSolid = (v: Vec4Node): FloatNode => v.a.oneMinus().div(1 - SET).clamp(0, 1) as unknown as FloatNode;
    const isVial = (v: Vec4Node): FloatNode => float(SET).sub(v.a).div(SET).clamp(0, 1) as unknown as FloatNode;
    const isPrinted = (v: Vec4Node): FloatNode => step(v.a, PRINTED / 2) as unknown as FloatNode;
    // Tolleranza stretta: sul bordo di ciò che è stampato la lettura passa anche per lo zero della fiala.
    const isReal = (v: Vec4Node): FloatNode => step(abs(v.a), 0.02) as unknown as FloatNode;
    const solidHere = isSolid(here as unknown as Vec4Node).toVar();
    const vialHere = isVial(here as unknown as Vec4Node).toVar();
    // La mano non è ferma: lo spessore cambia lungo la linea.
    const hand = noise(p.add(beat.mul(0.37)) as unknown as Vec2Node, 1.1).g.sub(0.5).mul(0.8).add(1);
    const wide = hand.mul(pt(2.5 * weight));
    const thin = hand.mul(pt(1.15 * weight));
    let most: FloatNode = solidHere as unknown as FloatNode;
    let least: FloatNode = solidHere as unknown as FloatNode;
    let mostVial: FloatNode = vialHere as unknown as FloatNode;
    let leastVial: FloatNode = vialHere as unknown as FloatNode;
    let crease = num(0);
    let blackest: FloatNode = here.r as unknown as FloatNode;
    let whitest: FloatNode = here.r as unknown as FloatNode;
    let paper: FloatNode = vialHere as unknown as FloatNode;
    let nearPrinted = isPrinted(here as unknown as Vec4Node);
    let nearReal = isReal(here as unknown as Vec4Node);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const dir = vec2(Math.cos(a), Math.sin(a));
      const there = read(p.add(dir.mul(wide)) as unknown as Vec2Node).toVar() as unknown as Vec4Node;
      most = max(most, isSolid(there)) as unknown as FloatNode;
      least = min(least, isSolid(there)) as unknown as FloatNode;
      mostVial = max(mostVial, isVial(there)) as unknown as FloatNode;
      leastVial = min(leastVial, isVial(there)) as unknown as FloatNode;
      nearPrinted = max(nearPrinted, isPrinted(there)) as unknown as FloatNode;
      nearReal = max(nearReal, isReal(there)) as unknown as FloatNode;
      if (halo > 0) {
        const around = read(p.add(dir.mul(pt(halo))) as unknown as Vec2Node).toVar() as unknown as Vec4Node;
        paper = max(paper, isVial(around)) as unknown as FloatNode;
        nearPrinted = max(nearPrinted, isPrinted(around)) as unknown as FloatNode;
        nearReal = max(nearReal, isReal(around)) as unknown as FloatNode;
      }
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.6;
      const there = read(p.add(vec2(Math.cos(a), Math.sin(a)).mul(thin)) as unknown as Vec2Node).toVar() as unknown as Vec4Node;
      // Soglia stretta: su una superficie curva il numero cambia piano, e una soglia larga la sporcherebbe di grigio.
      // Tra la fiala e la stella decide il livello: con due numeri vicini il pixel a metà non somiglierebbe a nessuno dei due, e la riga si spezzerebbe.
      const isOther = max(smoothstep(0.012, 0.022, abs(there.b.sub(here.b))), step(0.1, abs(there.a.sub(here.a))));
      crease = max(crease, isOther.mul(isSolid(there)).mul(solidHere)) as unknown as FloatNode;
      blackest = max(blackest, there.r) as unknown as FloatNode;
      whitest = min(whitest, there.r) as unknown as FloatNode;
    }
    // Nel fermo immagine i mezzi toni spariscono: solo bianco, nero e colore. In bozza resta solo la linea.
    const tone = mix(here.r, step(0.5, here.r), freeze).mul(draft.oneMinus());
    // Tra un nero pieno e un bianco pieno il pixel a metà è un bordo, non un mezzo tono: col retino diventerebbe un tratteggio.
    const isCut = step(0.75, blackest.sub(whitest));
    const dots = mix(screentone(p, tone as unknown as FloatNode, pt(5.4 * weight)), tone, isCut);
    const vialEdge = mostVial.sub(leastVial);
    const outline = max(most.sub(least), vialEdge);
    // Dentro all'alone della fiala non si vede ciò che le sta dietro.
    const inside = halo > 0 ? mix(solidHere, vialHere, step(0.01, paper)) : solidHere;
    // Sul nero un contorno nero non si vedrebbe: la metà che sta fuori dal pezzo è un filo di carta.
    const line = max(outline.mul(mix(1, solidHere, night)), crease.mul(inside));
    return {
      ink: max(line, dots.mul(inside)) as unknown as FloatNode,
      // La lastra del colore è un filo fuori registro, come nelle stampe economiche.
      spot: read(p.add(vec2(pt(1.6).add(slip), pt(-1.2).sub(slip.mul(0.4)))) as unknown as Vec2Node).g.mul(draft.oneMinus()) as unknown as FloatNode,
      cover: max(max(solidHere, paper), outline) as unknown as FloatNode,
      vial: max(paper, vialEdge) as unknown as FloatNode,
      flat: max(isPrinted(here as unknown as Vec4Node), nearPrinted.mul(nearReal.oneMinus())) as unknown as FloatNode,
    };
  }

  /** Le quarantotto linee cinetiche: partono dai bordi dello schermo, non da un cerchio attorno al soggetto. */
  const edgeRays = Fn(([p, amount]: [Vec2Node, FloatNode]) => {
    const wide = screenSize.x.div(screenSize.y);
    const d = p.sub(focus).toVar();
    const r = length(d).max(0.0001).toVar();
    const dir = d.div(r).toVar();
    const farX = mix(focus.x, wide.sub(focus.x), step(0, dir.x)).div(abs(dir.x).max(0.0001));
    const farY = mix(focus.y, focus.y.oneMinus(), step(0, dir.y)).div(abs(dir.y).max(0.0001));
    const border = min(farX, farY);
    const turn = atan(d.y, d.x).div(Math.PI * 2).add(0.5).mul(48);
    const id = turn.floor();
    const roll = hash(id.add(3));
    const tip = border.mul(amount.mul(roll.mul(0.42).add(0.3)).oneMinus());
    const half = r.sub(tip).div(border).max(0).mul(hash(id.add(77)).mul(0.5).add(0.55)).min(0.47);
    const soft = float(48).div(screenSize.y).div(r.mul(Math.PI * 2));
    return smoothstep(half.add(soft), half.sub(soft), abs(fract(turn).sub(0.5).add(roll.sub(0.5).mul(0.1)))).mul(step(tip, r)).mul(step(0.001, amount));
  }) as unknown as (p: Vec2Node, amount: FloatNode) => FloatNode;

  function layout({ uv, color }: WorldBuffers): Vec4Node {
    const page = Fn(() => {
      const px = float(1).div(screenSize.y).toVar();
      const p = vec2(uv.x.mul(screenSize.x).div(screenSize.y), uv.y).toVar();
      // I bordi delle vignette sono tirati a mano libera con la riga: quasi dritti.
      const drift = noise(p as unknown as Vec2Node, 3.4).g.sub(0.5).mul(pt(3.4));
      const depth = float(-9).toVar();
      const index = float(0).toVar();
      const over = float(-9).toVar();
      for (let i = 0; i < PANELS; i++) {
        let inside: FloatNode = float(FAR) as unknown as FloatNode;
        for (let e = 0; e < 4; e++) {
          const edge = panelEdges.element(i * 4 + e) as unknown as Vec3Node;
          inside = min(inside, dot(edge.xy, p).sub(edge.z)) as unknown as FloatNode;
        }
        const is = inside.toVar();
        index.assign(mix(index, float(i), step(depth, is)));
        depth.assign(max(depth, is));
        over.assign(mix(over, is, isRunning(i, raised as unknown as FloatNode)));
      }
      // Una vignetta raddrizzata passa davanti a tutte, fiala compresa, con un filo di carta attorno.
      const isOver = step(pt(-GUTTER), over).toVar();
      index.assign(mix(index, raised, isOver));
      depth.assign(mix(depth, over, isOver));
      depth.addAssign(drift);
      const box = (panelMap.element(int(index.add(0.5))) as unknown as Vec4Node).toVar();
      const look = (panelLook.element(int(index.add(0.5))) as unknown as Vec4Node).toVar();
      const mood = (panelMood.element(int(index.add(0.5))) as unknown as Vec3Node).toVar();
      const isHero = step(index, 0.5);
      const inPanel = smoothstep(px.negate(), px, depth).toVar();

      // --- dentro la vignetta: fondo
      const fromFocus = p.sub(mix(box.xy, focus, isHero)).toVar();
      // Intorno alla fiala, che è alta e stretta, il vuoto è un ovale inclinato come lei.
      const oval = vec2(fromFocus.x.add(fromFocus.y.mul(SLANT)).mul(1.28), fromFocus.y) as unknown as Vec2Node;
      const seed = beat.add(look.w) as unknown as FloatNode;
      const lines = float(0).toVar();
      const kind = look.y as unknown as FloatNode;
      If(kind.greaterThan(0.5).and(kind.lessThan(1.5)), () => {
        const clear = mix(reach.mul(1.12), reach.mul(0.62), charge) as unknown as FloatNode;
        const calm = burstLines(oval, clear, mix(0.3, 0.62, charge) as unknown as FloatNode, num(120), seed);
        // Le più grosse entrano come fili e ingrassano con la carica: in dissolvenza sarebbero grigie, e in stampa il grigio non c'è.
        const bold = smoothstep(0.5, 1, charge).mul(0.8) as unknown as FloatNode;
        const fierce = burstLines(oval, reach.mul(0.74) as unknown as FloatNode, bold, num(64), seed.add(20) as unknown as FloatNode);
        const heroInk = max(calm, fierce.mul(step(0.5, charge)));
        const small = burstLines(fromFocus.mul(1.6) as unknown as Vec2Node, box.w.mul(0.34) as unknown as FloatNode, num(0.55), num(54), seed);
        lines.assign(mix(small, heroInk, isHero));
      }).ElseIf(kind.greaterThan(1.5).and(kind.lessThan(2.5)), () => {
        lines.assign(speedLines(p as unknown as Vec2Node, seed));
      }).ElseIf(kind.greaterThan(2.5), () => {
        // La griglia su cui la mod imposta i pannelli: verticali a dodici gradi, orizzontali dritte.
        const cell = vec2(fromFocus.x.add(fromFocus.y.mul(SLANT)), fromFocus.y).div(pt(34));
        const near = abs(fract(cell).sub(0.5)).sub(0.5).negate().mul(pt(34));
        const major = abs(fract(cell.div(4)).sub(0.5)).sub(0.5).negate().mul(pt(136));
        lines.assign(max(smoothstep(pt(0.9), pt(0.3), min(near.x, near.y)).mul(0.5), smoothstep(pt(1.5), pt(0.7), min(major.x, major.y))));
      });
      // Il retino del fondo sfuma dal basso, come una foglia adesiva tagliata a mano.
      const fade = smoothstep(0.02, -0.62, p.y.sub(box.y).div(box.w)).mul(0.26);
      const backTone = mix(look.x.mul(step(look.x, 0.9)), fade, isHero.mul(step(look.x, 0.01)).mul(step(kind, 2.5)));
      const isNight = step(0.9, look.x);
      const backInk = max(screentone(p as unknown as Vec2Node, backTone as unknown as FloatNode, pt(7)), abs(lines.sub(isNight))).toVar();
      const backSpot = look.z.toVar();

      // --- dentro le vignette piccole: ciò che vede la loro camera
      const cell = (panelCell.element(int(index.add(0.5))) as unknown as Vec4Node).toVar();
      const readView = (at: Vec2Node): Vec4Node => {
        const local = at.sub(box.xy).div(box.zw).add(0.5).clamp(0.004, 0.996);
        return atlas.read(cell.xy.add(local.mul(cell.zw)) as unknown as Vec2Node);
      };
      /** Quanto un pixel è coperto da qualcosa di disegnato, non da uno sfondo. */
      const drawn = float(0).toVar();
      If(mood.y.greaterThan(0.5), () => {
        const slip = pt(1).mul(mood.z) as unknown as FloatNode;
        const small = print(readView, p as unknown as Vec2Node, 0.86, 0, mood.x as unknown as FloatNode, slip, isNight as unknown as FloatNode);
        // L'inchiostro è già pesato su quanto il pezzo copre il pixel: mescolarlo ancora lascerebbe un filo grigio sui bordi.
        backInk.assign(backInk.mul(small.cover.oneMinus()).add(small.ink));
        backSpot.assign(mix(backSpot, small.spot, small.cover));
        drawn.assign(small.cover);
      });

      // --- la scena vera: i pezzi di scena restano nella loro vignetta
      const live = print((at) => color(toUv(at)), p as unknown as Vec2Node, 1.12, 7, num(0), num(0), num(0));
      backInk.assign(backInk.mul(live.cover.mul(isHero).oneMinus()).add(live.ink.mul(isHero)));
      backSpot.assign(mix(backSpot, live.spot, live.cover.mul(isHero)));
      drawn.assign(max(drawn, live.cover.mul(isHero)).mul(inPanel));

      // --- carta e bordi
      const inkOut = mix(float(0), backInk, inPanel).toVar();
      const spotOut = mix(float(0), backSpot, inPanel).toVar();
      const redOut = float(0).toVar();
      inkOut.assign(max(inkOut, smoothstep(pt(3.1), pt(1.7), abs(depth.sub(pt(1.4))))));
      If(rays.greaterThan(0.001), () => {
        const isRay = edgeRays(p as unknown as Vec2Node, rays as unknown as FloatNode);
        inkOut.assign(mix(inkOut, abs(isNight.mul(inPanel).sub(1)), isRay));
        spotOut.assign(spotOut.mul(isRay.oneMinus()));
      });

      /** Una parola del foglio dei caratteri, larga `at.z` e girata di `at.w`. */
      const stamp = (i: number): void => {
        const at = (words.element(i) as unknown as Vec4Node).toVar();
        If(at.z.greaterThan(0.001), () => {
          const cut = cuts.element(i) as unknown as Vec4Node;
          const c = cos(at.w);
          const s = sin(at.w);
          const d = p.sub(at.xy);
          const local = vec2(d.x.mul(c).add(d.y.mul(s)).div(at.z), d.y.mul(c).sub(d.x.mul(s)).div(at.z.mul(cut.w).div(cut.z))).add(0.5).toVar();
          const isIn = step(0, local.x).mul(step(local.x, 1)).mul(step(0, local.y)).mul(step(local.y, 1));
          const spotOn = cut.xy.add(local.clamp(0, 1).mul(cut.zw));
          // Quanti pixel del foglio cadono in un pixel dello schermo: senza, da lontano le lettere si sgranano.
          const reduction = cut.z.mul(SHEET).div(at.z.mul(screenSize.y)).max(1).log2();
          const sample = texture(letters, vec2(spotOn.x, spotOn.y.oneMinus()) as unknown as Vec2Node).level(reduction as unknown as FloatNode).rgb.mul(isIn);
          const cover = max(sample.r, sample.g);
          inkOut.assign(mix(inkOut, sample.r, cover));
          spotOut.assign(mix(spotOut, sample.b, cover));
          redOut.assign(redOut.mul(cover.oneMinus()));
        });
      };
      for (let i = 0; i < WORDS_UNDER; i++) stamp(i);

      // --- la striscia nera e cremisi, a -6 gradi come nella mod, con la pellicola dentro. Passa davanti a tutto, fiala compresa
      const veil = float(0).toVar();
      If(strip.w.greaterThan(0.001), () => {
        const c = Math.cos(0.1047);
        const s = Math.sin(0.1047);
        const q = p.sub(strip.xy);
        const x = q.x.mul(c).sub(q.y.mul(s)).toVar();
        const y = q.y.mul(c).add(q.x.mul(s)).toVar();
        const lean = x.add(y.mul(SLANT)).toVar();
        const half = strip.w;
        const inBand = smoothstep(px, px.negate(), abs(y).sub(half)).mul(smoothstep(px, px.negate(), abs(lean).sub(strip.z)));
        veil.assign(inBand);
        const underneath = smoothstep(px, px.negate(), abs(y.sub(pt(9))).sub(half)).mul(smoothstep(px, px.negate(), abs(lean.sub(pt(4))).sub(strip.z)));
        // Tratti che corrono lungo la striscia, uno per riga: lunghi e fermi al loro posto, non lampeggiano.
        const row = y.div(pt(11));
        const roll = hash(row.floor().add(200));
        const dash = step(0.5, roll).mul(step(abs(fract(row).sub(0.5)), 0.12)).mul(step(0.5, fract(x.mul(0.8).add(roll.mul(9)).sub(film.z))));
        const rim = smoothstep(pt(5.4), pt(4.4), half.sub(abs(y)));
        const mid = film.x.add(film.y).mul(0.5);
        const wide = film.y.sub(film.x).mul(0.5);
        const inFilm = smoothstep(px, px.negate(), abs(lean.sub(mid)).sub(wide)).mul(step(abs(y), half.sub(pt(12)))).mul(step(0.001, wide));
        const frame = smoothstep(pt(3), pt(2), abs(abs(lean.sub(mid)).sub(wide))).mul(step(abs(y), half.sub(pt(11))));
        // Le ossa cadono esattamente dove stanno nel piede: le due riprese sono fatte dalla stessa camera.
        const frameBox = (panelMap.element(int(plate.x.add(0.5))) as unknown as Vec4Node).toVar();
        const shotOf = (index: FloatNode) => {
          const cell = (panelCell.element(int(index.add(0.5))) as unknown as Vec4Node).toVar();
          return (at: Vec2Node): Vec4Node => atlas.read(cell.xy.add(at.sub(frameBox.xy).div(frameBox.zw).add(0.5).clamp(0.004, 0.996).mul(cell.zw)) as unknown as Vec2Node);
        };
        const readSkin = shotOf(plate.x as unknown as FloatNode);
        const readBone = shotOf(plate.y as unknown as FloatNode);
        const solid = (v: Vec4Node): FloatNode => v.a.oneMinus().div(1 - SET).clamp(0, 1) as unknown as FloatNode;
        const skin = readSkin(p as unknown as Vec2Node).toVar() as unknown as Vec4Node;
        const bone = readBone(p as unknown as Vec2Node).toVar() as unknown as Vec4Node;
        const isSkin = solid(skin).toVar();
        const isBone = solid(bone).toVar();
        let nearBone: FloatNode = isBone as unknown as FloatNode;
        let contour: FloatNode = num(0);
        for (const [dx, dy] of [[1, 0.4], [-0.4, 1], [-1, -0.4], [0.4, -1]] as const) {
          nearBone = max(nearBone, solid(readBone(p.add(vec2(pt(dx * 2.6), pt(dy * 2.6))) as unknown as Vec2Node))) as unknown as FloatNode;
          const there = readSkin(p.add(vec2(pt(dx * 1.2), pt(dy * 1.2))) as unknown as Vec2Node).toVar() as unknown as Vec4Node;
          const isFold = smoothstep(0.02, 0.04, abs(there.b.sub(skin.b))).mul(solid(there)).mul(isSkin);
          contour = max(contour, max(isFold, abs(solid(there).sub(isSkin)))) as unknown as FloatNode;
        }
        // È un negativo: fondo nero, la carne a puntini col suo contorno, le ossa bianche, più dense al centro, staccate dal resto.
        const lattice = max(step(fract(x.div(pt(30))), 0.045), step(fract(y.div(pt(30))), 0.045)).mul(0.36);
        const haze = screentone(p as unknown as Vec2Node, isSkin.mul(0.2) as unknown as FloatNode, pt(4.6));
        const boneInk = screentone(p as unknown as Vec2Node, bone.r.mul(0.72) as unknown as FloatNode, pt(5));
        const night = max(max(lattice.mul(isSkin.oneMinus()), haze), contour).mul(nearBone.oneMinus()).oneMinus();
        const filmInk = mix(night, boneInk, isBone);
        inkOut.assign(max(inkOut, underneath.mul(inBand.oneMinus())));
        spotOut.assign(spotOut.mul(max(inBand, underneath).oneMinus()));
        inkOut.assign(mix(inkOut, mix(max(max(dash, rim).oneMinus(), frame), filmInk, inFilm), inBand));
        inkOut.assign(mix(inkOut, float(0), inBand.mul(frame)));
        spotOut.assign(mix(spotOut, bone.g.mul(isBone).mul(inFilm), inBand));
        redOut.assign(mix(redOut, max(dash, rim).mul(inFilm.oneMinus()).mul(frame.oneMinus()), inBand));
      });

      // --- la fiala vera, che esce dalla sua vignetta
      const own = isHero.mul(smoothstep(pt(2.3), pt(3.2), depth));
      const isOut = live.vial.mul(isOver.oneMinus()).mul(veil.oneMinus()).mul(mix(float(1), own, keep));
      inkOut.assign(mix(inkOut, live.ink, isOut));
      spotOut.assign(mix(spotOut, live.spot, isOut));
      redOut.assign(redOut.mul(isOut.oneMinus()));
      for (let i = WORDS_UNDER; i < WORDS_ALL; i++) stamp(i);
      const isDrawing = max(max(drawn, live.flat.mul(isOut)), veil);
      return vec4(inkOut, spotOut, redOut, max(isOut.oneMinus(), live.flat).sub(isDrawing.mul(0.5)).max(0));
    });
    return page() as unknown as Vec4Node;
  }

  return { values, layout };
}
