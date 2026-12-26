import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  cameraPosition,
  cos,
  dot,
  exp,
  float,
  fract,
  fwidth,
  length,
  log2,
  max,
  mix,
  mod,
  normalView,
  positionViewDirection,
  positionWorld,
  pow,
  reflector,
  screenSize,
  sign,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../../engine/worlds/types';
import { FLOOR, type HallLight, inlay, MOON, SKY, Vec, WING } from './light';

/** Solo ciò che sta su questo strato si specchia nel pavimento: lo specchio ridisegna la scena e ogni pezzo costa. */
export const MIRRORED = 5;

/** Quanto è grande l'immagine riflessa rispetto allo schermo: tanto poi si sfoca. */
const MIRROR = 0.4;

/** Il cerchio graduato incastonato nel pavimento: raggio interno ed esterno. */
const CIRCLE = { inner: 3.16, outer: 3.62 } as const;

export interface FloorInputs {
  light: HallLight;
  concrete: THREE.Texture;
  camera: THREE.Camera;
  gate: FloatNode;
  source: Vec3Node;
  /** Quanto rosso e quanto blu cadono ai due lati. */
  pools: FloatNode[];
  tints: readonly [red: string, blue: string];
  reducedMotion: boolean;
}

/** La scritta incastonata nell'anello esterno, quattro volte lungo il giro. */
const REPEATS = 4;
const BAND = { inner: 5.66, outer: 6.2 } as const;

function inscription(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 64;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, 1024, 64);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fontStretch = 'expanded';
  c.font = '800 40px Archivo, sans-serif';
  c.letterSpacing = '5px';
  c.fillText('VERSUS // ARCHIVE', 330, 34, 580);
  c.fillText('CAVEAU 07', 838, 34, 300);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearFilter;
  map.generateMipmaps = false;
  return map;
}

export interface Floor {
  group: THREE.Group;
  plane: THREE.Mesh;
  /** Quanta parte del cerchio è accesa, 0-1: parte da chi guarda e si chiude dietro alle lastre. */
  trace(amount: number): void;
  /** Un tocco sul pavimento: l'onda parte da lì e accende l'ottone che incontra. */
  strike(x: number, z: number): void;
  update(dt: number): void;
  dispose(): void;
}

