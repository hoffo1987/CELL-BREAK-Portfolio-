import * as THREE from 'three/webgpu';
import { attribute, float, fract, int, screenSize, uniformArray, userData, varying, vec2, vec4 } from 'three/tsl';
import { hexToLinear, SLOTS, type SlotName } from '../palette';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldWipe } from './types';

/** Ciò che serve a un mondo per ridipingere l'oggetto senza toccarne la geometria. */
export interface SlotInputs {
  /** Colore lineare dello slot nella palette del mondo. */
  color: Vec3Node;
  /** Numero diverso per ogni solido, per variare venature e grana. */
  seed: FloatNode;
  /** 0-1: quanto la superficie è accesa in questo momento. */
  glow: FloatNode;
  /** 1 sotto il cursore: ogni mondo deve farlo vedere a modo suo. */
  hover: FloatNode;
  /** Da passare a `mrt({ partId })` se la passata finale cerca i contorni dei pezzi. */
  partId: Vec4Node;
}

export type WorldPalette = Record<SlotName, string>;

/** Un numero per slot (ruvidità, metallo, trasparenza…), da usare accanto ai colori di `slotInputs`. */
export function slotValue(values: Partial<Record<SlotName, number>>, fallback: number): FloatNode {
  const table = uniformArray(
    SLOTS.map((slot) => values[slot] ?? fallback),
    'float',
  );
  return varying(table.element(int(attribute<'vec4'>('aCel', 'vec4').x.add(0.5))) as unknown as FloatNode) as unknown as FloatNode;
}

export function slotInputs(palette: WorldPalette): SlotInputs {
  const colors = uniformArray(
    SLOTS.map((slot) => new THREE.Vector3(...hexToLinear(palette[slot]))),
    'vec3',
  );
  const cel = attribute<'vec4'>('aCel', 'vec4');
  const seed = cel.y;
  return {
    color: varying(colors.element(int(cel.x.add(0.5))) as unknown as Vec3Node) as unknown as Vec3Node,
    seed: varying(seed) as unknown as FloatNode,
    glow: varying(cel.z).mul(userData('glow', 'float') as unknown as FloatNode).clamp(0, 1) as unknown as FloatNode,
    hover: (userData('hover', 'float') as unknown as FloatNode).clamp(0, 1) as unknown as FloatNode,
    partId: varying(
      vec4(fract(seed.mul(0.6180339)), fract(seed.mul(0.7548776)), fract(seed.mul(0.5698402)), 1),
    ) as unknown as Vec4Node,
  };
}

/** Coordinate con pixel quadrati: 1 = altezza dello schermo, centro in 0. */
export function squareUv(uv: Vec2Node): Vec2Node {
  return uv.sub(0.5).mul(vec2(screenSize.x.div(screenSize.y), 1)) as unknown as Vec2Node;
}

/** Passaggio di riserva: la lama diagonale del sito di base. */
export function slashWipe(uv: Vec2Node, progress: FloatNode): WorldWipe {
  const along = uv.x.add(uv.y.sub(0.5).mul(0.25));
  // `a.step(b)` vale 1 dove `a` ha superato `b`: il mondo sta dalla parte che la lama ha già passato.
  return { mask: float(1).sub(along.step(progress.mul(1.3).sub(0.14))) as unknown as FloatNode };
}
