import * as THREE from 'three/webgpu';
import { abs, cameraPosition, dot, exp, float, floor, fwidth, length, max, mix, positionWorld, sign, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../../engine/worlds/types';

/**
 * La luce del caveau, calcolata nei materiali come nell'originale: la sala non costa lampade vere in più.
 * Le coordinate sono quelle della sala: l'asse della porta è x = 0, il muro di fondo sta a `BACK`.
 */

export const FLOOR = -1.86;
export const BACK = -14;
/** La porta: centro, raggio esterno dell'anello, raggio del vano, scala rispetto alle misure del gioco. */
export const DOOR = { y: 1.3, scale: 1.06, outer: 4.31 * 1.06, inner: 3.66 * 1.06 } as const;
/** Il piano in cui corrono i battenti, incassati nel muro. */
export const LEAF_Z = BACK - 1.6;
/** Dove comincia la navata. */
export const NAVE_Z = BACK - 2.5;
/** Le due ali di cassetti partono dai pilastri del portale e vengono avanti ad angolo, una per lato. */
export const WING = { x: 7.42, z: -12.82, turn: 0.735, length: 18.25 } as const;
/** Il muro in fondo, alle spalle di chi entra, e il passo delle sue lesene. */
export const END_WALL = 25.6;
export const PILASTER = 5.8;
/** I pilastri d'acciaio fra un gruppo di cassetti e l'altro: dove sta il primo lungo l'ala, il passo, e quanti sono. */
export const BAYS = { from: 4.825, pitch: 4.65, count: 3 } as const;
/** Il faretto ai piedi di ogni pilastro: quanto è alto da terra e quanto sporge dall'ala. */
export const FOOTLAMP = { y: 0.42, out: 0.98 } as const;
/** Altezza del filo di luce sotto la cornice dello schedario. */
const STRIP = FLOOR + 7.9;
/** Il lucernario: un fascio freddo che scende di sbieco fra la porta e l'ala destra. Bocca, piede e quanto si allarga. */
export const SKY = { top: [3.6, 11.3, -10.3], foot: [4.3, FLOOR, -9], mouth: 0.82, spread: 1.42 } as const;

export const Vec = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

export const AMBER = '#FFAC4A';
export const WASH = '#FFDCB0';
/** La sola luce fredda della sala: senza di lei l'acciaio sembrerebbe ottone, e l'ottone legno. */
export const MOON = '#A9C6F2';
/** I fili sotto le cornici: più chiari del resto, o l'ottone dei cassetti virerebbe al rosso. */
export const STRIP_LIGHT = '#FFDDB2';
/** La luce che viene dalla navata. */
export const GOLD = '#FFB45A';

/** Riga sottile d'intarsio, con il bordo sfumato di un pixel. */
export const inlay = (distance: FloatNode, half: number): FloatNode => {
  const soft = fwidth(distance).mul(0.9).add(0.001);
  return smoothstep(soft.add(half), max(float(half).sub(soft), 0), abs(distance)) as unknown as FloatNode;
};

/**
 * La spazzolatura di un metallo, attorno a zero: solo i graffi. Tolta la propria sfocatura spariscono le nuvole larghe della foto,
 * che ingrandite sembrano la vena di una tavola. I graffi corrono lungo la prima coordinata.
 */
export const hairline = (steel: THREE.Texture, at: Vec2Node): FloatNode =>
  texture(steel, at).r.sub(texture(steel, at).level(float(4)).r) as unknown as FloatNode;

/**
 * Dove cade un punto della lastra `card` nel foglio 2 x 2 che le tiene tutte e quattro. Il numero si arrotonda: interpolato fra i vertici
 * un 2 diventa 1,9999, e il quarto di foglio cambierebbe da un pixel all'altro.
 */
export const inSheet = (card: FloatNode, at: Vec2Node): Vec2Node => {
  const whole = floor(card.add(0.5));
  const row = floor(whole.div(2).add(0.01));
  return at.add(vec2(whole.sub(row.mul(2)), row.oneMinus())).mul(0.5) as unknown as Vec2Node;
};

export interface Mood {
  /** Livello delle luci di sala, 1 a riposo. */
  room: FloatNode;
  /** Colore che la partita getta sulla sala. */
  tide: Vec3Node;
  /** Quanto splendono i fari del portale, 1 a riposo. */
  ring: FloatNode;
  /** Quanta luce della navata passa dalla porta, 0-1. */
  gate: FloatNode;
  /** Mezza apertura fra i battenti, in unità mondo. */
  gap: FloatNode;
  /** Di quanto la sala è scostata di lato per restare dietro all'oggetto. */
  shift: FloatNode;
  /** Da dove viene la luce della navata, nelle coordinate della sala. */
  source: Vec3Node;
}

/** Faretti a terra, uguali sui due lati: piede (x, z), quanto salgono, quanta luce danno. */
const FOOTLIGHTS: readonly (readonly [x: number, z: number, reach: number, power: number])[] = [
  [5.3, -13.78, 2.7, 0.78],
  [6.66, -12.2, 3.2, 1],
  [19.6, 1.1, 3.4, 1.1],
  [20.4, 6.2, 3, 0.9],
];

export interface HallLight {
  /** Posizione del punto nelle coordinate della sala. */
  place: Vec3Node;
  /** Luce diffusa che arriva su una superficie con quella normale. */
  on(normal: Vec3Node): Vec3Node;
  /** Luce dei fili accesi sotto le cornici dello schedario, per ciò che ci sta accanto: scala, montanti, cornice. */
  strip(normal: Vec3Node): Vec3Node;
  /** Luce radente della navata su ciò che sta nel vano: gola, tagli dei battenti, spigoli. */
  gold(normal: Vec3Node): Vec3Node;
  /** Aria della sala: ciò che è lontano si scalda e perde contrasto. */
  air(colour: Vec3Node): Vec3Node;
  /** Dove il raggio che va dal punto alla sorgente attraversa il piano dei battenti, dal centro della porta. */
  crossing(point: Vec3Node): Vec2Node;
  /** 1 dove arriva la luce che passa tra i battenti: serve al fascio, al pavimento e al faro della navata. */
  through(point: Vec3Node): FloatNode;
}

export function hallLight({ room, tide, ring: beacons, gate, gap, shift, source }: Mood): HallLight {
  const place = positionWorld.sub(vec3(shift, 0, 0)) as unknown as Vec3Node;
  const [sin, cos] = [Math.sin(WING.turn), Math.cos(WING.turn)];
  /** Il punto visto dall'ala della sua parte: metri lungo la fila, e quanti ne mancano al fondo della carcassa. */
  const onWing = (p: Vec3Node): { along: FloatNode; out: FloatNode } => {
    const from = vec2(abs(p.x).sub(WING.x), p.z.sub(WING.z));
    return { along: dot(from, vec2(cos, sin)) as unknown as FloatNode, out: dot(from, vec2(-sin, cos)) as unknown as FloatNode };
  };

  const uplights = (p: Vec3Node): FloatNode => {
    const height = p.y.sub(FLOOR).max(0.001);
    const wide = height.mul(0.42).add(0.18);
    let sum = float(0) as unknown as FloatNode;
    for (const [x, z, reach, power] of FOOTLIGHTS) {
      const away = vec2(abs(p.x).sub(x), p.z.sub(z)).div(wide);
      sum = sum.add(exp(dot(away, away).negate()).mul(exp(height.div(-reach))).mul(power)) as unknown as FloatNode;
    }
    // Sul muro in fondo i faretti stanno ai piedi delle lesene, a passo regolare: basta piegare la larghezza. Lì comanda la consolle, non la sala.
    const across = abs(p.x.add(shift));
    const lane = across.div(PILASTER).round().max(1).mul(PILASTER);
    const away = vec2(across.sub(lane), p.z.sub(END_WALL - 0.84)).div(wide);
    sum = sum.add(exp(dot(away, away).negate()).mul(exp(height.div(-6))).mul(1.7)) as unknown as FloatNode;
    // Lo stesso per i pilastri dello schedario, nelle coordinate dell'ala.
    const { along, out } = onWing(p);
    const bay = along.sub(BAYS.from).div(BAYS.pitch).round().clamp(0, BAYS.count - 1).mul(BAYS.pitch).add(BAYS.from);
    const rise = height.sub(FOOTLAMP.y).max(0.001);
    const off = vec2(along.sub(bay), out.sub(FOOTLAMP.out)).div(rise.mul(0.4).add(0.16));
    sum = sum.add(exp(dot(off, off).negate()).mul(exp(rise.div(-3.4))).mul(smoothstep(0, 0.1, rise)).mul(1.5)) as unknown as FloatNode;
    return sum.mul(smoothstep(0, 0.14, height)) as unknown as FloatNode;
  };

  const on = (normal: Vec3Node): Vec3Node => {
    const p = place;
    // I sei fari e l'ottone del portale scaldano ciò che gli sta attorno.
    const ring = vec2(length(p.xy.sub(vec2(0, DOOR.y))).sub(DOOR.outer).max(0), p.z.sub(BACK + 0.6));
    const portal = exp(length(ring).mul(-0.62)).mul(0.2).mul(beacons);
    // Porta aperta: la luce esce dal vano e si allarga.
    const toGate = vec3(0, 1.1, BACK - 0.9).sub(p);
    const reach = length(toGate);
    const spill = gate.mul(dot(normal, toGate.div(reach)).max(0)).mul(float(3.4).div(reach.mul(reach).mul(0.3).add(1)));
    // Il faro sulla consolle rimbalza sul pavimento e risale piano.
    const bounce = exp(length(vec2(p.x.add(shift), p.z)).mul(-0.13)).mul(0.05).mul(normal.y.mul(-0.35).add(0.65));
    // Il lucernario fa lo stesso dove il suo fascio tocca terra: rischiara di freddo ciò che gli sta attorno.
    const toSky = vec3(...SKY.foot).add(vec3(0, 1.2, 0)).sub(p);
    const glimmer = exp(length(toSky).mul(-0.24)).mul(dot(normal, toSky.normalize()).mul(0.5).add(0.5)).mul(0.3);
    return Vec(WASH)
      .mul(uplights(p).mul(0.62).add(bounce))
      .add(Vec(AMBER).mul(portal))
      .add(Vec(GOLD).mul(spill))
      .add(Vec(MOON).mul(glimmer.add(normal.y.mul(0.008).add(0.026))))
      .add(tide.mul(0.12)) as unknown as Vec3Node;
  };

  const strip = (normal: Vec3Node): Vec3Node => {
    // Nel piano perpendicolare all'ala il filo è un punto: la luce cala con la distanza, non con il suo quadrato.
    const side = sign(place.x);
    const { out: away } = onWing(place);
    const toStrip = vec2(float(0.84).sub(away), float(STRIP).sub(place.y));
    const reach = length(toStrip).max(0.12);
    const out = dot(normal, vec3(side.mul(-sin), 0, cos));
    // Il filo corre lungo tutta l'ala: chi le sta di taglio ne prende comunque la metà lontana.
    const sideways = abs(dot(normal, vec3(side.mul(cos), 0, sin))).mul(0.5);
    const catches = dot(vec2(out, normal.y), toStrip.div(reach)).mul(0.8).add(0.2).max(0).add(sideways);
    return Vec(STRIP_LIGHT).mul(catches).mul(exp(reach.mul(-0.16))).div(reach.mul(1.4).add(0.35)) as unknown as Vec3Node;
  };

  const gold = (normal: Vec3Node): Vec3Node => {
    const toSource = source.sub(place).normalize();
    // La sorgente è larga quanto la navata: prende anche le facce messe di taglio.
    const catches = dot(normal, toSource).add(0.42).max(0).div(1.42);
    const inside = smoothstep(DOOR.outer + 0.3, DOOR.inner - 0.2, length(place.xy.sub(vec2(0, DOOR.y))));
    return Vec(GOLD).mul(gate).mul(catches).mul(inside).mul(3.6) as unknown as Vec3Node;
  };

  const air = (colour: Vec3Node): Vec3Node => {
    const far = length(cameraPosition.sub(positionWorld));
    const thick = far.mul(-0.011).exp().oneMinus();
    const haze = Vec('#12151B').add(Vec(GOLD).mul(gate.mul(0.05))).add(tide.mul(0.03));
    return mix(colour, haze, thick).mul(room) as unknown as Vec3Node;
  };

  const crossing = (point: Vec3Node): Vec2Node => {
    const t = float(LEAF_Z).sub(point.z).div(source.z.sub(point.z));
    return mix(point.xy, source.xy, t).sub(vec2(0, DOOR.y)) as unknown as Vec2Node;
  };
  const through = (point: Vec3Node): FloatNode => {
    // Fra i battenti passa, fuori la ferma l'acciaio.
    const cross = crossing(point);
    const soft = point.z.sub(BACK).max(0).mul(0.016).add(0.02);
    const slit = smoothstep(soft.negate(), soft, gap.sub(abs(cross.x)));
    const round = smoothstep(soft.negate(), soft, float(DOOR.inner).sub(length(cross)));
    return slit.mul(round) as unknown as FloatNode;
  };

  return { place, on, strip, gold, air, crossing, through };
}
