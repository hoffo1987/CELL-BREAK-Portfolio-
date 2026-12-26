import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  float,
  floor,
  fract,
  Fn,
  fwidth,
  int,
  length,
  max,
  mix,
  mrt,
  normalize,
  normalLocal,
  normalView,
  normalWorld,
  packNormalToRGB,
  positionLocal,
  positionView,
  positionWorld,
  screenCoordinate,
  smoothstep,
  sin,
  step,
  texture,
  uniform,
  uniformArray,
  userData,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { createGrain } from './grain';
import { buildPalette, type EngineTheme, hexToLinear, parseOklch, fitGamut, SLOTS, type SlotName, slotIndex } from './palette';

/**
 * True cel-shading in TSL. Due soli materiali per tutta la base: `solid` per gli oggetti, `paint` per i set.
 * Colore, ID, luminosità e tono viaggiano nell'attributo `aCel` (slot, id, emissione, tono), quindi le geometrie
 * si fondono per pezzo e la GPU compila poche pipeline per tutti i progetti.
 */

type Vec2Node = THREE.Node<'vec2'>;
type Vec3Node = THREE.Node<'vec3'>;
type Vec4Node = THREE.Node<'vec4'>;
type FloatNode = THREE.Node<'float'>;

const TOON_EDGE = 0.01;
const LIT_LEVEL = 0.35;
const SHADE_LEVEL = -0.15;
/** Riflesso delle facce piane: distanza tra due coppie di tagli, in punti di retino, e quanti periodi scorrono da spento a pieno. */
const STREAK_PERIOD = 30;
const STREAK_RUN = 14;

/**
 * Di chi è un pixel, scritto nell'alfa delle normali: il set si vede dipinto solo dentro il taglio, il resto sempre.
 * L'alfa dell'id vale 1 soltanto sull'oggetto: è lui ad avere la china nera e il filetto da adesivo.
 */
export const LAYER = { set: 0, front: 0.5, locked: 1 } as const;

function createUniforms() {
  const bands = (): THREE.Vector3[] => SLOTS.map(() => new THREE.Vector3(1, 1, 1));
  const lit = bands();
  const mid = bands();
  const shade = bands();
  return {
    bands: { lit, mid, shade },
    palLit: uniformArray(lit, 'vec3'),
    palMid: uniformArray(mid, 'vec3'),
    palShade: uniformArray(shade, 'vec3'),
    keyLightDir: uniform(new THREE.Vector3(-0.68, 0.62, 0.46).normalize()),
    rimLightDir: uniform(new THREE.Vector3(0.82, 0.42, -0.35).normalize()),
    dotSpacing: uniform(7),
    hdrBoost: uniform(1),
    hdrRimColor: uniform(new THREE.Vector3(1, 1, 1)),
    /** Bassi reali dall'AnalyserNode, già campionati a 12 Hz dal motore. */
    audioBass: uniform(0),
    /** 1 mentre ON AIR è acceso: il rim-light passa a piena potenza. */
    rimPower: uniform(0.75),
    ink: uniform(new THREE.Vector3(0, 0, 0)),
    keyline: uniform(new THREE.Vector3(1, 1, 1)),
    /** Il fondo scuro della pagina: il foglio su cui il set è solo disegnato. */
    paper: uniform(new THREE.Vector3(0, 0, 0)),
    /** Colore del tratto sul foglio. */
    pencil: uniform(new THREE.Vector3(1, 1, 1)),
    /** Forza del tratteggio delle luci. A zero resta solo il contorno: serve a chi ricava le immagini a china (scripts/build-stills.mjs). */
    hatching: uniform(0.2),
    outlineThickness: uniform(1.5),
    silhouette: uniform(3),
    keylineWidth: uniform(6),
    keylineOpacity: uniform(1),
    baseDepthThresh: uniform(0.0025),
    normalThresh: uniform(0.35),
    partIdThresh: uniform(0.05),
    cameraNear: uniform(0.1),
    cameraFar: uniform(40),
    tanHalfFov: uniform(0.344),
    hullThickness: uniform(0.014),

    // ---- set
    /** Colore dell'aria: tutto ciò che è lontano ci sfuma dentro. */
    air: uniform(new THREE.Vector3(1, 1, 1)),
    /** Distanza dalla camera a cui l'aria comincia, a cui è piena, e quanto copre al massimo. */
    airRange: uniform(new THREE.Vector3(9, 34, 0.85)),
    /** Di quanto la camera è più lontana del riposo (telefono, oggetto smontato): l'aria si misura dal palco, non da chi guarda. */
    back: uniform(0),
    /** Una luce che sta nel set: posizione e raggio. */
    lamp: uniform(new THREE.Vector4(0, 0, 0, 0.001)),
    lampColor: uniform(new THREE.Vector3(1, 1, 1)),
    /** Vento: forza e istante, a scatti di 1/12 di secondo. */
    wind: uniform(new THREE.Vector2(1, 0)),
    /** Numero del disegno corrente: cambia poche volte al secondo e fa "bollire" il tratto. */
    drawing: uniform(0),
    /** Ombra dell'oggetto: matrice della luce, e quanto è forte. */
    shadowMatrix: uniform(new THREE.Matrix4()),
    shadowPower: uniform(0),

    // ---- taglio
    /** Bordo sinistro e destro della fascia dipinta (in altezze di schermo dal centro), larghezza del retino, apertura 0-1. */
    cut: uniform(new THREE.Vector4(-0.37, 0.32, 0.22, 0)),
    /** Lato del retino di bordo, in pixel. */
    cutDots: uniform(16),
    /** Dove sta il testo, in frazioni di schermo: fine e cima del menu, inizio e cima della presentazione. Lì il gesso è cancellato. */
    wiped: uniform(new THREE.Vector4(0, 1, 1, 1)),
    /** Quanto è cancellato, 0-1. */
    wipe: uniform(0),
    /** 1 = c'è un set; 0 = la fascia è vuota, com'è mentre il set si scarica. */
    hasSet: uniform(0),
    /** La fascia vuota: 1 = carta ancora da colorare, 0 = tinta piatta, quando il set non arriverà. */
    blank: uniform(1),
    sheet: uniform(new THREE.Vector3(...hexToLinear('#f0ece4'))),
  };
}

