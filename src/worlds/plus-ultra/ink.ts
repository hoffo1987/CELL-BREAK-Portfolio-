import * as THREE from 'three/webgpu';
import {
  abs, attribute, dot, float, floor, fract, fwidth, hash, max, mix, normalLocal, normalWorld, positionLocal, positionWorld,
  sign, smoothstep, step, uniform, userData, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';

/**
 * La scena non ha luci né colori: ogni solido scrive dati di stampa e la tipografia (`press.ts`) ne fa inchiostro.
 * Rosso = quanto nero, verde = quanto colore, blu = un numero che cambia da pezzo a pezzo e da faccia a faccia,
 * alfa = a che livello sta: 0 esce dalla vignetta, `SET` resta dentro, 1 non c'è niente, `PRINTED` esce ma è stampato sulla pagina.
 */
export const SET = 0.4;
/** Sotto zero: per i contorni vale come 0, ma le crepe della carta lo attraversano. */
export const PRINTED = -0.5;

const GREY = '#808080';
const PALETTE: WorldPalette = {
  body: GREY, chalk: GREY, accent: GREY, secondary: GREY, steel: GREY, gunmetal: GREY, rubber: GREY, copper: GREY,
  tint1: GREY, tint2: GREY, tint3: GREY, glow: GREY, signal: GREY, glass: GREY, cream: GREY, board: GREY,
};

/** Lato di un pixel delle texture della mod, in unità dell'oggetto. */
const PIXEL = 0.1125;

export type Inks = ReturnType<typeof createInks>;

export function createInks() {
  const state = {
    /** Fin dove è salito il colore, in unità mondo: sopra, il pezzo è ancora grigio. */
    pour: uniform(99),
    /** Scatti delle bolle nel liquido. */
    rise: uniform(0),
    /** 1 = si è così vicini che sul metallo si contano i pixel della texture. */
    macro: uniform(0),
  };
  const slots = slotInputs(PALETTE);
  const isColor = slotValue({ accent: 1, tint1: 1, tint2: 1, tint3: 1 }, 0);
  const isMetal = slotValue({ steel: 1 }, 0);
  const isGlass = slotValue({ glass: 1 }, 0);
  const isDark = slotValue({ gunmetal: 1 }, 0);
  const isBlack = slotValue({ rubber: 1, secondary: 1 }, 0);
  const isPaper = slotValue({ chalk: 1 }, 0);
  const own = (name: string): FloatNode => userData(name, 'float') as unknown as FloatNode;

  // Da vicino i riflessi vanno a quadretti, come la texture da 32 pixel del modello.
  const near = mix(positionLocal, floor(positionLocal.div(PIXEL)).add(0.5).mul(PIXEL), state.macro);
  // I riflessi del metallo a china: una fascia nera obliqua e un filo accanto.
  const sweep = fract(near.x.mul(0.9).add(near.y.mul(1.25)).add(near.z.mul(0.5)).add(slots.seed.mul(0.37)));
  const streak = max(step(0.62, sweep).mul(step(sweep, 0.8)), step(0.84, sweep).mul(step(sweep, 0.87)));
  const speck = hash(dot(floor(positionLocal.div(PIXEL)), vec3(13, 57, 131)).add(slots.seed.mul(7)));
  const worn = step(0.86, speck).mul(0.34).mul(state.macro);
  // Il liquido ha la trama della texture originale: chiaro in alto, scuro in basso, un pixel bianco ogni cinque in diagonale.
  const cell = vec2(positionLocal.x.add(positionLocal.z), positionLocal.y).div(PIXEL).floor();
  // Solo il liquido è acceso: targhette e scintille restano a tinta piena.
  const isLiquid = step(0.01, slots.glow).mul(isColor);
  const pixel = step(fract(cell.x.add(cell.y).sub(state.rise).div(5).add(0.01)), 0.15);
  const light = dot(normalWorld, vec3(-0.52, 0.62, 0.59)) as unknown as FloatNode;
  /** Quanto nero prende una faccia, da quanto guarda la luce: ogni materiale ha il suo modo di andare in ombra. */
  const inkOf = (facing: FloatNode): { shade: FloatNode; ink: FloatNode } => {
    const shade = mix(mix(float(0.62), float(0.3), step(0.02, facing)), float(0), step(0.42, facing)) as unknown as FloatNode;
    const metal = max(max(shade, worn), streak.mul(0.96).mul(step(-0.3, facing)));
    const dark = max(shade.add(0.55), float(0.62)).sub(step(0.9, sweep).mul(0.6)).sub(step(0.8, speck).mul(0.3).mul(state.macro)).clamp(0, 1);
    const liquid = max(shade.mul(0.8), smoothstep(1.05, -0.1, positionLocal.y).mul(0.42).mul(isLiquid));
    const glass = max(float(0.1), step(0.55, sweep).mul(step(sweep, 0.75)).mul(0.22));
    return { shade, ink: mix(mix(mix(mix(shade, metal, isMetal), dark, isDark), glass, isGlass), liquid, isColor) as unknown as FloatNode };
  };
  const { ink } = inkOf(light);
  // Il colore sale a gradini larghi un pixel, come tutto nella mod.
  const isPoured = step(positionWorld.y, state.pour.add(hash(cell.x.add(40)).mul(0.24)));
  const tint = isColor.mul(mix(1, 0, pixel.mul(isLiquid).mul(step(ink, 0.36)))).mul(isPoured);
  // Le colonne del liquido sono una cosa sola: tra l'una e l'altra non deve correre nessuna riga.
  const facetOf = (normal: Vec3Node): FloatNode =>
    mix(fract(slots.seed.mul(0.6180339).add(dot(normal, vec3(0.23, 0.13, 0.07)))), 0.5, isLiquid) as unknown as FloatNode;
  // La fiala è fatta di parallelepipedi: lo smusso va metà a una faccia e metà all'altra, e lo spigolo resta una riga anche da vicinissimo.
  const n = abs(normalLocal);
  const mostX = step(max(n.y, n.z), n.x);
  const axis = mix(mix(vec3(0, 0, 1), vec3(0, 1, 0), step(n.z, n.y)), vec3(1, 0, 0), mostX).mul(sign(normalLocal)) as unknown as Vec3Node;

  const vial = new THREE.MeshBasicNodeMaterial();
  // Dove manca ancora il colore il liquido è a mezzo tono: si vede che c'è, e che aspetta.
  const unpoured = isColor.mul(isPoured.oneMinus()).mul(0.34);
  // Ciò che è stampato non ha spessore: visto di fianco, il bianco della stella farebbe un filo in mezzo al nero.
  const isSide = own('printed').mul(step(n.z, 0.5));
  vial.outputNode = vec4(max(max(ink, isBlack), max(unpoured, isSide)), max(tint, slots.hover.mul(0.55)), facetOf(axis), own('printed').mul(PRINTED));

  // Pezzi di scena: gli stessi inchiostri, più ciò che serve a farli reagire.
  const tag = varying(attribute<'vec4'>('aCel', 'vec4').w) as unknown as FloatNode;
  const isLit = step(abs(tag.sub(own('lit'))), 0.25).mul(step(0.5, own('lit')));
  // Un pezzo che gira in fretta diventa righe attorno al suo asse, che è `y`: corrono con lui, e da un fotogramma all'altro restano ferme.
  const isRushing = own('rush');
  const lane = positionLocal.y.add(4).mul(11);
  // I due numeri scelgono una sequenza in cui righe grosse e sottili si alternano, con due strisce di colore.
  const roll = hash(floor(lane).add(1923));
  const half = roll.mul(0.34).add(0.08);
  const thread = smoothstep(half.add(fwidth(lane)), half.sub(fwidth(lane)), abs(fract(lane).sub(0.5))).mul(step(0.2, roll));
  const dye = step(0.68, hash(floor(lane.div(2)).add(33))).mul(isRushing);
  // Una targa, una scheda, una mano si devono leggere da ogni parte: `bright` le gira verso la luce.
  const { shade, ink: lit } = inkOf(light.add(own('bright')) as unknown as FloatNode);
  // Un pezzo indicato si tinge tutto, anche dove è nero: `dyed`.
  const face = mix(max(lit, isBlack), shade, own('dyed'));
  const props = new THREE.MeshBasicNodeMaterial();
  props.outputNode = vec4(
    mix(face, thread, isRushing),
    max(max(max(tint, own('dyed')), isLit.mul(max(isPaper, isMetal))), dye),
    mix(facetOf(normalWorld as unknown as Vec3Node), 0.5, isRushing),
    // Ciò che viene abbastanza avanti buca la carta e passa davanti ai bordi.
    mix(SET, 0, step(own('front'), positionWorld.z)),
  );

  return {
    state,
    vial,
    props,
    dispose(): void {
      vial.dispose();
      props.dispose();
    },
  };
}
