import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  mrt,
  normalize,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  smoothstep,
  step,
  texture,
  userData,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { SolarisState } from '../../engine/artifacts/createSolaris';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Light } from './luce';
import { hex, HOT, hot, paintRow, row, type RowName, weave } from './pixel';
import { SEA } from './ponte';

type Voice = THREE.UniformNode<'float', SolarisState['voice']>;
/** Rumore già pronto in una texture: calcolarlo per ogni pixel peserebbe troppo su una GPU da portatile. */
export type Noise = (x: FloatNode, y: FloatNode) => FloatNode;

const PALETTE: WorldPalette = {
  body: '#210E0D',
  chalk: '#F7F4EA',
  accent: '#E8606A',
  secondary: '#B98E2E',
  steel: '#A5B3C7',
  gunmetal: '#3B475C',
  rubber: '#151A26',
  copper: '#8A611C',
  tint1: '#AC5636',
  tint2: '#1D3170',
  tint3: '#2A4A9C',
  glow: '#F3E08E',
  signal: '#C22B3A',
  glass: '#8AE8D8',
  cream: '#F3E08E',
  board: '#5A3C12',
};

export interface Textures {
  planks: THREE.Texture;
  stone: THREE.Texture;
}

/** Un foglio disegnato (`Sheet`) letto pixel per pixel: riga della tavolozza (su 16), tono, turno in cui compare, sagoma. */
export function sheetInk(map: THREE.Texture, at: Vec2Node): { ramp: FloatNode; tone: FloatNode; turn: FloatNode; mask: FloatNode } {
  const texel = texture(map, at) as unknown as Vec4Node;
  return { ramp: floor(texel.r.mul(16).add(0.5)) as unknown as FloatNode, tone: texel.g, turn: texel.b, mask: texel.a };
}

/** Quanto è chiaro un pixel della texture, con il suo massimo portato a 1. */
const shadeOf = (texel: Vec4Node, peak: number): FloatNode => dot(texel.rgb, vec3(0.299, 0.587, 0.114)).div(peak) as unknown as FloatNode;

const P = positionWorld;
const N = normalWorld;
const view = normalize(cameraPosition.sub(P));
const mirrored = reflect(view.negate(), N);