export type CelUniforms = ReturnType<typeof createUniforms>;

/** Codifica (slot, id pezzo, emissione, tono) nell'attributo per-vertice letto dallo shader. */
export function writeCelAttribute(geometry: THREE.BufferGeometry, slot: SlotName, partSeed: number, emissive: number, tone = 0): void {
  const count = geometry.getAttribute('position').count;
  const data = new Float32Array(count * 4);
  const index = slotIndex(slot);
  for (let i = 0; i < count; i++) {
    data[i * 4] = index;
    data[i * 4 + 1] = partSeed;
    data[i * 4 + 2] = emissive;
    data[i * 4 + 3] = tone;
  }
  geometry.setAttribute('aCel', new THREE.BufferAttribute(data, 4));
}

export interface PaintOptions {
  /** Legge `aSway`: i vertici si piegano col vento. */
  sway?: boolean;
  /** Fogli e bandiere: si vedono da tutte e due le parti. */
  thin?: boolean;
  /** Quinta davanti all'oggetto: resta dipinta anche fuori dal taglio e copre il filetto bianco. */
  front?: boolean;
}

export class CelMaterials {
  readonly uniforms: CelUniforms = createUniforms();
  readonly grain = createGrain();
  /** Materiale unico per tutte le superfici solide degli oggetti. */
  readonly solid: THREE.MeshBasicNodeMaterial;
  /** Contorno a guscio invertito, usato solo se l'MRT non è disponibile. */
  readonly hull: THREE.MeshBasicNodeMaterial;
  /** Maschera dell'oggetto visto dalla luce: la disegna `HubStage`. */
  readonly shadowTexture = texture(new THREE.Texture());
  private readonly paints = new Map<string, THREE.MeshBasicNodeMaterial>();
  private readonly extra = new Set<THREE.Material>();
  private readonly partIdNode: Vec4Node;

