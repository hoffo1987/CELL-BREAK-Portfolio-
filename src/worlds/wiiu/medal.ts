import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  float,
  fract,
  fwidth,
  length,
  max,
  mix,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  userData,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, WorldFrame, WorldSurface } from '../../engine/worlds/types';
import { LAYER } from './cutter';
import type { Daylight } from './light';
import { fibre, waterLines, woodTone } from './paper';

/** La medaglia in mezzo al teatro: cartoncino, lamina, legno e un disco d'acetato. */

/** Che cosa è ogni pezzo dell'oggetto: il materiale è uno, ma lo smalto è piegato, il rilievo è bombato, il legno ha le vene. */
const ROLE = { plain: 0, carved: 1, enamel: 2, relief: 3, token: 4 } as const;
/** Quanti raggi ha lo smalto (`motifs.ts`), e a che quota sta il perno di una conferma. */
const RAYS = 14;
const HINGE = 0.165;

const ink = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Il nome del gruppo dice che pezzo è, e se è la versione grigia, ancora da sbloccare. */
function describe(mesh: THREE.Object3D): { role: number; blank: number } {
  let role: number = ROLE.plain;
  let blank = 0;
  for (let part: THREE.Object3D | null = mesh; part; part = part.parent) {
    if (part.name.endsWith('-grigio')) blank = 1;
    if (part.name.startsWith('smalto-')) role = ROLE.enamel;
    else if (part.name.startsWith('conferma-')) role = ROLE.token;
    if (part.userData.partId === undefined) continue;
    if (part.userData.partId === 'rilievo') role = ROLE.relief;
    else if (part.userData.partId === 'bit' && role === ROLE.plain && !mesh.name.startsWith('mare-')) role = ROLE.carved;
    break;
  }
  return { role, blank };
}

/** Tratti obliqui di matita, come sulle isole ancora da colorare: fitti in basso a destra, dove la finestra non arriva. 0-1. */
function hatching(grain: THREE.Texture, at: Vec2Node): FloatNode {
  const grit = texture(grain, at.mul(2.1)).r;
  const lane = at.x.mul(0.917).sub(at.y.mul(0.4)).mul(25).add(grit.mul(0.5));
  const pixel = fwidth(lane);
  const stroke = smoothstep(pixel.mul(0.7).add(0.15), 0.03, abs(fract(lane).sub(0.5)));
  const shaded = smoothstep(-0.2, 0.62, at.x.mul(0.8).sub(at.y.mul(0.5)));
  return mix(0.24, stroke, smoothstep(0.7, 0.3, pixel)).mul(shaded).mul(smoothstep(0.2, 0.75, grit)).mul(1.5) as unknown as FloatNode;
}

/** Il disco d'acetato: quasi niente, tranne la finestra che ci si specchia e il bordo che prende luce. */
function acetate(shine: FloatNode): THREE.NodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const at = uv().sub(0.5).mul(2);
  const r = length(at);
  // Due vetri per due, storti per la prospettiva: girando la medaglia il riflesso scivola.
  const bulge = r.mul(r).mul(0.2).add(1);
  const x = at.x.mul(bulge).add(at.y.mul(0.3)).sub(normalView.x.mul(0.45)).add(0.36);
  const y = at.y.mul(bulge).add(at.x.mul(0.06)).sub(normalView.y.mul(0.45)).sub(0.22);
  const pane = (along: FloatNode, half: number): FloatNode =>
    smoothstep(half, half - 0.05, abs(along)).mul(smoothstep(0.02, 0.05, abs(along))) as unknown as FloatNode;
  const glazed = pane(x as unknown as FloatNode, 0.42).mul(pane(y as unknown as FloatNode, 0.5)).mul(smoothstep(-0.9, 0.5, y).mul(0.55).add(0.45));
  const slant = at.x.add(at.y.mul(0.55)).add(positionViewDirection.x.mul(0.8));
  const sweep = smoothstep(0.24, 0, abs(slant.sub(shine.mul(3).sub(1.5)))).mul(step(0, shine)).mul(0.7);
  const rim = pow(r, 9).mul(0.3);
  material.colorNode = vec4(mix(vec3(0.86, 0.96, 1), vec3(1), glazed), 1);
  material.opacityNode = max(max(glazed.mul(0.3), sweep), rim).add(0.035).mul(step(r, 0.995)) as unknown as FloatNode;
  return material;
}

