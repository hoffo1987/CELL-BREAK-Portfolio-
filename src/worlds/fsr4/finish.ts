import * as THREE from 'three/webgpu';
import {
  abs, dot, exp, float, floor, fract, length, max, min, mix, normalize, screenCoordinate, screenSize, select,
  sign, smoothstep, step, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { LiveCanvas } from '../../engine/liveTextures';
import type { FloatNode, Vec2Node, Vec3Node, WorldBuffers } from '../../engine/worlds/types';
import { isAfter, readMotion, type ScreenUpscaler, texelAt } from './accumulate';
import type { Kit } from './kit';
import { falseColor } from './palette';
import { INK, MONO } from './prints';
import { KNOB, LENS_FROM, type Thread } from './thread';

/** Quante volte la lente ingrandisce. */
const ZOOM = 7;
/** Luce che resta dietro alla scheda, dove si legge: di lato, e sotto, dove prende tutta la larghezza. */
const VEIL = { side: 0.2, below: 0.07 };
/** La copia rimasta alle misure del fotogramma piccolo: quanto si vede. */
const GHOST = 0.38;
/** Un vettore ricavato ogni tanti pixel dell'immagine finale. */
const FIELD = { pitch: 46 };
/** Le due parole ai lati del filo: larghezza e altezza di ognuna, in pixel dell'immagine finale. */
const WORD = { w: 176, h: 24 };
/** In viaggio il vuoto si riempie di quadretti: lato in quadretti, quanto scorrono rispetto allo sguardo, quanta luce fanno. */
const STREAM = [{ side: 6, pace: 1, light: 0.2 }, { side: 2, pace: 0.45, light: 0.12 }] as const;

/**
 * La passata finale. Prende l'immagine ricomposta e ci mette sopra ciò che non si ricompone: scritte, vettori, linea di confronto.
 * Non costa un'altra passata: la lente è lo stesso conto, fatto leggendo un punto più vicino al centro.
 */
export class Finish {
  /** Verso e forza del movimento sullo schermo (y verso il basso), per la griglia del vuoto. */
  readonly flow = uniform(new THREE.Vector2());
  /** Quanto corre lo sguardo, 0-1, e di quanti pixel è già passato: anche il vuoto ha i suoi vettori, e tra un posto e l'altro non resta nero. */
  readonly rush = uniform(0);
  readonly drift = uniform(new THREE.Vector2());
  /** Quanto si vede la copia fantasma. */
  readonly ghost = uniform(0);
  /** Quante volte è più piccola dello schermo: 1,5 come nel gioco, 1 quando la passata finale usa le misure giuste. */
  readonly shrink = uniform(1.5);
  /** 0 = FSR spento: si vede il disegno a piena risoluzione. */
  readonly isOn = uniform(1);
  readonly sharpness = uniform(0.25);
  /** Dove comincia la scheda, in pixel, e da che parte sta: 0 = di lato, 1 = sotto. */
  readonly panel = uniform(new THREE.Vector2(1e5, 0));
  /** Quanto l'immagine è rotta: ogni piastrella legge il posto di un'altra. */
  readonly broken = uniform(0);
  /** Quanto si vedono i vettori ricavati, 0-1: per ogni punto, dove lo vede la camera di adesso e dove lo vedeva quella di prima. */
  readonly field = uniform(0);
  /** Dallo spazio della camera di adesso allo schermo di quella di prima. */
  readonly before = uniform(new THREE.Matrix4());
  /** A che punto della corsa sono le frecce, 0-1. */
  readonly beat = uniform(0);
  /** Mezzo campo visivo della camera, come tangente. */
  private readonly lens = uniform(new THREE.Vector2());
  private readonly words: LiveCanvas;
  /** Pixel del disegno per ogni pixel delle parole. */
  private readonly wordSize = uniform(0);

  constructor(kit: Kit) {
    this.words = kit.keep(new LiveCanvas(WORD.w * 4, WORD.h * 2, { crisp: true }));
    void document.fonts.load(`28px ${MONO}`).then(() => {
      if (this.wordSize.value > 0) this.write();
    }, () => undefined);
  }

  /** Le parole si disegnano grandi quanto si vedono: un carattere a pixel ridotto si sporca. */
  resize(unit: number, { fov, aspect }: THREE.PerspectiveCamera): void {
    const tan = Math.tan((fov * Math.PI) / 360);
    this.lens.value.set(tan * aspect, tan);
    const size = Math.min(2, unit);
    if (this.wordSize.value === size) return;
    this.wordSize.value = size;
    this.write();
  }

  private write(): void {
    const scale = this.wordSize.value;
    const { ctx, width } = this.words;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, this.words.height);
    ctx.font = `${Math.round(14 * scale)}px ${MONO}`;
    ctx.textBaseline = 'middle';
    const middle = (WORD.h * scale) / 2;
    [['disegnato', 'right'] as const, ['ricostruito', 'left'] as const].forEach(([text, align], i) => {
      const long = ctx.measureText(text).width + 14 * scale;
      const x = i === 0 ? WORD.w * scale - long : WORD.w * scale;
      ctx.fillStyle = INK.strip;
      ctx.fillRect(x, 0, long, WORD.h * scale);
      ctx.fillStyle = INK.text;
      ctx.textAlign = align;
      ctx.fillText(text, i === 0 ? WORD.w * scale - 7 * scale : WORD.w * scale + 7 * scale, middle + scale);
    });
    this.words.commit();
  }

  compose(buffers: WorldBuffers, upscaler: ScreenUpscaler, thread: Thread): Vec3Node {
    const { flow, rush, drift, ghost, shrink, isOn, sharpness, panel, broken, field, before, beat, lens } = this;
    const { block, unit } = upscaler;
    const { partId, color } = buffers;
    const pixel = screenCoordinate.xy as unknown as Vec2Node;
    const luma = (c: Vec3Node): FloatNode => dot(c, vec3(0.3, 0.55, 0.15)) as unknown as FloatNode;
    /** Il conto della mod, sul serio: dalla profondità il punto nello spazio, dalle due camere i due posti sullo schermo. In pixel, y verso il basso. */
    const derive = (at: Vec2Node): Vec2Node => {
      const z = buffers.depth(at);
      const now = vec2(at.x.mul(2).sub(1), at.y.mul(-2).add(1));
      const was = before.mul(vec4(now.mul(lens).mul(z), z.negate(), 1));
      return now.sub(was.xy.div(was.w)).mul(screenSize).mul(vec2(0.5, -0.5)).mul(field) as unknown as Vec2Node;
    };
    const isDeriving = field.greaterThan(0.001);

    // ---------------------------------------------------------------- filo e lente
    const row = floor(pixel.y.div(unit.mul(3))).mul(unit.mul(3));
    const away = row.sub(thread.y).div(unit.mul(150));
    const edge = thread.x.sub(floor(thread.lag.mul(exp(away.mul(away).negate()).oneMinus()).div(unit)).mul(unit));
    const d = pixel.sub(vec2(thread.x, thread.y)).div(unit).toVar() as unknown as Vec2Node;
    const far = max(abs(d.x), abs(d.y));
    // Con FSR spento non c'è niente da confrontare: spariscono filo, maniglia e parole.
    const inKnob = step(far, thread.half).mul(isOn).toVar();
    const inLens = inKnob.mul(step(LENS_FROM, thread.half)).toVar();
    // Dentro la lente si legge un punto più vicino al suo centro: tutto il resto del conto non se ne accorge.
    const near = mix(pixel, vec2(thread.x, thread.y).add(d.mul(unit).div(ZOOM)), inLens);
    // L'immagine rotta: piastrelle che leggono il posto sbagliato, ognuna per conto suo. Mai zero, o quella nell'angolo sarebbe rotta sempre.
    const tile = floor(near.div(block.mul(12)));
    const dice = fract(tile.x.mul(0.7548777).add(tile.y.mul(0.5698403)).add(fract(tile.x.mul(tile.y).mul(0.137)))).add(0.001);
    const slip = vec2(fract(dice.mul(7.13)).sub(0.5), fract(dice.mul(3.71)).sub(0.5)).mul(block.mul(90)).mul(step(dice, broken.mul(0.7)));
    const at = near.add(floor(slip.div(block)).mul(block)).toVar() as unknown as Vec2Node;

    const here = texelAt(at).toVar() as unknown as Vec2Node;
    const cell = texelAt(floor(at.div(block)).add(0.5).mul(block) as unknown as Vec2Node).toVar() as unknown as Vec2Node;
    const isRaw = step(at.x, mix(edge, thread.x, inLens)).mul(isOn).toVar();

    // ---------------------------------------------------------------- le due immagini
    // Se al centro del quadretto c'è una scritta, il campione della scena manca: ne resta fuori un orlo, e ogni suo pixel dice il proprio colore.
    const isUnder = isAfter(buffers, cell).toVar();
    const raw = mix(color(cell).rgb, color(here).rgb, isUnder);
    const image = upscaler.at(here).rgb.toVar();
    const around = [vec2(1, 0), vec2(-1, 0), vec2(0, 1), vec2(0, -1)].map((step) => upscaler.at(here.add(step.div(screenSize)) as unknown as Vec2Node).rgb);
    const [a, b, c, e] = around as [Vec3Node, Vec3Node, Vec3Node, Vec3Node];
    // La nitidezza non esce mai dai colori dei vicini: niente aloni.
    const low = min(min(a, b), min(min(c, e), image));
    const high = max(max(a, b), max(max(c, e), image));
    const rebuilt = image.add(image.sub(a.add(b).add(c).add(e).mul(0.25)).mul(sharpness.mul(1.6))).clamp(low, high).toVar() as unknown as Vec3Node;
    // Chi si muove si vede per quello che è in quel momento: un vettore.
    const motion = readMotion(partId(mix(cell, here, step(0.5, isUnder)) as unknown as Vec2Node)).toVar();
    const glow = luma(rebuilt).sqrt().mul(1.1).add(0.14);
    const vectors = falseColor(motion as unknown as Vec2Node).mul(glow);
    const moving = mix(rebuilt, vectors, smoothstep(0.7, 3.4, length(motion).div(unit)).mul(0.94));
    const derived = select(isDeriving, derive(here), vec2(0)).toVar() as unknown as Vec2Node;
    const right = mix(moving, falseColor(derived).mul(glow.sub(0.1)), smoothstep(0.2, 13, length(derived).div(unit)).mul(partId(here).z));
    const twin = at.mul(shrink).toVar() as unknown as Vec2Node;
    const inTwin = step(twin.x, screenSize.x).mul(step(twin.y, screenSize.y));
    const there = texelAt(twin);
    // La copia era di tutta l'immagine, scritte comprese.
    const copy = select(ghost.greaterThan(0.001), mix(upscaler.at(there).rgb, color(there).rgb, isAfter(buffers, there)), vec3(0));
    const both = mix(mix(right, raw, isRaw), copy, ghost.mul(inTwin).mul(GHOST));
    // Le scritte restano al loro posto anche quando l'immagine sotto è a pezzi.
    const straight = texelAt(near as unknown as Vec2Node).toVar() as unknown as Vec2Node;
    const crisp = isAfter(buffers, straight).toVar();
    const shown = mix(both, color(straight).rgb, max(crisp, isOn.oneMinus())).toVar();

    // ---------------------------------------------------------------- una tacca ogni otto quadretti: nel vuoto il verso dello sguardo, sulle cose il loro vettore
    const wide = step(0.001, field).toVar();
    const pitch = mix(block.mul(8), unit.mul(FIELD.pitch), wide);
    const middle = floor(pixel.div(pitch)).add(0.5).mul(pitch) as unknown as Vec2Node;
    const local = pixel.sub(middle).div(unit) as unknown as Vec2Node;
    const tag = partId(texelAt(middle)).toVar();
    const its = readMotion(tag as unknown as Vec3Node).add(select(isDeriving, derive(texelAt(middle)), vec2(0))).div(unit).toVar();
    const isThing = step(0.5, tag.z).toVar();
    const speed = length(its).toVar();
    const strength = length(flow);
    const along = normalize(mix(flow, its, isThing).add(vec2(1e-5, 0))).toVar() as unknown as Vec2Node;
    const long = mix(strength.mul(11), speed.mul(mix(1.6, 0.62, wide)).clamp(0, mix(15, FIELD.pitch / 2 - 2, wide)), isThing).toVar();
    // Le frecce ricavate partono dal posto di prima e arrivano a quello di adesso, a scatti; più sono lunghe, più partono tardi: è un'onda.
    const run = floor(fract(beat.sub(speed.div(90))).mul(8)).div(4).clamp(0.2, 1);
    const tip = long.mul(mix(1, run.mul(2).sub(1), wide));
    const a1 = dot(local, along).toVar();
    const across = abs(dot(local, vec2(along.y.negate(), along.x)));
    const dash = step(length(local.sub(along.mul(a1.clamp(long.negate(), tip)))), 0.95);
    const head = step(tip.sub(7), a1).mul(step(a1, tip)).mul(step(across, tip.sub(a1).mul(0.62).add(0.6))).mul(wide).mul(isThing).mul(step(5, long));
    const isEmpty = step(partId(here).z, 0.5);
    const heading = falseColor(flow as unknown as Vec2Node).toVar();
    const tick = mix(vec3(0.055), heading.mul(0.4), strength.clamp(0, 1)).mul(isEmpty);
    const [wideOnes, smallOnes] = STREAM.map(({ side, pace, light }) => {
      const dice = diceOf(floor(pixel.sub(floor(drift.mul(pace).div(block)).mul(block)).div(block.mul(side))) as unknown as Vec2Node).toVar();
      return step(dice, rush.mul(0.6)).mul(fract(dice.mul(41)).mul(light).add(0.02));
    }) as [FloatNode, FloatNode];
    const stream = heading.mul(max(wideOnes, smallOnes)).mul(isEmpty).mul(crisp.oneMinus()).mul(inKnob.oneMinus());
    const arrow = vec3(mix(0.62, 0.92, wide)).mul(isThing).mul(smoothstep(0.7, 3.4, speed)).mul(isRaw.oneMinus()).mul(isEmpty.oneMinus());
    const marks = tick.add(arrow).mul(max(dash, head)).mul(inKnob.oneMinus()).mul(crisp.oneMinus());

    // ---------------------------------------------------------------- dietro alla scheda la luce cala, a scalini
    const over = mix(pixel.x, pixel.y, panel.y).sub(panel.x).div(unit.mul(18));
    const veil = mix(1, mix(VEIL.side, VEIL.below, panel.y), floor(over).add(1).div(6).clamp(0, 1));
    const scene = shown.add(stream).mul(veil).add(marks.mul(mix(mix(0.6, 0.12, wide), 1, veil)));

    // ---------------------------------------------------------------- sopra a tutto: righe dei pixel nella lente, filo, maniglia, parole
    const inCell = fract(at.div(mix(float(1), block, isRaw))).mul(mix(float(1), block, isRaw)).mul(ZOOM);
    const grid = step(min(inCell.x, inCell.y), unit.mul(1.05)).mul(inLens);
    const framed = mix(scene, shown.mul(mix(0.72, 0.5, isRaw)), grid);
    const ink = vec3(1);
    // Accostato al bordo il filo non si disegna: resta la linguetta. E se la scheda sta sotto la scena, si ferma lì: tra le parole darebbe fastidio.
    const isDrawn = step(unit, thread.x).mul(isOn).mul(mix(1, step(pixel.y, panel.x), panel.y)).mul(inKnob.oneMinus());
    const line = step(abs(pixel.x.sub(edge)), unit.mul(0.8)).mul(isDrawn).add(step(abs(d.x), 0.8).mul(inLens)).clamp(0, 1);
    const rim = inKnob.mul(step(thread.half.sub(2.2), far));
    const ax = abs(d.x);
    // Più la maniglia è grande, più le punte si allargano: nella linguetta stanno al centro della metà che si vede.
    const point = ax.sub(thread.half.sub(KNOB).mul(0.5));
    const chevrons = step(3.2, point).mul(step(point.add(floor(abs(d.y))), 8.6));
    const knob = mix(vec3(0), ink, chevrons);
    const held = mix(mix(framed, ink, line), knob, inKnob.sub(inLens));
    const word = vec2(d.x.sub(sign(d.x).mul(thread.half.add(6))).add(WORD.w), d.y.add(thread.half).add(WORD.h / 2 - KNOB)) as unknown as Vec2Node;
    const isInWord = step(0, word.x).mul(step(word.x, WORD.w * 2)).mul(step(0, word.y)).mul(step(word.y, WORD.h));
    const isWord = step(thread.half.add(6), ax).mul(isInWord).mul(mix(thread.words.x, thread.words.y, step(0, d.x))).mul(isOn);
    const letters = texture(this.words.texture, vec2(word.x.mul(this.wordSize).div(WORD.w * 4), word.y.mul(this.wordSize).div(WORD.h * 2).oneMinus())).rgb;
    const isInk = step(0.01, letters.r.add(letters.g).add(letters.b)).mul(isWord);
    return mix(mix(held, ink, rim), letters, isInk) as unknown as Vec3Node;
  }
}

/** Un dado 0-1 per ogni quadretto, uguale sui due motori anche dove le coordinate sono negative. Mai zero, o quello all'origine resterebbe acceso da fermi. */
const diceOf = (id: Vec2Node): FloatNode => {
  const p = fract(vec3(id.x, id.y, id.x).mul(0.1031)).toVar();
  const q = p.add(dot(p, p.yzx.add(33.33))).toVar();
  return fract(q.x.add(q.y).mul(q.z)).mul(0.98).add(0.02) as unknown as FloatNode;
};