  constructor() {
    const u = this.uniforms;
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const slot = int(cel.x.add(0.5));
    const seed = cel.y;
    // Passi irrazionali diversi per canale: due id vicini non danno mai colori vicini.
    this.partIdNode = varying(
      vec4(fract(seed.mul(0.6180339)), fract(seed.mul(0.7548776)), fract(seed.mul(0.5698402)), 1),
      'vPartId',
    ) as unknown as Vec4Node;

    const lit = varying(u.palLit.element(slot) as unknown as Vec3Node, 'vLit') as unknown as Vec3Node;
    const mid = varying(u.palMid.element(slot) as unknown as Vec3Node, 'vMid') as unknown as Vec3Node;
    const shade = varying(u.palShade.element(slot) as unknown as Vec3Node, 'vShade') as unknown as Vec3Node;
    const emissive = varying(cel.z, 'vEmissive') as unknown as FloatNode;
    const glow = userData('glow', 'float') as unknown as FloatNode;
    const hover = userData('hover', 'float') as unknown as FloatNode;

    this.solid = new THREE.MeshBasicNodeMaterial();
    this.solid.name = 'cel-solid';
    this.solid.colorNode = this.shadeNode(lit, mid, shade, emissive.mul(glow), hover);
    this.solid.mrtNode = mrt({ partId: this.partIdNode });

    this.hull = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
    this.hull.name = 'cel-hull';
    this.hull.positionNode = positionLocal.add(normalLocal.mul(u.hullThickness));
    this.hull.colorNode = vec4(u.ink, 1);
  }

  private shadeNode(lit: Vec3Node, mid: Vec3Node, shade: Vec3Node, glow: FloatNode, hover: FloatNode): Vec4Node {
    const u = this.uniforms;
    return Fn(() => {
      const N = normalize(normalWorld).toVar();
      const V = normalize(cameraPosition.sub(positionWorld)).toVar();
      const L = normalize(u.keyLightDir);

      // 1. Rampa toon a tre bande, con bordo appena più largo di un pixel.
      const ndl = dot(N, L).toVar();
      const isLit = smoothstep(LIT_LEVEL - TOON_EDGE, LIT_LEVEL + TOON_EDGE, ndl);
      const isMid = smoothstep(SHADE_LEVEL - TOON_EDGE, SHADE_LEVEL + TOON_EDGE, ndl);

      // 2. Retino manga: griglia a 45° in pixel schermo, solo nell'ombra profonda.
      //    I punti crescono con la profondità dell'ombra, come in una retinatura vera.
      const px = screenCoordinate.xy.div(u.dotSpacing);
      const grid = vec2(px.x.add(px.y), px.y.sub(px.x)).mul(Math.SQRT1_2);
      const d = length(fract(grid).sub(0.5)).toVar();
      const aa = max(fwidth(d), 0.001);
      const depth = float(SHADE_LEVEL).sub(ndl).div(1 + SHADE_LEVEL).clamp(0, 1);
      const radius = mix(0.24, 0.5, depth);
      const dots = float(1).sub(smoothstep(radius.sub(aa), radius.add(aa), d));
      const shadow = mix(shade, shade.mul(0.36), dots);

      const toon = mix(mix(shadow, mid, isMid), lit, isLit).toVar();

      // 3. Speculare netto e rim-light Fresnel dal lato opposto alla luce principale.
      const H = normalize(L.add(V));
      const sheen = dot(N, H).toVar();
      // Una faccia piana prenderebbe il riflesso tutta insieme e perderebbe il suo colore: lì diventa due tagli obliqui, come il vetro nei fumetti, e corrono quando l'oggetto gira.
      const isFlat = step(length(fwidth(N)), 0.0012);
      const slant = fract(screenCoordinate.x.add(screenCoordinate.y.mul(0.45)).div(u.dotSpacing.mul(STREAK_PERIOD)).add(sheen.mul(STREAK_RUN)));
      const streaks = step(slant, 0.2).max(step(0.27, slant).mul(step(slant, 0.32)));
      const spec = step(0.92, sheen).mul(isLit).mul(mix(1, streaks, isFlat));
      const lifted = mix(lit, vec3(1), 0.4);
      const surface = mix(toon, lifted, spec.mul(0.85));

      // 4. Pulsazione "on twos": quattro gradini, mai una sfumatura.
      const pulse = floor(u.audioBass.mul(4)).div(4);
      const facing = max(dot(N, V), 0);
      // Lo stesso vale per il controluce: su un tondo è un filo sul bordo, su un fianco piano sarebbe tutta la faccia.
      const rimMask = step(0.68, float(1).sub(facing)).mul(step(0.48, dot(N, normalize(u.rimLightDir)))).mul(mix(1, streaks, isFlat));
      const rimAmount = rimMask.mul(u.rimPower.add(pulse.mul(0.35))).clamp(0, 1.4);
      const rim = u.hdrRimColor.mul(u.hdrBoost);
      const withRim = mix(surface, rim, rimAmount.min(1)).add(rim.mul(rimAmount.sub(1).max(0)));

      // Superfici accese e pezzo sotto il cursore.
      const lightUp = lit.mul(u.hdrBoost.mul(1.12));
      const glowing = mix(withRim, lightUp, glow.clamp(0, 1));
      // Sulle superfici già bianche schiarire non si vedrebbe: lì il cursore tinge d'accento.
      const isPale = step(0.72, dot(glowing, vec3(0.2126, 0.7152, 0.0722)));
      const hoverTint = mix(vec3(1), u.hdrRimColor.min(1), isPale);
      return vec4(mix(glowing, mix(glowing, hoverTint, isPale.mul(0.2).add(0.28)), hover.clamp(0, 1)), 1);
    })() as unknown as Vec4Node;
  }