export interface Medal {
  solid: THREE.NodeMaterial;
  surface(surface: WorldSurface): THREE.NodeMaterial;
  /** 0-1: la striscia di luce che attraversa il vetro dopo il giro. -1 = nessuna. */
  shine: THREE.UniformNode<'float', number>;
}

export function dressMedal(rig: ArtifactRig, palette: WorldPalette, grain: THREE.Texture, light: Daylight): Medal {
  const slots = slotInputs(palette);
  const role = userData('role', 'float') as unknown as FloatNode;
  const blank = userData('blank', 'float') as unknown as FloatNode;
  const is = (kind: number): FloatNode => step(abs(role.sub(kind)), 0.5) as unknown as FloatNode;
  const p = positionLocal;
  const [carved, enamel, relief] = [is(ROLE.carved), is(ROLE.enamel), is(ROLE.relief)];
  const copper = slotValue({ copper: 1 }, 0);
  const board = slotValue({ board: 1 }, 0);
  const cream = slotValue({ cream: 1 }, 0);
  const wood = copper.add(board).mul(carved);
  const foil = slotValue({ tint2: 1, glass: 1 }, 0).add(copper.mul(carved.oneMinus()));

  // ---------------------------------------------------------------- forma: ciò che nell'oggetto è piatto, qui è piegato o bombato
  const isFace = step(0.6, normalLocal.z);
  /** Le tre quote dello smalto: il disco, i raggi incollati sopra, il mare davanti. */
  const isRay = enamel.mul(isFace).mul(step(0.03, p.z)).mul(step(p.z, 0.1));
  const isSea = enamel.mul(isFace).mul(step(0.1, p.z)).mul(cream.oneMinus());
  const isDisc = enamel.mul(isFace).mul(step(p.z, 0.03));
  // Ogni raggio è una striscia piegata a metà: una falda prende luce, l'altra no.
  const fold = fract(atan(p.x, p.y).mul(RAYS / (Math.PI * 2))).sub(0.5);
  const around = vec3(p.y, p.x.negate(), 0).div(max(length(p.xy), 0.01));
  const domed = relief.mul(isFace).mul(0.34).sub(isDisc.mul(0.24));
  const rounded = vec3(p.x, p.y.sub(HINGE), 0);
  const isRim = is(ROLE.token).mul(step(abs(normalLocal.z), 0.5)).mul(step(0.118, length(rounded.xy)));
  const shape = mix(normalLocal, rounded.normalize(), isRim)
    .add(around.mul(fold.mul(46).clamp(-1, 1)).mul(isRay).mul(0.42))
    .add(vec3(p.xy, 0).mul(domed)) as unknown as Vec3Node;
  const { tone, normal, edge } = fibre(grain, slots.seed, 0.6, shape);

  // ---------------------------------------------------------------- tinta
  const solid = new THREE.MeshStandardNodeMaterial();
  solid.lightsNode = light.medal;
  // Il legno è faggio chiaro: così il bronzo della medaglia non gli si confonde.
  const beech = mix(ink('#DDB585'), ink('#A9713F'), board);
  // Da sbloccare il fondo è grigio ardesia, i raggi d'argento spento, le sagome bianche ombreggiate a matita.
  const slate = mix(vec3(1), vec3(0.56, 0.65, 0.74), isDisc.mul(blank));
  const lines = waterLines(p.xy.mul(2.3) as unknown as Vec2Node, slots.seed).mul(isSea);
  const sketch = max(hatching(grain, p.xy as unknown as Vec2Node).mul(relief).mul(isFace), lines).mul(blank);
  const dyed = mix(slots.color, vec3(0.8, 0.93, 0.96), lines.mul(blank.oneMinus()).mul(0.4));
  const card = dyed.mul(slate).mul(tone).mul(sketch.mul(0.46).oneMinus());
  const stock = mix(card, beech.mul(woodTone(grain, slots.seed)), wood);
  const isCard = foil.oneMinus().mul(carved.oneMinus());
  // Il rovescio dei fogli è cartone grezzo: si vede girandole attorno.
  const isBack = step(normalLocal.z, -0.6).mul(carved.oneMinus());
  const faced = mix(stock, ink('#C39A68').mul(tone), isBack);
  // Sul taglio si contano i fogli pressati, finché ci stanno nei pixel.
  const plies = sin(p.z.mul(430)).mul(0.1).mul(smoothstep(0.0055, 0.0022, fwidth(p.z))).add(0.94);
  solid.colorNode = vec4(mix(faced, vec3(0.93, 0.9, 0.83).mul(plies), edge.mul(isCard)), 1);
  solid.normalNode = normal;
  // La lamina è carta metallizzata: riflette, ma la fibra sotto la rende satinata. Lo smalto è appena lucido.
  const isFoil = foil.mul(isBack.oneMinus());
  const matte = mix(float(0.94), float(0.5), enamel.mul(blank.oneMinus()));
  const satin = isRay.mul(blank);
  solid.roughnessNode = mix(mix(mix(matte, 0.42, carved), tone.sub(1).mul(0.6).add(0.24), isFoil), 0.4, satin).add(wood.mul(0.2)) as unknown as FloatNode;
  solid.metalnessNode = isFoil.mul(0.92).add(satin.mul(0.6)) as unknown as FloatNode;
  solid.emissiveNode = slots.color.mul(slots.hover).mul(0.14) as unknown as Vec3Node;
  // Le sponde del byte hanno la faccia alla stessa quota dell'asse: un pelo più larghe, non si contendono i pixel.
  solid.positionNode = positionLocal.mul(vec3(1, 1, board.mul(carved).mul(0.016).add(1))) as unknown as Vec3Node;

  rig.root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = !object.userData.surface;
    object.receiveShadow = true;
    if (object.castShadow) object.layers.enable(LAYER.close);
    Object.assign(object.userData, describe(object));
  });

  const shine = uniform(-1);
  return {
    solid,
    shine,
    surface({ map, boost }) {
      if (boost > 2) return acetate(shine as unknown as FloatNode);
      const label = new THREE.MeshLambertNodeMaterial();
      label.lightsNode = light.print;
      label.colorNode = vec4(texture(map).rgb.mul(tone), 1);
      return label;
    },
  };
}