/** La materia di tutto ciò che si costruisce con `Heap`: la riga della tavolozza dice se è pietra, legno, metallo o fiamma. `shape` sposta i vertici. */
export function stageMaterial(maps: Textures, light: Light, shape?: Vec3Node): THREE.MeshBasicNodeMaterial {
  const data = attribute<'vec3'>('aData', 'vec3') as unknown as Vec3Node;
  const map = attribute<'vec2'>('aMap', 'vec2') as unknown as Vec2Node;
  const [raw, part, shade] = [data.x, data.y, data.z] as unknown as [FloatNode, FloatNode, FloatNode];
  const at = floor(raw.add(0.1));
  const isPlain = step(0.1, raw.sub(at));
  const isRow = (...names: RowName[]): FloatNode => names.map((name) => step(abs(at.sub(row(name))), 0.5)).reduce((a, b) => a.add(b)) as unknown as FloatNode;
  const isStone = isRow('pietra');
  const isWood = isRow('assi', 'travi');
  const isMetal = isRow('ottone', 'ottoneScuro', 'ferro', 'acciaio', 'verderame');
  const isFlame = isRow('brace');

  const planks = shadeOf(texture(maps.planks, map.div(4)) as unknown as Vec4Node, 0.53);
  const ashlar = shadeOf(texture(maps.stone, map.div(4)) as unknown as Vec4Node, 0.786);
  const grain = mix(mix(float(1), mix(ashlar, float(0.92), isPlain), isStone), planks, isWood);

  const warm = light.warm();
  const dusk = light.dusk();
  const moon = light.moon();
  const sky = light.sky();
  // Il mare acceso rimanda luce dal basso: è lei che schiarisce la volta delle arcate.
  const bounce = max(N.y.mul(-0.6).add(0.45), 0).mul(smoothstep(-1.5, SEA - 2, P.y)).mul(light.sun);
  // Le assi restano scure, perché ciò che ci sta sopra stacchi; la pietra prende la luna.
  const moonlit = moon.mul(mix(0.2, 0.66, isStone));
  const matte = grain.mul(moonlit.add(sky.mul(0.14)).add(warm.mul(mix(0.62, 0.8, isStone))).add(dusk.mul(0.9)).add(bounce.mul(0.6)).add(0.14));
  const shine = pow(max(dot(N, normalize(light.moonFrom.add(view))), 0), 26).mul(0.5);
  const horizon = exp(abs(mirrored.y.sub(0.04)).mul(-9)).mul(smoothstep(0.1, -0.7, mirrored.z)).mul(light.day.mul(0.45).add(0.04));
  const polished = moon.mul(0.34).add(sky.mul(0.08)).add(0.12).add(shine).add(horizon).add(warm.mul(0.5)).add(dusk.mul(0.35));
  // Con la luna che sorge alle spalle il metallo è una sagoma con il filo d'argento sui due fianchi.
  const rim = pow(max(dot(N, view), 0).oneMinus(), 1.7).mul(max(dot(vec3(N.x, N.y, abs(N.z)), vec3(0.35, 0.4, 0.85)), 0)).mul(light.moonrise).mul(isMetal);
  const isRim = step(0.3, rim);

  const away = length(P.sub(cameraPosition));
  const haze = smoothstep(22, 90, away);
  const lit = mix(matte, polished, isMetal).mul(shade);
  // Vicino alle fiamme il tono si comprime: la carta e la pietra non devono bruciarsi.
  const soft = lit.mul(1.1).div(lit.mul(0.4).add(1));
  // In pieno sole la canapa resta paglia e la lana resta blu: in cima alle loro rampe c'è solo bianco.
  const most = mix(mix(1, 0.84, isRow('carta')), 0.74, isRow('cobalto'));
  const tone = max(mix(min(soft, most), float(0.34), haze.mul(0.55)), isRim.mul(rim.mul(1.1).add(0.45)));
  // La luce ha un colore perché cambia la rampa: arancio vicino alle fiamme, corallo dove passa il tramonto, viola lontano.
  const sieve = weave();
  const byLamp = step(sieve.mul(0.55).add(0.26), warm).mul(isStone);
  const byDusk = step(sieve.mul(0.42).add(0.1), max(max(dusk, bounce).sub(warm), haze.mul(0.5))).mul(isStone);
  // Sotto la luna che sorge legno e pietra si fanno d'argento, dove le lanterne non arrivano.
  const silver = moon.sub(warm.mul(1.6)).mul(light.moonrise).mul(isStone.add(isWood));
  const byMoon = step(sieve.mul(0.5).add(0.08), silver);
  const ramp = mix(mix(mix(mix(at, float(row('viola')), byDusk), float(row('assi')), byLamp), float(row('cobalto')), byMoon), float(row('acciaio')), isRim);

  const flame = light.flame(shade);
  const lick = smoothstep(0.5, 0, abs(fract(P.y.mul(3.2)).sub(0.5))).mul(0.12);
  const color = paintRow(mix(ramp, at, isFlame) as unknown as FloatNode, mix(tone, flame.mul(0.5).add(lick), isFlame) as unknown as FloatNode);
  const material = new THREE.MeshBasicNodeMaterial();
  if (shape) material.positionNode = shape;
  material.colorNode = vec4(mix(color, mix(hex('#2E1F0A'), hot(color), step(0.08, flame)), isFlame), 1);
  // Da lontano il contorno coprirebbe tutto: resta alle cose vicine.
  const isNear = step(away, 24).mul(step(0.5, part));
  material.mrtNode = mrt({ partId: vec4(vec3(fract(part.mul(0.37).add(0.11)), fract(part.mul(0.61).add(0.23)), fract(part.mul(0.83).add(0.41))).mul(isNear), 1) });
  return material;
}

