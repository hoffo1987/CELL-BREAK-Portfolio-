import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  cameraViewMatrix,
  cos,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  positionLocal,
  positionViewDirection,
  sin,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { hairline, MOON, Vec } from './vault/light';

/**
 * Il quadrante e il suo diaframma, la cosa che si guarda più da vicino: smalto blu notte, acciaio tornito col rabesco inciso,
 * l'anello d'ottone, le lamelle e la lente. Disegno e colori sono quelli della porta del gioco.
 */

/** L'anello d'ottone attorno alla lente: raggio del foro e raggio esterno. */
const RING = { hole: 0.128, outer: 0.222 } as const;
/** Le lamelle dell'oggetto: quanto sono scalate, dove sta il perno, quanto girano da chiuse ad aperte. */
const LEAF = { scale: 0.62, pin: 0.238, throw: 0.455 } as const;
/** Dove comincia l'acciaio, dentro alla fascia di smalto. */
const STEEL = 0.392;

/** Il disco visto da vicino: fuori lo smalto con le scritte in oro; dentro, sul nero, il bianco dice dove l'acciaio è inciso. */
function dialPrint(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#0A1228';
  c.fillRect(0, 0, size, size);
  c.translate(size / 2, size / 2);
  c.scale(size, size);
  const around = (turn: number, draw: () => void): void => {
    c.save();
    c.rotate(turn);
    draw();
    c.restore();
  };
  const circle = (r: number, width: number): void => {
    c.lineWidth = width;
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.stroke();
  };

  const gold = '#E4B566';
  c.strokeStyle = gold;
  c.fillStyle = gold;
  for (let i = 0; i < 144; i++) {
    const isLong = i % 12 === 0;
    around((i / 144) * Math.PI * 2, () => c.fillRect(-(isLong ? 0.0024 : 0.0011), -0.494, isLong ? 0.0048 : 0.0022, isLong ? 0.024 : 0.013));
  }
  circle(0.462, 0.0024);
  circle(0.4, 0.0024);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fontStretch = 'expanded';
  const write = (text: string, middle: number, spread: number): void => {
    [...text].forEach((letter, i) => {
      around(middle + (i - (text.length - 1) / 2) * spread, () => {
        c.translate(0, -0.43);
        c.scale(1 / 1000, 1 / 1000);
        c.font = '800 40px Archivo, sans-serif';
        c.fillText(letter, 0, 0);
      });
    });
  };
  write('VERSUS // ARCHIVE', 0, 0.115);
  write('CAVEAU 07', Math.PI, 0.115);

  // Il rabesco: otto petali di ellissi una dentro l'altra, che ai lati si incrociano con quelle dei vicini.
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(0, 0, STEEL + 0.003, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = 'rgba(255, 255, 255, 0.8)';
  c.lineWidth = 0.0021;
  for (let petal = 0; petal < 8; petal++) {
    around(((petal + 0.5) / 8) * Math.PI * 2, () => {
      for (let i = 1; i <= 12; i++) {
        c.beginPath();
        c.ellipse(0, -0.302, i * 0.0142, 0.077 - (i % 3) * 0.0016, 0, 0, Math.PI * 2);
        c.stroke();
      }
    });
  }
  c.strokeStyle = '#fff';
  circle(0.31, 0.0034);
  c.lineWidth = 0.0034;
  for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(0, s * 0.228);
    c.lineTo(0, s * 0.38);
    c.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/**
 * La luce su un metallo tornito: i solchi girano in tondo, quindi il riflesso si apre a farfalla e resta fermo mentre il disco gira.
 * `to` è la direzione della lampada nella sala.
 */
function bowTie(out: Vec2Node, to: readonly [number, number, number], width: number): FloatNode {
  const groove = transformNormalToView(vec3(out.y.negate(), out.x, 0) as unknown as Vec3Node);
  const normal = transformNormalToView(vec3(0, 0, 1) as unknown as Vec3Node);
  const lamp = cameraViewMatrix.mul(vec4(new THREE.Vector3(...to).normalize(), 0)).xyz;
  const middle = lamp.add(positionViewDirection).normalize();
  const along = dot(groove, middle);
  return exp(along.mul(along).mul(-width)).mul(max(dot(normal, middle), 0).pow(5)) as unknown as FloatNode;
}

export interface Dial {
  material: THREE.MeshStandardNodeMaterial;
  dispose(): void;
}

export function buildDial({ steel, iris, ambient }: { steel: THREE.Texture; iris: FloatNode; ambient: FloatNode }): Dial {
  const scalar = (node: unknown): FloatNode => node as FloatNode;
  const material = new THREE.MeshStandardNodeMaterial();
  const print = dialPrint();
  const texel = texture(print).rgb;
  const p = uv().sub(0.5) as unknown as Vec2Node;
  const d = length(p);
  const onSteel = smoothstep(STEEL + 0.002, STEEL - 0.001, d);
  const out = p.div(max(d, 0.01)) as unknown as Vec2Node;
  const etched = texel.r.sqrt().mul(onSteel);
  const grooves = hairline(steel, vec2(0.37, d.mul(4.2)) as unknown as Vec2Node).add(hairline(steel, vec2(0.71, d.mul(11)) as unknown as Vec2Node));
  // Le due fessure in cui scorre la puleggia: nere, bordate d'ottone.
  const inSlot = max(abs(p.y).sub(0.0125), max(float(0.226).sub(abs(p.x)), abs(p.x).sub(0.37)));
  const slot = smoothstep(0.0012, -0.0012, inSlot);
  const lip = smoothstep(0.0052, 0.0038, inSlot).mul(slot.oneMinus());
  const isGold = max(smoothstep(0.12, 0.3, texel.r).mul(onSteel.oneMinus()), lip);
  const bare = onSteel.mul(slot.oneMinus());

  const tone = vec3(0.33, 0.34, 0.36).mul(grooves.mul(2.4).add(1)).mul(etched.mul(0.9).oneMinus()).mul(slot.mul(0.95).oneMinus());
  material.colorNode = vec4(mix(mix(texel, tone, onSteel), Vec('#D8AE62'), lip), 1);
  material.metalnessNode = scalar(max(bare, isGold));
  material.roughnessNode = scalar(mix(float(0.22), float(0.3).add(etched.mul(0.2)), onSteel));
  material.normalNode = transformNormalToView(vec3(out.mul(grooves.mul(2.6)).mul(bare), 1).normalize() as unknown as Vec3Node);

  // La lampada della consolle è calda, il lucernario alle sue spalle freddo: due farfalle, una di traverso all'altra.
  const warm = bowTie(out, [0.15, 0.9, 0.5], 60).mul(0.62).add(bowTie(out, [0.15, 0.9, 0.5], 9).mul(0.1));
  const cool = bowTie(out, [0.75, 0.55, -0.55], 24).mul(0.34);
  const shine = Vec('#FFE9CC').mul(warm).add(Vec(MOON).mul(cool)).mul(grooves.mul(7).add(1).max(0.2)).mul(etched.mul(0.9).oneMinus()).mul(bare).mul(ambient);
  // Aperto, il diaframma bagna il disco di striscio: più luce vicino al foro.
  const spill = smoothstep(0.46, 0.16, d).pow(2).mul(smoothstep(0.3, 1, iris));
  const bathed = Vec('#FFC98A').mul(spill).mul(mix(float(0.22), grooves.mul(4).add(0.2).mul(etched.mul(0.85).oneMinus()), onSteel)).mul(slot.oneMinus());
  material.emissiveNode = texel
    .mul(isGold)
    .mul(onSteel.oneMinus())
    .mul(spill.mul(1.2).add(0.28))
    .add(shine)
    .add(bathed) as unknown as Vec3Node;
  return {
    material,
    dispose() {
      material.dispose();
      print.dispose();
    },
  };
}

/** Le lamelle, girando, sbucherebbero da sotto l'anello: la parte che passa il bordo ci resta sotto. */
export function heldLeaf(iris: FloatNode): Vec3Node {
  // Nelle coordinate della lamella il centro del foro si sposta mentre lei gira attorno al suo perno.
  const swing = iris.mul(LEAF.throw);
  const centre = vec2(cos(swing).oneMinus(), sin(swing).negate()).mul(LEAF.pin);
  const off = positionLocal.xy.sub(centre);
  const held = centre.add(off.mul(min(float((RING.outer - 0.009) / LEAF.scale).div(length(off)), 1)));
  return vec3(held, positionLocal.z) as unknown as Vec3Node;
}

/** Quanto la faccia dell'anello d'ottone va piegata verso l'esterno perché prenda la luce come un toro, da -1 a 1. */
export const roundedRing = (r: FloatNode): FloatNode => {
  const middle = (RING.hole + RING.outer) / 2;
  const across = r.sub(middle).div(RING.outer - middle);
  return across.mul(step(abs(across), 1)) as unknown as FloatNode;
};

/** Ciò che si vede nel foro: vetro viola col riflesso verde acqua del trattamento, due corone d'ottone graduate, il cuore acceso. */
export function lensGlow(at: Vec2Node, iris: FloatNode): Vec3Node {
  const r = length(at).div(RING.hole);
  const turn = atan(at.y, at.x);
  const bell = (middle: number, half: number): FloatNode => {
    const x = r.sub(middle).div(half);
    return exp(x.mul(x).negate()) as unknown as FloatNode;
  };
  const between = (from: number, to: number): FloatNode => smoothstep(from, from + 0.016, r).mul(smoothstep(to, to - 0.016, r)) as unknown as FloatNode;
  const teeth = smoothstep(-0.25, 0.25, cos(turn.mul(40)));
  const gear = smoothstep(0.17, 0.19, r).mul(smoothstep(0.012, -0.012, r.sub(teeth.mul(0.045).add(0.27))));
  const marks = smoothstep(0.72, 0.9, cos(turn.mul(28))).mul(between(0.45, 0.535));
  const open = smoothstep(0.12, 1, iris);
  const glass = Vec('#2A0F52')
    .mul(bell(0.3, 0.75).mul(0.5))
    .add(Vec('#7A3FF0').mul(bell(0.86, 0.15)).mul(cos(turn.add(1.9)).mul(0.4).add(0.6)).mul(0.62))
    .add(Vec('#34C4D0').mul(bell(0.7, 0.05)).mul(smoothstep(0.15, 1, cos(turn.sub(2.05)))).mul(0.75));
  const brass = Vec('#FFB04A').mul(gear.mul(0.95).add(marks.mul(0.75)).add(between(0.56, 0.585).mul(0.5)));
  const heart = Vec('#FFF0D2').mul(exp(r.mul(r).mul(-62)).mul(6)).add(Vec('#FFA646').mul(exp(r.mul(-5.5)).mul(1.5)));
  return glass.mul(open.mul(0.5).add(0.5)).add(brass.add(heart).mul(open.mul(0.85).add(0.28))) as unknown as Vec3Node;
}