  // ------------------------------------------------------------------ set dipinti

  /** Sposta un colore verso la luce (tono > 0) o verso il buio (tono < 0) senza perderne la tinta. */
  shift(color: Vec3Node, tone: FloatNode): Vec3Node {
    const up = tone.clamp(0, 1);
    const down = tone.negate().clamp(0, 1);
    const lighter = mix(color, vec3(1), up.mul(0.82));
    return mix(lighter, lighter.mul(0.1).add(this.uniforms.ink.mul(0.5)), down) as unknown as Vec3Node;
  }

  /** Un colore della palette come nodo, per i materiali scritti a mano: segue il tema come tutto il resto. */
  tone(slot: SlotName, tone = 0, band: 'lit' | 'mid' | 'shade' = 'lit'): Vec3Node {
    const u = this.uniforms;
    const bank = band === 'lit' ? u.palLit : band === 'mid' ? u.palMid : u.palShade;
    const color = bank.element(int(slotIndex(slot))) as unknown as Vec3Node;
    return tone === 0 ? color : this.shift(color, float(tone) as unknown as FloatNode);
  }

  /** La grana proiettata sui tre piani dell'oggetto: le pennellate stanno sulla superficie, non sullo schermo. */
  private brush(scale: number): Vec4Node {
    const p = positionLocal.mul(scale);
    const w = abs(normalLocal).pow(vec3(4));
    const sum = w.x.add(w.y).add(w.z).max(0.001);
    const x = texture(this.grain, vec2(p.z, p.y));
    const y = texture(this.grain, vec2(p.x, p.z));
    const z = texture(this.grain, vec2(p.x, p.y));
    return x.mul(w.x).add(y.mul(w.y)).add(z.mul(w.z)).div(sum) as unknown as Vec4Node;
  }

  /** Quanto l'oggetto fa ombra in un punto del set, 0-1, col bordo mosso dal pennello. */
  castShadow(noise: FloatNode): FloatNode {
    const u = this.uniforms;
    const p = u.shadowMatrix.mul(vec4(positionWorld, 1)) as unknown as Vec4Node;
    // La luce viene da davanti: ciò che sta davanti all'oggetto non è in ombra.
    const isBehind = step(0, p.z);
    const inside = step(0.004, p.x).mul(step(p.x, 0.996)).mul(step(0.004, p.y)).mul(step(p.y, 0.996));
    const at = vec2(p.x, p.y).add(noise.sub(0.5).mul(0.012));
    const mask = smoothstep(0.35, 0.6, this.shadowTexture.sample(at).a);
    return mask.mul(isBehind).mul(inside).mul(u.shadowPower) as unknown as FloatNode;
  }

  /** L'aria: più una cosa è lontana, più prende il colore del fondo. A gradini larghi, come fogli sovrapposti. */
  inAir(color: Vec3Node, noise: FloatNode = float(0.5) as unknown as FloatNode): Vec3Node {
    const { air, airRange, back } = this.uniforms;
    const far = positionView.z.negate().sub(back).sub(airRange.x).div(airRange.y.sub(airRange.x)).add(noise.sub(0.5).mul(0.06)).clamp(0, 1);
    return mix(color, air, far.pow(0.8).mul(airRange.z)) as unknown as Vec3Node;
  }