/** La materia dell'oggetto: stesse luci, con la patina di verderame che sale o si ritira. */
export function bellMaterial(maps: Textures, light: Light, noise: Noise, voice: Voice): THREE.MeshBasicNodeMaterial {
  const slots = slotInputs(PALETTE);
  const is = (names: readonly (keyof WorldPalette)[]): FloatNode => slotValue(Object.fromEntries(names.map((name) => [name, 1])), 0);
  const metal = is(['secondary', 'board', 'steel']);
  const wood = is(['tint1']);
  const near = light.warm();
  const moon = light.moon();
  const sky = light.sky();
  const shine = pow(max(dot(N, normalize(light.moonFrom.add(view))), 0), 26).mul(0.62);
  /** Il filo dell'orizzonte che si specchia nell'ottone. */
  const horizon = exp(abs(mirrored.y.sub(0.04)).mul(-9)).mul(smoothstep(0.1, -0.7, mirrored.z)).mul(light.day.mul(0.45).add(0.04));
  const edge = pow(max(dot(N, view), 0).oneMinus(), 3).mul(max(dot(N, vec3(0, 0.25, -0.97)), 0).add(0.12));
  const upright = step(0.95, abs(positionLocal.x)).mul(step(-1.55, positionLocal.y));
  const woodUv = mix(vec2(positionLocal.x, positionLocal.y.add(positionLocal.z)), vec2(positionLocal.y, positionLocal.x.add(positionLocal.z)), upright).add(slots.seed.mul(0.37));
  const fibre = shadeOf(texture(maps.planks, woodUv.div(2.8)) as unknown as Vec4Node, 0.53);
  const matte = moon.mul(0.42).add(sky.mul(0.13)).add(0.12).add(near.mul(0.52)).add(edge.mul(0.5));
  const polished = moon.mul(0.34).add(sky.mul(0.08)).add(0.14).add(shine).add(horizon).add(near.mul(0.42)).add(edge.mul(0.45));
  const light3 = mix(matte.mul(mix(1, fibre.mul(0.75).add(0.42), wood)), polished, metal).add(slots.hover.mul(0.14));

  // La campana grande è verde di rame finché tace; quando ritrova la voce l'ottone risale dal labbro.
  const isMute = userData('patina', 'float') as unknown as FloatNode;
  const climb = positionLocal.y.add(2.32).div(2.2);
  const spots = noise(floor(positionLocal.x.mul(22)).mul(0.21) as unknown as FloatNode, floor(positionLocal.y.mul(22)).mul(0.21) as unknown as FloatNode).mul(0.3);
  const patina = isMute.mul(step(voice.mul(1.5).sub(0.2), climb.add(spots))).mul(is(['secondary', 'board', 'tint2']));
  const rowOf = slotValue(
    {
      body: row('travi'),
      secondary: row('ottone'),
      board: row('ottoneScuro'),
      steel: row('acciaio'),
      gunmetal: row('ferro'),
      tint1: row('assi'),
      tint2: row('cobalto'),
      tint3: row('cobalto'),
      cream: row('brace'),
    },
    row('pietra'),
  );
  const glass = is(['cream']);
  const lantern = glass.mul(step(0.05, slots.glow));
  const ringing = is(['board']).mul(slots.glow);
  const tone = mix(light3.mul(patina.mul(0.12).oneMinus()), slots.glow.mul(0.62), lantern).add(ringing.mul(0.9));
  const color = paintRow(mix(rowOf, float(row('verderame')), patina) as unknown as FloatNode, tone as unknown as FloatNode);
  const isHot = max(lantern.mul(step(0.3, slots.glow)), step(0.42, ringing));
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = vec4(color.mul(mix(1, HOT, isHot)), 1);
  material.mrtNode = mrt({ partId: slots.partId });
  return material;
}
