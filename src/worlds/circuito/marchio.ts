import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  attribute,
  clamp,
  dot,
  exp,
  float,
  fract,
  length,
  max,
  mix,
  normalView,
  normalViewGeometry,
  pmremTexture,
  positionLocal,
  positionViewDirection,
  pow,
  smoothstep,
  step,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ARC_SECONDS, BAR_SECONDS, BAR_START, NODE_ANGLE, U } from '../../engine/artifacts/createCircuito';
import { slotIndex, type SlotName } from '../../engine/palette';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { createEngraving } from './incisione';
import { hex, type Light, studioMap } from './luce';

/** La materia del marchio: smalto, perle, resina e rame, con l'impulso di luce che fa il giro del logo vero. */

/** Tinte del sito (`spec.ts`): smalto del marchio, avorio, rame, ambra. */
const PALETTE: WorldPalette = {
  body: '#0B7466',
  chalk: '#FFFFFF',
  accent: '#C77A3E',
  secondary: '#0B7F70',
  steel: '#E8B04A',
  gunmetal: '#07423D',
  rubber: '#063B36',
  copper: '#D98A48',
  tint1: '#0B7F70',
  tint2: '#FBBF24',
  tint3: '#C77A3E',
  glow: '#FBBF24',
  signal: '#33D1BA',
  glass: '#22D8C0',
  cream: '#F6F3E9',
  board: '#0D5C54',
};

/** Oltre questa distanza dal centro non c'è più la piastra: i cerchi di carta le girano attorno. */
const PLATE = 1.57;

/** L'impulso del logo vero in un punto del marchio, visto di faccia: dal nodo bianco lungo la C fino all'ambra, poi la stanghetta. */
export function impulseAt(x: FloatNode, y: FloatNode, beat: FloatNode): FloatNode {
  const alongArc = atan(y.negate(), x.negate()).add(Math.PI - NODE_ANGLE).div((Math.PI - NODE_ANGLE) * 2);
  const alongBar = x.div(U).add(1).div(16);
  const isLetter = step(length(vec2(x, y)), 22 * U);
  const isBar = step(abs(y), 4.3 * U).mul(step(-6 * U, x)).mul(isLetter);
  const lag = mix(beat.div(ARC_SECONDS).sub(alongArc), beat.sub(BAR_START).div(BAR_SECONDS).sub(alongBar), isBar);
  // Il filetto fa il giro insieme alla C. A destra, dove la C è aperta, la luce si perde: lì il giro ricomincia e si vedrebbe la giunta.
  const seam = smoothstep(0, 11 * U, abs(y).add(max(x.negate(), 0))).max(isLetter);
  return exp(lag.mul(lag).mul(-1400)).add(step(0, lag).mul(exp(max(lag, 0).mul(-6))).mul(0.78)).mul(seam) as unknown as FloatNode;
}