  /** Dichiara di chi sono i pixel di un materiale scritto a mano. Senza, il compositore li prenderebbe per l'oggetto. */
  layer(layer: keyof typeof LAYER, seed: FloatNode | number = 0): THREE.MRTNode {
    const s = float(seed as number);
    return mrt({
      partId: vec4(fract(s.mul(0.6180339)), fract(s.mul(0.7548776)), fract(s.mul(0.5698402)), 0),
      normal: vec4(packNormalToRGB(normalView), LAYER[layer]),
    });
  }

  /**
   * Il colore dipinto a partire dalle tre bande: confine mosso dal pennello, velature, luce del set, ombra dell'oggetto, aria.
   * Vale anche per i motivi calcolati (piastrelle, onde, parquet): basta passare colori propri.
   */
  painted(lit: Vec3Node, mid: Vec3Node, shade: Vec3Node, glow: FloatNode | number = 0, strokes = 1): Vec4Node {
    const u = this.uniforms;
    return Fn(() => {
      const wide = this.brush(0.16).toVar();
      const fine = this.brush(0.62).toVar();
      const N = normalize(normalWorld).toVar();
      const L = normalize(u.keyLightDir);
      const ndl = dot(N, L)
        .add(wide.g.sub(0.5).mul(0.34 * strokes))
        .add(fine.g.sub(0.5).mul(0.16 * strokes))
        .toVar();
      const soft = 0.035;
      const isLit = smoothstep(LIT_LEVEL - soft, LIT_LEVEL + soft, ndl);
      const isMid = smoothstep(SHADE_LEVEL - soft, SHADE_LEVEL + soft, ndl);
      const toon = mix(mix(shade, mid, isMid), lit, isLit).toVar();

      // Il colore non è mai steso uguale: velature larghe, setole, e qualche passata asciutta dove prende luce.
      const wash = wide.r.sub(0.5).mul(0.2 * strokes).add(fine.g.sub(0.5).mul(0.14 * strokes)).add(1);
      const dry = smoothstep(0.66, 0.86, fine.g).mul(isLit).mul(0.16 * strokes);
      const surface = mix(toon.mul(wash), vec3(1), dry).toVar();

      // La luce messa nel set, a tre gradini.
      const reach = float(1).sub(length(positionWorld.sub(u.lamp.xyz)).div(u.lamp.w)).add(fine.r.sub(0.5).mul(0.22));
      const pool = floor(reach.clamp(0, 0.999).mul(4)).div(3).clamp(0, 1);
      const warm = mix(surface, lit.mul(1.05).add(u.lampColor.mul(0.22)), pool.mul(0.85)).toVar();

      const cast = this.castShadow(fine.g as unknown as FloatNode);
      const shadowed = mix(warm, shade.mul(0.62), cast.mul(0.86));

      const airy = this.inAir(shadowed as unknown as Vec3Node, wide.r as unknown as FloatNode);
      const lightUp = lit.mul(u.hdrBoost.mul(1.1)).add(0.04);
      return vec4(mix(airy, lightUp, float(glow as number).clamp(0, 1)), 1);
    })() as unknown as Vec4Node;
  }

  /** Il materiale dei set: tre bande come il cel, ma col confine mosso dal pennello, la carta che si vede e l'aria davanti. */
  paint({ sway = false, thin = false, front = false }: PaintOptions = {}): THREE.MeshBasicNodeMaterial {
    const key = `${sway}/${thin}/${front}`;
    const known = this.paints.get(key);
    if (known) return known;
    const u = this.uniforms;
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const slot = int(cel.x.add(0.5));
    const seed = cel.y;
    const shifted = (bank: typeof u.palLit, name: string): Vec3Node =>
      varying(this.shift(bank.element(slot) as unknown as Vec3Node, cel.w as unknown as FloatNode), name) as unknown as Vec3Node;
    const lit = shifted(u.palLit, 'vPaintLit');
    const mid = shifted(u.palMid, 'vPaintMid');
    const shade = shifted(u.palShade, 'vPaintShade');
    const emissive = varying(cel.z, 'vPaintGlow') as unknown as FloatNode;
    const glow = userData('glow', 'float') as unknown as FloatNode;
    const id = varying(seed, 'vPaintSeed') as unknown as FloatNode;

    const material = new THREE.MeshBasicNodeMaterial({ side: thin ? THREE.DoubleSide : THREE.FrontSide });
    material.name = `cel-paint${sway ? '-sway' : ''}${thin ? '-thin' : ''}${front ? '-front' : ''}`;
    if (sway) {
      const reach = attribute<'float'>('aSway', 'float');
      const t = u.wind.y;
      const phase = positionWorld.x.mul(0.55).add(positionWorld.z.mul(0.4)).add(seed.mul(1.7));
      const gust = sin(t.mul(1.25).add(phase)).mul(0.6).add(sin(t.mul(2.9).add(phase.mul(2.1))).mul(0.28)).add(0.25);
      material.positionNode = positionLocal.add(vec3(gust, gust.abs().mul(-0.16), gust.mul(0.3)).mul(reach).mul(u.wind.x));
    }

    material.colorNode = this.painted(lit, mid, shade, emissive.mul(glow) as unknown as FloatNode);
    material.mrtNode = mrt({
      partId: vec4(fract(id.mul(0.6180339)), fract(id.mul(0.7548776)), fract(id.mul(0.5698402)), 0),
      normal: vec4(packNormalToRGB(normalView), front ? LAYER.front : LAYER.set),
    });
    this.paints.set(key, material);
    return material;
  }

