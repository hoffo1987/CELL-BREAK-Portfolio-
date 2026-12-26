import { abs, max, min, vec2 } from 'three/tsl';
import type { FloatNode, Vec2Node } from '../../engine/worlds/types';
import { slab } from './luce';

/** Le forme esatte dell'icona dell'app, nelle sue unità (48 × 48, y verso il basso), come distanze dal bordo. */
export const ICON = 48;

/** Da misure centrate sull'icona, larga `side`, alle sue unità. */
export const toIcon = (p: Vec2Node, side: number): Vec2Node => p.div(side / ICON).add(ICON / 2) as unknown as Vec2Node;

export const tray = (q: Vec2Node): FloatNode => slab(q.sub(vec2(24, 39.5)) as unknown as Vec2Node, 30, 5);
/** L'asta entra di un'unità nella punta: combaciando di taglio resterebbe un filo tra le due. */
const shaft = (q: Vec2Node): FloatNode => slab(q.sub(vec2(24, 17)) as unknown as Vec2Node, 6, 18);
export const head = (q: Vec2Node): FloatNode => max(abs(q.x.sub(24)).add(q.y).sub(36).mul(Math.SQRT1_2), q.y.negate().add(25)) as unknown as FloatNode;
export const arrow = (q: Vec2Node): FloatNode => min(shaft(q), head(q)) as unknown as FloatNode;
/** Tutto ciò che nell'icona è menta. */
export const mintShapes = (q: Vec2Node): FloatNode => min(arrow(q), tray(q)) as unknown as FloatNode;