/** Dal fondo a chi guarda: quanto ogni foglio si stacca dagli altri quando si parla dei pezzi. */
const STACK = [['onde', -0.1], ['anello', 0.05], ['smalto', 0.12], ['rilievo', 0.27], ['vetro', 0.46]] as const;
/** Aria che si fa attorno al foglio nominato, davanti e dietro. */
const AIR = 0.17;

/**
 * Leggendo dei pezzi la medaglia si apre come un mazzo; quello che la scheda indica resta solo, con aria davanti e dietro.
 * Il motore rimette i pezzi al loro posto a ogni fotogramma: qui si aggiunge soltanto.
 */
export function createPeel(rig: ArtifactRig): (frame: Pick<WorldFrame, 'dt' | 'shot' | 'explode' | 'cue' | 'reducedMotion'>) => void {
  const sheets = STACK.map(([id, away]) => ({ object: rig.parts.find((part) => part.id === id)!.object, id, away, z: 0, speed: 0 }));
  const base = rig.parts.find((part) => part.id === 'bit')!.object;
  let lift = 0;
  return ({ dt, shot, explode, cue, reducedMotion }) => {
    const told = shot('strati') * (1 - explode);
    let named = -1;
    for (let i = 0; i < sheets.length; i++) if (sheets[i]!.id === cue) named = i;
    for (let i = 0; i < sheets.length; i++) {
      const sheet = sheets[i]!;
      const gap = named < 0 ? 0 : i === named ? AIR * 0.35 : i > named ? AIR * 1.35 : -AIR * 0.6;
      const goal = told * (sheet.away + gap);
      sheet.speed += ((goal - sheet.z) * 90 - sheet.speed * 15) * dt;
      sheet.z = reducedMotion ? goal : sheet.z + sheet.speed * dt;
      sheet.object.position.z += sheet.z;
    }
    // Il byte sta sotto, fuori quadro: quando lo si nomina lo sguardo scende (vedi `shots.ts`) e lui gli viene incontro.
    const up = cue === 'bit' ? told * 0.3 : 0;
    lift += (up - lift) * (reducedMotion ? 1 : Math.min(1, dt * 9));
    base.position.y += lift;
    base.position.z += lift * 0.9;
  };
}