export function createEnamel(light: Light) {
  const maps = [studioMap(true), studioMap(false)] as const;
  /** Ciò che si specchia nelle cose lucide: la stanza di giorno o la corrente nel buio. */
  const reflections = mix(pmremTexture(maps[0]), pmremTexture(maps[1]), light.night).mul(light.lit);
  /** Tempo dei cerchi, secondi dentro il giro dell'impulso, e quanta corrente passa anche se nel sito è ancora giorno. */
  const turn = uniform(0);
  const beat = uniform(0);
  const spark = uniform(0);
  /** Quanto splende il nodo ambra: di notte tutto, al buio come una brace. */
  const ember = uniform(0);

  const slots = slotInputs(PALETTE);
  // La materia di ogni punto viaggia in un numero solo: una maschera a testa supererebbe i sedici passaggi che WebGPU concede tra vertici e pixel.
  const kind = varying(attribute<'vec4'>('aCel', 'vec4').x) as unknown as FloatNode;
  const is = (name: SlotName): FloatNode => step(abs(kind.sub(slotIndex(name))), 0.5) as unknown as FloatNode;
  const [enamel, sheet, pearl, resin, copper] = [is('tint1'), is('cream'), is('chalk'), is('tint2'), is('copper')];
  const solid = new THREE.MeshPhysicalNodeMaterial();
  const at = positionLocal;
  // Lo smalto del marchio sfuma in diagonale, dal verde acqua al verde scuro.
  const slope = clamp(at.y.sub(at.x).mul(0.36).add(0.5), 0, 1);
  const glaze = mix(hex('#07423D'), hex('#19B8A4'), slope.mul(slope).mul(0.85).add(slope.mul(0.15)));
  // Le strisce verdi dei cerchi usano lo stesso colore dello smalto.
  const onPlate = step(length(at), PLATE);
  const isPlate = enamel.mul(onPlate) as unknown as FloatNode;
  const engraving = createEngraving(isPlate, copper.mul(onPlate) as unknown as FloatNode);
  const flatInk = mix(slots.color, glaze, isPlate).mul(engraving.depth);
  const nightPaper = mix(vec3(1), hex('#2C544D').div(hex('#F6F3E9')), light.night);
  solid.colorNode = vec4(mix(flatInk, slots.color.mul(nightPaper), sheet), 1);
  solid.roughnessNode = slotValue({ tint1: 0.26, chalk: 0.22, copper: 0.24, tint2: 0.2, cream: 0.78 }, 0.4);
  // Lo smalto è trasparente: sotto si vede il metallo, inciso. Sopra è liscio, quindi la vernice tiene la normale della piastra.
  solid.metalnessNode = max(slotValue({ copper: 0.95 }, 0), isPlate.mul(0.5)) as unknown as FloatNode;
  solid.normalNode = engraving.normal;
  solid.clearcoatNode = slotValue({ tint1: 0.95, chalk: 0.6, tint2: 1 }, 0);
  solid.clearcoatNormalNode = normalViewGeometry;
  solid.clearcoatRoughnessNode = float(0.08) as unknown as FloatNode;
  solid.envNode = reflections as unknown as typeof solid.envNode;
  // La corrente gira nei cerchi di carta: menta sulla scia, ambra sul nodo.
  const chase = (speed: number, lag: number) => {
    const phase = fract(atan(at.y, at.x).div(Math.PI * 2).sub(turn.mul(speed)).add(lag));
    return exp(phase.oneMinus().mul(-13)).add(smoothstep(0.03, 0, phase));
  };
  const hoopCurrent = light.mint.mul(chase(0.21, 0)).add(light.amber.mul(chase(0.21, 0.45)).mul(0.8)).mul(mix(0.12, 2.2, light.night)).mul(light.lit);
  const back = light.fromHalo(vec3(0, 0, 1) as unknown as Vec3Node).same;
  const impulse = impulseAt(at.x as unknown as FloatNode, at.y as unknown as FloatNode, beat as unknown as FloatNode);
  const logoCurrent = light.mint.mul(impulse).mul(max(slots.glow, spark)).mul(2.4);
  const traces = engraving.traces(beat as unknown as FloatNode, max(light.night, spark) as unknown as FloatNode).mul(light.lit);
  solid.emissiveNode = slots.color
    // La brace è solo nel nodo: l'altra resina è una striscia dei cerchi.
    .mul(max(slots.glow, ember.mul(onPlate)))
    .mul(resin)
    // Accesa resta una sfera: il cuore è chiaro, il bordo più scuro e più ambra.
    .mul(mix(0.35, pow(max(dot(normalView, positionViewDirection), 0), 1.7).mul(2.3).add(0.4), max(light.night, ember)))
    .add(logoCurrent.mul(pearl))
    .add(light.mint.mul(traces))
    .add(hoopCurrent.mul(sheet))
    .add(back.mul(slots.color).mul(nightPaper).mul(sheet).mul(0.25))
    // La corrente che riaccende tutto passa anche dal rame del marchio.
    .add(light.mint.mul(light.wave).mul(slotValue({ copper: 2.2, cream: 0.5 }, 0.12)))
    .add(slots.color.mul(slots.hover).mul(0.16)) as unknown as Vec3Node;

  /** Le altre cose lucide della stanza: stessa luce riflessa, senza la corrente. */
  const polished = (color: Vec3Node, roughness: number, metalness: number): THREE.MeshPhysicalNodeMaterial => {
    const material = new THREE.MeshPhysicalNodeMaterial();
    material.colorNode = vec4(color, 1);
    material.roughnessNode = float(roughness) as unknown as FloatNode;
    material.metalnessNode = float(metalness) as unknown as FloatNode;
    material.envNode = reflections as unknown as typeof material.envNode;
    return material;
  };

  return {
    solid,
    polished,
    uniforms: { turn, beat, spark, ember },
    dispose: () => [...maps, solid].forEach((thing) => thing.dispose()),
  };
}

export type Enamel = ReturnType<typeof createEnamel>;