  /** Superficie luminosa con texture (schermi, etichette, display). Vuole `aCel` e `uv` nella geometria. */
  screen(map: THREE.Texture, options: { boost?: number; lit?: boolean; layer?: keyof typeof LAYER } = {}): THREE.MeshBasicNodeMaterial {
    const u = this.uniforms;
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'cel-screen';
    const texel = texture(map, uv());
    const hover = userData('hover', 'float') as unknown as FloatNode;
    const boost = float(options.boost ?? 1);
    let rgb = texel.rgb.mul(options.lit ? boost : boost.mul(u.hdrBoost.mul(0.35).add(0.65)));
    if (options.lit) {
      // Le etichette stampate prendono le stesse bande tonali della superficie su cui stanno.
      const ndl = dot(normalize(normalWorld), normalize(u.keyLightDir));
      const isLit = smoothstep(LIT_LEVEL - TOON_EDGE, LIT_LEVEL + TOON_EDGE, ndl);
      const isMid = smoothstep(SHADE_LEVEL - TOON_EDGE, SHADE_LEVEL + TOON_EDGE, ndl);
      rgb = rgb.mul(mix(mix(0.32, 0.62, isMid), 1, isLit));
    }
    if (options.layer) {
      material.colorNode = vec4(this.inAir(rgb as unknown as Vec3Node), 1);
      material.mrtNode = this.layer(options.layer, attribute<'vec4'>('aCel', 'vec4').y as unknown as FloatNode);
    } else {
      material.colorNode = vec4(mix(rgb, vec3(1), hover.mul(0.18)), 1);
      material.mrtNode = mrt({ partId: this.partIdNode });
    }
    this.extra.add(material);
    return material;
  }

  /** Materiali scritti a mano da un set: si buttano insieme agli altri, o prima con `forget`. */
  keep<T extends THREE.Material>(material: T): T {
    this.extra.add(material);
    return material;
  }

  forget(material: THREE.Material): void {
    if (this.extra.delete(material)) material.dispose();
  }

  setTheme(theme: EngineTheme, wideGamut: boolean): void {
    const u = this.uniforms;
    buildPalette(theme, wideGamut).forEach((bands, i) => {
      u.bands.lit[i]?.fromArray(bands.lit);
      u.bands.mid[i]?.fromArray(bands.mid);
      u.bands.shade[i]?.fromArray(bands.shade);
    });
    u.hdrRimColor.value.fromArray(theme.hdrRimRgb);
    u.ink.value.fromArray(hexToLinear(theme.inkHex));
    const chalk = u.bands.lit[slotIndex('chalk')];
    if (chalk) u.keyline.value.copy(chalk);
    const paper = parseOklch(theme.bgOklch);
    u.paper.value.fromArray(fitGamut(paper, wideGamut));
    const accent = parseOklch(theme.accentOklch);
    // Il tratto è l'accento schiarito: sul foglio scuro si legge come un pastello.
    u.pencil.value.fromArray(fitGamut({ l: Math.max(0.78, accent.l), c: accent.c * 0.8, h: accent.h }, wideGamut));
  }

  dispose(): void {
    this.solid.dispose();
    this.hull.dispose();
    this.grain.dispose();
    for (const material of [...this.paints.values(), ...this.extra]) material.dispose();
    this.paints.clear();
    this.extra.clear();
  }
}

export type { FloatNode, Vec2Node, Vec3Node, Vec4Node };