/** Cemento lucidato: specchia la sala appannandola, porta gli intarsi d'ottone e la lama di luce che entra dalla porta. */
export function buildFloor({ light, concrete, camera, gate, source, pools, tints, reducedMotion }: FloorInputs): Floor {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const mirror = reflector({ resolutionScale: MIRROR, bounces: false, generateMipmaps: true });
  mirror.target.rotateX(-Math.PI / 2);
  mirror.target.position.y = FLOOR;
  group.add(mirror.target);
  mirror.reflector.getVirtualCamera(camera).layers.set(MIRRORED);

  const scalar = (node: unknown): FloatNode => node as FloatNode;
  const wave = uniform(9);
  const struck = uniform(new THREE.Vector2());
  const traced = uniform(0);

  const spot = positionWorld.xz as unknown as Vec2Node;
  const raw = texture(concrete, spot.mul(0.21)).r.mul(0.62).add(texture(concrete, spot.mul(0.057).add(0.31)).r.mul(0.38)).sub(0.44);
  // Da vicino il getto mostra la grana e qualche graffio di carrello.
  const fine = texture(concrete, spot.mul(1.13)).r.sub(0.44);
  const radius = length(spot);
  // Il cerchio d'ottone con 144 divisioni, come il quadrante.
  const division = atan(spot.y, spot.x).mul(144 / (Math.PI * 2));
  const tooth = abs(division.sub(division.round())).mul(radius.mul((Math.PI * 2) / 144));
  const isLong = smoothstep(0.05, 0.01, abs(fract(division.round().div(12).add(0.5)).sub(0.5)));
  const ticks = inlay(scalar(tooth), 0.009).mul(smoothstep(3.2, 3.215, radius)).mul(smoothstep(isLong.mul(0.16).add(3.33), isLong.mul(0.16).add(3.31), radius));
  // Otto raggi escono dal cerchio, uno per lamella del diaframma, fino all'anello esterno.
  const eighth = atan(spot.y, spot.x).mul(8 / (Math.PI * 2));
  const toSpoke = scalar(abs(eighth.sub(eighth.round())).mul(radius.mul((Math.PI * 2) / 8)));
  const spokes = inlay(toSpoke, 0.013).mul(smoothstep(3.62, 3.64, radius)).mul(smoothstep(6.42, 6.4, radius));
  const rings = max(max(inlay(scalar(radius.sub(CIRCLE.inner)), 0.014), inlay(scalar(radius.sub(CIRCLE.outer)), 0.026)), inlay(scalar(radius.sub(6.42)), 0.02));
  // Le lettere si leggono dal centro verso fuori; di taglio, da lontano, sarebbero solo puntini e sfumano.
  const words = inscription();
  const around = atan(spot.x, spot.y);
  const written = texture(words, vec2(around.mul(REPEATS / (Math.PI * 2)).add(0.32), radius.sub(BAND.inner).div(BAND.outer - BAND.inner).oneMinus()))
    .r.mul(step(BAND.inner, radius))
    .mul(step(radius, BAND.outer))
    .mul(smoothstep(0.045, 0.016, fwidth(radius)));
  const brass = max(max(max(rings, ticks), spokes), written).clamp(0, 1);
  // Giunti del getto, in riquadri di quattro metri e mezzo.
  const toJoint = abs(fract(spot.div(4.6).add(vec2(0.5, 0.12))).sub(0.5)).mul(4.6);
  const joints = max(inlay(scalar(toJoint.x), 0.008), inlay(scalar(toJoint.y), 0.008));

  // Le griglie accese davanti allo schedario: fessure d'ottone lungo le due ali.
  const p = light.place;
  const fromWing = vec2(abs(p.x).sub(WING.x), p.z.sub(WING.z));
  const [ahead, aside] = [Math.sin(WING.turn), Math.cos(WING.turn)];
  const along = dot(fromWing, vec2(aside, ahead));
  const away = dot(fromWing, vec2(-ahead, aside)).sub(2.1);
  const module_ = fract(along.div(2.75));
  const onRun = smoothstep(0.2, 0.3, along).mul(smoothstep(17.6, 17.5, along));
  /** Il rettangolo di una griglia: mezza larghezza, e quanto manca ai due capi del suo modulo. */
  const grate = (half: number, margin: number): FloatNode =>
    scalar(smoothstep(half, half - 0.01, abs(away)).mul(smoothstep(margin, margin + 0.005, module_.min(module_.oneMinus()))).mul(onRun));
  const inGrate = grate(0.15, 0.1);
  const frameOf = grate(0.2, 0.082);
  // Da lontano le fessure sono più fitte dei pixel: ne resta la luce media.
  const slot = mix(smoothstep(0.24, 0.34, abs(fract(along.div(0.115)).sub(0.5))), float(0.46), smoothstep(0.16, 0.4, fwidth(along).div(0.115)));
  // Il tubo acceso corre una spanna sotto alle stecche: lo si vede di sbieco, e scorre con chi guarda.
  const seenFrom = cameraPosition.sub(positionWorld);
  const lean = dot(vec2(seenFrom.x.mul(sign(p.x)), seenFrom.z), vec2(-ahead, aside)).div(seenFrom.y.max(0.4)).mul(0.13);
  const toTube = away.sub(lean).div(0.05);
  const ends = smoothstep(0.1, 0.2, module_.min(module_.oneMinus())).mul(0.6).add(0.4);
  const trough = exp(toTube.mul(toTube).negate()).mul(2.2).add(exp(abs(toTube).mul(-0.42)).mul(0.42)).mul(ends);
  const grateGlow = inGrate.mul(slot.oneMinus());
  const metal = max(brass, frameOf.sub(grateGlow).max(0));

  // Specchio appannato: il cemento lucidato sfoca in verticale e muove appena l'immagine.
  const shake = vec2(raw.mul(0.02), raw.mul(0.05));
  const seen = mirror.uvNode as unknown as Vec2Node;
  // Cinque letture a passo uguale, prese dalla copia ridotta in cui un pixel è largo quanto il passo: fra una e l'altra non restano vuoti.
  const STEP = 0.0065;
  const level = log2(screenSize.y.mul(MIRROR * STEP)).max(0);
  const blur = (n: number): Vec3Node => mirror.sample(seen.add(shake).add(vec2(0, n * STEP))).level(level).rgb as unknown as Vec3Node;
  const image = blur(0).mul(0.28).add(blur(1).add(blur(-1)).mul(0.22)).add(blur(2).add(blur(-2)).mul(0.14));
  const facing = max(dot(normalView, positionViewDirection), 0);
  const graze = pow(facing.oneMinus(), 3);
  // Visto a piombo il cemento quasi non specchia: il soffitto non deve comparire fra gli intarsi.
  const shine = mix(float(0.16), float(0.62), graze).mul(smoothstep(1, 0.72, facing).mul(0.85).add(0.15)).mul(raw.mul(1.6).add(1)).mul(joints.oneMinus());

  const stone = Vec('#373B41').mul(raw.mul(2.4).add(fine.mul(0.55)).add(1)).mul(joints.mul(0.7).oneMinus());
  material.colorNode = vec4(mix(stone, Vec('#C99852'), metal), 1);
  material.roughnessNode = scalar(mix(float(0.52).sub(raw.mul(0.8)), 0.34, metal));
  material.metalnessNode = scalar(metal.mul(0.85));
  material.envNode = vec3(0);

  const pool = (x: number): FloatNode => {
    const d = spot.sub(vec2(x, 1.1)).mul(vec2(0.42, 0.6));
    return scalar(dot(d, d).negate().exp());
  };
  const red = Vec(tints[0]).mul(pool(-3.1)).mul(pools[0]!);
  const blue = Vec(tints[1]).mul(pool(3.1)).mul(pools[1]!);

  // La luce della navata: ciò che passa fra i battenti, meno l'ombra lunga della consolle e delle due lastre.
  const shift = positionWorld.x.sub(p.x);
  const toObject = float(-0.45).sub(p.z).div(source.z.sub(p.z)).clamp(0, 1);
  const cross = vec2(mix(p.x, source.x, toObject).add(shift), mix(float(FLOOR), source.y, toObject));
  const isPast = smoothstep(-1.1, -0.4, p.z);
  const blur_ = p.z.max(0).mul(0.035).add(0.03);
  /** 1 dove `depth` è dentro la sagoma, sfumato quanto si è sfumata l'ombra a quella distanza. */
  const inside = (depth: FloatNode): FloatNode => scalar(smoothstep(blur_.negate(), blur_, depth));
  const inBox = (x: number, half: number, low: number, high: number): FloatNode =>
    scalar(inside(scalar(float(half).sub(abs(cross.x.sub(x))))).mul(inside(scalar(float(high).sub(cross.y)))).mul(inside(scalar(cross.y.sub(low)))));
  const shadow = max(max(inBox(0, 1.76, -9, -0.3), inBox(-0.925, 0.64, -0.3, 1.92)), inBox(0.925, 0.64, -0.3, 1.92)).mul(isPast);
  const far = p.z.add(14);
  // Le campate della navata la tagliano: sul pavimento restano raggi più chiari e più scuri che partono dalla porta.
  const rays = texture(concrete, vec2(light.crossing(p).x.mul(0.075), 0.37)).r.sub(0.44).mul(1.7).add(1).max(0.4);
  const wedge = light.through(p).mul(shadow.mul(0.94).oneMinus()).mul(exp(far.mul(-0.11))).mul(gate).mul(rays);
  // Sul grigio del cemento l'oro si spegne: preso com'è sembrerebbe un pavimento di legno.
  const gilded = Vec('#FFCD90').mul(wedge).mul(raw.mul(1.9).add(fine).add(1)).mul(joints.mul(0.8).oneMinus()).mul(mix(float(0.62), float(1.5), graze));

  // Il lucernario disegna a terra il suo ottagono, col bordo sfumato e le ombre delle otto costole.
  const toFoot = p.xz.sub(vec2(SKY.foot[0], SKY.foot[2]));
  const spread = length(toFoot);
  const EIGHTH = Math.PI / 4;
  const inFace = mod(atan(toFoot.y, toFoot.x).add(EIGHTH / 2), EIGHTH).sub(EIGHTH / 2);
  const ribs = smoothstep(0.02, 0.09, abs(inFace).mul(spread));
  const octagon = smoothstep(SKY.spread, SKY.spread - 0.34, spread.mul(cos(inFace)));
  const moon = Vec(MOON).mul(octagon.mul(ribs.mul(0.45).add(0.55)).mul(0.19).add(exp(spread.mul(-0.7)).mul(0.03)).add(exp(spread.mul(-0.2)).mul(0.016)));

  // L'onda del tocco accende solo l'ottone, e solo dove sta passando. Col movimento ridotto resta dov'è il dito, e si spegne lì.
  const apart = length(spot.sub(struck));
  const front = apart.sub(wave.mul(7.5));
  const crest = reducedMotion ? apart.mul(0.45) : front.mul(front.greaterThan(0).select(float(9), float(1.1)));
  const sweep = exp(crest.pow2().negate()).mul(exp(wave.mul(-1.15)));
  // Il cerchio si accende ad arco, da chi guarda verso il portale: lo comanda il diaframma.
  const lit = smoothstep(0, 0.05, traced.mul(1.06).sub(abs(around).div(Math.PI)));
  const awake = Vec('#FFC271').mul(brass).mul(sweep.mul(2.6).add(lit.mul(0.85)));

  material.emissiveNode = image
    .mul(mix(shine, float(0.42), metal))
    .mul(mix(vec3(1), Vec('#EBC68C'), metal))
    .add(red.add(blue).mul(raw.mul(2).add(1)).mul(0.1))
    .add(gilded.mul(mix(vec3(0.19), Vec('#E9B565').mul(1.2), metal)))
    .add(moon.mul(raw.mul(3).add(fine).add(1)).mul(joints.mul(0.8).oneMinus()).mul(metal.mul(2).add(1)))
    .add(light.air(Vec('#FFB368').mul(grateGlow).mul(trough) as unknown as Vec3Node))
    .add(Vec('#FFB368').mul(frameOf.sub(inGrate).max(0)).mul(0.05))
    .add(awake) as unknown as Vec3Node;

  const plane = new THREE.Mesh(new THREE.PlaneGeometry(64, 40), material);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(0, FLOOR, 5.9);
  plane.receiveShadow = true;
  group.add(plane);

  return {
    group,
    plane,
    trace(amount) {
      traced.value = amount;
    },
    strike(x, z) {
      (struck.value as THREE.Vector2).set(x, z);
      wave.value = 0;
    },
    update(dt) {
      if (wave.value < 9) wave.value = Math.min(9, wave.value + dt);
    },
    dispose() {
      plane.geometry.dispose();
      material.dispose();
      words.dispose();
      mirror.dispose();
    },
  };
}
